import json
import unittest
from forex_bot.deriv_signal import PERIOD, SignalError, compute_signal, request_candles

NOW = 300 * 100


def candles(prices):
    start = NOW - len(prices) * PERIOD
    return [{'epoch': start + i * PERIOD, 'close': price} for i, price in enumerate(prices)]


class FakeSocket:
    def __init__(self, response):
        self.response = response
        self.sent = []
    def send(self, value):
        self.sent.append(json.loads(value))
    def recv(self):
        return json.dumps(self.response)


class SignalTests(unittest.TestCase):
    def test_up_and_down_crossovers(self):
        self.assertEqual(compute_signal(candles([2] * 20 + [3]), NOW), 'UP crossover')
        self.assertEqual(compute_signal(candles([2] * 20 + [1]), NOW), 'DOWN crossover')
        self.assertEqual(compute_signal(candles([2] * 21), NOW), 'No crossover')

    def test_does_not_use_open_candle(self):
        rows = candles([2] * 21) + [{'epoch': NOW, 'close': 5}]
        self.assertEqual(compute_signal(rows, NOW + 30), 'No crossover')

    def test_reject_stale_or_gapped_or_invalid_data(self):
        rows = candles([2] * 21)
        with self.assertRaisesRegex(SignalError, 'stale'):
            compute_signal(rows, NOW + 601)
        rows = candles([2] * 21)
        rows[-2]['epoch'] -= PERIOD
        with self.assertRaises(SignalError):
            compute_signal(rows, NOW)
        for invalid in (True, None, 'NaN', -1, float('inf')):
            rows = candles([2] * 21)
            rows[-1]['close'] = invalid
            with self.subTest(invalid=invalid), self.assertRaises(SignalError):
                compute_signal(rows, NOW)

    def test_insufficient_data(self):
        with self.assertRaisesRegex(SignalError, 'Not enough'):
            compute_signal(candles([2] * 20), NOW)

    def test_request_is_public_data_only(self):
        ws = FakeSocket({'req_id': 1, 'msg_type': 'candles', 'candles': []})
        self.assertEqual(request_candles(ws), [])
        self.assertEqual(ws.sent, [{'ticks_history': 'frxEURUSD', 'end': 'latest', 'count': 30,
                                    'style': 'candles', 'granularity': 300, 'req_id': 1}])


if __name__ == '__main__':
    unittest.main()
