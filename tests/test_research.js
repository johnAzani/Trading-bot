'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {bounds, countSignals, analyze, csv} = require('../docs/research.js');
const PERIOD = 300, NOW = 1700000100;
const candle = (epoch, close) => ({epoch,open:close,high:close,low:close,close});

test('study window is fixed and has warmup', () => {
  const b = bounds(NOW, 7);
  assert.equal(b.end % PERIOD, 0);
  assert.equal(b.end - b.start, 7*86400);
  assert.equal(b.start - b.requestStart, 25*PERIOD);
  assert.equal(bounds(NOW, 90).end - bounds(NOW, 90).start, 90 * 86400);
  assert.throws(() => bounds(NOW, 365));
});

test('analyzes completed candles without future results and accounts for missing slots', () => {
  const b = bounds(NOW, 7), first = b.end - 21*PERIOD;
  const raw = Array.from({length:21},(_,i)=>candle(first + i*PERIOD, i === 20 ? 3 : 2));
  raw.push(candle(b.end, 10)); // unfinished, excluded
  const r = analyze(raw, NOW, 7);
  assert.equal(r.candleCount, 21);
  assert.equal(r.totals.total, 1);
  assert.equal(r.totals.unavailable, 1);
  assert.equal(r.lastClose, b.end);
  assert.equal(r.unobserved, 7*288 - 21);
  assert.equal(r.startMissingSlots, 7*288 - 21);
  assert.equal(r.endMissingSlots, 0);
  assert.equal(r.earlierCandles, 0);
  assert.equal(r.laterCandles, 21);
  assert.equal(r.later.total, 1);
  assert.equal(r.daily.length, 1);
  assert.match(csv(r), /CALL,15,3,[^,]+,,unavailable/);
});

test('comparison counts distinguish matches, opposite, flat and unavailable', () => {
  const counts = countSignals([
    {direction:'CALL',comparison:'Higher'}, {direction:'PUT',comparison:'Lower'},
    {direction:'CALL',comparison:'Lower'}, {direction:'PUT',comparison:'Higher'},
    {direction:'CALL',comparison:'Unchanged'}, {direction:'PUT',comparison:null},
  ]);
  assert.deepEqual(counts,{total:6,matched:2,opposite:2,flat:1,unavailable:1});
});

test('missing data breaks rolling windows and off-grid bars are reported', () => {
  const b = bounds(NOW,7), start = b.end - 22*PERIOD;
  const raw = Array.from({length:22},(_,i)=>candle(start+i*PERIOD,i>=20?3:2));
  raw.splice(20,0,candle(raw[19].epoch+155,2));
  const r = analyze(raw,NOW,7);
  assert.equal(r.offgrid,1);
  assert.equal(r.gaps,1);
  assert.equal(r.totals.total,0);
});

test('split comparison never pulls later close into earlier period', () => {
  const b = bounds(NOW,7), idx = Math.ceil(b.split/PERIOD)-1, epoch=idx*PERIOD - PERIOD;
  const raw = Array.from({length:23},(_,i)=>candle(epoch-(20-i)*PERIOD,i<20?2:i===20?3:4));
  const r=analyze(raw,NOW,7,5);
  assert.equal(r.totals.matched,1);
  assert.equal(r.earlier.total,1);
  assert.equal(r.earlier.unavailable,1);
  assert.equal(r.earlier.matched,0);
});

test('rejects invalid or too large history and reports empty data honestly', () => {
  assert.throws(()=>analyze('bad',NOW,7));
  assert.throws(()=>analyze(Array(27001).fill(null),NOW,7));
  const r = analyze([],NOW,7);
  assert.equal(r.firstClose,null); assert.equal(r.unobserved,2016); assert.equal(r.totals.total,0);
});

