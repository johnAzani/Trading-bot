"""Read-only demo multiplier capability/quote sample, no execution or position management."""
from __future__ import annotations

import os
import sys
import time
from datetime import datetime, timezone
from decimal import Decimal

from .deriv_account import demo_accounts
from .deriv_demo import demo_socket_url, get_demo_socket_url, request, validate_account
from .deriv_quote import QuoteError, REASONS, decimal_value, proposal_request

SYMBOL = 'R_100'
MULTIPLIER = 40  # Fixed example observed in public discovery, not a recommendation.
STAKE = Decimal('1')
STOP = Decimal('0.5')  # Example loss limit for quote inspection only.


class CheckError(Exception):
    pass


def inspect(ws, account_id: str, clock=time.time) -> list[dict]:
    """Send only balance, contracts_for, and proposal requests, with fixed parameters."""
    balance = request(ws, {'balance': 1}, 1, 'balance')
    try:
        if balance.get('loginid') != account_id or balance.get('currency') != 'USD' or decimal_value(balance.get('balance')) < 100:
            raise ValueError
    except ValueError:
        raise CheckError('Demo balance or identity could not be verified.') from None
    data = request(ws, {'contracts_for': SYMBOL}, 2, 'contracts_for')
    available = data.get('available')
    if not isinstance(available, list) or len(available) > 10000 or any(not isinstance(x, dict) for x in available):
        raise CheckError('Contract availability response is invalid or incomplete.')
    results = []
    for index, direction in enumerate(('MULTUP', 'MULTDOWN')):
        matching = [x for x in available if x.get('contract_type') == direction and x.get('underlying_symbol') == SYMBOL]
        # Never assume availability if the response omits or misstates the range.
        supported = False
        for item in matching:
            values = item.get('multiplier_range')
            if isinstance(values, list) and len(values) <= 100:
                for value in values:
                    try:
                        if decimal_value(value) == MULTIPLIER:
                            supported = True
                    except ValueError:
                        pass
        entry = {'direction':direction, 'advertised':supported, 'base':'not requested', 'stop':'not requested'}
        if not supported:
            results.append(entry)
            continue
        params = {'proposal':1,'amount':1,'basis':'stake','contract_type':direction,
                  'currency':'USD','multiplier':MULTIPLIER,'underlying_symbol':SYMBOL}
        for variant, req_id, extra in (('base', 10+index*2, {}), ('stop', 11+index*2, {'limit_order':{'stop_loss':0.5}})):
            try:
                quote = proposal_request(ws, {**params, **extra}, req_id, 'Q7')
                ask = decimal_value(quote.get('ask_price'))
                timestamp = quote.get('spot_time')
                now = int(clock())
                if not Decimal(0) < ask <= STAKE or type(timestamp) is not int or not now-60 <= timestamp <= now+5:
                    raise ValueError
                entry[variant] = 'valid sample'
                entry[variant+'_time'] = timestamp
                if variant == 'stop':
                    stop = quote.get('limit_order')
                    stop = stop.get('stop_loss') if isinstance(stop, dict) else None
                    try:
                        echoed = decimal_value(stop.get('order_amount')) if isinstance(stop, dict) else None
                    except ValueError:
                        echoed = None
                    # Deriv's public quote expressed the proposed loss as -0.50.
                    # A missing/different amount is unconfirmed, never inferred.
                    entry['stop_echoed'] = echoed == -STOP
            except QuoteError as exc:
                entry[variant] = 'not available or rejected'
                entry[variant+'_reason'] = exc.reason if exc.reason in REASONS else None
            except ValueError:
                entry[variant] = 'invalid or stale response'
        results.append(entry)
    return results


def main() -> int:
    if os.environ.get('GITHUB_ACTIONS') != 'true' or os.environ.get('GITHUB_REF') != 'refs/heads/main':
        print('Run the read-only check manually on main. No orders sent.', file=sys.stderr)
        return 2
    app_id, token = os.environ.get('DERIV_APP_ID', '').strip(), os.environ.get('DERIV_API_TOKEN', '').strip()
    if not app_id or not token:
        print('Required demo credentials are missing. No orders sent.', file=sys.stderr)
        return 2
    try:
        import websocket
    except ImportError:
        print('The demo connection dependency is missing. No orders sent.', file=sys.stderr)
        return 2
    try:
        account = validate_account(demo_accounts(app_id, token))
        url = demo_socket_url(get_demo_socket_url(app_id, token, account['account_id']))
        ws = websocket.create_connection(url, timeout=15, redirect_limit=0)
        try:
            if ws.handshake_response.status != 101:
                raise CheckError('Connection not upgraded.')
            results = inspect(ws, account['account_id'])
        finally:
            try:
                ws.close()
            except Exception:
                pass
    except Exception:
        # Broker messages, OTP URLs and credentials must never reach logs.
        print('Demo multiplier check failed; verify access and account settings. No orders sent.', file=sys.stderr)
        return 2
    print('Volatility 100 demo multiplier discovery: $1 virtual stake, 40x example. Read-only; no orders sent.')
    print('This is not the existing CALL/PUT strategy, a recommendation, or evidence of profitability. 40x magnifies gains and losses.')
    for r in results:
        direction = r['direction']
        if not r['advertised']:
            print(f'{direction}: 40x not confirmed in demo account availability; no quote requested.')
            continue
        for key, label in [('base','no optional stop'),('stop','example $0.50 stop loss')]:
            status = r[key]
            detail = ''
            if status == 'valid sample':
                stamp = datetime.fromtimestamp(r[key+'_time'], timezone.utc).strftime('%Y-%m-%d %H:%M:%S UTC')
                detail = f'; fresh quote, price <= $1, {stamp}'
                if key == 'stop':
                    detail += '; response shows -$0.50 loss amount' if r.get('stop_echoed') else '; stop amount not confirmed in response'
            elif r.get(key+'_reason'):
                detail = '; ' + REASONS[r[key+'_reason']]
            print(f'{direction}, {label}: {status}{detail}.')
    print('A quote is not a purchase and does not verify broker execution, early sale, trailing/break-even or future availability.')
    print('No buy, sell, cancellation or contract-update requests were sent. No live trading or multiplier trading was enabled.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
