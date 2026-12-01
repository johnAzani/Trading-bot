/* Offline, illustrative linear-price replay. Not an execution adapter. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TrailingResearch = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const MAX_ROWS = 100000;
  function parseCsv(text, maxGapSeconds) {
    if (typeof text !== 'string' || text.length > 10000000) throw Error('File must be text and at most 10 MB.');
    if (!Number.isFinite(maxGapSeconds) || maxGapSeconds < 1 || maxGapSeconds > 86400) throw Error('Maximum gap must be 1–86400 seconds.');
    const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    if (lines.length < 3 || lines.length > MAX_ROWS + 1) throw Error('Supply 2–100,000 quote rows.');
    if (lines[0].trim().toLowerCase() !== 'timestamp,bid,ask') throw Error('Header must be timestamp,bid,ask, in that order.');
    const out = [];
    for (let i=1; i<lines.length; i++) {
      const cells = lines[i].split(',').map(x => x.trim());
      // Require explicit UTC. Reject non-standard/ambiguous timestamps and numeric forms.
      if (cells.length !== 3 || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(cells[0]) ||
          !cells.slice(1).every(x => /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(x))) throw Error(`Invalid quote at row ${i+1}.`);
      const ms = Date.parse(cells[0]), bid = Number(cells[1]), ask = Number(cells[2]);
      if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,19) !== cells[0].slice(0,19) ||
          !Number.isFinite(bid) || !Number.isFinite(ask) || bid <= 0 || ask < bid || ask > 1e9)
        throw Error(`Invalid UTC timestamp or prices at row ${i+1}.`);
      if (out.length && (ms <= out[out.length-1].ms || ms - out[out.length-1].ms > maxGapSeconds * 1000))
        throw Error(`Out-of-order timestamp or gap above limit at row ${i+1}.`);
      out.push({ms, bid, ask});
    }
    return out;
  }
  function simulate(quotes, p) {
    const fields = ['units','stop','beTrigger','beBuffer','trailTrigger','trailDistance','slippage','commission'];
    if (!p || fields.some(k => typeof p[k] !== 'number' || !Number.isFinite(p[k]) || p[k] < 0 || p[k] > 1e9) ||
        p.units <= 0 || p.stop <= 0 || p.beTrigger <= 0 || p.trailTrigger <= 0 || p.trailDistance <= 0 ||
        p.beBuffer >= p.beTrigger * p.stop || !Number.isInteger(p.fast) || !Number.isInteger(p.slow) ||
        p.fast < 1 || p.slow <= p.fast || p.slow > 1000)
      throw Error('Invalid parameters. Positive units, stop, triggers and trailing distance required; break-even buffer must be below its trigger distance.');
    if (!Array.isArray(quotes) || quotes.length < p.slow + 2 || quotes.length > MAX_ROWS) throw Error('Need at least slow window plus 2 quote rows.');
    for (let i=0;i<quotes.length;i++) {
      const q=quotes[i];
      if (!q || !Number.isFinite(q.ms) || !Number.isFinite(q.bid) || !Number.isFinite(q.ask) || q.bid <= 0 || q.ask < q.bid || q.ask > 1e9 || (i && q.ms <= quotes[i-1].ms)) throw Error('Invalid or unordered quote data.');
    }
    let pos=null, pending=0, relation=null, mids=[], trades=[], skipped=0, net=0, peak=0, drawdown=0;
    function close(q, reason) {
      const price = pos.side === 1 ? q.bid-p.slippage : q.ask+p.slippage;
      if (price <= 0) throw Error('Slippage produces non-positive execution price.');
      const pnl=(price-pos.entry)*pos.side*p.units-p.commission;
      net+=pnl; peak=Math.max(peak,net); drawdown=Math.max(drawdown,peak-net);
      trades.push({side:pos.side===1?'long':'short', signal:pos.signal, opened:pos.opened, closed:q.ms,
        entry:pos.entry, exit:price, finalStop:pos.stop, pnl, reason});
      pos=null;
    }
    for (let i=0; i<quotes.length; i++) {
      const q=quotes[i]; let closed=false;
      // Signals use previous rows; never enter on the signal row or final row.
      if (pending && !pos && i < quotes.length-1) {
        const entry=pending===1?q.ask+p.slippage:q.bid-p.slippage;
        const stop=entry-pending*p.stop;
        const executable=pending===1?q.bid:q.ask;
        if (entry <= 0 || stop <= 0 || (pending===1?executable<=stop:executable>=stop)) skipped++;
        else pos={side:pending,entry,stop,opened:q.ms,signal:quotes[i-1].ms};
      }
      pending=0;
      if (pos) {
        const mark=pos.side===1?q.bid:q.ask;
        if (pos.side===1 ? mark<=pos.stop : mark>=pos.stop) { close(q,'stop'); closed=true; }
        else {
          const favorable=(mark-pos.entry)*pos.side;
          // A stop adjustment becomes effective on the next observed quote.
          if (favorable>=p.beTrigger*p.stop) {
            const be=pos.entry+pos.side*p.beBuffer;
            pos.stop=pos.side===1?Math.max(pos.stop,be):Math.min(pos.stop,be);
          }
          if (favorable>=p.trailTrigger*p.stop) {
            const trail=mark-pos.side*p.trailDistance*p.stop;
            pos.stop=pos.side===1?Math.max(pos.stop,trail):Math.min(pos.stop,trail);
          }
        }
      }
      mids.push((q.bid+q.ask)/2);
      if (mids.length>=p.slow) {
        const slow=mids.slice(-p.slow).reduce((a,b)=>a+b,0)/p.slow;
        const fast=mids.slice(-p.fast).reduce((a,b)=>a+b,0)/p.fast;
        const r=fast>slow?1:fast<slow?-1:0;
        if (r) {
          // No reversal/overlapping positions; ignore signals while open or stopped.
          if (relation!==null && r!==relation && !pos && !closed) pending=r;
          relation=r;
        }
      }
    }
    if (pos) close(quotes[quotes.length-1], 'end of sample');
    return {trades, net, drawdown, skipped, rows:quotes.length};
  }
  // Descriptive net P&L metrics. Flat outcomes count in the total denominator.
  // Wilson is an illustrative binomial interval, not valid inference for
  // dependent trades or strategies selected by repeated trials.
  function summarize(trades) {
    if (!Array.isArray(trades) || trades.some(t => !t || !Number.isFinite(t.pnl))) throw Error('Invalid trade results.');
    let wins=0, losses=0, flats=0, grossProfit=0, grossLoss=0, forced=0;
    for (const t of trades) {
      if (t.pnl>0) { wins++; grossProfit+=t.pnl; }
      else if (t.pnl<0) { losses++; grossLoss-=t.pnl; }
      else flats++;
      if (t.reason==='end of sample') forced++;
    }
    const count=trades.length, net=grossProfit-grossLoss;
    let interval=null;
    if (count) {
      const z=1.959963984540054, phat=wins/count, z2=z*z, denominator=1+z2/count;
      const center=(phat+z2/(2*count))/denominator;
      const half=z*Math.sqrt((phat*(1-phat)/count)+(z2/(4*count*count)))/denominator;
      interval=[Math.max(0,center-half), Math.min(1,center+half)];
    }
    return {count,wins,losses,flats,forced,net,grossProfit,grossLoss,
      winRate:count?wins/count:null, expectancy:count?net/count:null,
      averageWin:wins?grossProfit/wins:null, averageLoss:losses?grossLoss/losses:null,
      profitFactor:grossLoss>0?grossProfit/grossLoss:null, interval};
  }
  return {parseCsv, simulate, summarize};
});
