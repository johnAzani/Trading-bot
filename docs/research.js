'use strict';

// Public-data research only. Nothing in this file sends authentication or orders.
(function () {
  const MARKETS = Object.freeze({frxEURUSD: {name:'EUR/USD', maxPrice:1000n}, R_100: {name:'Volatility 100 (R_100)', maxPrice:1000000000n}});
  const PERIOD = 300, WARMUP = 25, MAX_PAGE_CANDLES = 5000, MAX_TOTAL_CANDLES = 27000, MAX_PAGES = 16;
  const source = typeof module !== 'undefined' && module.exports ? require('./strategy.js') : {completedCandles, findSignals};

  function bounds(now, days) {
    if (!Number.isFinite(now) || ![7, 14, 30, 90].includes(days)) throw new Error('Invalid study window');
    const end = Math.floor(now / PERIOD) * PERIOD;
    const start = end - days * 86400;
    if (start <= WARMUP * PERIOD) throw new Error('Invalid clock');
    return {start, end, requestStart: start - WARMUP * PERIOD, split: start + (end - start) * .7};
  }
  function countSignals(signals) {
    const result = {total: signals.length, matched: 0, opposite: 0, flat: 0, unavailable: 0};
    for (const signal of signals) {
      if (signal.comparison === null) result.unavailable++;
      else if (signal.comparison === 'Unchanged') result.flat++;
      else if ((signal.direction === 'CALL' && signal.comparison === 'Higher') || (signal.direction === 'PUT' && signal.comparison === 'Lower')) result.matched++;
      else result.opposite++;
    }
    return result;
  }
  function analyze(raw, now, days, horizonMinutes = 15, market = 'frxEURUSD') {
    if (!Object.hasOwn(MARKETS, market)) throw new Error('Invalid market');
    const period = bounds(now, days);
    if (![5, 15].includes(horizonMinutes)) throw new Error('Invalid comparison horizon');
    const steps = horizonMinutes / 5;
    if (!Array.isArray(raw) || raw.length > MAX_TOTAL_CANDLES) throw new Error('Invalid candle response');
    const normalized = source.completedCandles(raw, period.end, MARKETS[market].maxPrice);
    const candles = normalized.filter(c => c.epoch >= period.start && c.epoch + PERIOD <= period.end);
    // Restrict the source to the requested warm-up and study period. The last
    // incomplete candle is excluded, so its future close cannot be used.
    const input = normalized.filter(c => c.epoch >= period.requestStart && c.epoch + PERIOD <= period.end);
    const byEpoch = new Map(input.map(c => [c.epoch, c]));
    // An off-grid bar inside any target interval can represent a partial bar.
    // Check the entire interval, including after the last aligned candle open.
    const offgridIntervals = new Set(raw.filter(c => c && Number.isSafeInteger(c.epoch) && c.epoch % PERIOD !== 0)
      .map(c => Math.floor(c.epoch / PERIOD) * PERIOD));
    const signals = source.findSignals(input).filter(s => s.time >= period.start && s.time <= period.end).map(signal => {
      const origin = byEpoch.get(signal.epoch);
      let later = null, contiguous = true;
      // Each future five-minute candle must exist and be contiguous; a market
      // reopening or skipped off-grid bar makes the outcome unavailable.
      for (let step = 1; step <= steps; step++) {
        const candle = byEpoch.get(signal.epoch + step * PERIOD);
        if (!candle || candle.breakBefore || offgridIntervals.has(candle.epoch)) { contiguous = false; break; }
        later = candle;
      }
      const comparison = !contiguous || !later ? null : later.close > origin.close ? 'Higher'
        : later.close < origin.close ? 'Lower' : 'Unchanged';
      return {...signal, comparison, nextPrice: comparison === null ? null : later.price};
    });
    const early = signals.filter(s => s.time < period.split).map(s =>
      s.time + horizonMinutes * 60 > period.split ? {...s, comparison: null, nextPrice: null} : s);
    const later = signals.filter(s => s.time >= period.split);
    const daily = new Map();
    for (const signal of signals) {
      const day = new Date(signal.time * 1000).toISOString().slice(0, 10);
      if (!daily.has(day)) daily.set(day, []);
      daily.get(day).push(signal);
    }
    let gaps = 0;
    for (let i = 1; i < candles.length; i++) {
      if (candles[i].breakBefore || candles[i].epoch - candles[i - 1].epoch !== PERIOD) gaps++;
    }
    const offgrid = raw.filter(c => c && Number.isSafeInteger(c.epoch) && c.epoch >= period.start && c.epoch < period.end && c.epoch % PERIOD !== 0).length;
    return {
      ...period, days, horizonMinutes, market, signals, totals: countSignals(signals), earlier: countSignals(early), later: countSignals(later),
      daily: [...daily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, values]) => ({day, ...countSignals(values)})),
      candleCount: candles.length, firstClose: candles.length ? candles[0].epoch + PERIOD : null,
      lastClose: candles.length ? candles[candles.length - 1].epoch + PERIOD : null,
      startMissingSlots: candles.length ? Math.max(0, (candles[0].epoch - period.start) / PERIOD) : (period.end - period.start) / PERIOD,
      endMissingSlots: candles.length ? Math.max(0, (period.end - candles[candles.length - 1].epoch - PERIOD) / PERIOD) : (period.end - period.start) / PERIOD,
      earlierCandles: candles.filter(c => c.epoch + PERIOD < period.split).length,
      laterCandles: candles.filter(c => c.epoch + PERIOD >= period.split).length,
      expectedSlots: (period.end - period.start) / PERIOD,
      unobserved: Math.max(0, (period.end - period.start) / PERIOD - candles.length), gaps, offgrid,
    };
  }
  function csv(report) {
    const rows = [['market','signal_time_utc','hypothetical_contract','horizon_minutes','signal_close','target_close_time_utc','target_candle_close','price_direction_comparison']];
    for (const signal of report.signals) rows.push([
      report.market, new Date(signal.time * 1000).toISOString(), signal.direction, report.horizonMinutes, signal.price,
      new Date((signal.time + report.horizonMinutes * 60) * 1000).toISOString(),
      signal.nextPrice === null ? '' : signal.nextPrice, signal.comparison || 'unavailable',
    ]);
    return rows.map(row => row.join(',')).join('\r\n') + '\r\n';
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = {bounds, countSignals, analyze, csv};
  if (typeof document === 'undefined' || !document.getElementById('study-run')) return;

  const el = id => document.getElementById(id);
  const utc = epoch => new Date(epoch * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  let report = null, controller = null;
  function readPublicCandles(period, signal, market) {
    return new Promise((resolve, reject) => {
      let ws, finished = false, timer, overallTimer, cursor = period.end, requestId = 0, pages = 0;
      const collected = new Map();
      const onAbort = () => finish(new Error('Study cancelled.'));
      function finish(error, data) {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        clearTimeout(overallTimer);
        signal.removeEventListener('abort', onAbort);
        if (ws) { ws.onclose = null; ws.close(); }
        if (error) reject(error); else resolve(data);
      }
      function requestPage() {
        if (finished) return;
        if (cursor <= period.requestStart || pages >= MAX_PAGES) {
          finish(null, {candles: [...collected.values()].sort((a, b) => a.epoch - b.epoch), limitReached: pages >= MAX_PAGES && cursor > period.requestStart});
          return;
        }
        pages++; requestId++;
        el('study-status').textContent = `Requesting public ${MARKETS[market].name} history · page ${pages} of up to ${MAX_PAGES}…`;
        try {
          ws.send(JSON.stringify({ticks_history: market, start: period.requestStart, end: String(cursor), count: MAX_PAGE_CANDLES, style: 'candles', granularity: PERIOD, req_id: requestId}));
          clearTimeout(timer);
          timer = setTimeout(() => finish(new Error('The data request timed out. Please try again.')), 25000);
        } catch (_) { finish(new Error('Could not send the market-data request.')); }
      }
      try {
        signal.addEventListener('abort', onAbort, {once: true});
        if (signal.aborted) { onAbort(); return; }
        overallTimer = setTimeout(() => finish(new Error('The study took too long. Please try again.')), 120000);
        ws = new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');
        timer = setTimeout(() => finish(new Error('The data request timed out. Please try again.')), 25000);
        ws.onopen = requestPage;
        ws.onmessage = event => {
          let data;
          try { data = JSON.parse(event.data); } catch (_) { finish(new Error('Deriv returned unreadable data.')); return; }
          if (!data || data.req_id !== requestId) return;
          if (data.error) { finish(new Error('Deriv could not provide the requested history. Try a shorter window later.')); return; }
          if (data.msg_type !== 'candles' || !Array.isArray(data.candles) || data.candles.length > MAX_PAGE_CANDLES) { finish(new Error('Deriv returned an unexpected history response.')); return; }
          clearTimeout(timer);
          let earliest = cursor;
          for (const candle of data.candles) {
            if (!candle || !Number.isSafeInteger(candle.epoch) || candle.epoch < 0) { finish(new Error('Deriv returned an unexpected history response.')); return; }
            // Each earlier page ends at the previous page's first candle.
            // Exclude the boundary candle and never replace newer page data.
            if (candle.epoch >= period.requestStart && candle.epoch < cursor) {
              earliest = Math.min(earliest, candle.epoch);
              if (!collected.has(candle.epoch)) collected.set(candle.epoch, candle);
            }
          }
          if (collected.size > MAX_TOTAL_CANDLES) { finish(new Error('Deriv returned an unexpected history response.')); return; }
          // A first off-grid partial candle within one interval of the requested
          // start cannot hide an earlier complete aligned candle in the window.
          if (earliest >= cursor || earliest <= period.requestStart + PERIOD) {
            finish(null, {candles: [...collected.values()].sort((a, b) => a.epoch - b.epoch), limitReached: false});
            return;
          }
          // Only request older history to a full candle boundary. An off-grid
          // boundary could otherwise return a partially formed earlier candle.
          const nextCursor = Math.ceil(earliest / PERIOD) * PERIOD;
          if (nextCursor >= cursor) {
            finish(null, {candles: [...collected.values()].sort((a, b) => a.epoch - b.epoch), limitReached: false});
            return;
          }
          cursor = nextCursor;
          requestPage();
        };
        ws.onerror = () => finish(new Error('Could not connect to public market data.'));
        ws.onclose = () => finish(new Error('The market-data connection closed before the response.'));
      } catch (_) { finish(new Error('Could not open the market-data connection.')); }
    });
  }

  function show(value) { return value === null ? 'Not returned' : utc(value); }
  function splitText(stats) { return `${stats.total} signals · ${stats.matched} with · ${stats.opposite} against · ${stats.flat} flat · ${stats.unavailable} unavailable`; }
  function render(r) {
    el('study-requested').textContent = `${MARKETS[r.market].name} · requested ${r.days} calendar days ending ${utc(r.end)} · ${r.horizonMinutes}-minute close comparison.`;
    el('coverage-warning').textContent = !r.candleCount
      ? 'No completed candles returned. This study cannot assess the requested window.'
      : r.unobserved
        ? `Coverage is incomplete or markets were closed: ${r.unobserved} of ${r.expectedSlots} time slots have no returned candle. ${r.startMissingSlots} are at the start and ${r.endMissingSlots} at the end. Closures, provider limits and missing data cannot be distinguished; do not assume the full period was covered.`
        : 'A candle was returned for each requested time slot. This does not verify data accuracy or strategy performance.';
    el('stat-signals').textContent = r.totals.total;
    el('stat-matched').textContent = r.totals.matched;
    el('stat-opposite').textContent = r.totals.opposite;
    el('stat-unavailable').textContent = `${r.totals.flat} / ${r.totals.unavailable}`;
    el('quality-requested').textContent = `${utc(r.start)} – ${utc(r.end)}`;
    el('quality-actual').textContent = `${show(r.firstClose)} – ${show(r.lastClose)}`;
    el('quality-candles').textContent = `${r.candleCount} / ${r.expectedSlots} possible slots`;
    el('quality-missing').textContent = r.unobserved;
    el('quality-gaps').textContent = r.gaps;
    el('quality-offgrid').textContent = r.offgrid;
    el('study-split').textContent = `Time boundary: ${utc(r.split)} (UTC). Earlier signals whose target close is after this boundary are unavailable for the split comparison.`;
    el('split-earlier').textContent = `${r.earlierCandles} candles · ${splitText(r.earlier)}`;
    el('split-later').textContent = `${r.laterCandles} candles · ${splitText(r.later)}`;
    const table = el('study-daily'); table.replaceChildren();
    if (!r.daily.length) {
      const tr = document.createElement('tr'), td = document.createElement('td');
      td.colSpan = 6; td.textContent = 'No signals in the returned data.'; tr.append(td); table.append(tr);
    }
    for (const day of r.daily) {
      const tr = document.createElement('tr');
      for (const value of [day.day, day.total, day.matched, day.opposite, day.flat, day.unavailable]) {
        const td = document.createElement('td'); td.textContent = value; tr.append(td);
      }
      table.append(tr);
    }
    el('study-results').hidden = false;
  }
  el('study-run').addEventListener('click', async () => {
    const button = el('study-run'); button.disabled = true; report = null;
    controller = new AbortController();
    el('study-cancel').hidden = false;
    el('study-results').hidden = true;
    el('study-status').textContent = 'Requesting public candles from Deriv…';
    try {
      const now = Math.floor(Date.now() / 1000), days = Number(el('study-days').value), horizon = Number(el('study-horizon').value), market = el('study-market').value, period = bounds(now, days);
      if (!Object.hasOwn(MARKETS, market)) throw new Error('Invalid market');
      if (![5, 15].includes(horizon)) throw new Error('Invalid comparison horizon');
      const data = await readPublicCandles(period, controller.signal, market);
      report = analyze(data.candles, now, days, horizon, market);
      render(report);
      if (data.limitReached) el('coverage-warning').textContent += ' The 16-page request limit was reached before the start of the window; earlier history may be missing.';
      el('study-status').textContent = !report.candleCount ? 'No completed candles were returned for the selected window.' : report.unobserved ? 'Study complete, but some requested time slots have no candle. Review coverage before interpreting results.' : 'Study complete. Review the returned dates and data-quality notes.';
    } catch (error) {
      const messages = new Set(['Study cancelled.', 'The study took too long. Please try again.', 'The data request timed out. Please try again.', 'Could not send the market-data request.', 'Deriv returned unreadable data.', 'Deriv could not provide the requested history. Try a shorter window later.', 'Deriv returned an unexpected history response.', 'Could not connect to public market data.', 'The market-data connection closed before the response.', 'Could not open the market-data connection.']);
      el('study-status').textContent = `${messages.has(error.message) ? error.message : 'Candle data failed validation or could not be analyzed.'} No trades were sent.`;
    } finally { button.disabled = false; el('study-cancel').hidden = true; controller = null; }
  });
  el('study-cancel').addEventListener('click', () => { if (controller) controller.abort(); });
  window.addEventListener('pagehide', () => { if (controller) controller.abort(); });
  el('study-download').addEventListener('click', () => {
    if (!report) return;
    const url = URL.createObjectURL(new Blob([csv(report)], {type:'text/csv;charset=utf-8'}));
    const link = document.createElement('a'); link.href = url; link.download = `${report.market}-signal-study-${report.days}d-${report.horizonMinutes}min.csv`;
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
})();
