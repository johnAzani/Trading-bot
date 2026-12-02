'use strict';

// Signal calculations are illustrative only and never access an account or send orders.
const STRATEGY_PERIOD = 300;
const STRATEGY_FAST = 5;
const STRATEGY_SLOW = 20;
const STRATEGY_SCALE = 12;

// Fixed decimal arithmetic avoids floating-point equality errors in SMA crossings.
// Values requiring more than 12 decimal places are rejected rather than rounded.
function scaledPrice(value, maxPrice = 1000n) {
  if ((typeof value !== 'number' && typeof value !== 'string') || String(value).length > 64) return null;
  const match = String(value).match(/^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/);
  if (!match) return null;
  const exponent = Number(match[3] || 0), fraction = match[2] || '';
  const shift = STRATEGY_SCALE + exponent - fraction.length;
  if (!Number.isSafeInteger(exponent) || shift < 0 || shift > 30) return null;
  const result = BigInt(match[1] + fraction) * 10n ** BigInt(shift);
  return result > 0n && result <= maxPrice * 10n ** 12n ? result : null;
}

function completedCandles(input, now, maxPrice = 1000n) {
  if (!Array.isArray(input)) throw new Error('Invalid candles');
  let previous = -1, breakBefore = false;
  const result = [];
  for (const candle of input) {
    if (!candle || !Number.isSafeInteger(candle.epoch) || candle.epoch < 0 || candle.epoch <= previous) throw new Error('Invalid candle time');
    previous = candle.epoch;
    // Deriv can return an off-grid partial candle at a market opening. It is
    // not usable for this strategy: skip it and break continuity explicitly.
    if (candle.epoch % STRATEGY_PERIOD) { breakBefore = true; continue; }
    const close = scaledPrice(candle.close, maxPrice), open = scaledPrice(candle.open, maxPrice);
    const high = scaledPrice(candle.high, maxPrice), low = scaledPrice(candle.low, maxPrice);
    if ([close, open, high, low].some(value => value === null) || low > open || low > close || high < open || high < close || high < low) throw new Error('Invalid candle prices');
    if (candle.epoch + STRATEGY_PERIOD <= now) {
      result.push({epoch: candle.epoch, close, price: Number(candle.close), open: Number(candle.open), high: Number(candle.high), low: Number(candle.low), breakBefore});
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

function movingAverages(candles, period) {
  return candles.map((c, i) => {
    if (i < period - 1) return null;
    const window = candles.slice(i - period + 1, i + 1);
    if (window.some((v, j) => j && (v.breakBefore || v.epoch - window[j - 1].epoch !== STRATEGY_PERIOD))) return null;
    return Number(window.reduce((sum, v) => sum + v.close, 0n)) / period / 1e12;
  });
}

// A pivot at i becomes knowable only after candles i+1 and i+2 have closed.
// Equal highs/lows are not treated as pivots; missing candles break continuity.
function priceAction(candles) {
  let segmentStart = 0;
  for (let i = 1; i < candles.length; i++) {
    if (candles[i].breakBefore || candles[i].epoch - candles[i - 1].epoch !== STRATEGY_PERIOD) segmentStart = i;
  }
  const swings = [];
  for (let i = segmentStart + 2; i + 2 < candles.length; i++) {
    const neighbours = [candles[i - 2], candles[i - 1], candles[i + 1], candles[i + 2]];
    if (neighbours.every(c => candles[i].high > c.high)) swings.push({type: 'high', index: i, confirmation: i + 2, price: candles[i].high});
    if (neighbours.every(c => candles[i].low < c.low)) swings.push({type: 'low', index: i, confirmation: i + 2, price: candles[i].low});
  }
  const highs = swings.filter(s => s.type === 'high'), lows = swings.filter(s => s.type === 'low');
  let structure = 'Not enough confirmed swings';
  if (highs.length >= 2 && lows.length >= 2) {
    const [h1, h2] = highs.slice(-2), [l1, l2] = lows.slice(-2);
    structure = h2.price > h1.price && l2.price > l1.price ? 'Higher highs & higher lows'
      : h2.price < h1.price && l2.price < l1.price ? 'Lower highs & lower lows'
      : 'Mixed or sideways structure';
  }
  return {swings, structure, high: highs.at(-1) || null, low: lows.at(-1) || null};
}

function strategyGeometry(candles, indicators = []) {
  if (candles.length < 2) return null;
  const values = indicators.flat().filter(Number.isFinite);
  const low = Math.min(...candles.map(c => c.low), ...values), high = Math.max(...candles.map(c => c.high), ...values);
  const pad = Math.max((high - low) * .15, high * .00001);
  const slot = 800 / candles.length;
  const priceY = price => 230 - (price - low + pad) / (high - low + 2 * pad) * 195;
  const xAt = index => (index + 0.5) * slot;
  return {slot, xAt, priceY, high: high + pad, low: low - pad};
}

if (typeof module !== 'undefined' && module.exports) module.exports = {scaledPrice, completedCandles, findSignals, strategyGeometry, movingAverages, priceAction};

if (typeof document !== 'undefined' && document.getElementById('strategy-chart')) {
  const el = id => document.getElementById(id);
  const utc = epoch => new Date(epoch * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  const axis = epoch => new Date(epoch * 1000).toISOString().slice(5, 16).replace('T', ' ');
  let lastCloseTime = null, available = null, savedCandles = [], structureText = 'Not enough confirmed swings';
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
    const info = el('price-action-status');
    if (available === null) { setStatus('Loading candles…', 'waiting'); info.textContent = 'Waiting for completed candles…'; return; }
    if (!available) { setStatus('Candles unavailable', 'offline'); info.textContent = 'Candle data unavailable; any shown levels are historical.'; return; }
    if (!lastCloseTime || Date.now() / 1000 - lastCloseTime > 600) { setStatus('Historical data · stale', 'waiting'); info.textContent = `${structureText} · historical data, not current`; return; }
    setStatus('Recent candles', 'live');
    info.textContent = `${structureText} · descriptive only`;
  }
  function unavailable(reason = 'unexpected') {
    available = false;
    updateStatus();
    const message = explanations[reason] || explanations.unexpected;
    el('strategy-diagnostic').textContent = `Chart version 8 · ${message}`;
    if (!lastCloseTime) {
      el('strategy-placeholder').hidden = false;
      el('strategy-placeholder').textContent = message;
      el('signal-list').textContent = 'Candle data unavailable.';
    }
  }
  function handleCandles(data) {
    let candles;
    try { candles = completedCandles(data, Math.floor(Date.now() / 1000), 1000000000n); }
    catch (_) { unavailable('invalid'); return; }
    if (!candles.length) { unavailable('empty'); return; }
    available = true;
    el('strategy-diagnostic').textContent = 'Chart version 8 · Public candle data received.';
    lastCloseTime = candles[candles.length - 1].epoch + STRATEGY_PERIOD;
    updateStatus();
    savedCandles = candles;
    renderStrategy(candles);
  }
  function renderStrategy(candles) {
    const requested = Number(el('strategy-range').value);
    const range = [30, 60, 120].includes(requested) ? requested : 60;
    const allSignals = findSignals(candles), shown = candles.slice(-range), first = shown[0].epoch;
    const signals = allSignals.filter(signal => signal.epoch >= first);
    const action = priceAction(candles);
    structureText = action.structure;
    updateStatus();
    for (const [key, level] of [['high', action.high], ['low', action.low]]) {
      el(`price-action-${key}`).textContent = level ? `${level.price.toFixed(5)} · confirmed ${utc(candles[level.confirmation].epoch + STRATEGY_PERIOD)}` : 'Not available';
    }
    const last = candles[candles.length - 1];
    el('strategy-latest').textContent = `${last.price.toFixed(5)} · ${utc(lastCloseTime)}`;
    // Only label the latest candle if its entire 21-candle window is usable.
    const recent = candles.slice(-(STRATEGY_SLOW + 1));
    const enough = recent.length === STRATEGY_SLOW + 1 && recent.every((c, i) => !i || (!c.breakBefore && c.epoch - recent[i - 1].epoch === STRATEGY_PERIOD));
    const latestSignal = allSignals.find(signal => signal.epoch === last.epoch);
    el('strategy-signal').textContent = !enough ? 'Insufficient continuous data' : latestSignal ? `${latestSignal.direction} · hypothetical` : 'No crossover';
    const averages = {5: movingAverages(candles, 5).slice(-shown.length), 20: movingAverages(candles, 20).slice(-shown.length)};
    const geometry = strategyGeometry(shown, Object.values(averages));
    if (geometry) {
      el('strategy-placeholder').hidden = true;
      el('strategy-high').textContent = geometry.high.toFixed(5);
      el('strategy-low').textContent = geometry.low.toFixed(5);
      el('strategy-start').textContent = axis(shown[0].epoch + STRATEGY_PERIOD);
      el('strategy-end').textContent = axis(lastCloseTime);
      const candleGroup = el('strategy-candles'), gaps = el('strategy-gaps'), group = el('strategy-markers');
      candleGroup.replaceChildren(); gaps.replaceChildren(); group.replaceChildren();
      const svg = (tag, attrs) => {
        const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
        for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
        return node;
      };
      shown.forEach((c, i) => {
        const x = geometry.xAt(i), colour = c.price >= c.open ? '#598e63' : '#c97b70';
        if (i && (c.breakBefore || c.epoch - shown[i - 1].epoch !== STRATEGY_PERIOD)) {
          const gap = svg('line', {x1: x - geometry.slot / 2, x2: x - geometry.slot / 2, y1: 25, y2: 230, stroke: '#b5c1b2', 'stroke-dasharray': '3 4', 'vector-effect': 'non-scaling-stroke'});
          const title = svg('title', {}); title.textContent = 'Time gap: missing candles or market closure'; gap.append(title); gaps.append(gap);
        }
        const wick = svg('line', {x1:x, x2:x, y1:geometry.priceY(c.high), y2:geometry.priceY(c.low), stroke:colour, 'stroke-width':1, 'vector-effect':'non-scaling-stroke'});
        const top = Math.min(geometry.priceY(c.open), geometry.priceY(c.price));
        const height = Math.max(1, Math.abs(geometry.priceY(c.open) - geometry.priceY(c.price)));
        const body = svg('rect', {x:x - geometry.slot * .3, y:top, width:geometry.slot * .6, height, fill:colour});
        const title = svg('title', {}); title.textContent = `${utc(c.epoch + STRATEGY_PERIOD)} close · O ${c.open.toFixed(5)} H ${c.high.toFixed(5)} L ${c.low.toFixed(5)} C ${c.price.toFixed(5)}`;
        body.append(title); candleGroup.append(wick, body);
      });
      function drawAverage(period, id) {
        const values = averages[period];
        let path = '', connected = false;
        shown.forEach((c, i) => {
          if (values[i] === null) { connected = false; return; }
          if (i && (c.breakBefore || c.epoch - shown[i - 1].epoch !== STRATEGY_PERIOD)) connected = false;
          path += `${connected ? 'L' : 'M'}${geometry.xAt(i).toFixed(2)} ${geometry.priceY(values[i]).toFixed(2)} `;
          connected = true;
        });
        el(id).setAttribute('d', path);
      }
      drawAverage(5, 'strategy-fast'); drawAverage(20, 'strategy-slow');
      const levels = el('price-levels'), pivots = el('price-swings');
      levels.replaceChildren(); pivots.replaceChildren();
      if (el('price-action-toggle').checked) {
        const firstIndex = candles.length - shown.length;
        for (const swing of action.swings) {
          const index = swing.confirmation - firstIndex;
          if (index < 0 || index >= shown.length || swing.price < geometry.low || swing.price > geometry.high) continue;
          const x = geometry.xAt(index), y = geometry.priceY(swing.price);
          const marker = svg('polygon', {points:`${x},${y-6} ${x+6},${y} ${x},${y+6} ${x-6},${y}`, fill:swing.type === 'high' ? '#7765a2' : '#447d9f', stroke:'#fff', 'stroke-width':1, 'vector-effect':'non-scaling-stroke'});
          const title = svg('title', {}); title.textContent = `Swing ${swing.type} ${swing.price.toFixed(5)} · confirmed ${utc(candles[swing.confirmation].epoch + STRATEGY_PERIOD)}`;
          marker.append(title); pivots.append(marker);
        }
        for (const level of [action.high, action.low]) {
          if (!level || level.price < geometry.low || level.price > geometry.high) continue;
          const start = Math.max(0, level.confirmation - firstIndex);
          const y = geometry.priceY(level.price);
          const line = svg('line', {x1:geometry.xAt(start), x2:800, y1:y, y2:y, stroke:level.type === 'high' ? '#7765a2' : '#447d9f', 'stroke-width':1.2, 'stroke-dasharray':'6 4', 'vector-effect':'non-scaling-stroke'});
          const title = svg('title', {}); title.textContent = `Latest confirmed swing ${level.type} ${level.price.toFixed(5)}`;
          line.append(title); levels.append(line);
        }
      }
      for (const signal of signals) {
        const index = shown.findIndex(c => c.epoch === signal.epoch);
        if (index < 0) continue;
        const x = geometry.xAt(index), y = geometry.priceY(signal.price), direction = signal.direction === 'CALL' ? -1 : 1;
        const marker = svg('polygon', {points:`${x},${y + direction * 9} ${x - 8},${y - direction * 6} ${x + 8},${y - direction * 6}`, fill:signal.direction === 'CALL' ? '#347c43' : '#bd594d', stroke:'#fff', 'stroke-width':2, 'vector-effect':'non-scaling-stroke'});
        const title = svg('title', {}); title.textContent = `Hypothetical ${signal.direction} · ${utc(signal.time)} · ${signal.price.toFixed(5)}`;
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
  el('strategy-range').addEventListener('change', () => { if (savedCandles.length) renderStrategy(savedCandles); });
  el('price-action-toggle').addEventListener('change', () => { if (savedCandles.length) renderStrategy(savedCandles); });
  el('strategy-retry').addEventListener('click', () => {
    available = null;
    updateStatus();
    el('strategy-diagnostic').textContent = 'Chart version 8 · Reconnecting to public candle data.';
    el('chart-reconnect').click();
  });
  window.strategyChart = {handleCandles, unavailable, updateStatus};
}
