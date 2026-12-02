'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const {validPoint, mergePoints, chartPaths} = require('../docs/chart.js');

test('validates prices and timestamps including future data', () => {
  const now = Math.floor(Date.now() / 1000);
  assert.deepEqual(validPoint(now, '1.12345'), {epoch: now, price: 1.12345});
  for (const price of [null, true, '', 'NaN', -1, Infinity]) assert.equal(validPoint(now, price), null);
  assert.deepEqual(validPoint(now, '2000'), {epoch: now, price: 2000});
  assert.equal(validPoint(now, 1000000001), null);
  assert.equal(validPoint(now + 100, 1), null);
  assert.equal(validPoint('123', 1), null);
});

test('merges sorted points, preferring updates and limiting history', () => {
  const history = Array.from({length: 210}, (_, i) => ({epoch: i + 1, price: 1}));
  const result = mergePoints(history, [{epoch: 210, price: 2}]);
  assert.equal(result.length, 200);
  assert.equal(result[0].epoch, 11);
  assert.equal(result.at(-1).price, 2);
  assert.equal(chartPaths([result[0]]), null);
  const paths = chartPaths(result);
  assert.ok(paths.line.startsWith('M0.00'));
  assert.ok(!paths.line.includes('NaN'));
});

test('connects read-only, plots history and ticks, reports stale and errors', () => {
  const ids = ['chart-status', 'chart-price', 'chart-time', 'chart-start', 'chart-end', 'chart-placeholder', 'chart-line', 'chart-area', 'chart-point', 'chart-reconnect', 'chart-high', 'chart-low'];
  const nodes = Object.fromEntries(ids.map(id => [id, {textContent: '', hidden: false, attrs: {}, setAttribute(k, v) {this.attrs[k] = v;}, addEventListener(event, cb) {this[event] = cb;}}]));
  let timer; const sockets = [];
  class FakeSocket {
    static CONNECTING = 0;
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(data) { this.sent.push(JSON.parse(data)); }
    close() { this.readyState = 3; if (this.onclose) this.onclose(); }
  }
  const context = {document: {getElementById: id => nodes[id]}, WebSocket: FakeSocket, Date, Map, Math, Number, JSON, String,
    setInterval: fn => {timer = fn;}, setTimeout: () => 1, clearTimeout: () => {}};
  vm.runInNewContext(fs.readFileSync('docs/chart.js', 'utf8'), context);
  const ws = sockets[0];
  assert.equal(ws.url, 'wss://api.derivws.com/trading/v1/options/ws/public');
  ws.readyState = 1; ws.onopen();
  assert.deepEqual(ws.sent.map(x => Object.keys(x)[0]), ['ticks_history', 'ticks']);
  assert.equal(ws.sent[1].subscribe, 1);
  const now = Math.floor(Date.now() / 1000);
  ws.onmessage({data: JSON.stringify({req_id: 1, msg_type: 'history', history: {times: [now - 10, now - 5], prices: [1.1, 1.2]}})});
  assert.equal(nodes['chart-price'].textContent, '1.20000');
  assert.equal(nodes['chart-status'].textContent, 'Waiting for live tick');
  ws.onmessage({data: JSON.stringify({msg_type: 'tick', tick: {symbol: 'R_100', epoch: now - 70, quote: 1.0}})});
  assert.equal(nodes['chart-status'].textContent, 'No recent ticks');
  ws.onmessage({data: JSON.stringify({msg_type: 'tick', tick: {symbol: 'R_100', epoch: now, quote: 1.25}})});
  assert.equal(nodes['chart-status'].textContent, 'Receiving ticks');
  assert.equal(nodes['chart-price'].textContent, '1.25000');
  assert.equal(nodes['chart-placeholder'].hidden, true);
  assert.ok(nodes['chart-line'].attrs.d);
  ws.onmessage({data: JSON.stringify({req_id: 2, error: {message: 'private server detail'}})});
  timer();
  assert.equal(nodes['chart-status'].textContent, 'Feed unavailable');
  nodes['chart-reconnect'].click();
  assert.equal(sockets.length, 2);
});

test('requests candle replay separately using only public data', () => {
  const ids = ['chart-status', 'chart-price', 'chart-time', 'chart-start', 'chart-end', 'chart-placeholder', 'chart-line', 'chart-area', 'chart-point', 'chart-reconnect', 'chart-high', 'chart-low'];
  const nodes = Object.fromEntries(ids.map(id => [id, {setAttribute() {}, addEventListener() {}}]));
  let socket, received, failed = false;
  class FakeSocket {
    static CONNECTING = 0; static OPEN = 1;
    constructor() { socket = this; this.readyState = 0; this.sent = []; }
    send(x) { this.sent.push(JSON.parse(x)); }
    close() { if (this.onclose) this.onclose(); }
  }
  const window = {strategyChart: {handleCandles: data => {received = data;}, unavailable: () => {failed = true;}, updateStatus() {}}};
  vm.runInNewContext(fs.readFileSync('docs/chart.js', 'utf8'), {document: {getElementById: id => nodes[id]}, window, WebSocket: FakeSocket, Date, Map, Math, Number, JSON, String, setInterval() {}, setTimeout() {}, clearTimeout() {}});
  socket.readyState = 1; socket.onopen();
  assert.equal(socket.sent.length, 3);
  assert.equal(socket.sent[2].style, 'candles');
  assert.equal(socket.sent[2].granularity, 300);
  assert.equal(socket.sent[2].ticks_history, 'R_100');
  socket.onmessage({data: JSON.stringify({req_id: 3, msg_type: 'candles', candles: [{epoch: 300, close: 1}]})});
  assert.equal(received[0].close, 1);
  socket.onclose();
  assert.equal(failed, true);
});

test('candle timeout reports unavailable and a retry ignores a late reply', () => {
  const ids = ['chart-status', 'chart-price', 'chart-time', 'chart-start', 'chart-end', 'chart-placeholder', 'chart-line', 'chart-area', 'chart-point', 'chart-reconnect', 'chart-high', 'chart-low'];
  const nodes = Object.fromEntries(ids.map(id => [id, {setAttribute() {}, addEventListener() {}}]));
  let socket, received = 0, failures = 0, interval; const timers = new Map(); let next = 1;
  class FakeSocket {
    static CONNECTING = 0; static OPEN = 1;
    constructor() {socket = this; this.readyState = 0; this.sent = [];}
    send(x) {this.sent.push(JSON.parse(x));}
    close() {if (this.onclose) this.onclose();}
  }
  const window = {strategyChart: {handleCandles() {received++;}, unavailable() {failures++;}, updateStatus() {}}};
  vm.runInNewContext(fs.readFileSync('docs/chart.js', 'utf8'), {document: {getElementById: id => nodes[id]}, window, WebSocket: FakeSocket, Date, Map, Math, Number, JSON, String,
    setInterval(fn, ms) {if (ms === 30000) interval = fn;}, setTimeout(fn) {const id = next++; timers.set(id, fn); return id;}, clearTimeout(id) {timers.delete(id);}});
  socket.readyState = 1; socket.onopen();
  assert.equal(socket.sent[2].req_id, 3);
  const callback = [...timers.values()][0]; callback();
  assert.equal(failures, 1);
  interval();
  assert.equal(socket.sent[3].req_id, 4);
  socket.onmessage({data: JSON.stringify({req_id: 3, msg_type: 'candles', candles: []})});
  assert.equal(received, 0);
  socket.onmessage({data: JSON.stringify({req_id: 4, msg_type: 'candles', candles: []})});
  assert.equal(received, 1);
});
