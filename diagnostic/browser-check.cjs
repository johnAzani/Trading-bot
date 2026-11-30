const {chromium} = require('playwright');
const fs = require('fs');
(async () => {
  const browser = await chromium.launch({headless:true, executablePath:'/usr/bin/google-chrome', args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:393,height:852}});
  const outbound=[], errors=[];
  page.on('pageerror', e=>errors.push(e.message));
  page.on('websocket', socket => socket.on('framesent', frame => {
    try {outbound.push(JSON.parse(frame.payload));} catch {outbound.push({invalid:true});}
  }));
  await page.goto('http://127.0.0.1:8765/research.html', {waitUntil:'load'});
  async function study(horizon) {
    await page.selectOption('#study-days','90');
    await page.selectOption('#study-horizon',String(horizon));
    await page.click('#study-run');
    await page.waitForFunction(() => !document.querySelector('#study-run').disabled, null, {timeout:150000});
    return await page.evaluate(() => Object.fromEntries(['study-status','study-requested','coverage-warning','stat-signals','stat-matched','stat-opposite','stat-unavailable','quality-candles','quality-actual','study-split'].map(id=>[id,document.getElementById(id).textContent])));
  }
  const fifteen=await study(15), five=await study(5);
  const report={fifteen, five, errors, requests:outbound.length, only_public_history:outbound.every(x=>x.ticks_history==='frxEURUSD' && x.granularity===300 && !('buy' in x) && !('sell' in x) && !('authorize' in x))};
  fs.writeFileSync('diagnostic/report.json',JSON.stringify(report,null,2));
  await browser.close();
  if(errors.length || !report.only_public_history || !outbound.length || !fifteen['study-requested'].includes('15-minute') || !five['study-requested'].includes('5-minute') || fifteen['stat-signals'] !== five['stat-signals']) throw new Error('Browser validation failed');
})().catch(e=>{fs.writeFileSync('diagnostic/failure.txt',String(e));process.exitCode=1});
