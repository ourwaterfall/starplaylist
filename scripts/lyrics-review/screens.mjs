// AI Review & Fix screenshots + a screen recording of the panel running on the mocked stream.
//
//   npx vite build --mode harness --outDir dist-harness
//   node scripts/lyrics-review/screens.mjs --dist dist-harness --out /tmp/lyrics-review
//
// Playwright: `playwright` from node_modules, or PW=/path/to/playwright/index.mjs.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const { chromium } = await import(process.env.PW || 'playwright');
const root = path.resolve(opt('dist', 'dist-harness'));
const OUT = path.resolve(opt('out', '/tmp/lyrics-review'));
fs.mkdirSync(OUT, { recursive: true });
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ttf': 'font/ttf', '.otf': 'font/otf' };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(root, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(5391);
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1, recordVideo: { dir: OUT + '/video', size: { width: 1280, height: 860 } } });
const page = await ctx.newPage();
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
page.on('pageerror', (e) => errs.push(String(e)));
await page.goto('http://127.0.0.1:5391/?harness=lyrics-review&speed=1100');
await page.waitForSelector('[data-testid=lyrics-review-panel]', { timeout: 20000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: OUT + '/01-start-compare.png' });
await page.waitForFunction(() => /Re-listening/.test(document.querySelector('[data-testid=review-log]')?.textContent || ''), null, { timeout: 30000 });
await page.waitForTimeout(400);
await page.screenshot({ path: OUT + '/02-relistening.png' });
await page.waitForFunction(() => /Added "baby i will find you"/.test(document.querySelector('[data-testid=review-log]')?.textContent || ''), null, { timeout: 60000 });
await page.waitForTimeout(300);
await page.screenshot({ path: OUT + '/03-fixing-live.png' });
await page.waitForSelector('[data-testid=review-report]', { timeout: 60000 });
await page.waitForTimeout(600);
await page.screenshot({ path: OUT + '/04-report-card.png' });
await page.getByRole('tab', { name: /Changes/ }).click();
await page.waitForTimeout(400);
await page.screenshot({ path: OUT + '/05-diff-view.png' });
await page.locator('[data-testid=review-fix-list] button[aria-label^="Undo"]').first().click();
await page.waitForTimeout(400);
await page.screenshot({ path: OUT + '/06-undo-one-fix.png' });
const report = await page.locator('[data-testid=review-report]').innerText();
fs.writeFileSync(OUT + '/report-card.txt', report);
await ctx.close();
await browser.close();
srv.close();
console.log('errors:', errs.slice(0, 5));
console.log(report);
