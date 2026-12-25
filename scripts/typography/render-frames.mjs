#!/usr/bin/env node
/**
 * Render frames of ONE typography style headlessly to PNG, with the app's real renderer (the same
 * renderLyricFrame the preview and the export call), real @font-face fonts and real WebGL (headless
 * Chromium / SwiftShader), and put them side by side with the reference video's frame at the same time.
 *
 *   node scripts/typography/render-frames.mjs v3 --times 0.5,1.2,3 [options]
 *   node scripts/typography/render-frames.mjs typography-v3 --from 0 --to 6 --fps 2 --sheet
 *
 * Options
 *   --times a,b,c        frame times in seconds (lyric clock)            (default: 6 evenly spread)
 *   --from S --to S --fps N   a range instead of --times
 *   --out DIR            output folder                                    (default: /tmp/typo-frames/<id>)
 *   --size WxH           render size                                      (default: the reference's size)
 *   --lyrics FILE        lyric JSON (see scripts/typography/lyrics/)      (default: lyrics/<id>.json)
 *   --ref FILE|none      reference video for side-by-side                 (default: the style's reference
 *                        in $TYPO_REF_DIR or <repo>/../../files/uploads, skipped when missing)
 *   --sheet              also write sheet.png (every pair stacked, labelled)
 *   --mode preview|export  draw like the live preview or like the export  (default: export)
 *   --backend webgl|canvas2d  force the scene backend                      (default: webgl when available)
 *   --patch JSON         style patch, e.g. '{"typographyV3":{"intensity":150}}'
 *   --warmup N           draw N frames (1/30 s apart) before each frame   (default: 0; styles are stateless)
 *   --build              rebuild the harness first (otherwise reuses dist-harness/ when present)
 *   --bench              also print the median / p90 ms per frame (60 frames from the first time)
 *
 * Writes <out>/<id>_t<time>.png (ours), <out>/ref_t<time>.png and <out>/pair_t<time>.png (ours | ref).
 *
 * Needs: playwright (`npm i --no-save playwright` once, then `npx playwright install chromium`; on a
 * bare Debian/Ubuntu box also `npx playwright install-deps chromium` or the libs it names), and
 * ffmpeg on PATH for the reference frames.
 */
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = process.env.REPO_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '../..');

// ---- args ----------------------------------------------------------------------------------------
const argv = process.argv.slice(2);
const flags = {};
const pos = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a.startsWith('--')) {
    const k = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) flags[k] = true;
    else {
      flags[k] = next;
      i++;
    }
  } else pos.push(a);
}
if (!pos[0]) {
  console.error('usage: node scripts/typography/render-frames.mjs <v1..v5 | typography-vN> [--times a,b] [--from s --to s --fps n] [--sheet] [--ref file|none] ...');
  process.exit(2);
}
const id = /^v\d$/.test(pos[0]) ? `typography-${pos[0]}` : pos[0];
const lyricsFile = resolve(flags.lyrics || join(root, 'scripts/typography/lyrics', `${id}.json`));
const lyricDoc = existsSync(lyricsFile) ? JSON.parse(readFileSync(lyricsFile, 'utf8')) : null;
if (!lyricDoc) console.warn(`no lyric file ${lyricsFile}: using the harness default lyrics`);

const [W, H] = (flags.size || `${lyricDoc?.width ?? 1280}x${lyricDoc?.height ?? 720}`).split('x').map(Number);
const duration = Number(lyricDoc?.duration ?? 24);
let times;
if (flags.times) times = String(flags.times).split(',').map(Number);
else if (flags.from !== undefined || flags.to !== undefined) {
  const t0 = Number(flags.from ?? 0);
  const t1 = Number(flags.to ?? duration);
  const fps = Number(flags.fps ?? 2);
  times = [];
  for (let t = t0; t <= t1 + 1e-9; t += 1 / fps) times.push(+t.toFixed(4));
} else times = Array.from({ length: 6 }, (_, i) => +(((i + 0.5) / 6) * duration).toFixed(3));
const outDir = resolve(flags.out || `/tmp/typo-frames/${id}`);
mkdirSync(outDir, { recursive: true });

