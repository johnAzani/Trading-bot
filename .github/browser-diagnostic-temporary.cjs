const {chromium} = require('playwright-core');
const clean = value => String(value).replace(/[^a-zA-Z0-9_.,= :/()\-]/g, '').slice(0,300);
(async () => {
  const browser = await chromium.launch({executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox']});
  const page = await browser.newPage({viewport: {width: 393, height: 852}});
  let errors = [];
  page.on('pageerror', e => errors.push(clean(e.message)));
  page.on('response', r => { if (/\/Trading-bot\/(chart|strategy)\.js/.test(r.url())) console.log(`::notice title=Script response::${clean(r.url())} status=${r.status()}`); });
  await page.addInitScript(() => {
    const Native = window.WebSocket;
    window.__diag = [];
    window.WebSocket = class extends Native {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', event => {
          try {
            const o = JSON.parse(event.data);
            if (o.msg_type === 'candles' || (o.error && Number(o.req_id) >= 3)) {
              window.__diag.push({type: o.msg_type, req: o.req_id, code: o.error && o.error.code, count: Array.isArray(o.candles) ? o.candles.length : null});
            }
          } catch (_) {}
        });
      }
    };
  });
  await page.goto('https://johnazani.github.io/Trading-bot/?diag=public-chart', {waitUntil:'domcontentloaded', timeout:45000});
  await page.waitForTimeout(20000);
  const data = await page.evaluate(() => ({status: document.querySelector('#strategy-status')?.textContent, placeholder: document.querySelector('#strategy-placeholder')?.textContent, latest: document.querySelector('#strategy-latest')?.textContent, summary: document.querySelector('#replay-summary')?.textContent, diag: window.__diag, strategy: Boolean(window.strategyChart)}));
  console.log(`::notice title=Browser chart status::${clean(JSON.stringify(data))}`);
  console.log(`::notice title=Browser errors::${clean(JSON.stringify(errors))}`);
  await browser.close();
})().catch(e => { console.log(`::error title=Diagnostic failed::${clean(e.message)}`); process.exitCode=1; });
