const fs = require('fs');
const {completedCandles,findSignals} = require('../docs/strategy.js');
const {now,candles,python_signal} = JSON.parse(fs.readFileSync('diagnostic/candles.json','utf8'));
const closed=completedCandles(candles,now,1000000000n);
const signals=findSignals(closed), latest=signals.at(-1);
const current=latest&&latest.epoch===closed.at(-1).epoch ? (latest.direction==='CALL'?'UP crossover':'DOWN crossover') : 'No crossover';
const summary={python_signal,browser_signal:current,matched:python_signal===current,completed:closed.length,latest_closed_utc:new Date((closed.at(-1).epoch+300)*1000).toISOString(),public_only:true,no_orders:true};
fs.writeFileSync('diagnostic/result.json', JSON.stringify(summary,null,2));
if (!summary.matched||closed.length<21) throw new Error('Signal logic differs');
