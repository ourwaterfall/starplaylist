// UI stability tour: walks every screen of the app on a phone-sized screen (412 CSS px wide, DPR 3,
// touch), both full-screen and inside a short cross-origin iframe like Google AI Studio's preview,
// and records per step: layout shifts (CLS), console errors/warnings, React commits/renders/mounts,
// DOM mutations while idle, long tasks, and visual churn of the chrome while idle (screenshots
// diffed with the video preview masked out). Optional screen recording.
//
//   npx vite --mode harness --port 5301 --host 127.0.0.1 &
//   node scripts/ui-stability/tour.mjs --base http://127.0.0.1:5301/ --out /tmp/ui-stab [--video] [--iframe]
//
// Playwright: `playwright-core` from node_modules, or PW_CORE=/path/to/playwright-core/index.mjs.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const flag = (k) => args.includes(`--${k}`);
const BASE = opt('base', 'http://127.0.0.1:5301/');
const OUT = opt('out', '/tmp/ui-stab');
const VIDEO = flag('video');
const IFRAME = flag('iframe');
const REDUCED = flag('reduced');
fs.mkdirSync(OUT, { recursive: true });

const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
let napiCanvas = null;
try {
  napiCanvas = await import(process.env.NAPI_CANVAS || '@napi-rs/canvas');
} catch {
  /* visual churn is skipped without it */
}

const instrument = fs.readFileSync(path.join(here, 'instrument.js'), 'utf8');

// A host page on another origin that frames the app the way AI Studio does: its own header above
// and its own tab bar below, leaving the app a short 412 x 557 viewport.
let host = null;
let hostUrl = '';
if (IFRAME) {
  host = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const src = u.searchParams.get('src') || BASE;
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><body style="margin:0;background:#fff">
<div style="height:104px;border-bottom:1px solid #ddd;display:flex;align-items:center;justify-content:center;font:20px sans-serif">starplaylist</div>
<iframe id=app src="${src}" style="display:block;border:0;width:100vw;height:557px" allow="autoplay; clipboard-write"></iframe>
<div style="height:60px;border-top:1px solid #ddd"></div></body>`);
  });
  await new Promise((r) => host.listen(0, '127.0.0.1', r));
  hostUrl = `http://localhost:${host.address().port}/`;
}

const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({
  viewport: { width: 412, height: IFRAME ? 721 : 915 },
  deviceScaleFactor: VIDEO ? 1 : 3,
  isMobile: true,
  hasTouch: true,
  reducedMotion: REDUCED ? 'reduce' : 'no-preference',
  ...(VIDEO ? { recordVideo: { dir: path.join(OUT, 'video'), size: { width: 412, height: IFRAME ? 721 : 915 } } } : {}),
});
await ctx.addInitScript({ content: instrument });

const consoleMsgs = [];
const steps = [];
const page = await ctx.newPage();
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') consoleMsgs.push({ type: m.type(), text: m.text().slice(0, 400), url: m.location()?.url || '' });
});
page.on('pageerror', (e) => consoleMsgs.push({ type: 'pageerror', text: String(e).slice(0, 400) }));
page.on('response', (r) => {
  if (r.status() >= 400) consoleMsgs.push({ type: 'http', text: `${r.status()} ${r.url().slice(0, 200)}` });
});

const wait = (ms) => page.waitForTimeout(ms);
const appUrl = (q) => `${BASE}${q}`;
let F = page; // the frame the app runs in

async function open(q) {
  if (IFRAME) {
    await page.goto(`${hostUrl}?src=${encodeURIComponent(appUrl(q))}`);
    for (let i = 0; i < 100 && !page.frames().find((f) => f.url().startsWith(BASE)); i++) await wait(100);
    F = page.frames().find((f) => f.url().startsWith(BASE));
  } else {
    await page.goto(appUrl(q));
    F = page;
  }
}
const setPhase = (name) => F.evaluate((n) => (window.__uiPhase = n), name).catch(() => undefined);

