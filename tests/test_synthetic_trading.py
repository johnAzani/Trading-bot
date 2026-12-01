import contextlib
import io
import json
import os
import unittest
from unittest.mock import patch

from forex_bot.demo_journal import JournalError
from forex_bot.deriv_demo import DemoError
from forex_bot.deriv_reconcile import reconcile
from forex_bot.deriv_signal import SignalError, compute_signal, request_candles
from forex_bot.deriv_trade import TradeError, execute, main
from test_demo_trading import MemoryJournal, NOW, Socket


class SyntheticSocket(Socket):
    def __init__(self, *, side='up', **kwargs):
        super().__init__(**kwargs)
        self.market = 'R_100'
        self.side = side

    def recv(self):
        request = self.sent[-1]
        if 'ticks_history' in request:
            last = 2001 if self.side == 'up' else 1999 if self.side == 'down' else 2000
            return json.dumps({'req_id':request['req_id'], 'msg_type':'candles', 'candles':[
                {'epoch':NOW-21*300+300*i, 'close':last if i == 20 else 2000} for i in range(21)]})
        if 'proposal_open_contract' in request:
            return json.dumps({'req_id':request['req_id'], 'msg_type':'proposal_open_contract',
                'proposal_open_contract':{'contract_id':12, 'currency':'USD', 'is_sold':1,
                    'profit':'0.80', 'underlying_symbol':self.market,
                    'contract_type':'PUT' if self.side == 'down' else 'CALL'}})
        return super().recv()


