"""Demo-account strategy readiness check. This module cannot buy or sell contracts."""
from __future__ import annotations

import json
import math
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from decimal import Decimal, InvalidOperation

from .deriv_account import AccountError, NoRedirect, demo_accounts
from .deriv_signal import SignalError, compute_signal, request_candles

API_BASE = 'https://api.derivws.com/trading/v1/options/accounts/'
DEMO_PATH = '/trading/v1/options/ws/demo'
STAKE = Decimal('1.00')


class DemoError(Exception):
    pass


def demo_socket_url(url: object) -> str:
    """Accept only Deriv's documented demo WebSocket OTP URL, never a live host."""
    if not isinstance(url, str):
        raise DemoError('Deriv did not provide a valid demo connection.')
    try:
        parsed = urllib.parse.urlsplit(url)
        query = urllib.parse.parse_qs(parsed.query, strict_parsing=True)
        valid = (parsed.scheme == 'wss' and parsed.hostname == 'api.derivws.com'
                 and parsed.port in (None, 443) and not parsed.username and not parsed.password
                 and parsed.path == DEMO_PATH and not parsed.fragment and set(query) == {'otp'}
                 and len(query['otp']) == 1 and bool(query['otp'][0]))
    except ValueError:
        valid = False
    if not valid:
        raise DemoError('Deriv did not provide a valid demo connection.')
    return url


def get_demo_socket_url(app_id: str, token: str, account_id: str, opener=None) -> str:
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', account_id):
        raise DemoError('Invalid demo account identifier.')
    req = urllib.request.Request(API_BASE + account_id + '/otp', method='POST', headers={
        'Authorization': 'Bearer ' + token, 'Deriv-App-ID': app_id, 'Accept': 'application/json'
    })
    try:
        with (opener or urllib.request.build_opener(NoRedirect())).open(req, timeout=15) as response:
            payload = json.loads(response.read(1_000_001))
    except (OSError, ValueError, UnicodeError):
        raise DemoError('Could not create a demo session. Check API access and permissions.') from None
    if not isinstance(payload, dict) or not isinstance(payload.get('data'), dict):
        raise DemoError('Deriv returned an invalid session response.')
    return demo_socket_url(payload['data'].get('url'))


def request(ws, payload: dict, request_id: int, kind: str) -> dict:
    ws.send(json.dumps({**payload, 'req_id': request_id}))
    for _ in range(100):
        try:
            response = json.loads(ws.recv())
        except (ValueError, TypeError):
            raise DemoError('Deriv returned invalid data.') from None
        if not isinstance(response, dict) or response.get('req_id') != request_id:
            continue
        if response.get('error'):
            raise DemoError(f'Deriv rejected the {kind} request.')
        if response.get('msg_type') != kind or not isinstance(response.get(kind), dict):
            raise DemoError(f'Deriv returned an unexpected {kind} response.')
        return response[kind]
    raise DemoError('No matching demo response received.')


def validate_account(accounts: list[dict]) -> dict:
    # demo_accounts() has already filtered by the server-provided demo/active fields.
    if len(accounts) != 1:
        raise DemoError('Exactly one active demo Options account is required.')
    account = accounts[0]
    balance = account['balance']
    if account['currency'] != 'USD' or isinstance(balance, bool) or not math.isfinite(balance) or balance < 100:
        raise DemoError('Preview requires a USD demo account with at least 100 virtual dollars.')
    return account


def check_readiness(ws, clock=time.time) -> str:
    portfolio = request(ws, {'portfolio': 1}, 2, 'portfolio')
    contracts = portfolio.get('contracts')
    if not isinstance(contracts, list):
        raise DemoError('Could not confirm the demo portfolio.')
    if contracts:
        return 'Skipped: a demo contract is already open. No orders sent.'
    try:
        signal = compute_signal(request_candles(ws), int(clock()))
    except SignalError:
        return 'Skipped: market data is unavailable, incomplete, or stale. No orders sent.'
    if signal == 'No crossover':
        return 'No crossover: no proposal requested and no orders sent.'
    contract_type = {'UP crossover': 'CALL', 'DOWN crossover': 'PUT'}[signal]
    # Binary-style five-minute contract: loss of the full virtual stake is possible.
    proposal = request(ws, {'proposal': 1, 'amount': 1, 'basis': 'stake',
                            'contract_type': contract_type, 'currency': 'USD',
                            'duration': 5, 'duration_unit': 'm', 'underlying_symbol': 'frxEURUSD'}, 3, 'proposal')
    try:
        ask = Decimal(str(proposal['ask_price']))
        payout = Decimal(str(proposal['payout']))
        spot_time = proposal['spot_time']
        now = int(clock())
        if (not ask.is_finite() or not payout.is_finite() or not Decimal('0') < ask <= STAKE
                or payout <= 0 or isinstance(spot_time, bool) or not isinstance(spot_time, int)
                or not now - 60 <= spot_time <= now + 5):
            raise ValueError
    except (KeyError, InvalidOperation, ValueError):
        raise DemoError('Could not validate the proposal price or freshness.') from None
    return f'{signal}: a demo contract proposal passed the price check. No contract purchased and no orders sent.'


def main() -> int:
    app_id, token = os.environ.get('DERIV_APP_ID', '').strip(), os.environ.get('DERIV_API_TOKEN', '').strip()
    if not app_id or not token:
        print('Missing required GitHub Actions secrets.', file=sys.stderr)
        return 2
    try:
        import websocket
    except ImportError:
        print('Install websocket-client to use the demo readiness check.', file=sys.stderr)
        return 2
    try:
        account = validate_account(demo_accounts(app_id, token))
        url = get_demo_socket_url(app_id, token, account['account_id'])
        ws = websocket.create_connection(url, timeout=15, redirect_limit=0)
        try:
            if ws.handshake_response.status != 101:
                raise DemoError('Demo connection was not upgraded to a WebSocket.')
            message = check_readiness(ws)
        finally:
            ws.close()
    except DemoError as exc:
        # DemoError messages are fixed strings; never expose broker responses or session URLs.
        print(f'Demo readiness check failed: {exc} No orders were sent.', file=sys.stderr)
        return 2
    except (AccountError, OSError, websocket.WebSocketException):
        print('Demo readiness check failed. No orders were sent. Check account access and API availability.', file=sys.stderr)
        return 2
    print(message)
    print('Readiness check only. No orders can be sent by this module.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
