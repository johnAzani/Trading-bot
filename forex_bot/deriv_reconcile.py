"""Manually reconcile one known demo contract; never submits a buy or sell."""
from __future__ import annotations

import hashlib
import json
import os
import sys
import time

from .demo_journal import GitHubJournal, JournalError
from .deriv_account import AccountError
from .deriv_demo import DemoError, request
from .deriv_trade import TradeError, open_demo_socket, price


def reconcile(ws, journal: GitHubJournal, account_id: str, clock=time.time) -> str:
    entries = [item for item in journal.entries() if item['state'] == 'open']
    if not entries:
        return 'No open demo journal entry to reconcile.'
    if len(entries) != 1:
        raise JournalError('Multiple open journal entries require manual review.')
    issue = entries[0]
    try:
        body = json.loads(issue.get('body') or '')
    except (ValueError, TypeError):
        raise JournalError('Journal entry requires manual review.') from None
    if (not isinstance(body, dict) or body.get('version') != 1 or body.get('status') != 'purchased'
            or type(body.get('contract_id')) is not int or body['contract_id'] <= 0):
        raise JournalError('Order outcome is unknown. Review Deriv demo history manually before closing the journal.')
    if body.get('account_hash') != hashlib.sha256(account_id.encode('utf-8')).hexdigest():
        raise JournalError('Journal belongs to a different demo account. Manual review is required.')
    contract = request(ws, {'proposal_open_contract': 1, 'contract_id': body['contract_id']}, 7, 'proposal_open_contract')
    if contract.get('contract_id') != body['contract_id'] or contract.get('currency') != 'USD':
        raise JournalError('Contract identity could not be verified.')
    symbol = body.get('symbol')
    if symbol is not None:
        if symbol not in ('frxEURUSD', 'R_100') or contract.get('underlying_symbol') != symbol:
            raise JournalError('Contract market could not be verified; journal remains open.')
        if contract.get('contract_type') != body.get('direction'):
            raise JournalError('Contract direction could not be verified; journal remains open.')
    sold = contract.get('is_sold')
    if sold is not True and not (type(sold) is int and sold == 1):
        return 'Demo contract is not confirmed settled. Journal remains open.'
    profit = price(contract.get('profit'))
    # Prices, outcome and contract IDs are demo-only but are visible in the issue.
    body.update({'status': 'settled', 'profit_usd': str(profit), 'reconciled_at_utc': int(clock())})
    journal.update(issue['number'], body, close=True)
    return 'Demo contract settled. Its result was recorded in the repository issue journal.'


def main() -> int:
    if os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('GITHUB_REF') != 'refs/heads/main':
        print('Run reconciliation manually on main.', file=sys.stderr)
        return 2
    app_id, token = os.environ.get('DERIV_APP_ID', '').strip(), os.environ.get('DERIV_API_TOKEN', '').strip()
    github_token, repo = os.environ.get('GITHUB_TOKEN', ''), os.environ.get('GITHUB_REPOSITORY', '')
    if not all((app_id, token, github_token, repo)):
        print('Required demo or journal credentials are missing.', file=sys.stderr)
        return 2
    try:
        import websocket
    except ImportError:
        print('The demo connection dependency is missing.', file=sys.stderr)
        return 2
    try:
        journal = GitHubJournal(repo, github_token)
        account, ws = open_demo_socket(app_id, token, reconcile_only=True)
        try:
            print(reconcile(ws, journal, account['account_id']))
        finally:
            ws.close()
    except (AccountError, DemoError, JournalError, TradeError, OSError, websocket.WebSocketException):
        print('Reconciliation failed or needs manual review. The journal remains locked; do not blindly retry an order.', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
