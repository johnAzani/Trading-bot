'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {parseIssue,latest}=require('../docs/journal-view');
const issue=(body,state='open',number=1,updated='2025-01-01T00:00:00Z')=>({number,state,updated_at:updated,title:'demo-trade-v1:2025-01-01:123',body:JSON.stringify(body)});
const body={version:1,symbol:'R_100',direction:'CALL',candle:1735689300,status:'reserved'};
test('reservation never represented as purchased',()=>{
 assert.match(parseIssue(issue(body)).state,/outcome unknown/);
 assert.match(parseIssue(issue({...body,status:'purchased'})).state,/journal still open/);
 assert.match(parseIssue(issue({...body,status:'purchased'},'closed')).state,/manual review/);
});
test('settled P&L is only reported for a closed settled record',()=>{
 const data={...body,status:'settled',profit_usd:'-1.00'};
 assert.equal(parseIssue(issue(data,'closed')).profit,'-1.00');
 assert.equal(parseIssue(issue(data)).profit,null);
 assert.equal(parseIssue(issue({...data,profit_usd:'<script>'},'closed')).profit,null);
});
test('ignores forex, unrelated records, malformed data and uses most recently updated',()=>{
 assert.equal(parseIssue(issue({...body,symbol:'frxEURUSD'})),null);
 assert.equal(parseIssue(issue({...body,candle:'bad'})),null);
 assert.equal(parseIssue({...issue(body),pull_request:{}}),null);
 const a=issue(body,'open',1,'2025-01-01T00:00:00Z'), b=issue(body,'open',2,'2025-01-02T00:00:00Z');
 assert.equal(latest([a,b]).number,2); assert.equal(latest([]),null); assert.throws(()=>latest(null));
});

test('browser journal view links safely and clears stale info if fetch fails',async()=>{
 const fs=require('node:fs'), vm=require('node:vm');
 const el=()=>({hidden:false,textContent:'',disabled:false,addEventListener(name,fn){this[name]=fn;}});
 const nodes=Object.fromEntries(['journal-refresh','journal-status','journal-entry'].map(k=>[k,el()]));
 let fail=false, interval;
 const fetch=async()=>{if(fail) throw Error('offline');return {ok:true,json:async()=>[issue({...body,status:'purchased'},'open',23)]}};
 const ctx={document:{getElementById:k=>nodes[k]},fetch,Date,JSON,Number,Array,Error, setInterval(fn){interval=fn}};
 vm.runInNewContext(fs.readFileSync('docs/journal-view.js','utf8'),ctx);
 await new Promise(resolve=>setImmediate(resolve));
 assert.match(nodes['journal-status'].textContent,/Purchased; journal still open/);
 assert.equal(nodes['journal-entry'].href,'https://github.com/johnAzani/Trading-bot/issues/23');
 assert.equal(nodes['journal-entry'].hidden,false);
 fail=true;await interval();
 assert.equal(nodes['journal-entry'].hidden,true);
 assert.match(nodes['journal-status'].textContent,/do not assume there is no trade/);
});
