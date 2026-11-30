'use strict';

// Signal calculations are illustrative only and never access an account or send orders.
const STRATEGY_PERIOD = 300;
const STRATEGY_FAST = 5;
const STRATEGY_SLOW = 20;
const STRATEGY_DISPLAY = 120;
const STRATEGY_SCALE = 12;

// Fixed decimal arithmetic avoids floating-point equality errors in SMA crossings.
// Values requiring more than 12 decimal places are rejected rather than rounded.
function scaledPrice(value) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).length > 64) return null;
  const match = String(value).match(/^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/);
  if (!match) return null;
  const exponent = Number(match[3] || 0), fraction = match[2] || '';
  const shift = STRATEGY_SCALE + exponent - fraction.length;
  if (!Number.isSafeInteger(exponent) || shift < 0 || shift > 30) return null;
  const result = BigInt(match[1] + fraction) * 10n ** BigInt(shift);
  return result > 0n && result <= 1000n * 10n ** 12n ? result : null;
}

function completedCandles(input, now) {
  if (!Array.isArray(input)) throw new Error('Invalid candles');
  let previous = -1, breakBefore = false;
  const result = [];
  for (const candle of input) {
    if (!candle || !Number.isSafeInteger(candle.epoch) || candle.epoch < 0 || candle.epoch <= previous) throw new Error('Invalid candle time');
    previous = candle.epoch;
    // Deriv can return an off-grid partial candle at a market opening. It is
    // not usable for this strategy: skip it and break continuity explicitly.
    if (candle.epoch % STRATEGY_PERIOD) { breakBefore = true; continue; }
    const close = scaledPrice(candle.close);
    if (close === null) throw new Error('Invalid candle price');
    if (candle.epoch + STRATEGY_PERIOD <= now) {
      result.push({epoch: candle.epoch, close, price: Number(candle.close), breakBefore});
      breakBefore = false;
    }
  }
  return result;
}

function findSignals(candles) {
  const signals = [];
  for (let i = STRATEGY_SLOW; i < candles.length; i++) {
    const window = candles.slice(i - STRATEGY_SLOW, i + 1);
    if (window.some((c, j) => j && (c.breakBefore || c.epoch - window[j - 1].epoch !== STRATEGY_PERIOD))) continue;
    const diff = end => {
      let fast = 0n, slow = 0n;
      for (let j = end - STRATEGY_SLOW + 1; j <= end; j++) slow += candles[j].close;
      for (let j = end - STRATEGY_FAST + 1; j <= end; j++) fast += candles[j].close;
      return fast * 4n - slow;
    };
    const before = diff(i - 1), after = diff(i);
    let direction = null;
    if (before <= 0n && after > 0n) direction = 'CALL';
    if (before >= 0n && after < 0n) direction = 'PUT';
    if (!direction) continue;
    const next = candles[i + 1];
    const comparison = !next || next.breakBefore || next.epoch !== candles[i].epoch + STRATEGY_PERIOD ? null
      : next.close > candles[i].close ? 'Higher' : next.close < candles[i].close ? 'Lower' : 'Unchanged';
    signals.push({epoch: candles[i].epoch, time: candles[i].epoch + STRATEGY_PERIOD, price: candles[i].price, direction, comparison, nextPrice: comparison ? next.price : null});
  }
  return signals;
}

