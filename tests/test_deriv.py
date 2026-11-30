import json
import unittest
from forex_bot.deriv import DerivError, PUBLIC_URL, SYMBOL, read_tick


class Socket:
    def __init__(self, responses):
        self.responses = iter(responses)
        self.sent = []
    def send(self, data):
        self.sent.append(json.loads(data))
    def recv(self):
        return json.dumps(next(self.responses))


class DerivTests(unittest.TestCase):
    def test_public_tick_only(self):
        ws = Socket([{'req_id': 9}, {'req_id': 1, 'tick': {'symbol': SYMBOL, 'quote': 1.085, 'epoch': 1700000000}}])
        self.assertEqual(read_tick(ws), (1.085, 1700000000))
        self.assertEqual(ws.sent, [{'ticks': 'frxEURUSD', 'req_id': 1}])
        self.assertEqual(PUBLIC_URL, 'wss://api.derivws.com/trading/v1/options/ws/public')

    def test_error_and_invalid_data(self):
        cases = [{'req_id': 1, 'error': {'message': 'not available'}},
                 {'req_id': 1, 'tick': {'symbol': SYMBOL, 'quote': 'NaN', 'epoch': 1700000000}},
                 {'req_id': 1, 'tick': {'symbol': 'other', 'quote': 1, 'epoch': 1}}]
        for case in cases:
            with self.subTest(case=case), self.assertRaises(DerivError):
                read_tick(Socket([case]))


if __name__ == '__main__':
    unittest.main()
