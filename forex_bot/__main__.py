from __future__ import annotations

import argparse
import csv
import sys
from pathlib import Path

from .simulator import Settings, load_quotes, simulate


def main() -> int:
    parser = argparse.ArgumentParser(description='Offline EUR/USD paper-trading simulator. No live orders.')
    parser.add_argument('--csv', required=True, help='CSV containing timestamp,bid,ask quotes')
    parser.add_argument('--balance', type=float, default=10000, help='Starting demo USD balance (default: 10000)')
    parser.add_argument('--fast', type=int, default=5, help='Fast moving-average length (default: 5)')
    parser.add_argument('--slow', type=int, default=20, help='Slow moving-average length (default: 20)')
    parser.add_argument('--risk', type=float, default=0.01, help='Risk fraction per trade, max 0.02 (default: 0.01)')
    parser.add_argument('--stop-pips', type=float, default=20, help='Stop distance in pips (default: 20)')
    parser.add_argument('--max-leverage', type=float, default=1, help='Maximum notional / balance, at most 1 (default: 1)')
    parser.add_argument('--trades-out', help='Optional path for trade ledger CSV; existing files are not overwritten')
    args = parser.parse_args()
    try:
        settings = Settings(args.balance, args.fast, args.slow, args.risk, args.stop_pips, args.max_leverage)
        result = simulate(load_quotes(args.csv), settings)
        if args.trades_out:
            with Path(args.trades_out).open('x', newline='', encoding='utf-8') as file:
                writer = csv.writer(file)
                writer.writerow(['opened', 'closed', 'side', 'units', 'entry', 'exit', 'pnl_usd', 'reason'])
                for trade in result.trades:
                    writer.writerow([trade.opened.isoformat(), trade.closed.isoformat(), trade.side,
                                     trade.units, f'{trade.entry:.5f}', f'{trade.exit:.5f}',
                                     f'{trade.pnl:.2f}', trade.reason])
    except (ValueError, OSError) as exc:
        print(f'Error: {exc}', file=sys.stderr)
        return 2
    print('PAPER SIMULATION — EUR/USD; no orders sent')
    print(f'Starting balance: ${result.starting_balance:,.2f}')
    print(f'Ending balance:   ${result.ending_balance:,.2f}')
    print(f'Net P&L:          ${result.ending_balance - result.starting_balance:,.2f}')
    print(f'Closed trades:    {len(result.trades)}')
    for trade in result.trades:
        print(f'  {trade.opened.isoformat()} → {trade.closed.isoformat()} | '
              f'{trade.side} {trade.units} | ${trade.pnl:+.2f} | {trade.reason}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
