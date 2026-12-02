const http=require('http'),fs=require('fs'),path=require('path');
const {chromium}=require('playwright');
(async()=>{
 const root=path.resolve('docs');
 const server=http.createServer((req,res)=>{
   const f=path.join(root,decodeURIComponent(new URL(req.url,'http://localhost').pathname === '/' ? '/index.html' : new URL(req.url,'http://localhost').pathname));
   if(!f.startsWith(root+'/')){res.writeHead(403).end();return;}
   const ext=path.extname(f);const type={'.html':'text/html','.js':'text/javascript','.css':'text/css'}[ext]||'text/plain';
   fs.readFile(f,(err,data)=>err?res.writeHead(404).end():res.writeHead(200,{'Content-Type':type}).end(data));
 }).listen(0,'127.0.0.1');
 await new Promise(r=>server.on('listening',r));
 const browser=await chromium.launch({headless:true,executablePath:'/usr/bin/google-chrome'});
 try {
   const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
   let errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.addInitScript(()=>{
     const old=WebSocket.prototype.send;
     WebSocket.prototype.send=function(payload){
       const data=JSON.parse(payload);
       if (['buy','sell','contract_update','authorize'].some(k=>Object.prototype.hasOwnProperty.call(data,k))) throw Error('Unexpected trading message');
       if ((data.ticks || data.ticks_history)!=='R_100') throw Error('Wrong market');
       return old.call(this,payload);
     };
   });
   await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'domcontentloaded'});
   if (!(await page.textContent('#strategy-title')).includes('Volatility 100')) throw Error('wrong market title');
   const href=await page.locator('.demo-actions a').first().getAttribute('href');
   if (!href.endsWith('/deriv-synthetic-trade.yml')) throw Error('incorrect trade workflow link');
   await page.waitForFunction(()=>document.getElementById('chart-status').textContent==='Receiving ticks',{timeout:40000});
   await page.waitForFunction(()=>document.getElementById('strategy-status').textContent==='Recent candles',{timeout:40000});
   if (!(await page.textContent('#strategy-latest')).includes('UTC')) throw Error('chart missing candles');
   if (errors.length) throw Error(errors.join(';'));
   console.log('Mobile view, correct workflow link, live public R_100 ticks/candles and no-order messages passed.');
 } finally {await browser.close();server.close();}
})().catch(e=>{console.error(e);process.exit(1)});
