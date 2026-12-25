// Records the navigation from Star's tablet clip (Dec 25 2026): the studio in AI Studio's preview
// frame on a landscape touch tablet, Style tab open, then play / pause / play / pause, then the top nav. Headless
// Chrome gets a small GPU memory budget, like a tablet under load, so dropped tiles show up.
//
//   node scripts/ui-stability/tablet-play.mjs [--iframe] --base http://127.0.0.1:5301/ --out /tmp/tab-after.mp4 [--mb 48]
// The movie starts once the studio is on screen (loading is not recorded).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { startShotLoop, startScreencast } = await import(path.join(path.dirname(fileURLToPath(import.meta.url)), 'screencast.mjs'));

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const BASE = opt('base', 'http://127.0.0.1:5301/');
const OUT = opt('out', '/tmp/tablet-play.mp4');
const MB = opt('mb', '48');
const IFRAME = args.includes('--iframe'); // inside an AI-Studio-like frame (default: the app on its own, like the published site)
const W = 1280;
const H = 800;
const { chromium } = await import(process.env.PW_CORE || 'playwright-core');

// AI Studio's full-screen preview: a thin bar of its own above the app's frame
const host = http.createServer((req, res) => {
  res.setHeader('content-type', 'text/html');
  res.end(`<!doctype html><meta name=viewport content="width=device-width,initial-scale=1"><body style="margin:0;background:#1b1c1f">
<div style="height:40px;color:#ddd;font:14px sans-serif;display:flex;align-items:center;justify-content:center">starplaylist</div>
<iframe src="${BASE}?harness=app" style="display:block;border:0;width:100vw;height:${H - 40}px"></iframe></body>`);
});
await new Promise((r) => host.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', `--force-gpu-mem-available-mb=${MB}`, '--enable-gpu-rasterization'],
});
const ctx = await browser.newContext({
  viewport: { width: W, height: H },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const page = await ctx.newPage();
const t0 = Date.now();
let F = null;
if (IFRAME) await page.goto(`http://localhost:${host.address().port}/`);
else {
  await page.goto(`${BASE}?harness=app`);
  F = page.mainFrame();
}
for (let i = 0; i < 100 && !F; i++) {
  F = page.frames().find((f) => f.url().startsWith(BASE));
  if (!F) await page.waitForTimeout(100);
}
await F.waitForSelector('[aria-label="Play playback"]', { timeout: 60000 });
await page.waitForTimeout(1500);
const readyAt = (Date.now() - t0) / 1000;
// --screencast: the compositor's own frames (smoother); default: screenshots (slower, but each one is a full repaint)
const rec = args.includes('--screencast') ? await startScreencast(page) : startShotLoop(page);
await page.waitForTimeout(800);
await F.getByRole('tab', { name: 'Style' }).first().click();
await page.waitForTimeout(1500);
for (let k = 0; k < 2; k++) {
  await F.locator('[aria-label="Play playback"]').first().click();
  await page.waitForTimeout(3500);
  await F.locator('[aria-label="Pause playback"]').first().click();
  await page.waitForTimeout(1500);
}
// then the top nav, like her clip: Projects, Settings, Export and back to the studio
for (const name of ['Projects', 'Settings', 'Export', 'Studio']) {
  await F.locator(`[aria-label="${name}"]`).first().click({ timeout: 8000 });
  await page.waitForTimeout(1500);
}
const n = await rec.stop(OUT);
await ctx.close();
await browser.close();
host.close();
console.log('wrote', OUT, `(${n} frames; studio ready after ${readyAt.toFixed(1)} s)`);
