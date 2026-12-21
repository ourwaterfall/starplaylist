/**
 * Style picker / style library speed check on an emulated budget Android phone.
 *
 *   npx vite build --mode harness --outDir dist-harness
 *   (serve dist-harness, e.g. python3 -m http.server 5411 --directory dist-harness)
 *   node scripts/style-library-perf/measure.mjs http://127.0.0.1:5411 out.json [cpuRate=6]
 *
 * Needs `playwright` (npm i -D playwright, or run it from a folder that has it). Opens
 * /?harness=library-perf (the phone editor column: live preview + Style tab) at 360x740, DPR 2,
 * touch, with the CPU throttled 6x (headless Chromium also draws on a software GPU), and measures:
 *  - switch: tapping another style in the Style tab: time until the change is on screen, and the
 *    longest main-thread frame gap (= the preview stall) in the 2 s after the tap;
 *  - open: tapping "Open style library": time until the sheet is on screen, longest frame gap
 *    and frame rate over the next 2.5 s;
 *  - scroll: a touch fling through the whole library (twice): frame rate, p95 / max frame gap,
 *    share of frames slower than 33 ms;
 *  - use: "Use this style" from the library: time until the editor shows it + stall;
 *  - full: opening one style's full example: time until on screen + stall.
 */
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';

const base = process.argv[2] || 'http://127.0.0.1:5411';
const out = process.argv[3] || 'perf.json';
const rate = Number(process.argv[4] || 6);

const SWITCH_TO = ['Primo v1', 'kenn v1', 'natlusmd v1', 'ilham v1 glow', 'riri v1', 'Primo v2'];

function stats(frames, from = -Infinity, to = Infinity) {
  const f = frames.filter((t) => t >= from && t <= to);
  const gaps = [];
  for (let i = 1; i < f.length; i++) gaps.push(f[i] - f[i - 1]);
  gaps.sort((a, b) => a - b);
  const dur = f.length > 1 ? f[f.length - 1] - f[0] : 0;
  const pick = (q) => (gaps.length ? +gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * q))].toFixed(1) : 0);
  return {
    fps: dur ? +(((f.length - 1) * 1000) / dur).toFixed(1) : 0,
    p50: pick(0.5),
    p95: pick(0.95),
    max: gaps.length ? +gaps[gaps.length - 1].toFixed(1) : 0,
    slowPct: gaps.length ? +((100 * gaps.filter((g) => g > 33.4).length) / gaps.length).toFixed(1) : 0,
    frames: f.length,
  };
}

const browser = await chromium.launch({ args: ['--enable-gpu-rasterization'] });
const ctx = await browser.newContext({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(`${base}/?harness=library-perf`);
await page.waitForSelector('[data-testid="grouped-style-picker"]', { timeout: 60000 });
await page.waitForTimeout(4000);
const cdp = await ctx.newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate });
await page.waitForTimeout(1500);

const result = { rate, viewport: '360x740@2x', switch: [], open: [], scroll: [], use: [], full: [], errors };

// idle baseline: preview playing, nothing touched
await page.evaluate(() => window.perfProbe.start());
await page.waitForTimeout(2000);
result.idle = stats((await page.evaluate(() => window.perfProbe.stop())).frames);

/** Runs `action` in the page right after starting the probe; returns paint time + stall. */
async function timed(selectorFn, arg, windowMs) {
  const r = await page.evaluate(
    async ({ fnSrc, arg }) => {
      const el = new Function('arg', fnSrc)(arg);
      if (!el) return { missing: true };
      el.scrollIntoView({ block: 'center' });
      await new Promise((r) => setTimeout(r, 400));
      window.perfProbe.start();
      await new Promise((r) => setTimeout(r, 150));
      const t0 = performance.now();
      el.click();
      await Promise.resolve();
      const t1 = await window.perfProbe.nextPaint();
      return { t0, paint: t1 - t0 };
    },
    { fnSrc: selectorFn, arg }
  );
  if (r.missing) return { missing: true, arg };
  await page.waitForTimeout(windowMs);
  const { frames, longTasks } = await page.evaluate(() => window.perfProbe.stop());
  // the tap itself starts the window, so a frozen main thread right after it counts as a stall
  const inWin = [r.t0, ...frames.filter((t) => t > r.t0 && t <= r.t0 + windowMs)];
  const s = stats(inWin, r.t0, r.t0 + windowMs);
  // a main thread still frozen at the end of the window counts too
  s.max = Math.max(s.max, +(r.t0 + windowMs - inWin[inWin.length - 1]).toFixed(1), +r.paint.toFixed(1));
  const lt = longTasks.filter((x) => x.start >= r.t0 - 5 && x.start <= r.t0 + windowMs);
  return { arg, paintMs: +r.paint.toFixed(1), stallMs: s.max, fpsAfter: s.fps, longTaskMs: +lt.reduce((a, b) => a + b.dur, 0).toFixed(0) };
}

