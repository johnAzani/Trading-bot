'use strict';
const $ = id => document.getElementById(id);
const sample = ['timestamp,bid,ask'];
// Deterministic fabricated sequence, not market data or a benchmark.
for (let i=0;i<100;i++) {
  const mid=100+Math.sin(i/5)*3+i*.04;
  sample.push(`${new Date(Date.UTC(2025,0,1,0,0,i)).toISOString()},${(mid-.1).toFixed(4)},${(mid+.1).toFixed(4)}`);
}
let text=sample.join('\n'), selection=0;
$('example').addEventListener('click',()=>{ selection++; text=sample.join('\n'); $('file').value=''; $('source').textContent='Invented example selected'; });
$('file').addEventListener('change', async e=>{
  const current=++selection, f=e.target.files[0]; text='';
  if (!f) { $('source').textContent='No file selected'; return; }
  if (f.size>10000000) { $('source').textContent='File too large'; return; }
  try { const read=await f.text(); if (current===selection) { text=read; $('source').textContent=`Selected ${f.name} (local only)`; } }
  catch { if (current===selection) $('source').textContent='Could not read file'; }
});
$('run').addEventListener('click',()=>{
  $('trades').replaceChildren(); $('metrics').textContent=''; $('uncertainty').textContent='';
  try {
    const p={fast:5,slow:20};
    for(const key of ['units','stop','beTrigger','beBuffer','trailTrigger','trailDistance','slippage','commission']) {
      if (!$(key).value.trim()) throw Error('All assumption fields are required.');
      p[key]=Number($(key).value);
    }
    const quotes=TrailingResearch.parseCsv(text,Number($('gap').value));
    const result=TrailingResearch.simulate(quotes,p);
    const wins=result.trades.filter(t=>t.pnl>0).length, losses=result.trades.filter(t=>t.pnl<0).length;
    $('summary').textContent=`PAPER ONLY · ${result.rows} quotes · ${result.trades.length} hypothetical trades (${wins} positive, ${losses} negative) · net ${result.net.toFixed(4)} P&L units · maximum realized drawdown ${result.drawdown.toFixed(4)} · ${result.skipped} entries skipped because initial stop was already crossed or invalid. Not actual Deriv results.`;
    const stats=TrailingResearch.summarize(result.trades);
    const n = x => x===null ? 'not defined' : x.toFixed(4);
    const pct = x => (x*100).toFixed(1)+'%';
    $('metrics').textContent=stats.count
      ? `Observed net win rate ${pct(stats.winRate)} (research target 95%); ${stats.wins} positive, ${stats.losses} negative, ${stats.flats} flat; ${stats.forced} forced at sample end. Average net per trade ${n(stats.expectancy)}, average win ${n(stats.averageWin)}, average loss ${n(stats.averageLoss)}, profit factor ${n(stats.profitFactor)}. P&L units are illustrative.`
      : 'No closed trades: win rate, average per trade and profit factor are not defined.';
    $('uncertainty').textContent=stats.count
      ? `Illustrative 95% Wilson interval for the observed net win rate: ${pct(stats.interval[0])}–${pct(stats.interval[1])}. Assumes independent, identically distributed trades; not reliable after tuning or for dependent trades and not a prediction. Sample-end closures and fabricated or unsuitable data can distort results.`
      : '';
    if (result.trades.length>200) $('summary').textContent+=' Showing first 200 trades only.';
    for (const t of result.trades.slice(0,200)) {
      const tr=document.createElement('tr');
      for(const value of [t.side,new Date(t.opened).toISOString(),new Date(t.closed).toISOString(),t.entry.toFixed(4),t.exit.toFixed(4),t.finalStop.toFixed(4),t.pnl.toFixed(4),t.reason]) { const td=document.createElement('td'); td.textContent=value; tr.appendChild(td); }
      $('trades').appendChild(tr);
    }
  } catch(e) { $('summary').textContent=`Cannot run replay: ${e.message}`; }
});
