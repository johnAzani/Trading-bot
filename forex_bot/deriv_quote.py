"""Read-only demo-account quote inspection. Never sends buy or sell requests."""
from __future__ import annotations

import json
import os
import sys
import time
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation

from .deriv_account import demo_accounts
from .deriv_demo import STAKE, demo_socket_url, get_demo_socket_url, request, validate_account

# These quote-only samples never change the trading strategy.


# Only fixed messages and codes are printed. Never print broker responses or exceptions.
DIAGNOSTICS = {
    'Q1': 'Could not retrieve active demo accounts. Check account access and API permissions.',
    'Q2': 'The account check requires exactly one active USD demo Options account with at least 100 virtual dollars.',
    'Q3': 'Could not create a verified demo session. Check demo access and permissions.',
    'Q4': 'Could not establish the demo WebSocket connection.',
    'Q5': 'Could not request the demo balance.',
    'Q6': 'Demo account identity, currency or balance could not be verified.',
    'Q7': 'The example CALL quote request failed or returned an unexpected response.',
    'Q8': 'The example CALL quote contained invalid or missing cost or payout.',
    'Q9': 'The example CALL quote had a missing, stale or future market timestamp.',
    'Q10': 'The example PUT quote request failed or returned an unexpected response.',
    'Q11': 'The example PUT quote contained invalid or missing cost or payout.',
    'Q12': 'The example PUT quote had a missing, stale or future market timestamp.',
    'Q13': 'The quote check encountered an unexpected error.',
}


# Fixed labels only: no broker-provided message, arbitrary code, response or URL
# is ever logged. Unknown codes remain unknown rather than being guessed.
REASONS = {
    'rejected': 'Deriv rejected the quote (unrecognized error category).',
    'validation': 'Deriv reported a request or contract validation error.',
    'min_stake': 'Deriv reported a minimum-stake validation error.',
    'barrier': 'Deriv reported a barrier validation error.',
    'closed': 'Deriv reported that the market is closed.',
    'access': 'Deriv reported an authorization or access error.',
    'rate': 'Deriv reported a request rate limit.',
    'unavailable': 'Deriv reported that the contract proposal is unavailable.',
    'offerings': 'Deriv reported an offerings validation error; the exact reason is not known.',
    'quotes': 'Deriv reported that real-time quotes are unavailable.',
    'currency': 'Deriv reported a currency validation error.',
    'duration': 'Deriv identified duration as the invalid field; contract availability may differ by account.',
    'network': 'The connection failed while requesting the quote.',
    'malformed': 'The quote response had an unexpected format.',
    'unmatched': 'No matching quote response was received.',
}
ERROR_CODES = {
    'ContractBuyValidationError': 'validation', 'InputValidationFailed': 'validation',
    'ValidationError': 'validation', 'BadInputRequest': 'validation', 'FieldIsRequired': 'validation',
    'InvalidMinStake': 'min_stake', 'InvalidBarrier': 'barrier', 'BarrierValidationError': 'barrier',
    'MarketIsClosed': 'closed', 'AuthorizationRequired': 'access', 'Unauthorized': 'access',
    'UnauthorizedAccess': 'access', 'AccessDenied': 'access', 'RateLimit': 'rate',
    'InvalidContractProposal': 'unavailable', 'NoRealtimeQuotes': 'quotes',
    'OfferingsValidationError': 'offerings', 'OfferingsValidationFailure': 'offerings',
    'CurrencyConflict': 'currency', 'CurrencyShouldMatch': 'currency',
    'NotAuthorized': 'access', 'NotAuthenticated': 'access', 'RateLimitExceeded': 'rate',
}


def rejection_reason(error: object) -> str:
    if not isinstance(error, dict):
        return 'rejected'
    # Prefer a known specific subcode over the often generic top-level code.
    subcode, code = error.get('subcode'), error.get('code')
    details = error.get('details')
    if isinstance(details, dict) and details.get('field') == 'duration' and code in ('ContractBuyValidationError', 'InputValidationFailed', 'ValidationError'):
        return 'duration'
    for value in (subcode, code):
        if isinstance(value, str) and value in ERROR_CODES:
            return ERROR_CODES[value]
    return 'rejected'


class QuoteError(Exception):
    def __init__(self, code: str, reason: str | None = None):
        self.code = code if code in DIAGNOSTICS else 'Q13'
        self.reason = reason if reason in REASONS else None
        super().__init__(DIAGNOSTICS[self.code])


def decimal_value(value: object) -> Decimal:
    if isinstance(value, bool) or not isinstance(value, (str, int, float)) or len(str(value)) > 64:
        raise ValueError('Invalid numeric value.')
    try:
        number = Decimal(str(value))
        if not number.is_finite() or abs(number) > Decimal('1000000'):
            raise ValueError
        return number
    except (InvalidOperation, ValueError):
        raise ValueError('Invalid numeric value.') from None


