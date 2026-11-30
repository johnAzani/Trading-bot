import contextlib
import io
import json
import os
import unittest
from unittest.mock import patch

from forex_bot.deriv_demo import DemoError
from forex_bot.deriv_quote import QuoteError, decimal_value, inspect_quotes, main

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
            self.assertEqual((req['underlying_symbol'], req['duration'], req['amount'], req['currency']), ('frxEURUSD', 5, 1, 'USD'))

    def test_reject_wrong_account_invalid_quote_and_stale(self):
        for ws, clock in [(Socket(wrong_account=True),lambda:NOW), (Socket(bad_quote='NaN'),lambda:NOW), (Socket(),lambda:NOW+61)]:
            with self.subTest(ws=ws), self.assertRaises(QuoteError):
                inspect_quotes(ws, 'D1', clock)
            self.assertFalse(any('buy' in x or 'sell' in x for x in ws.sent))

    def test_rejection_does_not_leak_response(self):
        with self.assertRaises(DemoError) as error:
            inspect_quotes(Socket(rejection=True), 'D1', lambda: NOW)
        self.assertNotIn('SECRET RESPONSE', str(error.exception))

    def test_decimal_checks_and_environment_gate(self):
        for value in (None, True, 'nan', float('inf'), '1000001'):
            with self.subTest(value=value), self.assertRaises(QuoteError):
                decimal_value(value)
        with patch.dict(os.environ, {}, clear=True), contextlib.redirect_stderr(io.StringIO()):
            self.assertEqual(main(), 2)


if __name__ == '__main__':
    unittest.main()
