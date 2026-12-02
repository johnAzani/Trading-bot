'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const {scaledPrice, completedCandles, findSignals, strategyGeometry, movingAverages, priceAction} = require('../docs/strategy.js');
const NOW = 300 * 100;
const bar = (epoch, close) => ({epoch, open: close, high: close, low: close, close});
const rows = values => values.map((close, i) => bar(NOW - values.length * 300 + i * 300, close));

test('fixed precision conversion validates bad prices without rounding', () => {
  assert.equal(scaledPrice('1.23456'), 1234560000000n);
  assert.equal(scaledPrice(1e-5), 10000000n);
  for (const invalid of [null, true, -1, 0, 'NaN', '1.1234567890123', 1001]) assert.equal(scaledPrice(invalid), null);
});

test('crossovers match strategy and use only completed candles', () => {
  for (const [last, direction] of [[3, 'CALL'], [1, 'PUT']]) {
    const data = rows([...Array(20).fill(2), last]);
    const signals = findSignals(completedCandles([...data, bar(NOW, 5)], NOW + 30));
    assert.equal(signals.length, 1);
    assert.equal(signals[0].direction, direction);
    assert.equal(signals[0].time, NOW);
    assert.equal(signals[0].comparison, null);
  }
  assert.equal(findSignals(completedCandles(rows(Array(21).fill(2)), NOW)).length, 0);
});

test('next close is a price comparison only; gaps do not produce signals or exits', () => {
  const data = rows([...Array(20).fill(2), 3, 4]);
  let signals = findSignals(completedCandles(data, NOW));
  assert.equal(signals[0].comparison, 'Higher');
  assert.equal(signals[0].nextPrice, 4);
  data[21].epoch += 300;
  signals = findSignals(completedCandles(data, NOW + 300));
  assert.equal(signals[0].comparison, null);
  data[10].epoch += 300;
  assert.throws(() => completedCandles(data, NOW + 300));
  const gapData = rows([...Array(20).fill(2), 3]);
  for (let i = 10; i < gapData.length; i++) gapData[i].epoch += 300;
  const gapped = completedCandles(gapData, NOW + 300);
  assert.equal(findSignals(gapped).length, 0);
  assert.equal(movingAverages(gapped, 20).at(-1), null);
});

test('renders hypothetical markers, next close and no secret access', () => {
  const ids = ['strategy-chart','strategy-status','strategy-placeholder','strategy-latest','strategy-signal','strategy-candles','strategy-gaps','strategy-fast','strategy-slow','strategy-range','strategy-high','strategy-low','strategy-start','strategy-end','strategy-markers','signal-list','replay-summary','strategy-diagnostic','strategy-retry','chart-reconnect','price-action-status','price-action-high','price-action-low','price-action-toggle','price-levels','price-swings'];
  const element = () => ({textContent: '', hidden: false, children: [], attrs: {}, setAttribute(k,v) {this.attrs[k] = v;}, addEventListener(event, fn) {this['on' + event] = fn;}, click() {this.clicked = true; if (this.onclick) this.onclick();}, append(...items) {this.children.push(...items);}, replaceChildren(...items) {this.children = items;}});
  const nodes = Object.fromEntries(ids.map(id => [id, element()]));
  nodes['price-action-toggle'].checked = true;
  const window = {};
  const context = {document: {getElementById: id => nodes[id], createElement: element, createElementNS: element}, window, Date, Number, Math, BigInt};
  vm.runInNewContext(fs.readFileSync('docs/strategy.js', 'utf8'), context);
  const now = Math.floor(Date.now() / 300000) * 300;
  const values = [...Array(20).fill(2), 3, 4];
  const data = values.map((close, i) => bar(now - values.length * 300 + i * 300, close));
  window.strategyChart.handleCandles(data);
  assert.equal(nodes['strategy-status'].textContent, 'Recent candles');
  assert.equal(nodes['strategy-markers'].children.length, 1);
  assert.match(nodes['replay-summary'].textContent, /1 direction matched/);
  assert.equal(nodes['signal-list'].children[0].children[0].textContent, '↑ CALL');
  assert.match(nodes['signal-list'].children[0].children[2].textContent, /Next close 4.00000 · higher/);
  window.strategyChart.unavailable('timeout');
  assert.equal(nodes['strategy-status'].textContent, 'Candles unavailable');
  assert.match(nodes['strategy-diagnostic'].textContent, /C1:/);
  nodes['strategy-retry'].click();
  assert.equal(nodes['chart-reconnect'].clicked, true);
});

