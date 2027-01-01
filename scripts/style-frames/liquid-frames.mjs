#!/usr/bin/env node
/**
 * Dev harness: ourplaylist v2 Liquid text v2 in headless Chromium with REAL WebGL2 (SwiftShader), the
 * same renderLyricFrame the preview and the export call (src/harness/StyleFramesHarness.ts). Renders a
 * time sequence, writes a labelled contact sheet and, per frame, how much of the letters survived:
 * the share of the text's pixels (the frame with the effect off) that still look the same with it on.
 *
 *   npx vite build --mode harness --outDir dist-harness
 *   node scripts/style-frames/liquid-frames.mjs --out /tmp/liq --from 0 --to 6 --fps 6 [--cols 6]
 *        [--size 720x1280] [--look preset|default] [--patch '{"liq2Length":150}'] [--frames]
 *        [--dist dist-harness] [--backend canvas2d]
 *
 * --frames also writes every frame (frame_0000.png ...) for an MP4 (ffmpeg -framerate N -i ...).
 * Needs playwright with a Chromium (npx playwright install chromium-headless-shell).
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = process.env.REPO_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const argv = process.argv.slice(2);
const flags = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (!a.startsWith('--')) continue;
  const next = argv[i + 1];
  if (next === undefined || next.startsWith('--')) flags[a.slice(2)] = true;
  else {
    flags[a.slice(2)] = next;
    i++;
  }
}
const [W, H] = String(flags.size || '720x1280').split('x').map(Number);
const t0 = Number(flags.from ?? 0);
const t1 = Number(flags.to ?? 6);
const fps = Number(flags.fps ?? 6);
const cols = Number(flags.cols ?? 6);
const out = resolve(flags.out || '/tmp/liquid-frames');
mkdirSync(out, { recursive: true });
const times = [];
for (let t = t0; t <= t1 + 1e-9; t += 1 / fps) times.push(+t.toFixed(4));

// the user's lines ("watch me", "say you"), word by word
const timed = (text, starts, end) => {
  const parts = text.split(' ');
  const words = parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end }));
  return { id: `l${starts[0]}`, text, start: starts[0], end, words };
};
const lines = flags.lyrics
  ? JSON.parse(readFileSync(flags.lyrics, 'utf8'))
  : [
      timed('watch me', [0.3, 0.75], 2.7),
      timed('say you', [2.9, 3.35], 5.3),
      timed('watch me now baby', [5.5, 5.9, 6.3, 6.7], 8.6),
      timed('say you love me', [8.8, 9.2, 9.6, 10.0], 11.8),
    ];

const PRESET = {
  liq2On: true,
  palette: 'custom',
  bgDark: '#262626',
  bgLight: '#F4F4F4',
  startDark: true,
  invertOff: true,
  bigFont: 'archivo-black',
  bigCaps: false,
  bigRule: 'none',
  reveal: 'word',
  fillOn: false,
  symbol: false,
  decoOn: false,
  stretchOn: false,
  wmShow: false,
  lineSize: 190,
};
const look = flags.look === 'default' ? { liq2On: true, wmShow: false } : PRESET;
const extra = flags.patch ? JSON.parse(flags.patch) : {};
const on = { ourplaylist2: { ...look, ...extra } };
// the reference frame for "letters kept": the same effect path with no drips (normal lines only drip
// with liq2Target 'normal' / 'both'; the preset look has only normal lines), else the effect off
const off = { ourplaylist2: { ...look, ...extra, ...(look === PRESET ? { liq2Target: 'big' } : { liq2On: false }) } };
// --crop x,y,w,h: the sheet shows only that part of each frame (zoomed)
const crop = flags.crop ? String(flags.crop).split(',').map(Number) : [0, 0, W, H];

const dist = resolve(root, flags.dist || 'dist-harness');
if (!existsSync(join(dist, 'index.html'))) {
  console.error(`no harness build in ${dist}: npx vite build --mode harness --outDir dist-harness`);
  process.exit(1);
}
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.png': 'image/png', '.json': 'application/json', '.wasm': 'application/wasm' };
const server = createServer((req, res) => {
  const p = decodeURIComponent((req.url || '/').split('?')[0]);
  let f = join(dist, p);
  if (!f.startsWith(dist) || !existsSync(f) || statSync(f).isDirectory()) f = join(dist, 'index.html');
  res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const req = createRequire(join(root, 'package.json'));
const { chromium } = req(req.resolve(process.env.PLAYWRIGHT_DIR ? join(process.env.PLAYWRIGHT_DIR, 'node_modules/playwright') : 'playwright'));
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 900, height: 900 } });
page.on('pageerror', (e) => console.error('page error:', String(e)));
page.on('console', (m) => m.type() !== 'log' && console.error('page console:', m.text()));
await page.goto(`${base}/?harness=style-frames`);
await page.waitForFunction(() => Boolean(window.styleFrames), null, { timeout: 60000 });
await page.evaluate(() => window.styleFrames.loadAllFonts());

const res = await page.evaluate(
  async ({ times, W, H, lines, on, off, cols, frames, label, backend, crop }) => {
    const sf = window.styleFrames;
    const load = (src) =>
      new Promise((r) => {
        const im = new Image();
        im.onload = () => r(im);
        im.src = src;
      });
    const pix = (im) => {
      const c = document.createElement('canvas');
      c.width = W;
      c.height = H;
      const x = c.getContext('2d');
      x.drawImage(im, 0, 0);
      return x.getImageData(0, 0, W, H).data;
    };
    const tw = Math.round(1600 / cols);
    const th = Math.round((tw * crop[3]) / crop[2]);
    const sheet = document.createElement('canvas');
    sheet.width = tw * cols;
    sheet.height = th * Math.ceil(times.length / cols) + 40;
    const sx = sheet.getContext('2d');
    sx.fillStyle = '#ff00ff';
    sx.fillRect(0, 0, sheet.width, sheet.height);
    sx.fillStyle = '#111';
    sx.fillRect(0, 0, sheet.width, 40);
    sx.font = 'bold 22px sans-serif';
    sx.fillStyle = '#fff';
    sx.fillText(label, 10, 28);
    const stats = [];
    const frameUrls = [];
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      const opts = { style: 'ourplaylist-v2', t, w: W, h: H, mode: 'export', lyricLines: lines, duration: 14 };
      if (backend === 'canvas2d') window.__op2LiquidGlOff = true;
      const uOn = await sf.render({ ...opts, patch: on });
      const uOff = await sf.render({ ...opts, patch: off });
      const imOn = await load(uOn);
      const a = pix(imOn);
      const b = pix(await load(uOff));
      // text mask: pixels of the clean frame far from its background colour (sampled at the corner)
      const bg = [b[(10 * W + 10) * 4], b[(10 * W + 10) * 4 + 1], b[(10 * W + 10) * 4 + 2]];
      let mask = 0;
      let kept = 0;
      let added = 0;
      for (let p = 0; p < W * H; p++) {
        const k = p * 4;
        const dOff = Math.abs(b[k] - bg[0]) + Math.abs(b[k + 1] - bg[1]) + Math.abs(b[k + 2] - bg[2]);
        const dOn = Math.abs(a[k] - b[k]) + Math.abs(a[k + 1] - b[k + 1]) + Math.abs(a[k + 2] - b[k + 2]);
        if (dOff > 300) {
          mask++;
          if (dOn < 72) kept++;
        } else if (dOff < 30 && dOn > 150) added++;
      }
      stats.push({ t, mask, kept: mask ? kept / mask : 1, added });
      const col = i % cols;
      const row = Math.floor(i / cols);
      sx.drawImage(imOn, crop[0], crop[1], crop[2], crop[3], col * tw, 40 + row * th, tw, th);
      sx.fillStyle = 'rgba(255,0,80,0.9)';
      sx.font = 'bold 16px sans-serif';
      sx.fillText(`${t.toFixed(2)}s  ${(100 * (mask ? kept / mask : 1)).toFixed(1)}%`, col * tw + 6, 40 + row * th + 18);
      if (frames) frameUrls.push([uOn, uOff]);
    }
    return { sheet: sheet.toDataURL('image/png'), stats, frameUrls };
  },
  { times, W, H, lines, on, off, cols, frames: Boolean(flags.frames), label: String(flags.label || out), backend: flags.backend || 'webgl', crop }
);
writeFileSync(join(out, 'sheet.png'), Buffer.from(res.sheet.split(',')[1], 'base64'));
res.frameUrls.forEach(([u, v], i) => {
  writeFileSync(join(out, `frame_${String(i).padStart(4, '0')}.png`), Buffer.from(u.split(',')[1], 'base64'));
  if (flags.off) writeFileSync(join(out, `off_${String(i).padStart(4, '0')}.png`), Buffer.from(v.split(',')[1], 'base64'));
});
writeFileSync(join(out, 'stats.json'), JSON.stringify(res.stats, null, 1));
const worst = res.stats.filter((s) => s.mask > 0).reduce((m, s) => (s.kept < m.kept ? s : m), { kept: 1, t: -1 });
console.log(`sheet: ${join(out, 'sheet.png')}  frames: ${res.stats.length}  worst letters kept: ${(worst.kept * 100).toFixed(1)}% at ${worst.t}s`);
await browser.close();
server.close();
