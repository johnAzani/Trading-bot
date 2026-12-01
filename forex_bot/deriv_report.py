"""Summarize reconciled demo results from the GitHub issue journal."""
import json
import os
import sys
from decimal import Decimal

from .demo_journal import GitHubJournal, JournalError
from .deriv_trade import TradeError, price


def summarize(entries: list[dict]) -> tuple[int, int, int, Decimal, int]:
    wins = losses = flat = unresolved = 0
    total = Decimal(0)
    for entry in entries:
        try:
            body = json.loads(entry.get('body') or '')
            if entry.get('state') != 'closed' or not isinstance(body, dict) or body.get('version') != 1 or body.get('status') != 'settled':
                unresolved += 1
                continue
            profit = price(body.get('profit_usd'))
        except (ValueError, TypeError, TradeError):
            unresolved += 1
            continue
        total += profit
        wins += profit > 0
        losses += profit < 0
        flat += profit == 0
    return wins, losses, flat, total, unresolved


def by_market(entries: list[dict]) -> dict[str, tuple[int, int, int, Decimal, int]]:
    """Keep synthetic and forex results separate; old v1 entries predate synthetic."""
    groups = {'frxEURUSD': [], 'R_100': [], 'unknown': []}
    for entry in entries:
        try:
            body = json.loads(entry.get('body') or '')
            if not isinstance(body, dict) or body.get('version') != 1:
                market = 'unknown'
            else:
                market = body.get('symbol', 'frxEURUSD')
                if market not in ('frxEURUSD', 'R_100'):
                    market = 'unknown'
        except (ValueError, TypeError):
            market = 'unknown'
        groups[market].append(entry)
    return {market: summarize(group) for market, group in groups.items()}


def main() -> int:
    repo, token = os.environ.get('GITHUB_REPOSITORY', ''), os.environ.get('GITHUB_TOKEN', '')
    try:
        entries = GitHubJournal(repo, token).entries()
        groups = by_market(entries)
    except JournalError:
        print('Could not read the demo journal.', file=sys.stderr)
        return 2
    for symbol, label in (('frxEURUSD', 'EUR/USD (including legacy entries)'),
                          ('R_100', 'Volatility 100'), ('unknown', 'Unknown market')):
        wins, losses, flat, total, unresolved = groups[symbol]
        print(f'{label}: {wins + losses + flat} reconciled | {wins} wins | {losses} losses | {flat} flat | virtual P&L {total} USD | {unresolved} unresolved or unverified')
    print('Demo results are not a guarantee of future results or live-trading performance.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