function strategyGeometry(candles) {
  if (candles.length < 2) return null;
  const low = Math.min(...candles.map(c => c.price)), high = Math.max(...candles.map(c => c.price));
  const pad = Math.max((high - low) * .18, high * .00001);
  const start = candles[0].epoch, duration = Math.max(1, candles[candles.length - 1].epoch - start);
  const locate = c => ({x: (c.epoch - start) / duration * 800, y: 230 - (c.price - low + pad) / (high - low + 2 * pad) * 195});
  const line = candles.map((c, i) => {
    const p = locate(c);
    return `${!i || c.breakBefore || c.epoch - candles[i - 1].epoch !== STRATEGY_PERIOD ? 'M' : 'L'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
  }).join(' ');
  return {line, locate, high: high + pad, low: low - pad};
}

if (typeof module !== 'undefined' && module.exports) module.exports = {scaledPrice, completedCandles, findSignals, strategyGeometry};

if (typeof document !== 'undefined') {
  const el = id => document.getElementById(id);
  const utc = epoch => new Date(epoch * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const axis = epoch => new Date(epoch * 1000).toISOString().slice(5, 16).replace('T', ' ');
  let lastCloseTime = null, available = null;
  const explanations = {
    timeout: 'C1: No candle response in 15 seconds. Tap Retry candles.',
    rejected: 'C2: Deriv rejected the candle request. Tap Retry candles.',
    unexpected: 'C3: Deriv returned an unexpected response. Tap Retry candles.',
    disconnected: 'C4: Market connection lost. Tap Retry candles.',
    send: 'C5: Could not send the request. Tap Retry candles.',
    invalid: 'C6: Candle data failed validation. Tap Retry candles.',
    empty: 'C7: No completed candles returned. Try again later.',
  };
  function setStatus(text, cls) { const node = el('strategy-status'); node.textContent = text; node.className = `chart-status ${cls}`; }
  function updateStatus() {
    if (available === null) { setStatus('Loading candles…', 'waiting'); return; }
    if (!available) { setStatus('Candles unavailable', 'offline'); return; }
    if (!lastCloseTime || Date.now() / 1000 - lastCloseTime > 600) { setStatus('Historical data · stale', 'waiting'); return; }
    setStatus('Recent candles', 'live');
  }
  function unavailable(reason = 'unexpected') {
    available = false;
    updateStatus();
    const message = explanations[reason] || explanations.unexpected;
    el('strategy-diagnostic').textContent = `Chart version 4 · ${message}`;
    if (!lastCloseTime) {
      el('strategy-placeholder').hidden = false;
      el('strategy-placeholder').textContent = message;
      el('signal-list').textContent = 'Candle data unavailable.';
    }
  }
  function handleCandles(data) {
    let candles;
    try { candles = completedCandles(data, Math.floor(Date.now() / 1000)); }
    catch (_) { unavailable('invalid'); return; }
    if (!candles.length) { unavailable('empty'); return; }
    available = true;
    el('strategy-diagnostic').textContent = 'Chart version 4 · Public candle data received.';
    lastCloseTime = candles[candles.length - 1].epoch + STRATEGY_PERIOD;
    updateStatus();
    const allSignals = findSignals(candles), shown = candles.slice(-STRATEGY_DISPLAY), first = shown[0].epoch;
    const signals = allSignals.filter(signal => signal.epoch >= first);
    const last = candles[candles.length - 1];
    el('strategy-latest').textContent = `${last.price.toFixed(5)} · ${utc(lastCloseTime)}`;
    // Only label the latest candle if its entire 21-candle window is usable.
    const recent = candles.slice(-(STRATEGY_SLOW + 1));
    const enough = recent.length === STRATEGY_SLOW + 1 && recent.every((c, i) => !i || (!c.breakBefore && c.epoch - recent[i - 1].epoch === STRATEGY_PERIOD));
    const latestSignal = allSignals.find(signal => signal.epoch === last.epoch);
    el('strategy-signal').textContent = !enough ? 'Insufficient continuous data' : latestSignal ? `${latestSignal.direction} · hypothetical` : 'No crossover';
    const geometry = strategyGeometry(shown);
    if (geometry) {
      el('strategy-placeholder').hidden = true;
      el('strategy-line').setAttribute('d', geometry.line);
      el('strategy-high').textContent = geometry.high.toFixed(5);
      el('strategy-low').textContent = geometry.low.toFixed(5);
      el('strategy-start').textContent = axis(shown[0].epoch + STRATEGY_PERIOD);
      el('strategy-end').textContent = axis(lastCloseTime);
      const group = el('strategy-markers'); group.replaceChildren();
      for (const signal of signals) {
        const point = geometry.locate(signal);
        const marker = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
        const y = signal.direction === 'CALL' ? -1 : 1;
        marker.setAttribute('points', `${point.x},${point.y + y * 9} ${point.x - 8},${point.y - y * 6} ${point.x + 8},${point.y - y * 6}`);
        marker.setAttribute('fill', signal.direction === 'CALL' ? '#5d9855' : '#c67862');
        marker.setAttribute('stroke', '#fff'); marker.setAttribute('stroke-width', '2'); marker.setAttribute('vector-effect', 'non-scaling-stroke');
        const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        title.textContent = `Hypothetical ${signal.direction} · ${utc(signal.time)} · ${signal.price.toFixed(5)}`;
        marker.append(title); group.append(marker);
      }
    } else { el('strategy-placeholder').hidden = false; el('strategy-placeholder').textContent = 'Waiting for more completed candles…'; }
    const compared = signals.filter(signal => signal.comparison !== null);
    const matched = compared.filter(signal => (signal.direction === 'CALL' && signal.comparison === 'Higher') || (signal.direction === 'PUT' && signal.comparison === 'Lower')).length;
    const unchanged = compared.filter(signal => signal.comparison === 'Unchanged').length;
    el('replay-summary').textContent = `${signals.length} signals in chart · ${compared.length} next closes available · ${matched} direction matched · ${unchanged} unchanged`;
    const list = el('signal-list'); list.replaceChildren();
    if (!enough && !signals.length) {
      const p = document.createElement('p'); p.className = 'signal-empty'; p.textContent = 'Not enough continuous candle history to calculate signals.'; list.append(p);
    } else if (!signals.length) {
      const p = document.createElement('p'); p.className = 'signal-empty'; p.textContent = 'No crossovers in the displayed period.'; list.append(p);
    }
    for (const signal of signals.slice(-6).reverse()) {
      const row = document.createElement('div'); row.className = 'signal-row';
      const badge = document.createElement('span'); badge.className = `signal-badge ${signal.direction.toLowerCase()}`; badge.textContent = `${signal.direction === 'CALL' ? '↑' : '↓'} ${signal.direction}`;
      const info = document.createElement('span'); info.className = 'signal-info';
      const main = document.createElement('strong'); main.textContent = `Hypothetical entry ${signal.price.toFixed(5)}`;
      const sub = document.createElement('small'); sub.textContent = utc(signal.time); info.append(main, sub);
      const outcome = document.createElement('span'); outcome.className = 'signal-result';
      outcome.textContent = signal.comparison ? `Next close ${signal.nextPrice.toFixed(5)} · ${signal.comparison.toLowerCase()}` : 'Next close unavailable';
      row.append(badge, info, outcome); list.append(row);
    }
  }
  el('strategy-retry').addEventListener('click', () => {
    available = null;
    updateStatus();
    el('strategy-diagnostic').textContent = 'Chart version 4 · Reconnecting to public candle data.';
    el('chart-reconnect').click();
  });
  window.strategyChart = {handleCandles, unavailable, updateStatus};
}
