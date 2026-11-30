"""Read-only Deriv Options demo account discovery; never places orders."""
from __future__ import annotations

import getpass
import json
import math
import re
import sys
import urllib.error
import urllib.request

ACCOUNTS_URL = 'https://api.derivws.com/trading/v1/options/accounts'


class AccountError(Exception):
    def __init__(self, message: str, code: str = 'unknown'):
        super().__init__(message)
        self.code = code


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # Never forward credentials to a redirect target.
        return None


def demo_accounts(client_id: str, token: str, opener=None) -> list[dict]:
    if not client_id or not token or any(c in client_id + token for c in '\r\n'):
        raise AccountError('App ID and token are required and must not contain line breaks.')
    req = urllib.request.Request(ACCOUNTS_URL, headers={
        'Authorization': f'Bearer {token}', 'Deriv-App-ID': client_id, 'Accept': 'application/json'
    }, method='GET')
    opener = opener or urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(req, timeout=15) as response:
            document = json.loads(response.read(1_000_001))
    except urllib.error.HTTPError as exc:
        # Never expose response body or headers; use only a small allowlist of status codes.
        code = {401: 'unauthorized', 403: 'forbidden', 429: 'rate_limited'}.get(exc.code, 'http_error')
        raise AccountError('Deriv rejected the account request.', code) from None
    except (ValueError, UnicodeError):
        raise AccountError('Deriv returned invalid JSON.', 'invalid_json') from None
    except OSError:
        raise AccountError('Could not reach the Deriv API.', 'network_error') from None
    if not isinstance(document, dict) or not isinstance(document.get('data'), list):
        raise AccountError('Deriv returned an invalid account list.', 'invalid_envelope')
    results = []
    for account in document['data']:
        if not isinstance(account, dict) or account.get('account_type') != 'demo' or account.get('status') != 'active':
            continue
        account_id, currency, balance = account.get('account_id'), account.get('currency'), account.get('balance')
        if (not isinstance(account_id, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,64}', account_id)
                or not isinstance(currency, str) or not re.fullmatch(r'[A-Za-z0-9]{1,12}', currency)):
            raise AccountError('Deriv returned invalid demo account details.', 'invalid_account')
        # Deriv's own account example represents balance as a decimal string,
        # while its API schema also permits JSON numbers. Accept both safely.
        if isinstance(balance, str) and len(balance) <= 128 and re.fullmatch(r'-?[0-9]+(?:\.[0-9]+)?', balance):
            balance = float(balance)
        if isinstance(balance, bool) or not isinstance(balance, (int, float)):
            raise AccountError('Deriv returned an invalid demo balance.', 'invalid_balance')
        try:
            valid_balance = math.isfinite(balance)
        except OverflowError:
            valid_balance = False
        if not valid_balance:
            raise AccountError('Deriv returned an invalid demo balance.', 'invalid_balance')
        results.append({'account_id': account_id, 'currency': currency, 'balance': balance})
    if not results:
        raise AccountError('No active demo Options account was returned. Check the account and token permissions.', 'no_demo')
    return results


def main() -> int:
    print('Deriv demo account check — read-only; no orders will be sent.')
    print('Deriv documents this account-list endpoint as requiring trade scope.')
    print('A trade-scoped token can place real trades if misused: enter it only on your own trusted device.')
    try:
        app_id = getpass.getpass('Deriv app ID: ').strip()
        token = getpass.getpass('Deriv personal access token: ').strip()
        accounts = demo_accounts(app_id, token)
    except (AccountError, EOFError) as exc:
        print(f'Connection failed: {exc}', file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print('\nCancelled.', file=sys.stderr)
        return 130
    print(f'Found {len(accounts)} active demo Options account(s):')
    for account in accounts:
        print(f"  {account['account_id']} | {account['balance']} {account['currency']} (virtual)")
    print('No trades were placed. This check does not start the bot.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
