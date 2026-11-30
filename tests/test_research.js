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
  assert.match(csv(r), /CALL,3\.00000,,unavailable/);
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
  const r=analyze(raw,NOW,7);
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
  const ids = ['study-run','study-cancel','study-days','study-status','study-results','study-requested','coverage-warning','stat-signals','stat-matched','stat-opposite','stat-unavailable','quality-requested','quality-actual','quality-candles','quality-missing','quality-gaps','quality-offgrid','study-split','split-earlier','split-later','study-daily','study-download'];
  const element = () => ({textContent:'',hidden:false,children:[],disabled:false,value:'',addEventListener(k,f){this['on'+k]=f;},replaceChildren(...x){this.children=x;},append(...x){this.children.push(...x);}});
  const nodes = Object.fromEntries(ids.map(id => [id, element()])); nodes['study-days'].value='7';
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
  const ids = ['study-run','study-cancel','study-days','study-status','study-results','study-download'];
  const element = () => ({hidden:false,disabled:false,value:'90',textContent:'',addEventListener(k,f){this['on'+k]=f;}});
  const nodes = Object.fromEntries(ids.map(id=>[id,element()])); let closed=false;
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