test('skips off-grid market-opening candles without crossing the break', () => {
  const input = rows([...Array(20).fill(2), 3]);
  const opening = bar(input[0].epoch - 145, 2);
  const clean = completedCandles([opening, ...input], NOW);
  assert.equal(clean.length, 21);
  assert.equal(findSignals(clean)[0].direction, 'CALL');
  const middle = [...input.slice(0, 20), bar(input[19].epoch + 155, 2), input[20]];
  const broken = completedCandles(middle, NOW);
  assert.equal(broken[20].breakBefore, true);
  assert.equal(findSignals(broken).length, 0);
  assert.equal(movingAverages(broken, 5).at(-1), null);
});

test('off-grid candles prevent next-close comparisons across a break', () => {
  const input = rows([...Array(20).fill(2), 3, 4]);
  input.splice(21, 0, bar(input[20].epoch + 155, 3));
  const signals = findSignals(completedCandles(input, NOW));
  assert.equal(signals[0].direction, 'CALL');
  assert.equal(signals[0].comparison, null);
});

test('specific status codes distinguish invalid and missing candle data', () => {
  const ids = ['strategy-chart','strategy-status','strategy-placeholder','strategy-latest','strategy-signal','strategy-candles','strategy-gaps','strategy-fast','strategy-slow','strategy-range','strategy-high','strategy-low','strategy-start','strategy-end','strategy-markers','signal-list','replay-summary','strategy-diagnostic','strategy-retry','chart-reconnect','price-action-status','price-action-high','price-action-low','price-action-toggle','price-levels','price-swings'];
  const element = () => ({textContent:'', hidden:false, addEventListener(){}, setAttribute(){}, append(){}, replaceChildren(){}});
  const nodes = Object.fromEntries(ids.map(id => [id, element()]));
  const window = {};
  vm.runInNewContext(fs.readFileSync('docs/strategy.js','utf8'), {document:{getElementById:id=>nodes[id],createElement:element,createElementNS:element},window,Date,Number,Math,BigInt});
  window.strategyChart.handleCandles([{epoch: 300, close: 'bad'}]);
  assert.match(nodes['strategy-diagnostic'].textContent, /C6:/);
  window.strategyChart.handleCandles([]);
  assert.match(nodes['strategy-diagnostic'].textContent, /C7:/);
  for (const [reason, code] of [['timeout','C1'], ['rejected','C2'], ['unexpected','C3'], ['disconnected','C4'], ['send','C5']]) {
    window.strategyChart.unavailable(reason);
    assert.match(nodes['strategy-diagnostic'].textContent, new RegExp(code + ':'));
  }
});

test('OHLC validation rejects missing or inconsistent candle values', () => {
  const input = [bar(300, 2)];
  assert.equal(completedCandles(input, 600)[0].high, 2);
  assert.throws(() => completedCandles([{epoch: 300, close: 2}], 600));
  assert.throws(() => completedCandles([{epoch: 300, open: 2, high: 1, low: 1, close: 2}], 600));
  assert.throws(() => completedCandles([{epoch: 300, open: 2, high: 3, low: 2.5, close: 2}], 600));
});

test('moving average is based on completed closes and breaks at gaps', () => {
  const data = completedCandles(rows([1,2,3,4,5,6]), NOW);
  assert.deepEqual(movingAverages(data, 5), [null,null,null,null,3,4]);
  data[4].breakBefore = true;
  assert.deepEqual(movingAverages(data, 5), [null,null,null,null,null,null]);
});

test('swings require two later candles and strict untied extremes', () => {
  const values = [2, 3, 5, 3, 2];
  const candles = completedCandles(rows(values), NOW);
  assert.equal(priceAction(candles.slice(0, 4)).swings.length, 0);
  const found = priceAction(candles).swings;
  assert.equal(found.length, 1);
  assert.deepEqual(found[0], {type:'high', index:2, confirmation:4, price:5});
  const equal = completedCandles(rows([2, 3, 5, 5, 2, 1]), NOW);
  assert.equal(priceAction(equal).swings.filter(s => s.type === 'high').length, 0);
});

