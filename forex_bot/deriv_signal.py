"""Manual, public-data-only forex strategy preview. Never sends orders."""
from __future__ import annotations

import json
import sys
import time
from decimal import Decimal, InvalidOperation, localcontext

from .deriv import PUBLIC_URL, SYMBOL

PERIOD = 300
FAST = 5
SLOW = 20
MAX_AGE = 600


class SignalError(Exception):
    pass


def compute_signal(candles: object, now: int, *, symbol: str = SYMBOL) -> str:
    """Crossover on the latest two complete 5-minute windows. Fail closed on gaps/staleness."""
    if symbol not in (SYMBOL, 'R_100'):
        raise SignalError('Unsupported market.')
    max_price = Decimal('1000') if symbol == SYMBOL else Decimal('1000000000')
    if not isinstance(candles, list):
        raise SignalError('Unexpected candle data.')
    completed = []
    previous_epoch = None
    for candle in candles:
        if not isinstance(candle, dict):
            raise SignalError('Unexpected candle data.')
        epoch = candle.get('epoch')
        if isinstance(epoch, bool) or not isinstance(epoch, int) or epoch < 0 or epoch % PERIOD:
            raise SignalError('Invalid candle timestamp.')
        if previous_epoch is not None and epoch <= previous_epoch:
            raise SignalError('Candle timestamps must be strictly increasing.')
        previous_epoch = epoch
        value = candle.get('close')
        if isinstance(value, bool) or not isinstance(value, (str, int, float)) or len(str(value)) > 64:
            raise SignalError('Invalid closing price.')
        try:
            close = Decimal(str(value))
            if not close.is_finite() or close <= 0 or close > max_price or close.as_tuple().exponent < -12:
                raise ValueError
        except (InvalidOperation, ValueError):
            raise SignalError('Invalid closing price.') from None
        # A future/in-progress candle isn't used to compute a signal.
        if epoch + PERIOD <= now:
            completed.append((epoch, close))
    if len(completed) < SLOW + 1:
        raise SignalError('Not enough completed candles.')
    data = completed[-(SLOW + 1):]
    if any(right[0] - left[0] != PERIOD for left, right in zip(data, data[1:])):
        raise SignalError('Recent candles have gaps.')
    if now - (data[-1][0] + PERIOD) > MAX_AGE:
        raise SignalError('Market data is stale; market may be closed.')
    prices = [price for _, price in data]
    # 20 is exactly four times 5: compare integer-weighted sums without
    # division or rounded SMA values, matching the browser replay.
    with localcontext() as ctx:
        ctx.prec = 80
        previous = 4 * sum(prices[-FAST-1:-1]) - sum(prices[-SLOW-1:-1])
        current = 4 * sum(prices[-FAST:]) - sum(prices[-SLOW:])
    if previous <= 0 and current > 0:
        return 'UP crossover'
    if previous >= 0 and current < 0:
        return 'DOWN crossover'
    return 'No crossover'


def request_candles(ws, *, symbol: str = SYMBOL) -> list:
    if symbol not in (SYMBOL, 'R_100'):
        raise SignalError('Unsupported market.')
    ws.send(json.dumps({'ticks_history': symbol, 'end': 'latest', 'count': 30,
                        'style': 'candles', 'granularity': PERIOD, 'req_id': 1}))
    for _ in range(100):
        try:
            response = json.loads(ws.recv())
        except (ValueError, TypeError):
            raise SignalError('Deriv returned invalid JSON.') from None
        if not isinstance(response, dict) or response.get('req_id') != 1:
            continue
        if response.get('error'):
            raise SignalError('Deriv rejected the market-data request.')
        if response.get('msg_type') != 'candles' or not isinstance(response.get('candles'), list):
            raise SignalError('Deriv returned an unexpected response.')
        return response['candles']
    raise SignalError('No matching market-data response received.')


def main() -> int:
    try:
        import websocket
    except ImportError:
        print('Install the optional dependency: python -m pip install -r requirements-deriv.txt', file=sys.stderr)
        return 2
    try:
        ws = websocket.create_connection(PUBLIC_URL, timeout=15)
        try:
            candles = request_candles(ws)
        finally:
            ws.close()
        signal = compute_signal(candles, int(time.time()))
    except SignalError as exc:
        print(f'Strategy preview skipped: {exc} No orders sent.')
        return 0
    except (OSError, websocket.WebSocketException):
        print('Strategy preview failed: could not access Deriv market data. No orders sent.', file=sys.stderr)
        return 2
    print(f'EUR/USD five-minute SMA crossover preview: {signal}.')
    print('Preview only: no account connected, no contract selected, no orders sent.')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
