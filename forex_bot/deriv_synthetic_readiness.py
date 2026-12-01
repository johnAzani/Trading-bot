"""Manual Volatility 100 demo readiness: no buy or sell requests."""
from __future__ import annotations

import os
import sys
import time

from .demo_journal import GitHubJournal, JournalError
from .deriv_account import AccountError
from .deriv_demo import DemoError
from .deriv_signal import PERIOD, SignalError, compute_signal, request_candles
from .deriv_trade import TradeError, assert_balance, assert_empty_portfolio, open_demo_socket


def check(ws, account_id: str, journal: GitHubJournal, clock=time.time) -> str:
    """Verify conditions without writing to the journal or requesting a buy."""
    entries = journal.entries()
    if any(item['state'] == 'open' for item in entries):
        return 'Blocked: an open demo journal entry needs review or reconciliation. No orders sent.'
    assert_empty_portfolio(ws, 2)
    assert_balance(ws, account_id)
    candles = request_candles(ws, symbol='R_100')
    now = int(clock())
    signal = compute_signal(candles, now, symbol='R_100')
    completed = [c['epoch'] for c in candles if c['epoch'] + PERIOD <= now]
    if completed[-1] + PERIOD != (now // PERIOD) * PERIOD:
        raise SignalError('Latest synthetic candle is not current.')
    return f'Volatility 100 latest completed-candle signal: {signal}. No orders sent.'


def main() -> int:
    if os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('GITHUB_REF') != 'refs/heads/main':
        print('Run the read-only check manually on main.', file=sys.stderr)
        return 2
    app_id, token = os.environ.get('DERIV_APP_ID', '').strip(), os.environ.get('DERIV_API_TOKEN', '').strip()
    github_token, repo = os.environ.get('GITHUB_TOKEN', ''), os.environ.get('GITHUB_REPOSITORY', '')
    if not all((app_id, token, github_token, repo)):
        print('Required demo or journal credentials are missing. No orders sent.', file=sys.stderr)
        return 2
    try:
        import websocket
    except ImportError:
        print('The demo connection dependency is missing. No orders sent.', file=sys.stderr)
        return 2
    try:
        journal = GitHubJournal(repo, github_token)
        account, ws = open_demo_socket(app_id, token)
        try:
            print(check(ws, account['account_id'], journal))
        finally:
            ws.close()
    except (AccountError, DemoError, JournalError, SignalError, TradeError, OSError, websocket.WebSocketException):
        print('Readiness check failed or was blocked. Review the demo journal and account; no orders sent.', file=sys.stderr)
        return 2
    print('Read-only check: no journal writes, proposal purchases, buy or sell requests. Conditions may change before a trade.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