test('browser requests bounded read-only pages and renders coverage', async () => {
  const fs = require('node:fs'), vm = require('node:vm');
  const {completedCandles, findSignals} = require('../docs/strategy.js');
  const ids = ['study-run','study-cancel','study-days','study-market','study-horizon','study-status','study-results','study-requested','coverage-warning','stat-signals','stat-matched','stat-opposite','stat-unavailable','quality-requested','quality-actual','quality-candles','quality-missing','quality-gaps','quality-offgrid','study-split','split-earlier','split-later','study-daily','study-download'];
  const element = () => ({textContent:'',hidden:false,children:[],disabled:false,value:'',addEventListener(k,f){this['on'+k]=f;},replaceChildren(...x){this.children=x;},append(...x){this.children.push(...x);}});
  const nodes = Object.fromEntries(ids.map(id => [id, element()])); nodes['study-days'].value='7'; nodes['study-horizon'].value='15'; nodes['study-market'].value='frxEURUSD';
  const sent=[];
  class FakeSocket {
    constructor() {queueMicrotask(()=>this.onopen());}
    send(text) {
      const request=JSON.parse(text);sent.push(request);
      let rows;
      if(sent.length===1){const e=Number(request.end);rows=Array.from({length:25},(_,i)=>candle(e-(25-i)*PERIOD,i===20?3:2));}
      else rows=[candle(request.start+100,2),candle(request.start+PERIOD,2)];
      queueMicrotask(()=>this.onmessage({data:JSON.stringify({req_id:request.req_id,msg_type:'candles',candles:rows})}));
    }
    close(){}
  }
  const doc={getElementById:id=>nodes[id],createElement:element};
  vm.runInNewContext(fs.readFileSync('docs/research.js','utf8'), {document:doc,WebSocket:FakeSocket,completedCandles,findSignals,Date,Number,Math,Map,Set,Array,JSON,Error,Blob,URL,AbortController,window:{addEventListener(){}},setTimeout,clearTimeout});
  await nodes['study-run'].onclick();
  assert.equal(sent.length,2);
  assert.ok(sent.every(r=>r.ticks_history==='frxEURUSD'&&r.style==='candles'&&!('buy' in r)));
  assert.ok(Number(sent[1].end)<Number(sent[0].end));
  assert.equal(nodes['study-results'].hidden,false);
  assert.match(nodes['study-requested'].textContent,/15-minute close comparison/);
  assert.match(nodes['coverage-warning'].textContent,/do not assume the full period/i);
});

test('ninety day study accepts a full window and warmup', () => {
  const b = bounds(NOW, 90);
  const raw = Array.from({length:90*288+25}, (_,i)=>candle(b.requestStart+i*PERIOD,2));
  const result = analyze(raw, NOW, 90);
  assert.equal(result.candleCount,90*288);
  assert.equal(result.unobserved,0);
});

test('cancellation stops the public request and resets the controls', async () => {
  const fs = require('node:fs'), vm = require('node:vm');
  const {completedCandles, findSignals} = require('../docs/strategy.js');
  const ids = ['study-run','study-cancel','study-days','study-market','study-horizon','study-status','study-results','study-download'];
  const element = () => ({hidden:false,disabled:false,value:'90',textContent:'',addEventListener(k,f){this['on'+k]=f;}});
  const nodes = Object.fromEntries(ids.map(id=>[id,element()])); nodes['study-horizon'].value='15'; nodes['study-market'].value='frxEURUSD'; let closed=false;
  class FakeSocket {close(){closed=true;}}
  vm.runInNewContext(fs.readFileSync('docs/research.js','utf8'), {document:{getElementById:id=>nodes[id]},WebSocket:FakeSocket,completedCandles,findSignals,Date,Number,Math,Map,Set,Array,JSON,Error,Blob,URL,AbortController,window:{addEventListener(){}},setTimeout,clearTimeout});
  const running = nodes['study-run'].onclick();
  assert.equal(nodes['study-run'].disabled,true);
  nodes['study-cancel'].onclick();
  await running;
  assert.equal(closed,true);
  assert.equal(nodes['study-run'].disabled,false);
  assert.equal(nodes['study-cancel'].hidden,true);
  assert.match(nodes['study-status'].textContent,/cancelled/i);
});

