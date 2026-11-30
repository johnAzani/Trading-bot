import csv
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path

from forex_bot.simulator import Quote, Settings, load_quotes, simulate


def quotes(prices, spread=0.0002):
    start = datetime(2025, 1, 1, tzinfo=timezone.utc)
    return [Quote(start + timedelta(hours=i), p - spread / 2, p + spread / 2)
            for i, p in enumerate(prices)]


class SimulatorTests(unittest.TestCase):
    def test_crossover_opens_and_closes_at_bid_ask(self):
        result = simulate(quotes([1.0, 0.999, 1.0, 1.001]), Settings(fast=1, slow=2))
        self.assertEqual(len(result.trades), 1)
        trade = result.trades[0]
        self.assertEqual(trade.side, 'long')
        self.assertAlmostEqual(trade.entry, 1.0001)
        self.assertAlmostEqual(trade.exit, 1.0009)
        self.assertEqual(trade.reason, 'end')
        self.assertAlmostEqual(result.ending_balance, result.starting_balance + trade.pnl)

    def test_gap_stop_fills_at_observed_price(self):
        result = simulate(quotes([1.0, 0.999, 1.0, 0.99]), Settings(fast=1, slow=2))
        self.assertEqual(result.trades[0].reason, 'stop')
        self.assertAlmostEqual(result.trades[0].exit, 0.9899)
        self.assertLess(result.trades[0].pnl, -100)

    def test_no_entry_on_last_quote(self):
        result = simulate(quotes([1.0, 0.999, 1.0]), Settings(fast=1, slow=2))
        self.assertEqual(result.trades, [])

    def test_settings_limit_risk_and_leverage(self):
        for kwargs in ({'risk': .03}, {'max_leverage': 2}, {'fast': 20, 'slow': 5}, {'balance': float('nan')}):
            with self.subTest(kwargs=kwargs), self.assertRaises(ValueError):
                Settings(**kwargs)

    def test_csv_validation(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'quotes.csv'
            with path.open('w', newline='') as f:
                writer = csv.writer(f)
                writer.writerow(['timestamp', 'bid', 'ask'])
                writer.writerow(['2025-01-01T00:00:00Z', '1.0', '1.1'])
                writer.writerow(['2025-01-01T00:00:00Z', '1.0', '1.1'])
            with self.assertRaisesRegex(ValueError, 'strictly increasing'):
                load_quotes(path)


if __name__ == '__main__':
    unittest.main()
