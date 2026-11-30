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
   console.log(`::notice title=Research browser test::days=${days} status=${data.status} candles=${data.candles} signals=${data.signals} actual=${data.actual} errors=${errors.length}`);
   if(!data.visible||!data.status.startsWith('Study complete')||!Number(data.signals)||errors.length||data.sent.some(x=>!x.ticks_history||x.style!=='candles'||x.granularity!==300))throw Error('Research integration failed');
  }
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(()=>document.querySelector('#strategy-status').textContent!=='Loading candles…',null,{timeout:30000});
  const chart=await page.locator('#strategy-status').textContent();
  console.log(`::notice title=Existing dashboard test::status=${chart} errors=${errors.length}`);
  if(chart!=='Recent candles'||errors.length)throw Error('Dashboard integration failed');
 } finally {await browser.close();server.close();}
})().catch(e=>{console.log(`::error title=Integration failed::${e.message}`);process.exitCode=1;});
