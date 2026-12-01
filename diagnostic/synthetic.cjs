const {chromium}=require('playwright'); const fs=require('fs');
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:'/usr/bin/google-chrome',args:['--no-sandbox']});
 const page=await browser.newPage({viewport:{width:393,height:852}}), frames=[],errors=[];
 page.on('pageerror', e=>errors.push(e.message)); page.on('websocket', ws=>ws.on('framesent', e=>{try{frames.push(JSON.parse(e.payload));}catch{frames.push({invalid:true});}}));
 await page.goto('http://127.0.0.1:8765/research.html',{waitUntil:'load'});
 await page.selectOption('#study-market','R_100'); await page.selectOption('#study-days','90'); await page.selectOption('#study-horizon','5'); await page.click('#study-run');
 await page.waitForFunction(()=>!document.querySelector('#study-run').disabled,null,{timeout:150000});
 const stats=await page.evaluate(()=>Object.fromEntries(['study-status','study-requested','coverage-warning','stat-signals','stat-matched','stat-opposite','stat-unavailable','quality-candles','quality-actual','quality-gaps','quality-offgrid','split-earlier','split-later'].map(id=>[id,document.getElementById(id).textContent])));
 const report={stats,errors,requests:frames.length,public_only:frames.length>0&&frames.every(r=>r.ticks_history==='R_100'&&r.granularity===300&&!('buy' in r)&&!('sell' in r)&&!('authorize' in r)),resultsVisible:await page.locator('#study-results').isVisible()};
 fs.writeFileSync('diagnostic/report.json',JSON.stringify(report,null,2)); await browser.close();
 if(errors.length||!report.public_only||!report.resultsVisible||!stats['study-requested'].includes('Volatility 100')||Number(stats['stat-signals'])<1)throw Error('Public study failed');
})().catch(e=>{fs.writeFileSync('diagnostic/failure.txt',String(e));process.exitCode=1});
