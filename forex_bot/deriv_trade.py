"""Manually dispatched, strictly demo-only single-order experiment.

A durable journal reservation precedes the one and only buy request. If anything
is uncertain, the reservation stays open and no later run can place a trade.
"""
from __future__ import annotations

import hashlib
import os
import re
import sys
import time
from decimal import Decimal, InvalidOperation

from .demo_journal import GitHubJournal, JournalError
from .deriv_account import AccountError, demo_accounts
from .deriv_demo import DemoError, STAKE, demo_socket_url, get_demo_socket_url, request, validate_account
from .deriv_signal import PERIOD, SignalError, compute_signal, request_candles


class TradeError(Exception):
    pass


def price(value) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (str, int, float)) or len(str(value)) > 64:
        raise TradeError('Invalid price.')
    try:
        result = Decimal(str(value))
        if not result.is_finite():
            raise ValueError
        return result
    except (InvalidOperation, ValueError):
        raise TradeError('Invalid price.') from None


def assert_empty_portfolio(ws, req_id: int) -> None:
    portfolio = request(ws, {'portfolio': 1}, req_id, 'portfolio')
    contracts = portfolio.get('contracts')
    if not isinstance(contracts, list) or contracts:
        raise TradeError('Demo portfolio is not confirmed empty.')


def assert_balance(ws, expected_account: str) -> None:
    balance = request(ws, {'balance': 1}, 4, 'balance')
    if balance.get('loginid') != expected_account or balance.get('currency') != 'USD' or price(balance.get('balance')) < 100:
        raise TradeError('Demo account identity, currency or balance could not be confirmed.')


def execute(ws, account: dict, journal: GitHubJournal, clock=time.time) -> str:
    """Run once; never loop or retry a buy, even after network errors."""
    assert_empty_portfolio(ws, 2)
    assert_balance(ws, account['account_id'])
    candles = request_candles(ws)
    now = int(clock())
    signal = compute_signal(candles, now)
    if signal == 'No crossover':
        return 'No crossover. No demo order sent.'
    direction = {'UP crossover': 'CALL', 'DOWN crossover': 'PUT'}[signal]
    completed = [item['epoch'] for item in candles if item['epoch'] + PERIOD <= now]
    candle_epoch = completed[-1]
    proposal = request(ws, {'proposal': 1, 'amount': 1, 'basis': 'stake',
                            'contract_type': direction, 'currency': 'USD', 'duration': 5,
                            'duration_unit': 'm', 'underlying_symbol': 'frxEURUSD'}, 3, 'proposal')
    proposal_id = proposal.get('id')
    spot_time = proposal.get('spot_time')
    quoted = price(proposal.get('ask_price'))
    payout = price(proposal.get('payout'))
    now = int(clock())
    if (not isinstance(proposal_id, str) or not re.fullmatch(r'[\w-]{32,128}', proposal_id, flags=re.ASCII)
            or not Decimal(0) < quoted <= STAKE or payout <= 0 or type(spot_time) is not int
            or not now - 30 <= spot_time <= now + 5):
        raise TradeError('Demo contract proposal failed price or freshness checks.')
    # Reservation is recorded before any possible purchase, and stays open on
    # any uncertainty. Concurrency is serialized in the workflow.
    account_hash = hashlib.sha256(account['account_id'].encode('utf-8')).hexdigest()
    issue = journal.reserve(candle_epoch, direction, now, account_hash)
    assert_empty_portfolio(ws, 5)
    assert_balance(ws, account['account_id'])
    # Journal latency and market movement must not turn this into a stale trade.
    now = int(clock())
    if not now - 30 <= spot_time <= now + 5 or now - (candle_epoch + PERIOD) > 600:
        raise TradeError('Proposal expired after journal reservation; no order was sent. Reconcile the open journal entry.')
    # After this send, ANY error leaves the reservation open and blocks trading.
    receipt = request(ws, {'buy': proposal_id, 'price': 1}, 6, 'buy')
    contract_id = receipt.get('contract_id')
    buy_price = price(receipt.get('buy_price'))
    if type(contract_id) is not int or contract_id <= 0 or not Decimal(0) < buy_price <= STAKE:
        raise TradeError('Demo order outcome is uncertain. Reconcile the open journal entry.')
    journal.update(issue, {'version': 1, 'status': 'purchased', 'contract_id': contract_id,
                           'candle': candle_epoch, 'direction': direction,
                           'stake_usd': str(buy_price), 'account_hash': account_hash})
    return 'One demo contract was purchased. The journal remains open until reconciled.'


def open_demo_socket(app_id: str, token: str, *, reconcile_only: bool = False):
    import websocket
    accounts = demo_accounts(app_id, token)
    if reconcile_only:
        if len(accounts) != 1 or accounts[0]['currency'] != 'USD':
            raise TradeError('Exactly one active USD demo account is required.')
        account = accounts[0]
    else:
        account = validate_account(accounts)
    url = demo_socket_url(get_demo_socket_url(app_id, token, account['account_id']))
    ws = websocket.create_connection(url, timeout=15, redirect_limit=0)
    if ws.handshake_response.status != 101:
        ws.close()
        raise TradeError('The demo connection could not be confirmed.')
    return account, ws


def main() -> int:
    if (os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('GITHUB_REF') != 'refs/heads/main'
            or os.environ.get('DEMO_TRADING_ENABLED') != 'true'
            or os.environ.get('CONFIRM_DEMO_TRADE') != 'PLACE_ONE_DEMO_TRADE'):
        print('Demo trading is disabled or not explicitly confirmed. No order was sent.')
        return 2
    app_id, token = os.environ.get('DERIV_APP_ID', '').strip(), os.environ.get('DERIV_API_TOKEN', '').strip()
    github_token, repository = os.environ.get('GITHUB_TOKEN', ''), os.environ.get('GITHUB_REPOSITORY', '')
    if not all((app_id, token, github_token, repository)):
        print('Required demo or journal credentials are missing.', file=sys.stderr)
        return 2
    try:
        import websocket
    except ImportError:
        print('The demo connection dependency is missing.', file=sys.stderr)
        return 2
    try:
        journal = GitHubJournal(repository, github_token)
        account, ws = open_demo_socket(app_id, token)
        try:
            print(execute(ws, account, journal))
        finally:
            ws.close()
    except (AccountError, DemoError, JournalError, SignalError, TradeError, OSError, websocket.WebSocketException):
        # Never echo server errors, account IDs, or session URLs. An open issue is
        # the source of truth: do not retry an uncertain order.
        print('Demo run stopped or failed. Check the demo trade journal before another run; no automatic retry.', file=sys.stderr)
        return 2
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
