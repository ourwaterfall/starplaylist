// Multi-song audio + recognition ensemble screenshots (dev harness only).
//
//   npx vite build --mode harness --outDir dist-harness
//   node scripts/multi-song/screens.mjs --dist dist-harness --out /workspace/multi-song-shots
//
// Playwright: `playwright-core` from node_modules, or PW_CORE=/path/to/playwright-core/index.mjs.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const { chromium } = await import(process.env.PW_CORE || process.env.PW || 'playwright-core');
const root = path.resolve(opt('dist', 'dist-harness'));
const OUT = path.resolve(opt('out', '/workspace/multi-song-shots'));
fs.mkdirSync(OUT, { recursive: true });
const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ttf': 'font/ttf', '.otf': 'font/otf', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg' };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(root, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(5393);
const browser = await chromium.launch(fs.existsSync('/usr/bin/chromium') ? { executablePath: '/usr/bin/chromium' } : {});
const errs = [];
async function open(q, height = 900) {
  const ctx = await browser.newContext({ viewport: { width: 960, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push(String(e)));
  await page.goto(`http://127.0.0.1:5393/?harness=multi-song&${q}`);
  await page.waitForSelector('[data-testid=songs-in-audio-panel]', { timeout: 30000 });
  await page.waitForTimeout(2200); // fonts + first preview draw
  return { ctx, page };
}

// 1 — the whole harness: preview playing Macarena's part + the "Songs in this audio" panel (two songs)
{
  const { ctx, page } = await open('t=14');
  await page.screenshot({ path: OUT + '/01-panel-two-songs.png', fullPage: true });
  await page.locator('[data-testid=harness-preview-column]').screenshot({ path: OUT + '/03-preview-macarena.png' });
  const text = await page.locator('[data-testid=songs-in-audio-panel]').innerText();
  fs.writeFileSync(OUT + '/panel-text.txt', text);
  await ctx.close();
}
// 2 — preview at 1:40 (part 2): Heart Attack lyrics show instead of Macarena's
{
  const { ctx, page } = await open('t=102.4');
  await page.screenshot({ path: OUT + '/02-panel-heart-attack-part.png', fullPage: true });
  await page.locator('[data-testid=harness-preview-column]').screenshot({ path: OUT + '/04-preview-heart-attack.png' });
  const cap = await page.locator('[data-testid=harness-preview-caption]').innerText();
  fs.writeFileSync(OUT + '/preview-caption.txt', cap);
  await ctx.close();
}
// 3 — engine votes: Heart Attack (one engine disagreed and lost; one did not vote)
{
  const { ctx, page } = await open('t=102.4&votes=sec-2', 1150);
  await page.waitForSelector('[data-testid=song-section-votes-2]', { timeout: 10000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: OUT + '/05-engine-votes-heart-attack.png', fullPage: true });
  const votes = await page.locator('[data-testid=song-section-votes-2]').innerText();
  fs.writeFileSync(OUT + '/engine-votes-heart-attack.txt', votes);
  await ctx.close();
}
// 4 — engine votes: Macarena (all agree; Gemini did not vote because no key)
{
  const { ctx, page } = await open('t=14&votes=sec-1', 1150);
  await page.waitForSelector('[data-testid=song-section-votes-1]', { timeout: 10000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: OUT + '/06-engine-votes-macarena.png', fullPage: true });
  const votes = await page.locator('[data-testid=song-section-votes-1]').innerText();
  fs.writeFileSync(OUT + '/engine-votes-macarena.txt', votes);
  await ctx.close();
}
await browser.close();
srv.close();
console.log('errors:', errs.slice(0, 5));
console.log('shots:', fs.readdirSync(OUT).filter((f) => f.endsWith('.png')).join(', '));
