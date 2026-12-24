/**
 * Headless check of vibey v1's "Random words (natlusmd)" lines with @napi-rs/canvas: renders a camera
 * line then a random-words line frame by frame through the app's renderer and reports, per frame, how
 * many words are drawn (they must accumulate and hold), whether any two drawn words overlap, the word
 * sizes and the side each word slid in from. Writes a contact sheet when OUT is set.
 *   CANVAS_MOD=/path/to/node_modules/@napi-rs/canvas npx tsx scripts/style-frames/vibey-natlus-check.ts [W] [H]
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { setScratchCanvasFactory } from '../../src/utils/scratchCanvas';
import type { LyricLine, LyricStyleConfig } from '../../src/types/studio';

const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, GlobalFonts } = napi;
const F = new URL('../../public/fonts/', import.meta.url).pathname;
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Regular.ttf', 'Arial Narrow');
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Liberation Sans Narrow');
GlobalFonts.registerFromPath(F + 'Onest-VF.woff2', 'Onest');
setScratchCanvasFactory((w, h) => createCanvas(w, h));
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;

const { renderVibeyV1Frame } = await import('../../src/utils/vibeyV1Renderer');
const { VIBEY_V1_VERSION } = await import('../../src/utils/vibeyV1Style');

const W = Number(process.argv[2] ?? 1280);
const H = Number(process.argv[3] ?? 720);
const line = (text: string, starts: number[], end: number): LyricLine => {
  const parts = text.split(' ');
  return { id: `l${starts[0]}`, text, start: starts[0], end, words: parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end })) } as unknown as LyricLine;
};
const lyrics = [line("we'd keep all our promises", [1, 1.5, 2, 2.5, 3], 4), line('i keep on falling in and out of love', [4.2, 4.5, 4.8, 5.1, 5.4, 5.7, 6.0, 6.3], 7.4)];
const style = { animationStyle: 'vibey-v1', vibeyV1: { v: VIBEY_V1_VERSION, intro: false, pins: [{ i: 0, t: '', fx: 'camera' }, { i: 1, t: '', fx: 'natlus' }] } } as unknown as LyricStyleConfig;

// record every fillText on the main canvas (with its transform), so drawn words can be counted and boxed
type Box = { text: string; x0: number; y0: number; x1: number; y1: number; px: number; alpha: number };
let rec: Box[] | null = null;
const cv = createCanvas(W, H);
const ctx = cv.getContext('2d');
const orig = ctx.fillText.bind(ctx);
ctx.fillText = (text: string, x: number, y: number) => {
  if (rec) {
    const m = ctx.getTransform();
    const px = Number(/([\d.]+)px/.exec(ctx.font)?.[1] ?? 0) * m.a;
    const mt = ctx.measureText(text);
    const X = m.a * x + m.e;
    const Y = m.d * y + m.f;
    rec.push({ text, px, alpha: ctx.globalAlpha, x0: X, x1: X + mt.width * m.a, y0: Y - mt.actualBoundingBoxAscent * m.d, y1: Y + mt.actualBoundingBoxDescent * m.d });
  }
  return orig(text, x, y);
};

const sheetT: number[] = [];
let prev = 0;
let ok = true;
const firstPos = new Map<string, { x: number; y: number; t: number }>();
const settled = new Map<string, { x: number; y: number }>();
for (let f = Math.round(4.2 * 30); f <= Math.round(7.3 * 30); f++) {
  const t = f / 30;
  rec = [];
  renderVibeyV1Frame({ ctx: ctx as never, width: W, height: H, timeSec: t, lyrics, style, durationSec: 9, exporting: true });
  const words = rec.filter((r) => r.alpha > 0.01);
  rec = null;
  let overlaps = 0;
  for (let i = 0; i < words.length; i++)
    for (let j = i + 1; j < words.length; j++) {
      const a = words[i];
      const b = words[j];
      if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) overlaps++;
    }
  const off = words.filter((w) => w.x0 < 0 || w.x1 > W || w.y0 < 0 || w.y1 > H).length;
  for (const w of words) {
    if (!firstPos.has(w.text)) firstPos.set(w.text, { x: w.x0, y: w.y0, t });
    if (t - firstPos.get(w.text)!.t < 0.5) settled.set(w.text, { x: w.x0, y: w.y0 });
  }
  if (words.length < prev || overlaps || off) ok = false;
  if (f % 6 === 0) {
    console.log(`t=${t.toFixed(2)} words=${words.length} overlaps=${overlaps} offscreen=${off} [${words.map((w) => `${w.text}@${w.px.toFixed(0)}px`).join(' ')}]`);
    sheetT.push(t);
  }
  prev = words.length;
}
const dirs = [...firstPos.entries()].map(([text, p]) => {
  const s = settled.get(text)!;
  const dx = s.x - p.x;
  const dy = s.y - p.y;
  return `${text}:${Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'from left' : 'from right') : dy > 0 ? 'from top' : 'from bottom'}`;
});
console.log('slide-in:', dirs.join(', '));
console.log(ok ? 'OK: words accumulate and hold, no overlaps, all on screen' : 'FAIL');
if (process.env.OUT) {
  const cols = 6;
  const sw = Math.round(W / 3);
  const sh = Math.round(H / 3);
  const sheet = createCanvas(sw * cols, sh * Math.ceil(sheetT.length / cols));
  const sc = sheet.getContext('2d');
  sheetT.forEach((t, i) => {
    renderVibeyV1Frame({ ctx: ctx as never, width: W, height: H, timeSec: t, lyrics, style, durationSec: 9, exporting: true });
    sc.drawImage(cv, (i % cols) * sw, Math.floor(i / cols) * sh, sw, sh);
    sc.fillStyle = '#f00';
    sc.font = '12px sans-serif';
    sc.fillText(t.toFixed(2), (i % cols) * sw + 4, Math.floor(i / cols) * sh + 14);
  });
  writeFileSync(process.env.OUT, sheet.toBuffer('image/png'));
}
process.exit(ok ? 0 : 1);
