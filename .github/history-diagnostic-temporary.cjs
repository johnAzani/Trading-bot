const http=require('http'),fs=require('fs'),path=require('path');
const {chromium}=require('playwright-core');
(async()=>{
 const server=http.createServer((req,res)=>{const p=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';if(!['index.html','research.html','chart.js','strategy.js','research.js','app.js','styles.css','research.css'].includes(p)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',p.endsWith('.js')?'text/javascript':p.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(path.join('docs',p)));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
 try{
  const page=await browser.newPage({viewport:{width:393,height:852}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{const Original=window.WebSocket;window.sent=[];window.WebSocket=class extends Original {send(data){try{window.sent.push(JSON.parse(data));}catch(_){}return super.send(data);}}});
  await page.goto(`http://127.0.0.1:${server.address().port}/research.html`);
  for(const days of ['7','14']){
   await page.selectOption('#study-days',days);await page.click('#study-run');
   await page.waitForFunction(()=>!document.querySelector('#study-run').disabled,null,{timeout:35000});
   const data=await page.evaluate(()=>({status:document.querySelector('#study-status').textContent,visible:!document.querySelector('#study-results').hidden,actual:document.querySelector('#quality-actual').textContent,candles:document.querySelector('#quality-candles').textContent,signals:document.querySelector('#stat-signals').textContent,sent:window.sent}));
   console.log(`::notice title=Research browser test::days=${days} status=${data.status} candles=${data.candles} signals=${data.signals} actual=${data.actual} requests=${data.sent.length} errors=${errors.length}`);
   if(!data.visible||!data.status.startsWith('Study complete')||!Number(data.signals)||errors.length||data.sent.some(x=>!x.ticks_history||x.style!=='candles'||x.granularity!==300))throw Error('Research integration failed');
  }
  const pages = await page.evaluate(async () => {
   const end=Math.floor(Date.now()/300000)*300, start=end-14*86400-25*300;
   const get=e=>new Promise((resolve,reject)=>{const w=new WebSocket('wss://api.derivws.com/trading/v1/options/ws/public');const t=setTimeout(()=>reject(Error('timeout')),25000);w.onopen=()=>w.send(JSON.stringify({ticks_history:'frxEURUSD',start,end:String(e),count:5000,style:'candles',granularity:300,req_id:1}));w.onmessage=ev=>{const d=JSON.parse(ev.data);if(d.req_id===1){clearTimeout(t);w.close();resolve(d);}};w.onerror=()=>reject(Error('socket'));});
   const first=await get(end);const valid=first.candles.filter(x=>Number.isInteger(x.epoch)&&x.epoch%300===0);const boundary=valid[0].epoch;const second=await get(boundary);return {count1:first.candles.length,first1:first.candles[0].epoch,end1:first.candles.at(-1).epoch,boundary,count2:second.candles?.length,first2:second.candles?.[0]?.epoch,end2:second.candles?.at(-1)?.epoch,error:second.error?.code};
  });
  console.log(`::notice title=Historic pagination::${JSON.stringify(pages)}`);
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(()=>document.querySelector('#strategy-status').textContent!=='Loading candles…',null,{timeout:30000});
  const chart=await page.locator('#strategy-status').textContent();
  console.log(`::notice title=Existing dashboard test::status=${chart} errors=${errors.length}`);
  if(chart!=='Recent candles'||errors.length)throw Error('Dashboard integration failed');
 } finally {await browser.close();server.close();}
})().catch(e=>{console.log(`::error title=Integration failed::${e.message}`);process.exitCode=1;});
