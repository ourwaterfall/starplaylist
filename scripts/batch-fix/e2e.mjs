// Batch uploads, real pipeline, mocked AI: the TikTok clips that failed "3/3 · The AI could not
// transcribe this song" (2026-12-25). Runs the batch harness (view=e2e: real decode / chunking /
// retries / queue, app save replaced) with /api/* answered by this script.
//
//   npx vite build --mode harness --outDir dist-harness
//   node scripts/batch-fix/e2e.mjs --dist dist-harness --out /tmp/batch-fix [--clips public/assets/aistudio]
//
// Scenarios (by file name):
//   A  Gemini credits depleted; the server's backup listener only made out "[Music] / oh baby yeah"
//      (3 words): main lost that answer and failed 3/3 with the generic sentence. Now: DONE, flagged.
//   B  Gemini credits depleted, on-device Whisper unavailable; the free models hear the clip: DONE.
//   C  Gemini credits depleted and no backup hears anything: FAILED once, with the exact reason.
//   D  429 rate limit (retry in 2 s), then the lyrics: DONE without using up a try.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const { chromium } = await import(process.env.PW || 'playwright');
const root = path.resolve(opt('dist', 'dist-harness'));
const OUT = path.resolve(opt('out', '/tmp/batch-fix'));
const CLIPS = path.resolve(opt('clips', 'public/assets/aistudio'));
const PREFIX = opt('prefix', '');
const PORT = Number(opt('port', '5393'));
fs.mkdirSync(OUT, { recursive: true });

const BILLING = 'Your Gemini API prepayment credits are depleted. Add billing funds or select a funded API key in AI Studio > Settings > Secrets.';
const FILES = [
  ['A', 'SnapTik-dot-Tech-8911433d95712d471b7829a0f3612907.mp4', 'SnapTik-dot-Tech-bd916308d5d80ebdd58b6f3174c62dce_390bffd8.mp4'],
  ['B', 'SnapTik-dot-Tech-5cc36e9fdf6d95f518d019018236e064.mp4', 'SnapTik-dot-Tech-9c63c69a056118badeda3b32a0d55e30_83fa4a9c.mp4'],
  ['C', 'SnapTik-dot-Tech-c0ffee-no-backup.mp4', 'SnapTik-dot-Tech-14a34bdca110c4cc593b875b31c45b17_48b14992.mp4'],
  ['D', 'SnapTik-dot-Tech-d00d-rate-limit.mp4', 'SnapTik-dot-Tech-d11c88ff859242e558e632a985540ce9_34cda43c.mp4'],
];
const scenarioOf = (body) => FILES.find(([, name]) => body.includes(name.replace(/\.mp4$/, '')))?.[0] || '?';

const words = (text, start, step = 0.45) => text.split(' ').map((w, i) => ({ text: w, start: +(start + i * step).toFixed(2), end: +(start + i * step + step * 0.9).toFixed(2) }));
const line = (text, start) => { const ws = words(text, start); return { text, start: ws[0].start, end: ws.at(-1).end, words: ws }; };
const FULL = [line('I been waiting on you all night long', 1.2), line('tell me that you want me too', 5.4), line('baby come and hold me close', 9.6), line('never gonna let you go', 13.4)];
const sse = (event, data) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
const counts = {};

const types = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.ttf': 'font/ttf', '.otf': 'font/otf', '.wasm': 'application/wasm' };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const f = path.join(root, p);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(PORT);

