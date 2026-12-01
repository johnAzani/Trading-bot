import contextlib
import io
import json
import os
import unittest
from unittest.mock import patch

from forex_bot.demo_journal import GitHubJournal, JournalError
from forex_bot.deriv_trade import TradeError, execute
from forex_bot.deriv_reconcile import reconcile

NOW = 30000


class MemoryJournal(GitHubJournal):
    def __init__(self):
        self.items = []
        self.next_id = 1
    def entries(self):
        return self.items.copy()
    def _call(self, path, method='GET', body=None):
        if method == 'POST':
            item = {'title': body['title'], 'body': body['body'], 'state': 'open', 'number': self.next_id}
            self.next_id += 1
            self.items.append(item)
            return item.copy()
        if method == 'PATCH':
            item = next(x for x in self.items if x['number'] == int(path[1:]))
            item.update(body)
            return item.copy()
        raise AssertionError('Unexpected call')


class Socket:
    def __init__(self, *, crossover=True, reject_buy=False, open_contracts=False):
        self.sent = []
        self.crossover = crossover
        self.reject_buy = reject_buy
        self.open_contracts = open_contracts
        self.market = 'frxEURUSD'
    def send(self, raw):
        self.sent.append(json.loads(raw))
    def recv(self):
        r = self.sent[-1]
        if 'portfolio' in r:
            result = {'msg_type': 'portfolio', 'portfolio': {'contracts': [{}] if self.open_contracts else []}}
        elif 'balance' in r:
            result = {'msg_type': 'balance', 'balance': {'balance': '10000.00', 'currency': 'USD', 'loginid': 'D1'}}
        elif 'ticks_history' in r:
            prices = [2]*20 + ([3] if self.crossover else [2])
            result = {'msg_type': 'candles', 'candles': [{'epoch': NOW - 21*300 + 300*i, 'close': p} for i, p in enumerate(prices)]}
        elif 'proposal' in r:
            result = {'msg_type': 'proposal', 'proposal': {'id': 'a'*32, 'ask_price': '1.00', 'payout': '1.80', 'spot_time': NOW}}
        elif 'buy' in r:
            if self.reject_buy:
                raise OSError('network interruption')
            result = {'msg_type': 'buy', 'buy': {'contract_id': 12, 'buy_price': '1.00'}}
        elif 'proposal_open_contract' in r:
            result = {'msg_type': 'proposal_open_contract', 'proposal_open_contract': {
                'contract_id': 12, 'currency': 'USD', 'is_sold': 1, 'profit': '0.80', 'underlying_symbol': self.market, 'contract_type': 'CALL'}}
        else:
            raise AssertionError('Unexpected request')
        result['req_id'] = r['req_id']
        return json.dumps(result)