// lyric JSON -> LyricLine[] ({text, starts, end} compact form, or full {text, start, end, words})
function toLines(doc) {
  if (!doc) return undefined;
  return doc.lines.map((l, i) => {
    if (Array.isArray(l.words)) return { id: `l${i}`, text: l.text ?? l.words.map((w) => w.text).join(' '), start: l.start ?? l.words[0].start, end: l.end ?? l.words[l.words.length - 1].end, words: l.words };
    const texts = l.text.split(/\s+/).filter(Boolean);
    const words = texts.map((t, k) => ({ text: t, start: l.starts[k], end: l.starts[k + 1] ?? l.end }));
    return { id: `l${i}`, text: texts.join(' '), start: words[0].start, end: l.end, words };
  });
}
const lines = toLines(lyricDoc);

// ---- reference -----------------------------------------------------------------------------------
let ref = null;
if (flags.ref !== 'none') {
  const cands = [flags.ref, lyricDoc?.reference && join(process.env.TYPO_REF_DIR || resolve(root, '../../files/uploads'), lyricDoc.reference)].filter(Boolean);
  ref = cands.find((p) => typeof p === 'string' && existsSync(p)) || null;
  if (!ref && lyricDoc?.reference) console.warn(`reference ${lyricDoc.reference} not found (set TYPO_REF_DIR or --ref): rendering ours only`);
}
function refFrame(t) {
  const file = join(outDir, `ref_t${t.toFixed(3)}.png`);
  const r = spawnSync('ffmpeg', ['-loglevel', 'error', '-y', '-ss', String(t), '-i', ref, '-frames:v', '1', '-vf', `scale=${W}:${H}`, file]);
  if (r.status !== 0 || !existsSync(file)) {
    console.warn(`ffmpeg could not read a frame at ${t}s: ${r.stderr}`);
    return null;
  }
  return file;
}