const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const ctx = await browser.newContext({ viewport: { width: 430, height: 1100 }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const log = [];
page.on('console', (m) => { if (/Transcription|failed|Free models|Instant|partial/i.test(m.text())) log.push(`[console] ${m.text().slice(0, 200)}`); });
page.on('pageerror', (e) => log.push(`[pageerror] ${e}`));
// no on-device model download in this sandbox: on-device Whisper fails (as on a phone without it)
await page.route(/huggingface\.co|hf\.co|jsdelivr|cdn-lfs/, (r) => r.abort());
await page.route('**/api/**', async (route) => {
  const req = route.request();
  const url = new URL(req.url());
  const body = (req.postDataBuffer() || Buffer.alloc(0)).toString('latin1');
  const sc = scenarioOf(body);
  const key = `${url.pathname}:${sc}`;
  counts[key] = (counts[key] || 0) + 1;
  log.push(`${url.pathname} ${sc} #${counts[key]}`);
  if (url.pathname === '/api/transcribe-stream' || url.pathname === '/api/transcribe') {
    const stream = url.pathname.endsWith('stream');
    const send = (event, data, status = 200) =>
      stream
        ? route.fulfill({ status: 200, headers: { 'content-type': 'text/event-stream' }, body: ': open\n\n' + sse(event, data) })
        : route.fulfill({ status: event === 'error' ? status : 200, contentType: 'application/json', body: JSON.stringify(event === 'error' ? data : data) });
    if (sc === 'A') return send('result', { result: { lines: [{ text: '[Music]', start: 0, end: 3.5 }, line('oh baby yeah', 4.1)] }, lrclib: null, stageUsed: 'backup_groq-whisper' });
    if (sc === 'B' || sc === 'C') return send('error', { error: BILLING, status: 402, code: 'billing', retryable: false }, 402);
    if (sc === 'D') {
      if (counts[key] === 1) return send('error', { error: 'The AI is at its rate limit for the moment (about 2 s). It will try again shortly.', status: 429, code: 'rate_limit', retryable: true, retryAfterSec: 2 }, 429);
      return send('result', { result: { title: 'Hold Me Close', artist: 'Demo', lines: FULL }, lrclib: null, stageUsed: 'gemini' });
    }
  }
  if (url.pathname === '/api/fill-missing') {
    if (sc === 'B') return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: [{ source: 'groq-whisper', lines: FULL }], skipped: [] }) });
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ results: [], skipped: [{ source: 'groq-whisper', reason: 'no key' }] }) });
  }
  if (url.pathname === '/api/refine-timing' || url.pathname === '/api/improve-sync' || url.pathname.startsWith('/api/deep')) {
    return route.fulfill({ status: 402, contentType: 'application/json', body: JSON.stringify({ error: BILLING, code: 'billing', retryable: false }) });
  }
  return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Not available in the harness', retryable: false }) });
});

await page.goto(`http://127.0.0.1:${PORT}/?harness=batch&view=e2e`);
await page.waitForSelector('[data-testid=batch-file-input]', { state: 'attached', timeout: 30000 });
// the user's effort: Ultra Max
await page.locator('select').filter({ has: page.locator('option[value=max]') }).first().selectOption('max', { timeout: 3000 }).catch(() => log.push('(no effort picker found; default effort)'));
const tmp = fs.mkdtempSync('/tmp/batchclips-');
const picked = FILES.map(([, name, src]) => { const to = path.join(tmp, name); fs.copyFileSync(path.join(CLIPS, src), to); return to; });
await page.setInputFiles('[data-testid=batch-file-input]', picked);
await page.waitForTimeout(2500);
await page.screenshot({ path: `${OUT}/${PREFIX}01-added.png`, fullPage: true });
const settledAll = () => page.evaluate(() => [...document.querySelectorAll('[data-batch-item]')].every((el) => ['done', 'failed'].includes(el.getAttribute('data-status') || '') && !/by itself/.test(el.textContent || '')));
const t0 = Date.now();
let shots = 0;
while (Date.now() - t0 < 420_000) {
  if (await settledAll()) break;
  await page.waitForTimeout(3000);
  if (shots < 2 && Date.now() - t0 > 8000 * (shots + 1)) await page.screenshot({ path: `${OUT}/${PREFIX}02-working-${++shots}.png`, fullPage: true });
}
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/${PREFIX}03-final.png`, fullPage: true });
const rows = await page.evaluate(() =>
  [...document.querySelectorAll('[data-batch-item]')].map((el) => ({
    status: el.getAttribute('data-status'),
    text: (el.textContent || '').replace(/\s+/g, ' ').slice(0, 400),
  }))
);
const saved = await page.evaluate(() => window.__saved || []);
fs.writeFileSync(`${OUT}/${PREFIX}result.json`, JSON.stringify({ seconds: Math.round((Date.now() - t0) / 1000), rows, saved, counts, log: log.slice(0, 400) }, null, 2));
console.log(JSON.stringify({ rows, saved, counts }, null, 2));
await ctx.close();
await browser.close();
srv.close();
