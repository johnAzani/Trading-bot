import contextlib
import io
import json
import os
import unittest
from unittest.mock import patch
from types import SimpleNamespace

from forex_bot.deriv_quote import QuoteError, decimal_value, inspect_quotes, main, proposal_request

NOW = 1700000000


class Socket:
    def __init__(self, *, wrong_account=False, bad_quote=None, rejection=False):
        self.sent = []
        self.wrong_account = wrong_account
        self.bad_quote = bad_quote
        self.rejection = rejection

    def send(self, payload):
        self.sent.append(json.loads(payload))

    def recv(self):
        query = self.sent[-1]
        req = query['req_id']
        if 'balance' in query:
            return json.dumps({'req_id': req, 'msg_type':'balance', 'balance': {
                'loginid':'other' if self.wrong_account else 'D1', 'currency':'USD', 'balance':'1000'}})
        if self.rejection:
            return json.dumps({'req_id':req, 'error':{'message':'SECRET RESPONSE'}})
        return json.dumps({'req_id':req, 'msg_type':'proposal','proposal': {
            'id':'a'*36, 'ask_price':1, 'payout':self.bad_quote if self.bad_quote is not None else 1.85, 'spot_time':NOW}})


class QuoteTests(unittest.TestCase):
    def test_both_quotes_are_read_only_and_use_demo_contract_parameters(self):
        ws = Socket()
        result = inspect_quotes(ws, 'D1', lambda: NOW)
        self.assertEqual([r[0] for r in result], ['CALL', 'PUT'])
        self.assertEqual([next(iter(q)) for q in ws.sent], ['balance','proposal','proposal'])
        self.assertTrue(all('buy' not in q and 'sell' not in q for q in ws.sent))
        for req in ws.sent[1:]:
            self.assertEqual((req['underlying_symbol'], req['duration'], req['amount'], req['currency']), ('frxEURUSD', 15, 1, 'USD'))

    def test_synthetic_quote_has_fixed_read_only_parameters_and_rejects_other_markets(self):
        ws = Socket()
        result = inspect_quotes(ws, 'D1', lambda: NOW, symbol='R_100', duration=5)
        self.assertEqual([r[0] for r in result], ['CALL','PUT'])
        self.assertEqual([next(iter(q)) for q in ws.sent], ['balance','proposal','proposal'])
        for req in ws.sent[1:]:
            self.assertEqual((req['underlying_symbol'],req['duration'],req['amount'],req['currency'],req['basis']),('R_100',5,1,'USD','stake'))
            self.assertNotIn('buy',req); self.assertNotIn('sell',req)
        for symbol,duration in [('R_100',15),('frxEURUSD',5),('1HZ100V',5)]:
            other=Socket()
            with self.assertRaises(QuoteError):
                inspect_quotes(other,'D1',lambda:NOW,symbol=symbol,duration=duration)
            self.assertEqual(other.sent,[])

    def test_synthetic_main_outputs_label_and_no_secrets(self):
        import forex_bot.deriv_quote as module
        env={'GITHUB_ACTIONS':'true','GITHUB_REF':'refs/heads/main','DERIV_APP_ID':'appidsecret','DERIV_API_TOKEN':'tokensecret'}
        account={'account_id':'D1','currency':'USD','balance':1000}
        ws=Socket(); ws.handshake_response=SimpleNamespace(status=101); ws.close=lambda:None
        fake_websocket=SimpleNamespace(create_connection=lambda *a,**k:ws)
        original=module.inspect_quotes
        with patch.dict(os.environ,env,clear=True), patch.dict('sys.modules',{'websocket':fake_websocket}), \
             patch.object(module,'demo_accounts',return_value=[account]), \
             patch.object(module,'validate_account',return_value=account), \
             patch.object(module,'get_demo_socket_url',return_value='safe-url'), \
             patch.object(module,'demo_socket_url',return_value='safe-url'), \
             patch.object(module,'inspect_quotes',side_effect=lambda sock,identity,**kw:original(sock,identity,lambda:NOW,**kw)), \
             contextlib.redirect_stdout(io.StringIO()) as output:
            self.assertEqual(main('vol100'),0)
        text=output.getvalue(); self.assertIn('5-minute Volatility 100 (R_100)',text)
        self.assertIn('not strategy signals',text); self.assertIn('No buy or sell',text)
        self.assertNotIn('tokensecret',text); self.assertNotIn('a'*36,text)

    def test_reject_wrong_account_invalid_quote_and_stale(self):
        for ws, clock in [(Socket(wrong_account=True),lambda:NOW), (Socket(bad_quote='NaN'),lambda:NOW), (Socket(),lambda:NOW+61)]:
            with self.subTest(ws=ws), self.assertRaises(QuoteError):
                inspect_quotes(ws, 'D1', clock)
            self.assertFalse(any('buy' in x or 'sell' in x for x in ws.sent))

    def test_rejection_does_not_leak_response(self):
        with self.assertRaises(QuoteError) as error:
            inspect_quotes(Socket(rejection=True), 'D1', lambda: NOW)
        self.assertEqual(error.exception.code, 'Q7')
        self.assertNotIn('SECRET RESPONSE', str(error.exception))

    def test_quote_response_failure_categories_are_safe(self):
        class ResponseSocket:
            def __init__(self, response):
                self.response = response
                self.sent = []
            def send(self, payload):
                self.sent.append(json.loads(payload))
            def recv(self):
                if isinstance(self.response, Exception):
                    raise self.response
                return self.response
        examples = [
            ({'req_id':10,'error':{'code':'ContractBuyValidationError','subcode':'InvalidMinStake','message':'SECRET'}}, 'min_stake'),
            ({'req_id':10,'error':{'code':'MarketIsClosed','message':'SECRET'}}, 'closed'),
            ({'req_id':10,'error':{'code':'ContractBuyValidationError','details':{'field':'duration'},'message':'SECRET'}}, 'duration'),
            ({'req_id':10,'error':{'code':'ContractBuyValidationError','details':{'field':'SECRET'},'message':'SECRET'}}, 'validation'),
            ({'req_id':10,'error':{'code':'SECRET_TOKEN','message':'SECRET'}}, 'rejected'),
            ({'req_id':10,'msg_type':'proposal','proposal':None}, 'malformed'),
            ({'req_id':11,'msg_type':'proposal','proposal':{}}, 'unmatched'),
        ]
        for response, reason in examples:
            ws = ResponseSocket(json.dumps(response))
            with self.subTest(reason=reason), self.assertRaises(QuoteError) as error:
                proposal_request(ws, {'proposal':1},10,'Q7')
            self.assertEqual(error.exception.reason, reason)
            self.assertNotIn('SECRET',str(error.exception))
            self.assertEqual(ws.sent,[{'proposal':1,'req_id':10}])
        for response, reason in [('not json SECRET','malformed'), (OSError('SECRET_URL'),'network')]:
            with self.subTest(reason=reason), self.assertRaises(QuoteError) as error:
                proposal_request(ResponseSocket(response), {'proposal':1},10,'Q7')
            self.assertEqual(error.exception.reason,reason)
            self.assertNotIn('SECRET',str(error.exception))

    def test_main_only_displays_fixed_reason_not_exception_details(self):
        import forex_bot.deriv_quote as module
        env = {'GITHUB_ACTIONS':'true', 'GITHUB_REF':'refs/heads/main',
               'DERIV_APP_ID':'secret_app', 'DERIV_API_TOKEN':'secret_token'}
        account = {'account_id':'D1','currency':'USD','balance':1000}
        ws = SimpleNamespace(handshake_response=SimpleNamespace(status=101),close=lambda:None)
        fake_websocket = SimpleNamespace(create_connection=lambda *args, **kwargs: ws)
        with patch.dict(os.environ,env,clear=True), patch.dict('sys.modules',{'websocket':fake_websocket}), \
             patch.object(module,'demo_accounts',return_value=[account]), \
             patch.object(module,'validate_account',return_value=account), \
             patch.object(module,'get_demo_socket_url',return_value='safe-url'), \
             patch.object(module,'demo_socket_url',return_value='safe-url'), \
             patch.object(module,'inspect_quotes',side_effect=QuoteError('Q7','min_stake')), \
             contextlib.redirect_stderr(io.StringIO()) as stderr:
            self.assertEqual(main(),2)
            self.assertIn('Q7:',stderr.getvalue())
            self.assertIn('minimum-stake',stderr.getvalue())
            self.assertNotIn('secret_token',stderr.getvalue())

    def test_safe_stage_specific_errors(self):
        for ws, clock, expected in [(Socket(wrong_account=True), lambda: NOW, 'Q6'),
                                    (Socket(bad_quote='NaN'), lambda: NOW, 'Q8'),
                                    (Socket(), lambda: NOW+61, 'Q9')]:
            with self.subTest(expected=expected), self.assertRaises(QuoteError) as error:
                inspect_quotes(ws, 'D1', clock)
            self.assertEqual(error.exception.code, expected)

        class PutFailure(Socket):
            def recv(self):
                if self.sent[-1].get('contract_type') == 'PUT':
                    raise OSError('SECRET session URL')
                return super().recv()
        ws = PutFailure()
        with self.assertRaises(QuoteError) as error:
            inspect_quotes(ws, 'D1', lambda: NOW)
        self.assertEqual(error.exception.code, 'Q10')
        self.assertNotIn('SECRET', str(error.exception))
        self.assertFalse(any('buy' in item or 'sell' in item for item in ws.sent))

    def test_put_validation_has_distinct_codes(self):
        class BadPut(Socket):
            def __init__(self, field, value):
                super().__init__()
                self.field, self.value = field, value
            def recv(self):
                data = json.loads(super().recv())
                if self.sent[-1].get('contract_type') == 'PUT':
                    data['proposal'][self.field] = self.value
                return json.dumps(data)
        for field, value, expected in [('payout',None,'Q11'), ('spot_time',NOW-61,'Q12')]:
            with self.subTest(expected=expected), self.assertRaises(QuoteError) as error:
                inspect_quotes(BadPut(field,value),'D1',lambda: NOW)
            self.assertEqual(error.exception.code,expected)

    def test_main_masks_exception_at_each_connection_stage(self):
        import forex_bot.deriv_quote as module
        env = {'GITHUB_ACTIONS':'true', 'GITHUB_REF':'refs/heads/main',
               'DERIV_APP_ID':'secret_app', 'DERIV_API_TOKEN':'secret_token'}
        account = {'account_id':'D1','currency':'USD','balance':1000}
        ws = Socket()
        ws.handshake_response = SimpleNamespace(status=101)
        ws.close = lambda: None
        fake_websocket = SimpleNamespace(create_connection=lambda *a, **kw: ws)
        cases = [('demo_accounts','Q1'), ('validate_account','Q2'), ('get_demo_socket_url','Q3'),
                 ('demo_socket_url','Q3'), ('inspect_quotes','Q13')]
        for function, code in cases:
            with self.subTest(code=code, function=function), patch.dict(os.environ,env,clear=True), \
                 patch.dict('sys.modules', {'websocket':fake_websocket}), \
                 patch.object(module,'demo_accounts',return_value=[account]), \
                 patch.object(module,'validate_account',return_value=account), \
                 patch.object(module,'get_demo_socket_url',return_value='safe-url'), \
                 patch.object(module,'demo_socket_url',return_value='safe-url'), \
                 patch.object(module,function,side_effect=Exception('secret_token SECRET session URL')), \
                 contextlib.redirect_stderr(io.StringIO()) as stderr:
                self.assertEqual(main(),2)
                self.assertIn(code + ':',stderr.getvalue())
                self.assertNotIn('SECRET',stderr.getvalue())
                self.assertNotIn('secret_token',stderr.getvalue())
                self.assertIn('No orders were sent',stderr.getvalue())

    def test_success_main_is_explicit_about_sample_duration_and_no_orders(self):
        import forex_bot.deriv_quote as module
        env = {'GITHUB_ACTIONS':'true', 'GITHUB_REF':'refs/heads/main',
               'DERIV_APP_ID':'secret_app', 'DERIV_API_TOKEN':'secret_token'}
        account = {'account_id':'D1','currency':'USD','balance':1000}
        ws = Socket()
        ws.handshake_response = SimpleNamespace(status=101)
        ws.close = lambda: None
        fake_websocket = SimpleNamespace(create_connection=lambda *args, **kwargs: ws)
        with patch.dict(os.environ,env,clear=True), patch.dict('sys.modules',{'websocket':fake_websocket}), \
             patch.object(module,'demo_accounts',return_value=[account]), \
             patch.object(module,'validate_account',return_value=account), \
             patch.object(module,'get_demo_socket_url',return_value='safe-url'), \
             patch.object(module,'demo_socket_url',return_value='safe-url'), \
             patch.object(module.time,'time',return_value=NOW), \
             contextlib.redirect_stdout(io.StringIO()) as stdout:
            # inspect_quotes defaults to its bound clock; freeze it by wrapping instead.
            original = module.inspect_quotes
            with patch.object(module,'inspect_quotes',side_effect=lambda sock, identity: original(sock,identity,lambda:NOW)):
                self.assertEqual(main(),0)
            self.assertIn('15-minute',stdout.getvalue())
            self.assertIn('not strategy signals',stdout.getvalue())
            self.assertIn('No buy or sell',stdout.getvalue())
            self.assertNotIn('a'*36,stdout.getvalue())
            self.assertNotIn('secret_token',stdout.getvalue())
            self.assertFalse(any('buy' in item or 'sell' in item for item in ws.sent))

    def test_decimal_checks_and_environment_gate(self):
        for value in (None, True, 'nan', float('inf'), '1000001'):
            with self.subTest(value=value), self.assertRaises(ValueError):
                decimal_value(value)
        with patch.dict(os.environ, {}, clear=True), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(main(), 2)


if __name__ == '__main__':
    unittest.main()
