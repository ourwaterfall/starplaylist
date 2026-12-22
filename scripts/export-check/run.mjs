/**
 * Real-video export check in headless Chromium on a phone viewport (Pixel UA, 390x844, touch).
 *
 *   npx vite build --mode harness --outDir dist-harness
 *   python3 -m http.server 5411 --directory dist-harness
 *   python3 -m http.server 5412 --directory scripts/export-check     # only for "iframe" mode
 *   node scripts/export-check/run.mjs "http://127.0.0.1:5411/?harness=export&sec=3" top
 *   node scripts/export-check/run.mjs "http://127.0.0.1:5411/?harness=export&sec=2&only=queue&open=1" iframe [shot.png]
 *
 * "iframe" loads Cadence inside a sandboxed cross-origin iframe WITHOUT allow-downloads, like the
 * AI Studio preview (outer.html). Prints window.exportHarness (size / codec / queue status per
 * path) and the downloads the browser really started. Needs `playwright` (npm i -D playwright).
 * Harness options: style=<id>, sec=<length>, only=webcodecs|realtime|queue, race=1 (add before the
 * queue has started), open=1 (try "Open video"), ui=1 (draw the finished job's card).
 */
import { chromium } from 'playwright';
const url = process.argv[2];
const mode = process.argv[3] || 'top';
const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true,
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36' });
const p = await ctx.newPage();
const downloads = [];
p.on('download', d => downloads.push(d.suggestedFilename()));
ctx.on('page', async np => { if (np === p) return; np.on('download', d => downloads.push('popup:' + d.suggestedFilename())); await np.waitForTimeout(3000).catch(()=>{}); const info = await np.evaluate(() => { const v = document.querySelector('video'); return { url: location.href.slice(0,30), video: !!v, dur: v?.duration, err: v?.error?.code }; }).catch(e => String(e)); console.log('POPUP', JSON.stringify(info)); });
p.on('console', m => { if (m.type() !== 'debug') console.log('[console]', m.type(), m.text().slice(0, 300)); });
p.on('pageerror', e => console.log('[pageerror]', e.message));
let frame;
if (mode === 'iframe') {
  // the AI Studio preview: the app inside a sandboxed cross-origin iframe without allow-downloads
  await p.goto('http://127.0.0.1:5412/outer.html' + new URL(url).search);
  frame = await (await p.$('#f')).contentFrame();
} else { await p.goto(url); frame = p.mainFrame(); }
for (let i=0;i<20;i++){ const s = await frame.evaluate(() => JSON.stringify(window.exportHarness ?? null)).catch(e=>String(e)); if (s && s.includes("\"done\":true")) break; if (i%4==0) console.log("state", s?.slice(0,400)); await p.waitForTimeout(5000);} 
console.log(JSON.stringify(await frame.evaluate(() => window.exportHarness), null, 1));
await p.waitForTimeout(6000);
console.log('downloads', downloads); if (process.argv[4]) await p.screenshot({ path: process.argv[4] });
await b.close();
