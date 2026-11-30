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


def main() -> int:
    repo, token = os.environ.get('GITHUB_REPOSITORY', ''), os.environ.get('GITHUB_TOKEN', '')
    try:
        entries = GitHubJournal(repo, token).entries()
        wins, losses, flat, total, unresolved = summarize(entries)
    except JournalError:
        print('Could not read the demo journal.', file=sys.stderr)
        return 2
    print(f'Reconciled demo contracts: {wins + losses + flat} | Wins: {wins} | Losses: {losses} | Flat: {flat}')
    print(f'Recorded virtual P&L: {total} USD | Unresolved or unverified entries: {unresolved}')
    print('Demo results are not a guarantee of future results or live-trading performance.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
