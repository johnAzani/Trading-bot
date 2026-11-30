import io
import json
import unittest
from unittest.mock import patch

from forex_bot.deriv_demo import DemoError, check_readiness, demo_socket_url, get_demo_socket_url, validate_account
from forex_bot.deriv_signal import PERIOD

NOW = 30000


def candles(prices):
    start = NOW - len(prices) * PERIOD
    return [{'epoch': start + i * PERIOD, 'close': price} for i, price in enumerate(prices)]


class Socket:
    def __init__(self, *, positions=None, prices=None, proposal=None):
        self.sent = []
        self.positions = [] if positions is None else positions
        self.prices = [2] * 21 if prices is None else prices
        self.proposal = {'ask_price': '1.00', 'payout': '1.9', 'spot_time': NOW} if proposal is None else proposal
    def send(self, raw):
        self.sent.append(json.loads(raw))
    def recv(self):
        request = self.sent[-1]
        if 'portfolio' in request:
            result = {'portfolio': {'contracts': self.positions}, 'msg_type': 'portfolio'}
        elif 'ticks_history' in request:
            result = {'candles': candles(self.prices), 'msg_type': 'candles'}
        elif 'proposal' in request:
            result = {'proposal': self.proposal, 'msg_type': 'proposal'}
        else:
            raise AssertionError('Unexpected, potentially trading operation')
        result['req_id'] = request['req_id']
        return json.dumps(result)


class DemoTests(unittest.TestCase):
    def test_only_demo_websocket_url_allowed(self):
        good = 'wss://api.derivws.com/trading/v1/options/ws/demo?otp=opaque'
        self.assertEqual(demo_socket_url(good), good)
        for url in ['wss://api.derivws.com/trading/v1/options/ws/real?otp=x',
                    'wss://evil.example/trading/v1/options/ws/demo?otp=x',
                    'ws://api.derivws.com/trading/v1/options/ws/demo?otp=x',
                    'wss://api.derivws.com/trading/v1/options/ws/demo?otp=x&otp=y',
                    'wss://api.derivws.com/trading/v1/options/ws/demo?otp=x#f']:
            with self.subTest(url=url), self.assertRaises(DemoError):
                demo_socket_url(url)

    def test_empty_or_multiple_demo_accounts_rejected(self):
        for accounts in ([], [{'currency': 'USD', 'balance': 100}] * 2,
                         [{'currency': 'EUR', 'balance': 100}], [{'currency': 'USD', 'balance': 99}]):
            with self.subTest(accounts=accounts), self.assertRaises(DemoError):
                validate_account(accounts)

    def test_no_trade_without_crossover(self):
        ws = Socket()
        self.assertIn('No crossover', check_readiness(ws, lambda: NOW))
        self.assertEqual([list(x.keys())[0] for x in ws.sent], ['portfolio', 'ticks_history'])

    def test_open_contract_blocks_further_requests(self):
        ws = Socket(positions=[{'contract_id': 12}])
        self.assertIn('already open', check_readiness(ws, lambda: NOW))
        self.assertEqual(len(ws.sent), 1)

    def test_crossover_only_requests_a_proposal(self):
        ws = Socket(prices=[2] * 20 + [3])
        self.assertIn('No contract purchased', check_readiness(ws, lambda: NOW))
        self.assertEqual([list(x.keys())[0] for x in ws.sent], ['portfolio', 'ticks_history', 'proposal'])
        self.assertEqual(ws.sent[-1]['contract_type'], 'CALL')
        self.assertEqual(ws.sent[-1]['amount'], 1)
        self.assertEqual(ws.sent[-1]['duration'], 5)

    def test_bad_proposals_rejected_without_buy(self):
        for proposal in ({'ask_price': '2', 'payout': 3, 'spot_time': NOW},
                         {'ask_price': '1', 'payout': 2, 'spot_time': NOW-61},
                         {'ask_price': 'NaN', 'payout': 2, 'spot_time': NOW}):
            ws = Socket(prices=[2]*20 + [3], proposal=proposal)
            with self.subTest(proposal=proposal), self.assertRaises(DemoError):
                check_readiness(ws, lambda: NOW)
            self.assertFalse(any('buy' in msg or 'sell' in msg for msg in ws.sent))

    def test_otp_request_no_redirect_and_no_secrets_in_errors(self):
        class Broken:
            def open(self, request, timeout):
                self.request = request
                raise OSError('sensitive-value')
        opener = Broken()
        with self.assertRaises(DemoError) as error:
            get_demo_socket_url('app', 'sensitive-value', 'D1', opener)
        self.assertNotIn('sensitive-value', str(error.exception))
        self.assertEqual(opener.request.get_method(), 'POST')
        self.assertTrue(opener.request.full_url.endswith('/D1/otp'))


if __name__ == '__main__':
    unittest.main()
