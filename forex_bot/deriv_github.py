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
    except AccountError:
        # Do not print credentials, account data or raw provider errors to Actions logs.
        print('Demo account check failed. Verify account access, secret values and API permissions.', file=sys.stderr)
        return 2
    print(f'Success: found {len(accounts)} active Deriv demo Options account(s). No orders were sent.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
