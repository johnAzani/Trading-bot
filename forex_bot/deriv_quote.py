"""Read-only demo-account quote inspection. Never sends buy or sell requests."""
from __future__ import annotations

import os
import sys
import time
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation

from .deriv_account import AccountError, demo_accounts
from .deriv_demo import DemoError, STAKE, demo_socket_url, get_demo_socket_url, request, validate_account


class QuoteError(Exception):
    pass


def decimal_value(value: object) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (str, int, float)) or len(str(value)) > 64:
        raise QuoteError('Invalid numeric value.')
    try:
        number = Decimal(str(value))
        if not number.is_finite() or abs(number) > Decimal('1000000'):
            raise ValueError
        return number
    except (InvalidOperation, ValueError):
        raise QuoteError('Invalid numeric value.') from None


def inspect_quotes(ws, account_id: str, clock=time.time) -> list[tuple[str, Decimal, Decimal, int]]:
    """Request fresh price proposals only; the returned IDs are never used."""
    balance = request(ws, {'balance': 1}, 1, 'balance')
    if balance.get('loginid') != account_id or balance.get('currency') != 'USD' or decimal_value(balance.get('balance')) < 100:
        raise QuoteError('Demo account identity or balance could not be verified.')
    quotes = []
    for req_id, direction in ((10, 'CALL'), (11, 'PUT')):
        proposal = request(ws, {'proposal': 1, 'amount': 1, 'basis': 'stake',
                                'contract_type': direction, 'currency': 'USD', 'duration': 5,
                                'duration_unit': 'm', 'underlying_symbol': 'frxEURUSD'}, req_id, 'proposal')
        ask, payout = decimal_value(proposal.get('ask_price')), decimal_value(proposal.get('payout'))
        timestamp = proposal.get('spot_time')
        now = int(clock())
        if (not Decimal(0) < ask <= STAKE or payout <= 0 or type(timestamp) is not int
                or not now - 60 <= timestamp <= now + 5):
            raise QuoteError('The demo quote failed validation.')
        quotes.append((direction, ask, payout, timestamp))
    return quotes


def main() -> int:
    if os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('GITHUB_REF') != 'refs/heads/main':
        print('Run this read-only check manually on main in GitHub Actions.', file=sys.stderr)
        return 2
    app_id = os.environ.get('DERIV_APP_ID', '').strip()
    token = os.environ.get('DERIV_API_TOKEN', '').strip()
    if not app_id or not token:
        print('Required demo credentials are missing.', file=sys.stderr)
        return 2
    try:
        import websocket
    except ImportError:
        print('The demo connection dependency is missing.', file=sys.stderr)
        return 2
    try:
        account = validate_account(demo_accounts(app_id, token))
        url = demo_socket_url(get_demo_socket_url(app_id, token, account['account_id']))
        ws = websocket.create_connection(url, timeout=15, redirect_limit=0)
        try:
            if ws.handshake_response.status != 101:
                raise QuoteError('Demo session was not confirmed.')
            quotes = inspect_quotes(ws, account['account_id'])
        finally:
            ws.close()
    except (AccountError, DemoError, QuoteError, OSError, websocket.WebSocketException):
        # Do not print account identifiers, session URLs, server bodies or tokens.
        print('Demo quote check failed. No orders were sent. Check demo access and product availability.', file=sys.stderr)
        return 2
    print('Demo EUR/USD five-minute options, $1 virtual stake, read-only quote snapshots:')
    for direction, ask, payout, timestamp in quotes:
        when = datetime.fromtimestamp(timestamp, timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC')
        print(f'{direction}: quoted cost {ask} USD; quoted potential payout {payout} USD; market timestamp {when}.')
    print('Quotes can change or expire. Contract terms determine outcomes; a full stake can be lost.')
    print('No buy or sell requests were sent. These quotes are not evidence of profitability.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
