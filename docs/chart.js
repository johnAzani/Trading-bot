'use strict';

// Public, read-only market data. Never sends credentials, proposals or orders.
const CHART_URL = 'wss://api.derivws.com/trading/v1/options/ws/public';
const CHART_SYMBOL = 'R_100';
const CHART_LIMIT = 200;
const STALE_SECONDS = 60;

function validPoint(epoch, quote) {
  if (typeof epoch !== 'number' || !Number.isSafeInteger(epoch) || epoch <= 0) return null;
  if ((typeof quote !== 'number' && typeof quote !== 'string') || String(quote).trim() === '') return null;
  const price = Number(quote);
  if (!Number.isFinite(price) || price <= 0 || price > 1000000000) return null;
  // Reject far-future data, which could otherwise appear fresh indefinitely.
  if (epoch > Math.floor(Date.now() / 1000) + 30) return null;
  return {epoch, price};
}

function mergePoints(current, incoming) {
  const bySecond = new Map(current.map(point => [point.epoch, point]));
  for (const point of incoming) if (point) bySecond.set(point.epoch, point);
  return [...bySecond.values()].sort((a, b) => a.epoch - b.epoch).slice(-CHART_LIMIT);
}

function chartPaths(points) {
  if (points.length < 2) return null;
  const prices = points.map(point => point.price);
  const low = Math.min(...prices), high = Math.max(...prices);
  const pad = Math.max((high - low) * 0.15, high * 0.00001);
  const start = points[0].epoch, duration = Math.max(1, points[points.length - 1].epoch - start);
  const coordinates = points.map(point => ({x: (point.epoch - start) / duration * 800, y: 215 - (point.price - low + pad) / (high - low + 2 * pad) * 190}));
  const line = coordinates.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ');
  return {line, area: `${line} L800 240 L0 240 Z`, last: coordinates[coordinates.length - 1], high: high + pad, low: low - pad};
}

if (typeof module !== 'undefined' && module.exports) module.exports = {validPoint, mergePoints, chartPaths};

