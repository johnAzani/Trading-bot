"""Manual GitHub Actions demo account check, with credentials from secrets."""
import os
import sys

from .deriv_account import AccountError, demo_accounts


def main() -> int:
    app_id = os.environ.get('DERIV_APP_ID', '').strip()
    token = os.environ.get('DERIV_API_TOKEN', '').strip()
    if not app_id or not token:
        print('Missing GitHub Actions secrets DERIV_APP_ID or DERIV_API_TOKEN.', file=sys.stderr)
        return 2
    try:
        accounts = demo_accounts(app_id, token)
    except AccountError as exc:
        # Only print fixed, allowlisted messages, never response bodies or exception text.
        reasons = {
            'unauthorized': 'Deriv returned HTTP 401. Check the app ID, token, and token validity.',
            'forbidden': 'Deriv returned HTTP 403. Check token permissions and account access.',
            'rate_limited': 'Deriv returned HTTP 429. Wait before trying again.',
            'http_error': 'Deriv rejected the request with an HTTP error.',
            'network_error': 'Could not reach the Deriv API. Check service availability.',
            'invalid_json': 'Deriv returned a non-JSON or unreadable response.',
            'invalid_envelope': 'Deriv returned an unexpected account-list structure.',
            'invalid_account': 'Deriv returned unexpected demo account ID or currency fields.',
            'invalid_balance': 'Deriv returned an unexpected demo balance format.',
            'no_demo': 'No active demo Options account was returned. Confirm a Deriv Options demo account exists.',
        }
        print('Demo account check failed: ' + reasons.get(exc.code, 'Check account access, secrets and API permissions.'), file=sys.stderr)
        return 2
    print(f'Success: found {len(accounts)} active Deriv demo Options account(s). No orders were sent.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