class SyntheticTradingTests(unittest.TestCase):
    def test_mock_buy_and_reconcile_records_market_and_contract(self):
        for side, direction in [('up','CALL'), ('down','PUT')]:
            with self.subTest(side=side):
                journal, ws = MemoryJournal(), SyntheticSocket(side=side)
                self.assertIn('purchased', execute(ws, {'account_id':'D1'}, journal, lambda:NOW, symbol='R_100'))
                history = next(r for r in ws.sent if 'ticks_history' in r)
                proposal = next(r for r in ws.sent if 'proposal' in r)
                self.assertEqual(history['ticks_history'],'R_100')
                self.assertEqual((proposal['underlying_symbol'],proposal['contract_type'],proposal['duration'],proposal['amount'],proposal['basis'],proposal['currency']),('R_100',direction,5,1,'stake','USD'))
                self.assertEqual(sum('buy' in r for r in ws.sent),1)
                self.assertFalse(any('sell' in r for r in ws.sent))
                body=json.loads(journal.items[0]['body'])
                self.assertEqual((body['status'],body['symbol'],body['direction']),('purchased','R_100',direction))
                self.assertIn('settled',reconcile(SyntheticSocket(side=side),journal,'D1',lambda:NOW+300))
                self.assertEqual(journal.items[0]['state'],'closed')
                self.assertEqual(json.loads(journal.items[0]['body'])['symbol'],'R_100')
                repeated = SyntheticSocket(side=side)
                with self.assertRaises(JournalError):
                    execute(repeated,{'account_id':'D1'},journal,lambda:NOW,symbol='R_100')
                self.assertFalse(any('buy' in r for r in repeated.sent))

    def test_ambiguous_buy_retains_shared_lock(self):
        journal=MemoryJournal(); socket=SyntheticSocket(reject_buy=True)
        with self.assertRaises(OSError):
            execute(socket,{'account_id':'D1'},journal,lambda:NOW,symbol='R_100')
        self.assertEqual(sum('buy' in r for r in socket.sent),1)
        self.assertEqual(json.loads(journal.items[0]['body'])['status'],'reserved')
        self.assertEqual(json.loads(journal.items[0]['body'])['symbol'],'R_100')
        with self.assertRaises(JournalError):
            reconcile(SyntheticSocket(),journal,'D1')
        # Both markets use the same open-issue lock.
        for market in ('R_100','frxEURUSD'):
            ws= SyntheticSocket() if market=='R_100' else Socket()
            with self.assertRaises(JournalError):
                execute(ws,{'account_id':'D1'},journal,lambda:NOW,symbol=market)
            self.assertFalse(any('buy' in r for r in ws.sent))

    def test_journal_update_failure_after_buy_keeps_reservation_locked(self):
        class UpdateFailure(MemoryJournal):
            def update(self, *args, **kwargs):
                raise JournalError('mock journal outage')
        j, ws = UpdateFailure(), SyntheticSocket()
        with self.assertRaises(JournalError):
            execute(ws,{'account_id':'D1'},j,lambda:NOW,symbol='R_100')
        self.assertEqual(sum('buy' in r for r in ws.sent),1)
        self.assertEqual(json.loads(j.items[0]['body'])['status'],'reserved')
        second = SyntheticSocket()
        with self.assertRaises(JournalError):
            execute(second,{'account_id':'D1'},j,lambda:NOW,symbol='R_100')
        self.assertFalse(any('buy' in r for r in second.sent))

    def test_no_crossover_unknown_symbol_and_stale_data_never_buy(self):
        ws=SyntheticSocket(side='none'); j=MemoryJournal()
        self.assertIn('No crossover',execute(ws,{'account_id':'D1'},j,lambda:NOW,symbol='R_100'))
        self.assertFalse(j.items); self.assertFalse(any('proposal' in r or 'buy' in r for r in ws.sent))
        ws=SyntheticSocket()
        with self.assertRaises(TradeError):
            execute(ws,{'account_id':'D1'},j,lambda:NOW,symbol='R_50')
        self.assertFalse(ws.sent)
        ws=SyntheticSocket()
        with self.assertRaises(SignalError):
            execute(ws,{'account_id':'D1'},j,lambda:NOW+601,symbol='R_100')
        self.assertFalse(any('buy' in r for r in ws.sent))

    def test_bad_proposal_fails_before_reservation_or_buy(self):
        class BadProposal(SyntheticSocket):
            def recv(self):
                response=json.loads(super().recv())
                if response.get('msg_type')=='proposal': response['proposal']['ask_price']='1.01'
                return json.dumps(response)
        j, ws=MemoryJournal(), BadProposal()
        with self.assertRaises(TradeError):
            execute(ws,{'account_id':'D1'},j,lambda:NOW,symbol='R_100')
        self.assertFalse(j.items); self.assertFalse(any('buy' in r for r in ws.sent))

    def test_reconciliation_requires_matching_market_direction_and_account(self):
        j=MemoryJournal(); execute(SyntheticSocket(),{'account_id':'D1'},j,lambda:NOW,symbol='R_100')
        wrong=SyntheticSocket(); wrong.market='frxEURUSD'
        with self.assertRaises(JournalError): reconcile(wrong,j,'D1')
        with self.assertRaises(JournalError): reconcile(SyntheticSocket(side='down'),j,'D1')
        with self.assertRaises(JournalError): reconcile(SyntheticSocket(),j,'other')
        self.assertEqual(j.items[0]['state'],'open')

    def test_manual_main_gate_requires_synthetic_specific_confirmation(self):
        base={'GITHUB_ACTIONS':'true','GITHUB_REF':'refs/heads/main','DEMO_TRADING_ENABLED':'true',
              'CONFIRM_DEMO_TRADE':'PLACE_ONE_SYNTHETIC_DEMO_TRADE'}
        invalid=[{k:v for k,v in base.items() if k!=missing} for missing in base]
        invalid.extend([{**base,'CONFIRM_DEMO_TRADE':'PLACE_ONE_DEMO_TRADE'},
                        {**base,'GITHUB_REF':'refs/heads/other'}, {**base,'DEMO_TRADING_ENABLED':'false'}])
        for env in invalid:
            with self.subTest(env=env),patch.dict(os.environ,env,clear=True), \
                 patch('forex_bot.deriv_trade.open_demo_socket') as connect,contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(main(symbol='R_100'),2); connect.assert_not_called()

    def test_higher_price_validation_is_restricted_to_synthetic_and_no_float_lookahead(self):
        candles=[{'epoch':NOW-(21-i)*300,'close':2000 if i<20 else 2001} for i in range(21)]
        self.assertEqual(compute_signal(candles,NOW,symbol='R_100'),'UP crossover')
        with self.assertRaises(SignalError): compute_signal(candles,NOW,symbol='frxEURUSD')
        with self.assertRaises(SignalError): compute_signal(candles,NOW,symbol='R_50')
        candles[-1]['close']='2000.0000000000001'
        with self.assertRaises(SignalError): compute_signal(candles,NOW,symbol='R_100')
        with self.assertRaises(SignalError): request_candles(SyntheticSocket(),symbol='R_50')

    def test_readiness_is_read_only_and_honors_open_journal(self):
        from forex_bot.deriv_synthetic_readiness import check
        j=MemoryJournal(); ws=SyntheticSocket()
        self.assertIn('UP crossover',check(ws,'D1',j,lambda:NOW))
        self.assertEqual([next(iter(r)) for r in ws.sent],['portfolio','balance','ticks_history'])
        self.assertFalse(j.items)
        j.reserve(1200,'CALL',NOW,'a'*64,symbol='R_100')
        blocked=SyntheticSocket()
        self.assertIn('Blocked',check(blocked,'D1',j,lambda:NOW))
        self.assertFalse(blocked.sent)

    def test_rejects_outdated_completed_synthetic_candle(self):
        from forex_bot.deriv_synthetic_readiness import check
        # One five-minute candle has closed, but the provider still returns
        # the prior candle. This used to be within MAX_AGE.
        for operation in (lambda ws,j:execute(ws,{'account_id':'D1'},j,lambda:NOW+300,symbol='R_100'),
                          lambda ws,j:check(ws,'D1',j,lambda:NOW+300)):
            j,ws=MemoryJournal(),SyntheticSocket()
            with self.assertRaises(SignalError): operation(ws,j)
            self.assertFalse(j.items); self.assertFalse(any('buy' in r or 'proposal' in r for r in ws.sent))

    def test_new_candle_before_buy_leaves_reservation_locked(self):
        # Proposal/validation started 10 seconds before next close; the
        # journal finished after the next candle closed.
        times=iter([NOW+290, NOW+290, NOW+301])
        class FreshProposal(SyntheticSocket):
            def recv(self):
                response=json.loads(super().recv())
                if response.get('msg_type')=='proposal': response['proposal']['spot_time']=NOW+290
                return json.dumps(response)
        ws,j=FreshProposal(),MemoryJournal()
        with self.assertRaises(TradeError):
            execute(ws,{'account_id':'D1'},j,lambda:next(times),symbol='R_100')
        self.assertFalse(any('buy' in r for r in ws.sent))
        self.assertEqual(json.loads(j.items[0]['body'])['status'],'reserved')
        self.assertEqual(j.items[0]['state'],'open')

    def test_readiness_rejects_wrong_account_and_gapped_data_without_buy(self):
        from forex_bot.deriv_synthetic_readiness import check
        ws=SyntheticSocket()
        with self.assertRaises(TradeError): check(ws,'not-D1',MemoryJournal(),lambda:NOW)
        self.assertFalse(any('buy' in r for r in ws.sent))
        class GapSocket(SyntheticSocket):
            def recv(self):
                response=json.loads(super().recv())
                if response.get('msg_type')=='candles': response['candles'].pop(-2)
                return json.dumps(response)
        ws=GapSocket()
        with self.assertRaises(SignalError): check(ws,'D1',MemoryJournal(),lambda:NOW)
        self.assertFalse(any('buy' in r for r in ws.sent))

    def test_report_keeps_markets_separate_and_legacy_as_forex(self):
        from forex_bot.deriv_report import by_market
        from decimal import Decimal
        def entry(symbol,profit):
            body={'version':1,'status':'settled','profit_usd':profit}
            if symbol is not None: body['symbol']=symbol
            return {'state':'closed','body':json.dumps(body)}
        report=by_market([entry(None,'0.80'),entry('R_100','-1'),entry('other','0.50')])
        self.assertEqual(report['frxEURUSD'],(1,0,0,Decimal('.80'),0))
        self.assertEqual(report['R_100'],(0,1,0,Decimal('-1'),0))
        self.assertEqual(report['unknown'],(1,0,0,Decimal('.50'),0))
