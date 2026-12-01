'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const engine=require('../docs/trailing-engine.js');

test('paper lab displays target, P&L metrics and clears stale results on errors',()=>{
  const ids=['example','file','source','run','trades','summary','metrics','uncertainty','gap','units','stop','beTrigger','beBuffer','trailTrigger','trailDistance','slippage','commission'];
  function element(){return {value:'',textContent:'',events:{},children:[],addEventListener(k,f){this.events[k]=f},replaceChildren(){this.children=[]},appendChild(c){this.children.push(c)}}}
  const els=Object.fromEntries(ids.map(k=>[k,element()]));
  Object.assign(els.gap,{value:'60'}); Object.assign(els.units,{value:'1'}); Object.assign(els.stop,{value:'1'});
  Object.assign(els.beTrigger,{value:'1'}); Object.assign(els.beBuffer,{value:'.1'}); Object.assign(els.trailTrigger,{value:'1.5'});
  Object.assign(els.trailDistance,{value:'1'}); Object.assign(els.slippage,{value:'.05'}); Object.assign(els.commission,{value:'.1'});
  const document={getElementById:k=>els[k],createElement:element};
  vm.runInNewContext(fs.readFileSync('docs/trailing-page.js','utf8'),{document,TrailingResearch:engine,Date,Math,Number});
  els.run.events.click();
  assert.match(els.summary.textContent,/PAPER ONLY/); assert.match(els.metrics.textContent,/research target 95%/);
  assert.match(els.metrics.textContent,/Average net per trade/); assert.match(els.uncertainty.textContent,/not a prediction/);
  assert.ok(els.trades.children.length>0);
  els.stop.value='0'; els.run.events.click();
  assert.match(els.summary.textContent,/Cannot run replay/); assert.equal(els.metrics.textContent,'');
  assert.equal(els.uncertainty.textContent,''); assert.equal(els.trades.children.length,0);
});