if (typeof document !== 'undefined') {
  const el = id => document.getElementById(id);
  const status = el('chart-status'), price = el('chart-price'), time = el('chart-time');
  const startLabel = el('chart-start'), endLabel = el('chart-end'), placeholder = el('chart-placeholder');
  const line = el('chart-line'), area = el('chart-area'), marker = el('chart-point');
  const button = el('chart-reconnect');
  let points = [], socket = null, retryTimer = null, connectionTimer = null, attempt = 0;
  let candleTimer = null, candleRequest = null, nextCandleRequest = 3;
  let connected = false, feedFailed = false, liveEpoch = null;
  const utc = epoch => new Date(epoch * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const shortTime = epoch => new Date(epoch * 1000).toISOString().slice(11, 19);

  function setStatus(text, kind) {
    status.textContent = text;
    status.className = `chart-status ${kind || ''}`;
  }
  function updateStatus() {
    if (feedFailed) { setStatus('Feed unavailable', 'offline'); return; }
    if (!connected) { setStatus('Reconnecting…', 'offline'); return; }
    if (!liveEpoch) { setStatus('Waiting for live tick', 'waiting'); return; }
    if (Date.now() / 1000 - liveEpoch > STALE_SECONDS) { setStatus('No recent ticks', 'waiting'); return; }
    setStatus('Receiving ticks', 'live');
  }
  function render() {
    const last = points[points.length - 1];
    if (!last) { placeholder.hidden = false; return; }
    price.textContent = last.price.toFixed(5);
    time.textContent = utc(last.epoch);
    startLabel.textContent = shortTime(points[0].epoch);
    endLabel.textContent = shortTime(last.epoch);
    const paths = chartPaths(points);
    if (!paths) { placeholder.textContent = 'Waiting for another tick…'; placeholder.hidden = false; return; }
    placeholder.hidden = true;
    line.setAttribute('d', paths.line);
    area.setAttribute('d', paths.area);
    el('chart-high').textContent = paths.high.toFixed(5);
    el('chart-low').textContent = paths.low.toFixed(5);
    marker.setAttribute('cx', paths.last.x);
    marker.setAttribute('cy', paths.last.y);
    marker.setAttribute('visibility', 'visible');
  }
  function onMessage(event) {
    let data;
    try { data = JSON.parse(event.data); } catch (_) { return; }
    if (!data || typeof data !== 'object') return;
    if (candleRequest !== null && data.req_id === candleRequest && typeof window !== 'undefined' && window.strategyChart) {
      clearTimeout(candleTimer);
      candleRequest = null;
      if (data.error) window.strategyChart.unavailable('rejected');
      else if (data.msg_type !== 'candles') window.strategyChart.unavailable('unexpected');
      else window.strategyChart.handleCandles(data.candles);
    }
    if (data.error && data.req_id === 2) {
      feedFailed = true;
      setStatus('Feed unavailable', 'offline');
      if (!points.length) placeholder.textContent = 'Market data unavailable. Try reconnecting later.';
      return;
    }
    if (data.req_id === 1 && data.msg_type === 'history' && data.history && Array.isArray(data.history.times) && Array.isArray(data.history.prices) && data.history.times.length === data.history.prices.length) {
      const history = data.history.times.slice(-CHART_LIMIT).map((epoch, index) => {
        const offset = Math.max(0, data.history.times.length - CHART_LIMIT);
        return validPoint(epoch, data.history.prices[index + offset]);
      });
      // Stream ticks take precedence over historical ticks at the same second.
      points = mergePoints(history.filter(Boolean), points);
      render();
    }
    if (data.msg_type === 'tick' && data.tick && data.tick.symbol === CHART_SYMBOL) {
      const point = validPoint(data.tick.epoch, data.tick.quote);
      if (!point) return;
      points = mergePoints(points, [point]);
      liveEpoch = Math.max(liveEpoch || 0, point.epoch);
      feedFailed = false;
      render();
      updateStatus();
    }
  }
  function connect() {
    clearTimeout(retryTimer);
    clearTimeout(connectionTimer);
    clearTimeout(candleTimer);
    candleRequest = null;
    if (socket) { socket.onclose = null; socket.close(); }
    connected = false; feedFailed = false; liveEpoch = null;
    setStatus('Connecting…', 'waiting');
    try {
      const current = new WebSocket(CHART_URL);
      socket = current;
      connectionTimer = setTimeout(() => { if (current.readyState === WebSocket.CONNECTING) current.close(); }, 15000);
      current.onopen = () => {
        clearTimeout(connectionTimer);
        connected = true; attempt = 0; updateStatus();
        current.send(JSON.stringify({ticks_history: CHART_SYMBOL, end: 'latest', count: CHART_LIMIT, style: 'ticks', req_id: 1}));
        current.send(JSON.stringify({ticks: CHART_SYMBOL, subscribe: 1, req_id: 2}));
        requestStrategyCandles();
      };
      current.onmessage = event => { if (socket === current) onMessage(event); };
      current.onerror = () => { current.close(); };
      current.onclose = () => {
        clearTimeout(connectionTimer);
        clearTimeout(candleTimer);
        candleRequest = null;
        connected = false; updateStatus();
        if (typeof window !== 'undefined' && window.strategyChart) window.strategyChart.unavailable('disconnected');
        if (!points.length) placeholder.textContent = 'Connection lost. Trying again…';
        const delay = Math.min(30000, 2000 * 2 ** Math.min(attempt++, 4));
        retryTimer = setTimeout(connect, delay);
      };
    } catch (_) {
      connected = false; setStatus('Feed unavailable', 'offline');
      if (typeof window !== 'undefined' && window.strategyChart) window.strategyChart.unavailable('disconnected');
      placeholder.textContent = 'Market data unavailable. Try reconnecting later.';
    }
  }
  function requestStrategyCandles() {
    if (socket && socket.readyState === WebSocket.OPEN && candleRequest === null && typeof window !== 'undefined' && window.strategyChart) {
      candleRequest = nextCandleRequest++;
      const requestId = candleRequest;
      try {
        socket.send(JSON.stringify({ticks_history: CHART_SYMBOL, end: 'latest', count: 220, style: 'candles', granularity: 300, req_id: requestId}));
        candleTimer = setTimeout(() => {
          if (candleRequest === requestId) {
            candleRequest = null;
            window.strategyChart.unavailable('timeout');
          }
        }, 15000);
      } catch (_) {
        candleRequest = null;
        window.strategyChart.unavailable('send');
      }
    }
  }
  button.addEventListener('click', () => { attempt = 0; connect(); });
  setInterval(() => { updateStatus(); if (typeof window !== 'undefined' && window.strategyChart) window.strategyChart.updateStatus(); }, 5000);
  setInterval(requestStrategyCandles, 30000);
  connect();
}