const pickRow = `const rows=[...document.querySelectorAll('[data-testid="grouped-style-picker"] [role="radio"]')];
  return rows.find(b=>b.textContent.replace(/^\\s*Aa/,'').trim().toLowerCase().startsWith(arg.toLowerCase()) && b.getAttribute('aria-checked')!=='true') || null;`;

for (let pass = 0; pass < 2; pass++) {
  for (const label of SWITCH_TO) result.switch.push(await timed(pickRow, label, 2000));
}

for (let pass = 0; pass < 2; pass++) {
  const openBtn = `return document.querySelector('[data-testid="open-style-library"]')`;
  const o = await timed(openBtn, null, 2500);
  result.open.push(o);
  // touch fling down through the library, then back up
  for (const dir of [-1, 1]) {
    await page.evaluate(() => window.perfProbe.start());
    const t0 = await page.evaluate(() => performance.now());
    await cdp.send('Input.synthesizeScrollGesture', {
      x: 180,
      y: 520,
      yDistance: dir * 4200,
      speed: 1400,
      gestureSourceType: 'touch',
      repeatCount: 1,
    });
    const t1 = await page.evaluate(() => performance.now());
    await page.waitForTimeout(300);
    const { frames } = await page.evaluate(() => window.perfProbe.stop());
    result.scroll.push({ dir: dir < 0 ? 'down' : 'up', ms: +(t1 - t0).toFixed(0), ...stats(frames, t0, t1) });
  }
  if (pass === 0) {
    // full example of one style, then back
    const fullBtn = `return document.querySelector('[data-testid="library-card-kenn-v1"] button')`;
    result.full.push(await timed(fullBtn, 'kenn-v1', 2500));
    await page.evaluate(() => document.querySelector('[aria-label="Back to the library"]')?.click());
    await page.waitForTimeout(800);
  }
  // use a style from the library (closes it)
  const useId = pass === 0 ? 'natlusmd-v1' : 'riri-v2';
  const useBtn = `return document.querySelector('[data-testid="library-use-'+arg+'"]')`;
  result.use.push(await timed(useBtn, useId, 2000));
  await page.waitForTimeout(500);
  // closed? (if not, close it)
  await page.evaluate(() => document.querySelector('[aria-label="Close style library"]')?.click());
  await page.waitForTimeout(600);
}

const med = (xs) => {
  const s = xs.filter((x) => typeof x === 'number').sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};
result.summary = {
  idleFps: result.idle.fps,
  switchPaintMedianMs: med(result.switch.map((x) => x.paintMs)),
  switchPaintMaxMs: Math.max(...result.switch.map((x) => x.paintMs || 0)),
  switchStallMedianMs: med(result.switch.map((x) => x.stallMs)),
  switchStallMaxMs: Math.max(...result.switch.map((x) => x.stallMs || 0)),
  openPaintMedianMs: med(result.open.map((x) => x.paintMs)),
  openStallMaxMs: Math.max(...result.open.map((x) => x.stallMs || 0)),
  openFpsAfter: med(result.open.map((x) => x.fpsAfter)),
  scrollFpsMedian: med(result.scroll.map((x) => x.fps)),
  scrollP95GapMs: med(result.scroll.map((x) => x.p95)),
  scrollMaxGapMs: Math.max(...result.scroll.map((x) => x.max)),
  scrollSlowFramesPct: med(result.scroll.map((x) => x.slowPct)),
  usePaintMedianMs: med(result.use.map((x) => x.paintMs)),
  useStallMaxMs: Math.max(...result.use.map((x) => x.stallMs || 0)),
  fullPaintMs: result.full[0]?.paintMs ?? null,
  fullStallMs: result.full[0]?.stallMs ?? null,
};
writeFileSync(out, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result.summary, null, 2));
if (errors.length) console.log('page errors:', errors.slice(0, 5));
await browser.close();