test('structure uses only confirmed swings after the latest data gap', () => {
  const values = [5,4,3,4,5,6,5,4,5,6,7,6,5,6,7,8,7,6,7,8];
  const candles = completedCandles(rows(values), NOW);
  const result = priceAction(candles);
  assert.equal(result.structure, 'Higher highs & higher lows');
  assert.ok(result.high.confirmation >= result.high.index + 2);
  assert.ok(result.low.confirmation >= result.low.index + 2);
  candles[17].breakBefore = true;
  const afterGap = priceAction(candles);
  assert.equal(afterGap.structure, 'Not enough confirmed swings');
  assert.equal(afterGap.high, null);
  assert.equal(afterGap.low, null);
});

test('falling and mixed structures do not claim predictions', () => {
  const rising = [5,4,3,4,5,6,5,4,5,6,7,6,5,6,7,8,7,6,7,8];
  const declining = rising.map(x => 20 - x);
  assert.equal(priceAction(completedCandles(rows(declining), NOW)).structure, 'Lower highs & lower lows');
  const mixed = [5,4,3,4,5,6,5,4,5,6,7,6,5,6,7,8,7,2,7,8];
  assert.equal(priceAction(completedCandles(rows(mixed), NOW)).structure, 'Mixed or sideways structure');
});

test('price-action overlay toggle hides markers without changing analysis', () => {
  const ids = ['strategy-chart','strategy-status','strategy-placeholder','strategy-latest','strategy-signal','strategy-candles','strategy-gaps','strategy-fast','strategy-slow','strategy-range','strategy-high','strategy-low','strategy-start','strategy-end','strategy-markers','signal-list','replay-summary','strategy-diagnostic','strategy-retry','chart-reconnect','price-action-status','price-action-high','price-action-low','price-action-toggle','price-levels','price-swings'];
  const element = () => ({textContent:'', children:[], attrs:{}, setAttribute(k,v){this.attrs[k]=v;}, addEventListener(k,f){this['on'+k]=f;}, append(...xs){this.children.push(...xs);}, replaceChildren(...xs){this.children=xs;}, click(){if(this.onclick)this.onclick();}});
  const nodes = Object.fromEntries(ids.map(id => [id, element()]));
  nodes['price-action-toggle'].checked = true;
  const window = {}; vm.runInNewContext(fs.readFileSync('docs/strategy.js','utf8'), {document:{getElementById:id=>nodes[id],createElement:element,createElementNS:element},window,Date,Number,Math,BigInt});
  const now = Math.floor(Date.now() / 300000) * 300, values = [5,4,3,4,5,6,5,4,5,6,7,6,5,6,7,8,7,6,7,8];
  window.strategyChart.handleCandles(values.map((x,i) => bar(now - (values.length-i)*300,x)));
  assert.ok(nodes['price-swings'].children.length > 0);
  assert.match(nodes['price-action-status'].textContent, /Higher highs/);
  nodes['price-action-toggle'].checked = false; nodes['price-action-toggle'].onchange();
  assert.equal(nodes['price-swings'].children.length, 0);
  assert.equal(nodes['price-levels'].children.length, 0);
  assert.match(nodes['price-action-status'].textContent, /Higher highs/);
});

test('dashboard replay accepts Volatility 100 prices over EUR/USD limit', () => {
  const ids = ['strategy-chart','strategy-status','strategy-placeholder','strategy-latest','strategy-signal','strategy-candles','strategy-gaps','strategy-fast','strategy-slow','strategy-range','strategy-high','strategy-low','strategy-start','strategy-end','strategy-markers','signal-list','replay-summary','strategy-diagnostic','strategy-retry','chart-reconnect','price-action-status','price-action-high','price-action-low','price-action-toggle','price-levels','price-swings'];
  const element = () => ({textContent:'', hidden:false, children:[], attrs:{}, setAttribute(k,v){this.attrs[k]=v;}, addEventListener(){}, append(...x){this.children.push(...x);}, replaceChildren(...x){this.children=x;}});
  const nodes=Object.fromEntries(ids.map(id=>[id,element()]));nodes['price-action-toggle'].checked=true;
  const window={};
  vm.runInNewContext(fs.readFileSync('docs/strategy.js','utf8'),{document:{getElementById:id=>nodes[id],createElement:element,createElementNS:element},window,Date,Number,Math,BigInt});
  const now=Math.floor(Date.now()/300000)*300;
  window.strategyChart.handleCandles([...Array(20).fill(2000),2001].map((x,i)=>bar(now-(21-i)*300,x)));
  assert.equal(nodes['strategy-status'].textContent,'Recent candles');
  assert.match(nodes['strategy-latest'].textContent,/2001\.00000/);
  assert.equal(nodes['strategy-markers'].children.length,1);
});
