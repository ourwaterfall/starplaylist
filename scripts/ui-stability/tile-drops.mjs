// Reproduces the tablet glitch from Star's screen recording (Dec 25 2026): while the video plays,
// Chrome runs out of GPU memory and drops tiles, so the stage, the time readout / speed control and
// half the top nav flash to the background. Headless Chrome gets a small GPU memory budget
// (--force-gpu-mem-available-mb) and a tablet screen (1280 x 800, DPR 2, touch); the studio plays
// for a few seconds and every screenshot is checked: are static controls (speed select, volume,
// "Export" in the nav) still painted? A frame where one is missing counts as a dropped frame.
//
//   node scripts/ui-stability/tile-drops.mjs --base http://127.0.0.1:5301/ [--mb 48] [--frames 16] [--out dir]
// Exit code 1 when any frame dropped (use as a regression check).
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const BASE = opt('base', 'http://127.0.0.1:5301/');
const MB = opt('mb', '48');
const FRAMES = Number(opt('frames', '16'));
const OUT = opt('out', '');
const W = Number(opt('w', '1280'));
const H = Number(opt('h', '800'));
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');
const napi = await import(process.env.NAPI_CANVAS || '@napi-rs/canvas');

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--force-gpu-mem-available-mb=${MB}`, '--enable-gpu-rasterization'],
});
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await page.goto(`${BASE}?harness=app`);
await page.waitForSelector('[aria-label="Play playback"]', { timeout: 60000 });
await page.waitForTimeout(2500);

const probes = await page.evaluate(() => {
  const pick = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return r.width > 4 && r.height > 4 ? { sel, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null;
  };
  return ['[aria-label="Playback speed"]', '[aria-label="Playback volume"]', 'nav [aria-label="Export"]', 'nav [aria-label="Settings"]'].map(pick).filter(Boolean);
});

async function shot() {
  const buf = await page.screenshot({ scale: 'css' });
  const img = await napi.loadImage(buf);
  const c = napi.createCanvas(img.width, img.height);
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  return { buf, g };
}
function ink(g, r) {
  // pixels clearly brighter than the dark glass around them (text, icons, borders)
  const d = g.getImageData(r.x, r.y, r.w, r.h).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4) if (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11 > 110) n++;
  return n;
}
const ref = await shot();
const base = probes.map((p) => ink(ref.g, p));
await page.getByRole('button', { name: 'Play playback' }).first().click();
await page.waitForTimeout(600);
let dropped = 0;
const perProbe = probes.map(() => 0);
for (let i = 0; i < FRAMES; i++) {
  await page.waitForTimeout(250);
  const s = await shot();
  let bad = false;
  probes.forEach((p, k) => {
    if (base[k] > 20 && ink(s.g, p) < base[k] * 0.35) {
      perProbe[k]++;
      bad = true;
    }
  });
  if (bad) {
    dropped++;
    if (OUT) {
      fs.mkdirSync(OUT, { recursive: true });
      fs.writeFileSync(path.join(OUT, `dropped-${i}.png`), s.buf);
    }
  }
}
await browser.close();
const res = { base: BASE, gpuMemMb: Number(MB), frames: FRAMES, dropped, perProbe: Object.fromEntries(probes.map((p, k) => [p.sel, perProbe[k]])) };
console.log(JSON.stringify(res));
process.exit(dropped ? 1 : 0);
