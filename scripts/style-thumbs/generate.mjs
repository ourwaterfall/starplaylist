/**
 * Renders the style library thumbnails (public/style-thumbs/<style id>.webp) with the app's real
 * renderer in headless Chromium.
 *
 *   npx vite build --mode harness --outDir dist-harness
 *   python3 -m http.server 5411 --directory dist-harness   (any static server)
 *   node scripts/style-thumbs/generate.mjs http://127.0.0.1:5411 [style id ...]
 *
 * With no ids it renders every style in the library. Needs `playwright` (npm i -D playwright, or
 * run from a folder that has it). After regenerating ALL thumbnails, bump STYLE_THUMB_VERSION in
 * src/data/styleThumbs.ts so phones fetch the new files.
 */
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.REPO_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const base = process.argv[2] || 'http://127.0.0.1:5411';
const only = process.argv.slice(3);
const LONG_EDGE = 560;

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 800, height: 800 } });
page.on('pageerror', (e) => console.error('page error:', String(e)));
await page.goto(`${base}/?harness=style-thumbs`);
await page.waitForFunction(() => Boolean(window.styleThumbs), null, { timeout: 60000 });
const ids = only.length ? only : await page.evaluate(() => window.styleThumbs.ids());
mkdirSync(resolve(root, 'public/style-thumbs'), { recursive: true });
for (const id of ids) {
  const r = await page.evaluate(({ id, edge }) => window.styleThumbs.render(id, edge, 0.8), { id, edge: LONG_EDGE });
  const buf = Buffer.from(r.dataUrl.split(',')[1], 'base64');
  const file = resolve(root, 'public/style-thumbs', `${id}.webp`);
  writeFileSync(file, buf);
  console.log(`${id}: ${r.w}x${r.h} at ${r.t}s, ${(buf.length / 1024).toFixed(1)} KB`);
}
await browser.close();
