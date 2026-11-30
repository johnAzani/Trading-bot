const http = require('http'), fs = require('fs'), path = require('path');
const {chromium} = require('playwright-core');
(async () => {
 const server=http.createServer((req,res)=>{let name=new URL(req.url,'http://localhost').pathname.slice(1)||'index.html';if(!['index.html','chart.js','strategy.js','app.js','styles.css'].includes(name)){res.writeHead(404);return res.end();}res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(path.join('docs',name)));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
 try {
  const page=await browser.newPage({viewport:{width:393,height:852}}), errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => document.querySelector('#strategy-status').textContent !== 'Loading candles…', null, {timeout:30000});
  const data=await page.evaluate(()=>({status:document.querySelector('#strategy-status').textContent, info:document.querySelector('#price-action-status').textContent, bars:document.querySelectorAll('#strategy-candles rect').length, markers:document.querySelectorAll('#price-swings polygon').length, lines:document.querySelectorAll('#price-levels line').length, high:document.querySelector('#price-action-high').textContent, low:document.querySelector('#price-action-low').textContent}));
  await page.locator('#price-action-toggle').uncheck(); const hidden=await page.locator('#price-swings polygon').count(); await page.locator('#price-action-toggle').check();
  console.log(`::notice title=Real public browser test::status=${data.status}; bars=${data.bars}; swings=${data.markers}; levels=${data.lines}; toggleOff=${hidden}; highAvailable=${data.high!=='Not available'}; lowAvailable=${data.low!=='Not available'}; browserErrors=${errors.length}`);
  if(data.status!=='Recent candles'||data.bars!==60||hidden!==0||errors.length) throw new Error('Chart test failed');
 } finally {await browser.close();server.close();}
})().catch(e=>{console.log(`::error title=Integration failure::${e.message}`);process.exitCode=1;});
