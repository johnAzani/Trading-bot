'use strict';
// Public issue metadata only. Never polls the broker or submits trading requests.
(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DemoJournalView = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function() {
  function parseIssue(item) {
    if (!item || typeof item.title !== 'string' || !item.title.startsWith('demo-trade-v1:') ||
        item.pull_request || !Number.isSafeInteger(item.number) || item.number <= 0 ||
        !['open','closed'].includes(item.state) || typeof item.body !== 'string' || item.body.length > 10000) return null;
    let body;
    try { body=JSON.parse(item.body); } catch (_) { return null; }
    if (!body || body.version !== 1 || body.symbol !== 'R_100' || !['reserved','purchased','settled'].includes(body.status) ||
        !['CALL','PUT'].includes(body.direction) || !Number.isSafeInteger(body.candle) || body.candle < 0 || body.candle > 9999999999) return null;
    // Never report a reservation or manually closed issue as a confirmed purchase/settlement.
    let state='Needs manual review';
    if (item.state==='open' && body.status==='purchased') state='Purchased; journal still open';
    if (item.state==='closed' && body.status==='settled') state='Reconciled; journal closed';
    if (item.state==='open' && body.status==='reserved') state='Reserved; purchase outcome unknown';
    const updated = typeof item.updated_at === 'string' ? Date.parse(item.updated_at) : NaN;
    const profit = body.profit_usd;
    const safeProfit = state==='Reconciled; journal closed' && typeof profit==='string' &&
      /^-?\d{1,6}(?:\.\d{1,8})?$/.test(profit) ? profit : null;
    return {number:item.number, direction:body.direction, state, candle:body.candle,
      updated:Number.isFinite(updated) ? updated : null, profit:safeProfit};
  }
  function latest(items) {
    if (!Array.isArray(items) || items.length > 100) throw Error('Invalid journal response');
    return items.map(parseIssue).filter(Boolean).sort((a,b)=>(b.updated ?? -1)-(a.updated ?? -1))[0] || null;
  }
  return {parseIssue,latest};
});

if (typeof document !== 'undefined' && document.getElementById('journal-refresh')) {
  const status=document.getElementById('journal-status'), btn=document.getElementById('journal-refresh');
  const link=document.getElementById('journal-entry');
  let refreshing=false;
  async function refreshJournal() {
    if (refreshing) return;
    refreshing=true; btn.disabled=true; status.textContent='Checking public journal…'; link.hidden=true;
    try {
      const res=await fetch('https://api.github.com/repos/johnAzani/Trading-bot/issues?state=all&sort=updated&direction=desc&per_page=100', {headers:{Accept:'application/vnd.github+json'},cache:'no-store'});
      if (!res.ok) throw Error('Unavailable');
      const entry=DemoJournalView.latest(await res.json());
      if (!entry) status.textContent='No matching Volatility 100 record found in the latest 100 updated issues. This does not prove there is no trade or open position.';
      else {
        const timestamp = entry.updated===null ? 'update time unavailable' : new Date(entry.updated).toISOString().replace('T',' ').slice(0,19)+' UTC';
        const signal = new Date((entry.candle+300)*1000).toISOString().replace('T',' ').slice(0,19)+' UTC';
        status.textContent=`${entry.state} · ${entry.direction} · signal candle closed ${signal} · journal updated ${timestamp}` +
          (entry.profit===null?'':` · recorded virtual P&L $${entry.profit}`);
        link.href=`https://github.com/johnAzani/Trading-bot/issues/${entry.number}`; link.hidden=false;
      }
    } catch (_) {
      status.textContent='Public journal unavailable. Check GitHub and Deriv demo history directly; do not assume there is no trade.';
    } finally { btn.disabled=false; refreshing=false; }
  }
  btn.addEventListener('click',refreshJournal);
  refreshJournal();
  setInterval(refreshJournal,60000);
}
