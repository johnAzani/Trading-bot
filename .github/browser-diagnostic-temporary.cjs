const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright-core');
(async () => {
 const server=http.createServer((req,res)=>{let name=new URL(req.url,'http://localhost').pathname.slice(1) || 'index.html'; if(!['index.html','chart.js','strategy.js','app.js','styles.css'].includes(name)){res.writeHead(404);return res.end();} res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(path.join('docs',name)));});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
 try {
  const page=await browser.newPage({viewport:{width:393,height:852}}); const errors=[]; page.on('pageerror',e=>errors.push(e.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'domcontentloaded'});
  await page.waitForFunction(() => document.querySelector('#strategy-status').textContent !== 'Loading candles…',{timeout:30000});
  const initial=await page.evaluate(()=>({status:document.querySelector('#strategy-status').textContent, bars:document.querySelectorAll('#strategy-candles rect').length, markers:document.querySelectorAll('#strategy-markers polygon').length,fast:document.querySelector('#strategy-fast').getAttribute('d')}));
  await page.selectOption('#strategy-range','30');
  const resized=await page.locator('#strategy-candles rect').count();
  console.log(`::notice title=Live chart test::status=${initial.status} bars=${initial.bars} markers=${initial.markers} zoom_bars=${resized} errors=${errors.length}`);
  if(initial.status!=='Recent candles' || initial.bars!==60 || !initial.fast || resized!==30 || errors.length) throw new Error('Chart check failed');
 } finally { await browser.close(); server.close(); }
})().catch(e=>{console.log(`::error title=Integration test failed::${e.message}`);process.exitCode=1;});