// The signal candle closes at signalTime; the 15-minute target is the close
// of the third following five-minute candle, not its open or the first close.
function signalFixture(signalEpoch, future = [2, 2, 4], initial = 2, cross = 3) {
  return Array.from({length:21}, (_,i)=>candle(signalEpoch-(20-i)*PERIOD, i===20?cross:initial))
    .concat(future.map((value,i)=>candle(signalEpoch+(i+1)*PERIOD,value)));
}

test('5 and 15 minute horizons use the correct close, including exact price equality', () => {
  const b=bounds(NOW,7), signalEpoch=b.end-8*PERIOD;
  const raw=signalFixture(signalEpoch,[2, 2, 4]);
  const five=analyze(raw,NOW,7,5), fifteen=analyze(raw,NOW,7,15);
  const a=five.signals.find(s=>s.epoch===signalEpoch), z=fifteen.signals.find(s=>s.epoch===signalEpoch);
  assert.equal(a.direction,'CALL'); assert.equal(a.comparison,'Lower'); assert.equal(a.nextPrice,2);
  assert.equal(z.direction,'CALL'); assert.equal(z.comparison,'Higher'); assert.equal(z.nextPrice,4);
  assert.equal(analyze(signalFixture(signalEpoch,[2,2,3]),NOW,7,15).signals.find(s=>s.epoch===signalEpoch).comparison,'Unchanged');
  const put=analyze(signalFixture(signalEpoch,[4,4,1],3,2),NOW,7,15).signals.find(s=>s.epoch===signalEpoch);
  assert.equal(put.direction,'PUT'); assert.equal(put.comparison,'Lower');
  const csvText=csv(fifteen);
  assert.match(csvText,/horizon_minutes,signal_close,target_close_time_utc,target_candle_close/);
  assert.match(csvText,/,CALL,15,3,.*?,4,Higher/);
  assert.throws(()=>analyze(raw,NOW,7,10));
});

test('15 minute outcomes require every completed future candle and never cross gaps or off-grid bars', () => {
  const b=bounds(NOW,7), signalEpoch=b.end-8*PERIOD;
  for (let missing=1; missing<=3; missing++) {
    const raw=signalFixture(signalEpoch,[4,4,4]).filter(c=>c.epoch!==signalEpoch+missing*PERIOD);
    const r=analyze(raw,NOW,7,15), signal=r.signals.find(s=>s.epoch===signalEpoch);
    assert.equal(signal.comparison,null,`missing future candle ${missing}`);
    assert.equal(signal.nextPrice,null);
  }
  for (let step=1; step<=3; step++) {
    const raw=signalFixture(signalEpoch,[4,4,4]);
    raw.splice(20+step,0,candle(signalEpoch+step*PERIOD-50,4));
    const signal=analyze(raw,NOW,7,15).signals.find(s=>s.epoch===signalEpoch);
    assert.equal(signal.comparison,null,`off-grid before candle ${step}`);
  }
  // An off-grid partial bar after an aligned candle starts is also inside
  // the interval, even when there is no next candle to carry breakBefore.
  for (let step=1; step<=3; step++) {
    const raw=signalFixture(signalEpoch,[4,4,4]);
    raw.push(candle(signalEpoch+step*PERIOD+50,4)); raw.sort((a,b)=>a.epoch-b.epoch);
    const signal=analyze(raw,NOW,7,15).signals.find(s=>s.epoch===signalEpoch);
    assert.equal(signal.comparison,null,`off-grid inside candle ${step}`);
  }
  // Last 5-minute candle is not complete when the study window ends.
  const nearEnd=signalFixture(b.end-3*PERIOD,[4,4,4]);
  const r=analyze(nearEnd,NOW,7,15);
  assert.equal(r.signals.find(s=>s.epoch===b.end-3*PERIOD).comparison,null);
  assert.equal(analyze(nearEnd,NOW,7,5).signals.find(s=>s.epoch===b.end-3*PERIOD).comparison,'Higher');
});