// ---- harness build + static server ---------------------------------------------------------------
const dist = join(root, 'dist-harness');
if (flags.build || !existsSync(join(dist, 'index.html'))) {
  console.log('building the harness (npx vite build --mode harness --outDir dist-harness) ...');
  const r = spawnSync('npx', ['vite', 'build', '--mode', 'harness', '--outDir', 'dist-harness'], { cwd: root, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.json': 'application/json', '.wasm': 'application/wasm', '.mp4': 'video/mp4' };
const server = createServer((req, res) => {
  const p = decodeURIComponent((req.url || '/').split('?')[0]);
  let f = join(dist, p);
  if (!f.startsWith(dist) || !existsSync(f) || statSync(f).isDirectory()) f = join(dist, 'index.html');
  res.writeHead(200, { 'content-type': MIME[extname(f)] || 'application/octet-stream' });
  res.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// ---- playwright ----------------------------------------------------------------------------------
async function loadPlaywright() {
  const tries = [process.env.PLAYWRIGHT_DIR && join(process.env.PLAYWRIGHT_DIR, 'node_modules/playwright'), join(root, 'node_modules/playwright'), 'playwright'].filter(Boolean);
  for (const t of tries) {
    try {
      const req = createRequire(join(root, 'package.json'));
      return req(req.resolve(t));
    } catch {
      /* next */
    }
  }
  console.error('playwright not found: run `npm i --no-save playwright && npx playwright install chromium` (or set PLAYWRIGHT_DIR)');
  process.exit(1);
}
const { chromium } = await loadPlaywright();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: Math.max(W, 800), height: Math.max(H, 600) } });
page.on('pageerror', (e) => console.error('page error:', String(e)));
page.on('console', (m) => m.type() === 'error' && console.error('page console:', m.text()));
await page.goto(`${base}/?harness=style-frames`);
await page.waitForFunction(() => Boolean(window.styleFrames), null, { timeout: 60000 });
await page.evaluate(() => window.styleFrames.loadAllFonts());

const patch = flags.patch ? JSON.parse(flags.patch) : undefined;
const mode = flags.mode === 'preview' ? 'preview' : 'export';
const backend = flags.backend === 'canvas2d' ? 'canvas2d' : 'webgl';
const pairs = [];
for (const t of times) {
  const dataUrl = await page.evaluate((req) => window.styleFrames.render(req), { style: id, t, w: W, h: H, mode, lines, patch, duration, backend, warmup: Number(flags.warmup ?? 0), fps: lyricDoc?.fps ?? 30 });
  const ours = join(outDir, `${id}_t${t.toFixed(3)}.png`);
  writeFileSync(ours, Buffer.from(dataUrl.split(',')[1], 'base64'));
  const stats = await page.evaluate(() => window.styleFrames.typoStats());
  const refPng = ref ? refFrame(t) : null;
  pairs.push({ t, ours, ref: refPng, stats });
  console.log(`t=${t.toFixed(3)}s  ${ours}${refPng ? `  ref: ${refPng}` : ''}  [${stats.backend}, ${stats.quads} quads]`);
}

// side by side (ours | reference) and an optional sheet, composed in the page (no extra deps)
const b64 = (f) => (f ? `data:image/png;base64,${readFileSync(f).toString('base64')}` : null);
const composed = await page.evaluate(
  async ({ items, W, H, sheet }) => {
    const load = (src) =>
      new Promise((res) => {
        if (!src) return res(null);
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = () => res(null);
        im.src = src;
      });
    const pairW = W * 2 + 8;
    const out = [];
    const imgs = [];
    for (const it of items) {
      const a = await load(it.ours);
      const b = await load(it.ref);
      const c = document.createElement('canvas');
      c.width = b ? pairW : W;
      c.height = H;
      const x = c.getContext('2d');
      x.fillStyle = '#ff00ff';
      x.fillRect(0, 0, c.width, c.height);
      if (a) x.drawImage(a, 0, 0, W, H);
      if (b) x.drawImage(b, W + 8, 0, W, H);
      x.font = `bold ${Math.max(12, Math.round(H / 30))}px sans-serif`;
      x.fillStyle = '#ff2050';
      x.fillText(`ours t=${it.t.toFixed(2)}s`, 8, Math.max(16, H / 22));
      if (b) x.fillText('reference', W + 16, Math.max(16, H / 22));
      out.push(c.toDataURL('image/png'));
      imgs.push(c);
    }
    let sheetUrl = null;
    if (sheet && imgs.length) {
      const scale = Math.min(1, 1600 / imgs[0].width);
      const cw = Math.round(imgs[0].width * scale);
      const ch = Math.round(imgs[0].height * scale);
      const s = document.createElement('canvas');
      s.width = cw;
      s.height = ch * imgs.length;
      const x = s.getContext('2d');
      imgs.forEach((c, i) => x.drawImage(c, 0, i * ch, cw, ch));
      sheetUrl = s.toDataURL('image/png');
    }
    return { out, sheetUrl };
  },
  { items: pairs.map((p) => ({ t: p.t, ours: b64(p.ours), ref: b64(p.ref) })), W, H, sheet: Boolean(flags.sheet) }
);
composed.out.forEach((u, i) => {
  if (!pairs[i].ref) return;
  const f = join(outDir, `pair_t${pairs[i].t.toFixed(3)}.png`);
  writeFileSync(f, Buffer.from(u.split(',')[1], 'base64'));
});
if (composed.sheetUrl) {
  const f = join(outDir, 'sheet.png');
  writeFileSync(f, Buffer.from(composed.sheetUrl.split(',')[1], 'base64'));
  console.log('sheet:', f);
}

if (flags.bench) {
  const r = await page.evaluate((req) => window.styleFrames.bench(req, 60), { style: id, t: times[0], w: W, h: H, mode, lines, patch, duration, backend });
  console.log(`bench ${id} ${W}x${H} ${backend}: median ${r.median} ms, p90 ${r.p90} ms per frame`);
}

await browser.close();
server.close();
