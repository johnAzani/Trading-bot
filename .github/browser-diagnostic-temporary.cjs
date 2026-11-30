const http = require('http');
const fs = require('fs');
const path = require('path');
const {chromium} = require('playwright-core');
const clean = value => String(value).replace(/[^a-zA-Z0-9_.,= :/()\-]/g, '').slice(0,300);
(async () => {
  const server = http.createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname === '/' ? 'index.html' : new URL(req.url, 'http://localhost').pathname.slice(1);
    if (!['index.html','chart.js','strategy.js','app.js','styles.css'].includes(name)) { res.writeHead(404); res.end(); return; }
    res.setHeader('Content-Type', name.endsWith('.js') ? 'text/javascript' : name.endsWith('.css') ? 'text/css' : 'text/html');
    res.end(fs.readFileSync(path.join('docs', name)));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox']});
  const page = await browser.newPage({viewport: {width: 393, height: 852}});
  let errors = [];
  page.on('pageerror', e => errors.push(clean(e.message)));
  page.on('response', r => { if (/\/(chart|strategy)\.js/.test(r.url())) console.log(`::notice title=Script response::${clean(r.url())} status=${r.status()}`); });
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
  await page.goto(`http://127.0.0.1:${server.address().port}/?diag=public-chart`, {waitUntil:'domcontentloaded', timeout:45000});
  await page.waitForTimeout(20000);
  const data = await page.evaluate(() => ({status: document.querySelector('#strategy-status')?.textContent, placeholder: document.querySelector('#strategy-placeholder')?.textContent, latest: document.querySelector('#strategy-latest')?.textContent, summary: document.querySelector('#replay-summary')?.textContent, detail: document.querySelector('#strategy-diagnostic')?.textContent, diag: window.__diag, strategy: Boolean(window.strategyChart)}));
  console.log(`::notice title=Browser chart status::${clean(JSON.stringify(data))}`);
  console.log(`::notice title=Browser errors::${clean(JSON.stringify(errors))}`);
  await browser.close(); server.close();
})().catch(e => { console.log(`::error title=Diagnostic failed::${clean(e.message)}`); process.exitCode=1; });