def checked_request(ws, payload: dict, req_id: int, kind: str, code: str) -> dict:
    try:
        return request(ws, payload, req_id, kind)
    except Exception:
        # No exception details: even connection errors can contain sensitive URLs.
        raise QuoteError(code) from None


def proposal_request(ws, payload: dict, req_id: int, code: str) -> dict:
    """Send a single read-only proposal, classifying responses without logging them."""
    try:
        ws.send(json.dumps({**payload, 'req_id': req_id}))
        for _ in range(100):
            try:
                response = json.loads(ws.recv())
            except (ValueError, TypeError):
                raise QuoteError(code, 'malformed') from None
            if not isinstance(response, dict) or response.get('req_id') != req_id:
                continue
            if response.get('error'):
                raise QuoteError(code, rejection_reason(response['error']))
            if response.get('msg_type') != 'proposal' or not isinstance(response.get('proposal'), dict):
                raise QuoteError(code, 'malformed')
            return response['proposal']
        raise QuoteError(code, 'unmatched')
    except QuoteError:
        raise
    except Exception:
        raise QuoteError(code, 'network') from None


def inspect_quotes(ws, account_id: str, clock=time.time, *, symbol='frxEURUSD', duration=15) -> list[tuple[str, Decimal, Decimal, int]]:
    """Request fresh price proposals only; the returned IDs are never used."""
    if (symbol, duration) not in {('frxEURUSD', 15), ('R_100', 5)}:
        raise QuoteError('Q13')
    balance = checked_request(ws, {'balance': 1}, 1, 'balance', 'Q5')
    try:
        if balance.get('loginid') != account_id or balance.get('currency') != 'USD' or decimal_value(balance.get('balance')) < 100:
            raise ValueError
    except ValueError:
        raise QuoteError('Q6') from None
    quotes = []
    for req_id, direction, request_code, price_code, time_code in (
            (10, 'CALL', 'Q7', 'Q8', 'Q9'), (11, 'PUT', 'Q10', 'Q11', 'Q12')):
        proposal = proposal_request(ws, {'proposal': 1, 'amount': 1, 'basis': 'stake',
                                        'contract_type': direction, 'currency': 'USD', 'duration': duration,
                                        'duration_unit': 'm', 'underlying_symbol': symbol},
                                   req_id, request_code)
        try:
            ask, payout = decimal_value(proposal.get('ask_price')), decimal_value(proposal.get('payout'))
            if not Decimal(0) < ask <= STAKE or payout <= 0:
                raise ValueError
        except ValueError:
            raise QuoteError(price_code) from None
        timestamp = proposal.get('spot_time')
        now = int(clock())
        if type(timestamp) is not int or not now - 60 <= timestamp <= now + 5:
            raise QuoteError(time_code)
        quotes.append((direction, ask, payout, timestamp))
    return quotes


def main(sample='eurusd') -> int:
    if sample not in ('eurusd', 'vol100'):
        print('Invalid quote sample; no orders were sent.', file=sys.stderr)
        return 2
    label = '15-minute EUR/USD' if sample == 'eurusd' else '5-minute Volatility 100 (R_100) synthetic index'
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
    print(f'Read-only {label} example quotes; not the trading strategy. No orders will be sent.')
    stage = 'Q1'
    try:
        accounts = demo_accounts(app_id, token)
        stage = 'Q2'
        account = validate_account(accounts)
        stage = 'Q3'
        url = demo_socket_url(get_demo_socket_url(app_id, token, account['account_id']))
        stage = 'Q4'
        ws = websocket.create_connection(url, timeout=15, redirect_limit=0)
        try:
            if ws.handshake_response.status != 101:
                raise QuoteError('Q4')
            stage = 'Q13'
            if sample == 'eurusd':
                quotes = inspect_quotes(ws, account['account_id'])
            else:
                quotes = inspect_quotes(ws, account['account_id'], symbol='R_100', duration=5)
        finally:
            try:
                ws.close()
            except Exception:
                pass
    except QuoteError as exc:
        detail = ' ' + REASONS[exc.reason] if exc.reason else ''
        print(f'{exc.code}: {DIAGNOSTICS[exc.code]}{detail} No orders were sent.', file=sys.stderr)
        return 2
    except Exception:
        # Do not print account identifiers, session URLs, server bodies or tokens.
        print(f'{stage}: {DIAGNOSTICS[stage]} No orders were sent.', file=sys.stderr)
        return 2
    print(f'Demo {label} options, $1 virtual stake, read-only example quote snapshots:')
    print('These are examples, not strategy signals. The demo trading strategy still requests five-minute contracts.')
    for direction, ask, payout, timestamp in quotes:
        when = datetime.fromtimestamp(timestamp, timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC')
        print(f'{direction}: quoted cost {ask} USD; quoted potential payout {payout} USD; market timestamp {when}.')
    print('Quotes can change or expire. Contract terms determine outcomes; a full stake can be lost.')
    print('No buy or sell requests were sent. These quotes are not evidence of profitability.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
