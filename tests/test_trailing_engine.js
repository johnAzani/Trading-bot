'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseCsv,simulate}=require('../docs/trailing-engine.js');
const p={fast:1,slow:2,units:1,stop:1,beTrigger:1,beBuffer:.1,trailTrigger:1,trailDistance:.5,slippage:0,commission:0};
const q=xs=>xs.map((x,i)=>({ms:i*1000,bid:x-.1,ask:x+.1}));
const almost=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,`${a} != ${b}`);

test('long entry on next quote, trailing ratchets and stop fills at observed bid',()=>{
  const r=simulate(q([10,9,10,10,12,11,10]),p), t=r.trades[0];
  assert.equal(t.side,'long'); assert.equal(t.signal,2000); assert.equal(t.opened,3000); assert.equal(t.closed,5000);
  almost(t.entry,10.1); almost(t.finalStop,11.4); almost(t.exit,10.9); almost(t.pnl,.8); assert.equal(t.reason,'stop');
});
test('short uses bid entry and ask stop execution',()=>{
  const t=simulate(q([10,11,10,10,8,9,10]),p).trades[0];
  assert.equal(t.side,'short'); almost(t.entry,9.9); almost(t.finalStop,8.6); almost(t.exit,9.1); almost(t.pnl,.8);
});
test('gap through profitable trailing stop can lose more than intended risk',()=>{
  const r=simulate(q([10,9,10,10,12,8,10]),p);
  almost(r.trades[0].exit,7.9); almost(r.net,-2.2); almost(r.drawdown,2.2);
});
test('adverse slippage and commission reduce result on both sides',()=>{
  const zero=simulate(q([10,9,10,10,12,11,10]),p).net;
  const costly=simulate(q([10,9,10,10,12,11,10]),{...p,slippage:.1,commission:.3}).net;
  almost(zero-costly,.5);
});
test('stop is checked before adjusting to the current quote and is never loosened',()=>{
  const t=simulate(q([10,9,10,10,12,11.6,11.2,12]),p).trades[0];
  almost(t.finalStop,11.4); assert.equal(t.closed,6000);
});
test('end-of-sample exit explicitly marked and entry not on final quote',()=>{
  const r=simulate(q([10,9,10,10,10]),{...p,trailTrigger:100,beTrigger:100});
  assert.equal(r.trades[0].reason,'end of sample'); assert.equal(r.trades[0].closed,4000);
  assert.equal(simulate(q([10,9,8,9]),p).trades.length,0);
});
test('skips entries whose initial stop is already crossed by spread',()=>{
  const r=simulate(q([10,9,10,10,12,11]),{...p,stop:.1,beBuffer:0});
  assert.equal(r.trades.length,0); assert.equal(r.skipped,1);
});
test('missing or invalid assumptions, malformed quotes fail closed',()=>{
  for (const changes of [{stop:0},{beTrigger:0},{beBuffer:2},{slippage:NaN},{units:Infinity},{slow:1},{fast:0},{commission:-1}])
    assert.throws(()=>simulate(q([10,9,10,10]),{...p,...changes}));
  assert.throws(()=>simulate(q([10,9,10,10]).reverse(),p));
});
test('CSV strictly verifies UTC, order, gap, price and format',()=>{
  const good='timestamp,bid,ask\n2025-01-01T00:00:00Z,10,11\n2025-01-01T00:00:01Z,11,12';
  assert.equal(parseCsv(good,1).length,2);
  for (const bad of [good.replace('00:00:01Z','00:00:00Z'),good.replace('00:00:01Z','00:00:02Z'),good.replace('2025-01-01','2025-02-30'),good.replace('00Z','00+01:00'),good.replace('10,11','12,11'),good.replace('10,11','NaN,11'),good.replace('timestamp,bid,ask','timestamp,mid,ask')]) assert.throws(()=>parseCsv(bad,1));
});
test('price break-even does not guarantee positive net after commission or gap',()=>{
  const t=simulate(q([10,9,10,10,11.3,10.5,10]),{...p,trailTrigger:99,commission:.7}).trades[0];
  almost(t.finalStop,10.2); assert.ok(t.pnl<0);
});

test('summary measures net trade outcomes with flat trades in denominator',()=>{
  const s=require('../docs/trailing-engine.js').summarize([{pnl:1},{pnl:1},{pnl:0},{pnl:-3,reason:'end of sample'}]);
  assert.deepEqual([s.count,s.wins,s.losses,s.flats,s.forced],[4,2,1,1,1]);
  almost(s.winRate,.5); almost(s.net,-1); almost(s.expectancy,-.25);
  almost(s.averageWin,1); almost(s.averageLoss,3); almost(s.profitFactor,2/3);
  almost(s.interval[0],.15003898915214947); almost(s.interval[1],.8499610108478506);
});
test('high winning percentage does not imply positive profitability',()=>{
  const s=require('../docs/trailing-engine.js').summarize([...Array.from({length:95},()=>({pnl:1})),...Array.from({length:5},()=>({pnl:-30}))]);
  almost(s.winRate,.95); almost(s.net,-55); assert.ok(s.profitFactor<1); assert.ok(s.interval[0]<.95);
});
test('undefined and boundary metrics are explicit',()=>{
  const {summarize}=require('../docs/trailing-engine.js');
  const empty=summarize([]); assert.equal(empty.winRate,null); assert.equal(empty.interval,null); assert.equal(empty.expectancy,null);
  const all=summarize(Array.from({length:100},()=>({pnl:1})));
  assert.equal(all.profitFactor,null); almost(all.interval[0],.9630065017930143); almost(all.interval[1],1);
  const none=summarize(Array.from({length:100},()=>({pnl:-1})));
  almost(none.interval[0],0); almost(none.interval[1],.03699349820698568); assert.equal(none.averageWin,null);
  assert.throws(()=>summarize([{pnl:NaN}]));
});