class DemoTradeTests(unittest.TestCase):
    def test_happy_path_is_single_demo_buy_and_requires_reconcile(self):
        journal, ws = MemoryJournal(), Socket()
        result = execute(ws, {'account_id': 'D1'}, journal, lambda: NOW)
        self.assertIn('purchased', result)
        self.assertEqual(sum('buy' in r for r in ws.sent), 1)
        self.assertEqual(journal.items[0]['state'], 'open')
        self.assertEqual(json.loads(journal.items[0]['body'])['status'], 'purchased')
        with self.assertRaises(JournalError):
            execute(Socket(), {'account_id': 'D1'}, journal, lambda: NOW)
        self.assertIn('settled', reconcile(Socket(), journal, 'D1', lambda: NOW+300))
        self.assertEqual(journal.items[0]['state'], 'closed')
        self.assertEqual(json.loads(journal.items[0]['body'])['profit_usd'], '0.80')
        # Even after settlement, the same candle is permanently blocked.
        ws2 = Socket()
        with self.assertRaises(JournalError):
            execute(ws2, {'account_id': 'D1'}, journal, lambda: NOW)
        self.assertFalse(any('buy' in r for r in ws2.sent))

    def test_lost_buy_response_blocks_future_runs(self):
        journal, ws = MemoryJournal(), Socket(reject_buy=True)
        with self.assertRaises(OSError):
            execute(ws, {'account_id': 'D1'}, journal, lambda: NOW)
        self.assertEqual(sum('buy' in r for r in ws.sent), 1)
        self.assertEqual(json.loads(journal.items[0]['body'])['status'], 'reserved')
        with self.assertRaises(JournalError):
            reconcile(Socket(), journal, 'D1')
        second = Socket()
        with self.assertRaises(JournalError):
            execute(second, {'account_id': 'D1'}, journal, lambda: NOW)
        self.assertFalse(any('buy' in r for r in second.sent))

    def test_no_signal_or_open_position_never_buys(self):
        journal, ws = MemoryJournal(), Socket(crossover=False)
        self.assertIn('No crossover', execute(ws, {'account_id': 'D1'}, journal, lambda: NOW))
        self.assertFalse(journal.items)
        ws = Socket(open_contracts=True)
        with self.assertRaises(TradeError):
            execute(ws, {'account_id': 'D1'}, journal, lambda: NOW)
        self.assertFalse(any('buy' in r for r in ws.sent))

    def test_daily_limit_counts_reservations_even_after_close(self):
        j = MemoryJournal()
        for n in range(3):
            num = j.reserve(100 + n, 'CALL', NOW, 'a' * 64)
            j.update(num, {'status': 'settled'}, close=True)
        with self.assertRaises(JournalError):
            j.reserve(104, 'CALL', NOW, 'a' * 64)

    def test_journal_outage_stops_before_buy(self):
        class Broken(MemoryJournal):
            def reserve(self, *args, **kwargs):
                raise JournalError('unavailable')
        ws = Socket()
        with self.assertRaises(JournalError):
            execute(ws, {'account_id': 'D1'}, Broken(), lambda: NOW)
        self.assertFalse(any('buy' in r for r in ws.sent))

    def test_run_requires_all_opt_in_guards(self):
        from forex_bot.deriv_trade import main
        base = {'GITHUB_ACTIONS': 'true', 'GITHUB_REF': 'refs/heads/main',
                'DEMO_TRADING_ENABLED': 'true', 'CONFIRM_DEMO_TRADE': 'PLACE_ONE_DEMO_TRADE'}
        for key in base:
            env = dict(base)
            env.pop(key)
            with self.subTest(missing=key), patch.dict(os.environ, env, clear=True), \
                 patch('forex_bot.deriv_trade.open_demo_socket') as connect, \
                 contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(main(), 2)
                connect.assert_not_called()

    def test_second_portfolio_check_blocks_buy(self):
        class ChangedSocket(Socket):
            def __init__(self):
                super().__init__()
                self.portfolios = 0
            def recv(self):
                if 'portfolio' in self.sent[-1]:
                    self.portfolios += 1
                    if self.portfolios == 2:
                        self.open_contracts = True
                return super().recv()
        journal, ws = MemoryJournal(), ChangedSocket()
        with self.assertRaises(TradeError):
            execute(ws, {'account_id': 'D1'}, journal, lambda: NOW)
        self.assertFalse(any('buy' in r for r in ws.sent))
        self.assertEqual(journal.items[0]['state'], 'open')

    def test_duplicate_candle_is_blocked_across_utc_midnight(self):
        journal = MemoryJournal()
        number = journal.reserve(123, 'CALL', 86399, 'a' * 64)
        journal.update(number, {'status': 'settled'}, close=True)
        with self.assertRaises(JournalError):
            journal.reserve(123, 'CALL', 86401, 'a' * 64)

    def test_wrong_balance_account_blocks_buy(self):
        ws = Socket()
        with self.assertRaises(TradeError):
            execute(ws, {'account_id': 'other'}, MemoryJournal(), lambda: NOW)
        self.assertFalse(any('buy' in r for r in ws.sent))

    def test_unsettled_contract_keeps_issue_open(self):
        journal = MemoryJournal()
        execute(Socket(), {'account_id': 'D1'}, journal, lambda: NOW)
        class OpenSocket(Socket):
            def recv(self):
                result = json.loads(super().recv())
                if result.get('msg_type') == 'proposal_open_contract':
                    result['proposal_open_contract']['is_sold'] = 0
                return json.dumps(result)
        self.assertIn('not confirmed settled', reconcile(OpenSocket(), journal, 'D1'))
        self.assertEqual(journal.items[0]['state'], 'open')

    def test_reconcile_wrong_account_never_closes(self):
        journal = MemoryJournal()
        execute(Socket(), {'account_id': 'D1'}, journal, lambda: NOW)
        with self.assertRaises(JournalError):
            reconcile(Socket(), journal, 'other')
        self.assertEqual(journal.items[0]['state'], 'open')

    def test_journal_api_url_rejects_bad_repo(self):
        for repo in ('owner/repo/extra', 'https://evil/x', '../repo', 'owner/repo\n'):
            with self.subTest(repo=repo), self.assertRaises(JournalError):
                GitHubJournal(repo, 'token')


class DemoReportTests(unittest.TestCase):
    def test_report_uses_only_settled_verified_entries(self):
        from forex_bot.deriv_report import summarize
        from decimal import Decimal
        entries = [
            {'state': 'closed', 'body': json.dumps({'version': 1, 'status': 'settled', 'profit_usd': '0.80'})},
            {'state': 'closed', 'body': json.dumps({'version': 1, 'status': 'settled', 'profit_usd': '-1.00'})},
            {'state': 'open', 'body': json.dumps({'version': 1, 'status': 'purchased'})},
            {'state': 'closed', 'body': '{bad json'},
        ]
        self.assertEqual(summarize(entries), (1, 1, 0, Decimal('-0.20'), 2))


if __name__ == "__main__":
    unittest.main()