async function snapshotGray() {
  if (!napiCanvas) return null;
  const masks = [F.locator('canvas')];
  const buf = await page.screenshot({ mask: masks, maskColor: '#000', animations: 'allow', scale: 'css' });
  const img = await napiCanvas.loadImage(buf);
  const c = napiCanvas.createCanvas(img.width, img.height);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, img.width, img.height).data;
  const out = new Uint8Array(img.width * img.height);
  for (let i = 0; i < out.length; i++) out[i] = (d[i * 4] * 3 + d[i * 4 + 1] * 6 + d[i * 4 + 2]) / 10;
  return out;
}
/** Visual churn of the interface while nothing is touched: mean share of pixels (preview masked)
 *  that change by more than 24 grey levels between screenshots ~250 ms apart. */
async function churn(ms = 3000) {
  if (!napiCanvas) return null;
  let prev = await snapshotGray();
  const fr = [];
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    await wait(250);
    const cur = await snapshotGray();
    let n = 0;
    for (let i = 0; i < cur.length; i++) if (Math.abs(cur[i] - prev[i]) > 24) n++;
    fr.push(n / cur.length);
    prev = cur;
  }
  return fr.length ? fr.reduce((a, b) => a + b, 0) / fr.length : 0;
}

async function step(name, fn, { idle = 900, measureChurn = false } = {}) {
  await setPhase(name);
  const c0 = consoleMsgs.length;
  let err = null;
  try {
    await fn();
  } catch (e) {
    err = String(e).split('\n')[0].slice(0, 200);
  }
  await wait(idle);
  const ch = measureChurn ? await churn() : null;
  steps.push({ name, err, churn: ch, consoleNew: consoleMsgs.length - c0 });
  process.stdout.write(`. ${name}${err ? ' ERR ' + err : ''}\n`);
}
const click = (loc) => loc.first().click({ timeout: 8000 });
const byLabel = (l) => F.locator(`[aria-label="${l}"]`);
const scrollMain = (y) =>
  F.evaluate((yy) => {
    const els = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 40 && /(auto|scroll)/.test(getComputedStyle(e).overflowY));
    const target = els.sort((a, b) => b.clientHeight - a.clientHeight)[0] || document.scrollingElement;
    target.scrollTo({ top: yy === 'end' ? target.scrollHeight : yy, behavior: 'instant' });
  }, y);
const smoothScroll = async (total) => {
  for (let i = 0; i < 10; i++) {
    await F.evaluate((dy) => {
      const els = [...document.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 40 && /(auto|scroll)/.test(getComputedStyle(e).overflowY));
      const target = els.sort((a, b) => b.clientHeight - a.clientHeight)[0] || document.scrollingElement;
      target.scrollBy(0, dy);
    }, total / 10);
    await wait(60);
  }
};

// ---- the tour ----
// 1) sign-in screen (real app path, signed out)
await open('');
await step('sign-in load', () => wait(4500), { idle: 1500, measureChurn: true });

