import contextlib
import io
import json
import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from forex_bot.deriv_multiplier_check import CheckError, inspect, main

NOW=1700000000

class Socket:
    def __init__(self):
        self.sent=[]; self.balance='1000'; self.account='D1'; self.range=[40,100]
        self.stop=-.5; self.timestamp=NOW; self.ask=1; self.bad_direction=None; self.secret='broker-secret'
        self.handshake_response=SimpleNamespace(status=101); self.closed=False
    def send(self,msg): self.sent.append(json.loads(msg))
    def close(self): self.closed=True
    def recv(self):
        r=self.sent[-1]; req=r['req_id']
        if 'balance' in r: return json.dumps({'req_id':req,'msg_type':'balance','balance':{'loginid':self.account,'currency':'USD','balance':self.balance}})
        if 'contracts_for' in r:
            return json.dumps({'req_id':req,'msg_type':'contracts_for','contracts_for':{'available':[
                {'contract_type':d,'underlying_symbol':'R_100','multiplier_range':self.range} for d in ('MULTUP','MULTDOWN')]}})
        if r.get('contract_type')==self.bad_direction:
            return json.dumps({'req_id':req,'msg_type':'proposal','error':{'code':'ContractBuyValidationError','message':self.secret}})
        proposal={'id':self.secret,'ask_price':self.ask,'spot_time':self.timestamp}
        if 'limit_order' in r: proposal['limit_order']={'stop_loss':{'order_amount':self.stop}}
        return json.dumps({'req_id':req,'msg_type':'proposal','proposal':proposal})

class CheckTests(unittest.TestCase):
    def test_requests_are_fixed_read_only_demo_samples(self):
        ws=Socket(); out=inspect(ws,'D1',lambda:NOW)
        self.assertEqual([next(iter(x)) for x in ws.sent],['balance','contracts_for','proposal','proposal','proposal','proposal'])
        self.assertEqual([r['direction'] for r in out],['MULTUP','MULTDOWN'])
        for entry in out:
            self.assertTrue(entry['advertised']); self.assertEqual(entry['base'],'valid sample')
            self.assertEqual(entry['stop'],'valid sample'); self.assertTrue(entry['stop_echoed'])
        for req in ws.sent[2:]:
            self.assertEqual((req['underlying_symbol'],req['amount'],req['basis'],req['currency'],req['multiplier']),('R_100',1,'stake','USD',40))
            self.assertNotIn('duration',req)
            self.assertTrue(set(req).isdisjoint({'buy','sell','cancel','contract_update','subscribe'}))
            if 'limit_order' in req: self.assertEqual(req['limit_order'],{'stop_loss':0.5})
    def test_does_not_assume_missing_or_different_multiplier(self):
        for value in ([],None,[10,100],['nan',True]):
            ws=Socket();ws.range=value
            result=inspect(ws,'D1',lambda:NOW)
            self.assertTrue(all(not x['advertised'] for x in result))
            self.assertEqual(len(ws.sent),2)
    def test_wrong_account_low_balance_and_invalid_quote(self):
        for prop,value in [('account','other'),('balance','99'),('balance','NaN')]:
            ws=Socket();setattr(ws,prop,value)
            with self.assertRaises(CheckError): inspect(ws,'D1',lambda:NOW)
            self.assertEqual(len(ws.sent),1)
        for prop,value in [('timestamp',NOW-61),('timestamp',True),('ask','NaN'),('ask',1.01)]:
            ws=Socket();setattr(ws,prop,value)
            result=inspect(ws,'D1',lambda:NOW)
            self.assertTrue(all(r['base']=='invalid or stale response' and r['stop']=='invalid or stale response' for r in result))
    def test_malformed_contract_list_fails_before_quotes(self):
        class Malformed(Socket):
            def recv(self):
                if 'contracts_for' in self.sent[-1]:
                    return json.dumps({'req_id':2,'msg_type':'contracts_for','contracts_for':{'available':'not a list'}})
                return super().recv()
        ws=Malformed()
        with self.assertRaises(CheckError): inspect(ws,'D1',lambda:NOW)
        self.assertEqual(len(ws.sent),2)

    def test_wrong_symbol_contracts_are_not_used(self):
        class WrongSymbol(Socket):
            def recv(self):
                data=json.loads(super().recv())
                if data.get('msg_type')=='contracts_for':
                    for item in data['contracts_for']['available']: item['underlying_symbol']='frxEURUSD'
                return json.dumps(data)
        ws=WrongSymbol();r=inspect(ws,'D1',lambda:NOW)
        self.assertTrue(all(not x['advertised'] for x in r)); self.assertEqual(len(ws.sent),2)

    def test_stop_amount_missing_or_wrong_is_unconfirmed(self):
        for val in (None,.5,-.4,'NaN'):
            ws=Socket();ws.stop=val
            result=inspect(ws,'D1',lambda:NOW)
            self.assertTrue(all(r['stop']=='valid sample' and not r['stop_echoed'] for r in result))
    def test_one_rejected_direction_does_not_invent_success(self):
        ws=Socket();ws.bad_direction='MULTDOWN'
        result=inspect(ws,'D1',lambda:NOW)
        self.assertEqual(result[0]['base'],'valid sample')
        self.assertEqual(result[1]['base'],'not available or rejected')
        self.assertEqual(result[1]['base_reason'],'validation')
        self.assertNotIn(ws.secret,str(result))
    def test_environment_guard_and_sanitized_main(self):
        with patch.dict(os.environ,{},clear=True),patch('forex_bot.deriv_multiplier_check.demo_accounts') as accounts,contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(main(),2);accounts.assert_not_called()
        import forex_bot.deriv_multiplier_check as m
        env={'GITHUB_ACTIONS':'true','GITHUB_REF':'refs/heads/main','DERIV_APP_ID':'APPSECRET','DERIV_API_TOKEN':'TOKENSECRET'}
        ws=Socket(); fake=SimpleNamespace(create_connection=lambda *a,**k:ws)
        account={'account_id':'D1','balance':1000,'currency':'USD'}
        with patch.dict(os.environ,env,clear=True),patch.dict('sys.modules',{'websocket':fake}), \
             patch.object(m,'demo_accounts',return_value=[account]),patch.object(m,'get_demo_socket_url',return_value='safe'), \
             patch.object(m,'demo_socket_url',return_value='safe'),patch.object(m,'inspect',side_effect=lambda s,a:inspect(s,a,lambda:NOW)), \
             contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(main(),0)
        self.assertTrue(ws.closed)
        self.assertIn('No buy, sell',out.getvalue());self.assertIn('response shows -$0.50',out.getvalue())
        for secret in ('TOKENSECRET','APPSECRET',ws.secret,'D1'): self.assertNotIn(secret,out.getvalue())
    def test_errors_never_echo_connection_details(self):
        import forex_bot.deriv_multiplier_check as m
        env={'GITHUB_ACTIONS':'true','GITHUB_REF':'refs/heads/main','DERIV_APP_ID':'APPSECRET','DERIV_API_TOKEN':'TOKENSECRET'}
        fake=SimpleNamespace(create_connection=lambda *a,**k:None)
        with patch.dict(os.environ,env,clear=True),patch.dict('sys.modules',{'websocket':fake}), \
             patch.object(m,'demo_accounts',side_effect=Exception('TOKENSECRET')),contextlib.redirect_stderr(io.StringIO()) as out:
            self.assertEqual(main(),2)
        self.assertNotIn('TOKENSECRET',out.getvalue());self.assertIn('No orders sent',out.getvalue())
