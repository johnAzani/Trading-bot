"""A deliberately limited, single-position EUR/USD paper trading simulator."""
from __future__ import annotations

import csv
import math
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path


@dataclass(frozen=True)
class Quote:
    time: datetime
    bid: float
    ask: float

    @property
    def mid(self) -> float:
        return (self.bid + self.ask) / 2


def load_quotes(path: str | Path) -> list[Quote]:
    """Load strictly ordered ISO-8601 timestamps and positive bid/ask quotes."""
    quotes: list[Quote] = []
    with open(path, newline='', encoding='utf-8-sig') as file:
        reader = csv.DictReader(file)
        if not reader.fieldnames or not {'timestamp', 'bid', 'ask'}.issubset(reader.fieldnames):
            raise ValueError('CSV must contain timestamp,bid,ask columns')
        for line, row in enumerate(reader, 2):
            try:
                time = datetime.fromisoformat(row['timestamp'].replace('Z', '+00:00'))
                bid, ask = float(row['bid']), float(row['ask'])
                if not math.isfinite(bid) or not math.isfinite(ask) or bid <= 0 or ask < bid:
                    raise ValueError('expected finite prices with 0 < bid <= ask')
                if quotes and time <= quotes[-1].time:
                    raise ValueError('timestamps must be strictly increasing')
            except (KeyError, TypeError, ValueError) as exc:
                raise ValueError(f'Invalid quote at line {line}: {exc}') from exc
            quotes.append(Quote(time, bid, ask))
    if not quotes:
        raise ValueError('CSV contains no quotes')
    return quotes


@dataclass(frozen=True)
class Settings:
    balance: float = 10000.0
    fast: int = 5
    slow: int = 20
    risk: float = 0.01
    stop_pips: float = 20.0
    max_leverage: float = 1.0

    def __post_init__(self) -> None:
        for name in ('balance', 'risk', 'stop_pips', 'max_leverage'):
            value = getattr(self, name)
            if not math.isfinite(value) or value <= 0:
                raise ValueError(f'{name} must be a finite positive number')
        if self.risk > 0.02:
            raise ValueError('risk cannot exceed 2% per trade')
        if self.max_leverage > 1:
            raise ValueError('max leverage cannot exceed 1 in this simulator')
        if self.fast < 1 or self.slow <= self.fast:
            raise ValueError('moving averages require 1 <= fast < slow')


@dataclass(frozen=True)
class Trade:
    opened: datetime
    closed: datetime
    side: str
    units: int
    entry: float
    exit: float
    pnl: float
    reason: str


@dataclass(frozen=True)
class Result:
    starting_balance: float
    ending_balance: float
    trades: list[Trade]


def simulate(quotes: list[Quote], settings: Settings) -> Result:
    """Trade SMA crossovers on observed quotes; force-close at the final quote.

    Uses USD-denominated P&L for EUR/USD only. Stop orders execute at the next
    observed bid/ask, so gaps can exceed the intended risk. No fees or financing.
    """
    if not quotes:
        raise ValueError('at least one quote is required')
    mids: list[float] = []
    balance = settings.balance
    trades: list[Trade] = []
    position = None  # (side, units, entry, stop, opened)
    previous_relation = None

    def close(quote: Quote, reason: str) -> None:
        nonlocal balance, position
        side, units, entry, _, opened = position
        exit_price = quote.bid if side == 'long' else quote.ask
        pnl = (exit_price - entry) * units * (1 if side == 'long' else -1)
        balance += pnl
        trades.append(Trade(opened, quote.time, side, units, entry, exit_price, pnl, reason))
        position = None

    for index, quote in enumerate(quotes):
        mids.append(quote.mid)
        stopped = False
        if position:
            side, _, _, stop, _ = position
            if (side == 'long' and quote.bid <= stop) or (side == 'short' and quote.ask >= stop):
                close(quote, 'stop')
                stopped = True
        if len(mids) < settings.slow:
            continue
        fast = sum(mids[-settings.fast:]) / settings.fast
        slow = sum(mids[-settings.slow:]) / settings.slow
        relation = 1 if fast > slow else -1 if fast < slow else 0
        # Carry the last non-zero relation through ties to avoid duplicate signals.
        signal = 0
        if relation:
            if previous_relation is not None and relation != previous_relation:
                signal = relation
            previous_relation = relation
        if not signal or stopped:
            continue
        target = 'long' if signal == 1 else 'short'
        if position and position[0] != target:
            close(quote, 'signal')
        # Never open on the final quote; there is no future price to trade against.
        if position is None and balance > 0 and index < len(quotes) - 1:
            entry = quote.ask if target == 'long' else quote.bid
            distance = settings.stop_pips * 0.0001
            # Spread is part of the loss at the stop for an immediately opened position.
            spread = quote.ask - quote.bid
            units = min(int(balance * settings.risk / (distance + spread)),
                        int(balance * settings.max_leverage / entry))
            if units > 0:
                stop = quote.bid - distance if target == 'long' else quote.ask + distance
                position = (target, units, entry, stop, quote.time)
    if position:
        close(quotes[-1], 'end')
    return Result(settings.balance, balance, trades)