// 2) the studio (harness: local demo project, no account)
await open('?harness=app');
await step('studio load', () => F.waitForSelector('[aria-label="Play playback"]', { timeout: 60000 }), { idle: 2500 });
await step('studio idle', () => wait(500), { idle: 500, measureChurn: true });
await step('tab Style', () => click(F.getByRole('tab', { name: 'Style' })));
await step('tab Track', () => click(F.getByRole('tab', { name: 'Track' })));
await step('tab Lyrics', () => click(F.getByRole('tab', { name: 'Lyrics' })));
await step('scroll studio', async () => {
  await smoothScroll(1400);
  await smoothScroll(-1400);
});
await step('play', () => click(byLabel('Play playback')), { idle: 2500 });
await step('playing idle chrome', () => wait(200), { idle: 200, measureChurn: true });
await step('pause', () => click(byLabel('Pause playback')));
await step('preview toggle on', () => click(F.getByRole('button', { name: 'Preview' })));
await step('preview toggle off', () => click(F.getByRole('button', { name: 'Preview' })));
await step('nav Projects', () => click(byLabel('Projects')), { idle: 1500 });
await step('projects idle', () => wait(200), { idle: 200, measureChurn: true });
await step('scroll projects', async () => {
  await smoothScroll(900);
  await smoothScroll(-900);
});
await step('nav Settings', () => click(byLabel('Settings')), { idle: 1500 });
await step('scroll settings', async () => {
  await smoothScroll(2000);
  await smoothScroll(-2000);
});
await step('nav Export', () => click(byLabel('Export')), { idle: 1500 });
await step('scroll export', async () => {
  await smoothScroll(1200);
  await smoothScroll(-1200);
});
await step('nav Batch uploads', () => click(byLabel('Batch uploads')), { idle: 1500 });
await step('nav Studio', () => click(byLabel('Studio')), { idle: 1500 });
await step('open Export queue', () => click(byLabel('Export queue')), { idle: 1200 });
await step('close Export queue', () => page.keyboard.press('Escape'), { idle: 900 });
await step('open account menu', () => click(byLabel('Open account and theme settings')), { idle: 1200 });
await step('close account menu', () => page.keyboard.press('Escape'), { idle: 900 });
await step('final idle', () => wait(300), { idle: 300, measureChurn: true });

// ---- collect ----
const ui = await F.evaluate(() => window.__ui).catch(() => null);
const video = page.video();
await ctx.close();
await browser.close();
host?.close();

// cls: shifts the browser counts (none within 500 ms of a tap); shiftAll: every shift, including
// the ones right after a tap — a jump the user sees after tapping still counts as a glitch here.
const clsBy = {};
const allBy = {};
const shiftsBy = {};
for (const s of ui?.shifts || []) {
  allBy[s.phase] = (allBy[s.phase] || 0) + s.value;
  (shiftsBy[s.phase] ||= []).push(s);
  // counted as unexpected unless it came within 500 ms of a tap / key in this frame
  if (!s.input && !(s.sinceInput >= 0 && s.sinceInput < 500)) clsBy[s.phase] = (clsBy[s.phase] || 0) + s.value;
}
const sum = (o) => Object.values(o || {}).reduce((a, b) => a + b, 0);
const rows = steps.map((s) => ({
  step: s.name,
  cls: +(clsBy[s.name] || 0).toFixed(4),
  shiftAll: +(allBy[s.name] || 0).toFixed(4),
  commits: ui?.commits?.[s.name] || 0,
  renders: sum(ui?.renders?.[s.name]),
  mounts: sum(ui?.mounts?.[s.name]),
  mutations: sum(ui?.mutations?.[s.name]),
  longtasks: (ui?.longtasks || []).filter((l) => l.phase === s.name).length,
  churnPct: s.churn == null ? null : +(s.churn * 100).toFixed(2),
  console: s.consoleNew,
  err: s.err,
}));
const totalCls = rows.reduce((a, r) => a + r.cls, 0);
const totalShift = rows.reduce((a, r) => a + r.shiftAll, 0);
const result = { base: BASE, iframe: IFRAME, reduced: REDUCED, totalCls: +totalCls.toFixed(4), totalShift: +totalShift.toFixed(4), rows, console: consoleMsgs, shifts: shiftsBy, renders: ui?.renders, mounts: ui?.mounts, mutations: ui?.mutations };
const tag = `${IFRAME ? 'iframe' : 'full'}${REDUCED ? '-reduced' : ''}`;
fs.writeFileSync(path.join(OUT, `tour-${tag}.json`), JSON.stringify(result, null, 1));
if (video) {
  const vp = await video.path();
  fs.copyFileSync(vp, path.join(OUT, `tour-${tag}.webm`));
}
console.table(rows);
console.log('total CLS', totalCls.toFixed(4), '| all shifts incl. after taps', totalShift.toFixed(4), '| console errors/warnings', consoleMsgs.filter((m) => m.type !== 'http').length);
for (const m of consoleMsgs) console.log(' ', m.type, m.text.slice(0, 200));