test('split comparison enforces the full 15-minute horizon including exact boundary', () => {
  const b=bounds(NOW,30);
  assert.equal(b.split%PERIOD,0);
  // For a close exactly at the split, the target belongs to the earlier period.
  let signalEpoch=b.split-4*PERIOD;
  let r=analyze(signalFixture(signalEpoch,[4,4,4]),NOW,30,15);
  assert.equal(r.earlier.total,1); assert.equal(r.earlier.matched,1);
  // Shift one candle later: target crosses the boundary even though all data exists.
  signalEpoch+=PERIOD;
  r=analyze(signalFixture(signalEpoch,[4,4,4]),NOW,30,15);
  assert.equal(r.totals.matched,1); assert.equal(r.earlier.unavailable,1);
});

test('synthetic research uses large index prices and records the market without affecting EUR/USD bounds', () => {
  const b=bounds(NOW,7), e=b.end-8*PERIOD;
  const raw=signalFixture(e,[2001,2001,2004],2000,2002);
  const r=analyze(raw,NOW,7,5,'R_100');
  const signal=r.signals.find(s=>s.epoch===e);
  assert.equal(signal.direction,'CALL'); assert.equal(signal.comparison,'Lower');
  assert.equal(r.market,'R_100'); assert.match(csv(r),/market,signal_time_utc/);
  assert.match(csv(r),/R_100,[^,]+,CALL,5,2002/);
  assert.throws(()=>analyze(raw,NOW,7,5,'frxEURUSD'));
  assert.throws(()=>analyze(raw,NOW,7,5,'__proto__'));
  assert.throws(()=>analyze(raw,NOW,7,5,'1HZ100V'));
});

test('browser requests only the selected allowlisted market and labels results', async () => {
  const fs=require('node:fs'), vm=require('node:vm');
  const {completedCandles,findSignals}=require('../docs/strategy.js');
  const ids=['study-run','study-cancel','study-days','study-market','study-horizon','study-status','study-results','study-requested','coverage-warning','stat-signals','stat-matched','stat-opposite','stat-unavailable','quality-requested','quality-actual','quality-candles','quality-missing','quality-gaps','quality-offgrid','study-split','split-earlier','split-later','study-daily','study-download'];
  const element=()=>({textContent:'',hidden:false,children:[],disabled:false,value:'',addEventListener(k,f){this['on'+k]=f;},replaceChildren(...x){this.children=x;},append(...x){this.children.push(...x);}});
  const nodes=Object.fromEntries(ids.map(id=>[id,element()]));
  nodes['study-days'].value='7'; nodes['study-market'].value='R_100'; nodes['study-horizon'].value='5';
  const sent=[];
  class FakeSocket {
    constructor(){queueMicrotask(()=>this.onopen());}
    send(text){const request=JSON.parse(text); sent.push(request); const candles=[candle(request.start+300,2001)]; queueMicrotask(()=>this.onmessage({data:JSON.stringify({req_id:request.req_id,msg_type:'candles',candles})}));}
    close(){}
  }
  vm.runInNewContext(fs.readFileSync('docs/research.js','utf8'),{document:{getElementById:id=>nodes[id],createElement:element},WebSocket:FakeSocket,completedCandles,findSignals,Date,Number,Math,Map,Set,Array,JSON,Error,Blob,URL,AbortController,window:{addEventListener(){}},setTimeout,clearTimeout});
  await nodes['study-run'].onclick();
  assert.equal(sent.length,1); assert.equal(sent[0].ticks_history,'R_100');
  assert.ok(!('buy' in sent[0]) && !('authorize' in sent[0]));
  assert.match(nodes['study-requested'].textContent,/Volatility 100 \(R_100\)/);
  assert.equal(nodes['study-results'].hidden,false);
  nodes['study-market'].value='__proto__'; await nodes['study-run'].onclick();
  assert.equal(sent.length,1); assert.equal(nodes['study-results'].hidden,true);
});
