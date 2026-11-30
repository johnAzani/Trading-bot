"""Read-only cTrader Open API demo account connectivity check.

No order, position, or live environment operations are implemented here.
"""
from __future__ import annotations

import getpass
import json
import sys
import uuid

DEMO_URL = 'wss://demo.ctraderapi.com:5036'
APP_AUTH_REQ, APP_AUTH_RES = 2100, 2101
ACCOUNT_AUTH_REQ, ACCOUNT_AUTH_RES = 2102, 2103
ACCOUNT_LIST_REQ, ACCOUNT_LIST_RES = 2149, 2150
ERROR_RESPONSE = 2142


class ConnectionError(Exception):
    """Safe-to-display error with no request or response secrets."""


def request(ws, kind: int, payload: dict, expected: int) -> dict:
    message_id = uuid.uuid4().hex
    ws.send(json.dumps({'clientMsgId': message_id, 'payloadType': kind, 'payload': payload}))
    # Ignore unrelated events. Transport timeout applies to each receive.
    for _ in range(100):
        try:
            msg = json.loads(ws.recv())
        except (TypeError, ValueError) as exc:
            raise ConnectionError('cTrader returned an invalid response.') from exc
        if not isinstance(msg, dict) or msg.get('clientMsgId') != message_id:
            continue
        if msg.get('payloadType') == ERROR_RESPONSE:
            # Do not print raw broker responses, which might include sensitive data.
            raise ConnectionError('cTrader rejected the request. Check the application and token permissions.')
        if msg.get('payloadType') != expected or not isinstance(msg.get('payload', {}), dict):
            raise ConnectionError('cTrader returned an unexpected response.')
        return msg.get('payload', {})
    raise ConnectionError('Too many unrelated messages while waiting for cTrader.')


def check_demo_accounts(ws, client_id: str, client_secret: str, access_token: str) -> list[dict]:
    """Authenticate the app and each explicitly identified demo account, read-only."""
    request(ws, APP_AUTH_REQ, {'clientId': client_id, 'clientSecret': client_secret}, APP_AUTH_RES)
    result = request(ws, ACCOUNT_LIST_REQ, {'accessToken': access_token}, ACCOUNT_LIST_RES)
    accounts = result.get('ctidTraderAccount', [])
    if not isinstance(accounts, list):
        raise ConnectionError('cTrader returned an invalid account list.')
    # A missing isLive cannot be assumed to mean demo: fail closed.
    demo = [a for a in accounts if isinstance(a, dict) and a.get('isLive') is False
            and str(a.get('ctidTraderAccountId', '')).isdigit()
            and int(a['ctidTraderAccountId']) > 0]
    if not demo:
        raise ConnectionError('No explicitly marked demo accounts were returned. Confirm the demo account was granted access; live or unmarked accounts are skipped.')
    checked = []
    for account in demo:
        account_id = str(account['ctidTraderAccountId'])
        response = request(ws, ACCOUNT_AUTH_REQ,
                           {'ctidTraderAccountId': account_id, 'accessToken': access_token},
                           ACCOUNT_AUTH_RES)
        if str(response.get('ctidTraderAccountId', '')) != account_id:
            raise ConnectionError('cTrader returned a mismatched account confirmation.')
        checked.append({'id': account_id, 'broker': str(account.get('brokerTitleShort') or 'Not provided')})
    return checked


def main() -> int:
    print('cTrader DEMO connection check — read-only, no orders will be sent.')
    print('Enter credentials privately on your own machine; do not paste them into chat.')
    try:
        import websocket
    except ImportError:
        print('Install the optional dependency first: python -m pip install -r requirements-ctrader.txt', file=sys.stderr)
        return 2
    try:
        client_id = getpass.getpass('cTrader application client ID: ').strip()
        client_secret = getpass.getpass('cTrader application client secret: ').strip()
        access_token = getpass.getpass('cTrader VIEW access token: ').strip()
        if not all((client_id, client_secret, access_token)):
            raise ConnectionError('All three values are required.')
        ws = websocket.create_connection(DEMO_URL, timeout=15)
        try:
            accounts = check_demo_accounts(ws, client_id, client_secret, access_token)
        finally:
            ws.close()
        print(f'Connected. Authorized {len(accounts)} explicitly marked demo account(s):')
        for account in accounts:
            print(f"  Account {account['id']} | Broker: {account['broker']}")
        print('Confirm that the broker shown is Deriv. No orders were sent.')
        return 0
    except (ConnectionError, OSError, websocket.WebSocketException, EOFError):
        # Network exceptions may contain sensitive URLs or messages; don't echo them.
        exc = sys.exc_info()[1]
        if isinstance(exc, ConnectionError):
            print(f'Connection failed: {exc}', file=sys.stderr)
        else:
            print('Connection failed. Check internet access, credentials, and cTrader demo API availability.', file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print('\nCancelled.', file=sys.stderr)
        return 130


if __name__ == '__main__':
    raise SystemExit(main())
