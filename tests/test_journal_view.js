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
