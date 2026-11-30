"""Read one public EUR/USD tick from Deriv, with no account or trading access."""
from __future__ import annotations

import json
import math
import sys
from datetime import datetime, timezone

PUBLIC_URL = 'wss://api.derivws.com/trading/v1/options/ws/public'
SYMBOL = 'frxEURUSD'


class DerivError(Exception):
    pass


def read_tick(ws) -> tuple[float, int]:
    """Request one market-data tick; never sends authentication or trading messages."""
    ws.send(json.dumps({'ticks': SYMBOL, 'req_id': 1}))
    for _ in range(100):
        try:
            response = json.loads(ws.recv())
        except (ValueError, TypeError) as exc:
            raise DerivError('Deriv returned invalid JSON.') from exc
        if not isinstance(response, dict) or response.get('req_id') != 1:
            continue
        if response.get('error'):
            raise DerivError('Deriv rejected the tick request; the symbol or endpoint may not be available.')
        tick = response.get('tick')
        if not isinstance(tick, dict) or tick.get('symbol') != SYMBOL:
            raise DerivError('Deriv returned an unexpected tick response.')
        try:
            price, epoch = float(tick['quote']), int(tick['epoch'])
            if not math.isfinite(price) or price <= 0:
                raise ValueError('invalid price')
            datetime.fromtimestamp(epoch, timezone.utc)
        except (KeyError, TypeError, ValueError, OverflowError, OSError) as exc:
            raise DerivError('Deriv returned an invalid price or timestamp.') from exc
        return price, epoch
    raise DerivError('Too many unrelated messages while waiting for a tick.')


def main() -> int:
    try:
        import websocket
    except ImportError:
        print('Install the optional dependency: python -m pip install -r requirements-deriv.txt', file=sys.stderr)
        return 2
    try:
        ws = websocket.create_connection(PUBLIC_URL, timeout=15)
        try:
            price, epoch = read_tick(ws)
        finally:
            ws.close()
    except DerivError as exc:
        print(f'Deriv market-data check failed: {exc}', file=sys.stderr)
        return 2
    except (OSError, websocket.WebSocketException):
        print('Connection failed. Check internet access and Deriv API availability.', file=sys.stderr)
        return 2
    except KeyboardInterrupt:
        print('\nCancelled.', file=sys.stderr)
        return 130
    print(f'Deriv public EUR/USD tick: {price} at {datetime.fromtimestamp(epoch, timezone.utc).isoformat()}')
    print('Public data only: no account connected and no orders sent.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
