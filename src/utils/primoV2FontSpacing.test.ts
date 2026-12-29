/**
 * 2026-12-29 Font spacing (the user: the new fonts draw "SAY" as "S   A   Y", much too wide).
 *
 * Cause: Primo v2 lays a big word out letter by letter (each glyph's x from measureText) and cached
 * that layout forever. On a phone the first frames are drawn before the font file has loaded, so the
 * letters were measured in the FALLBACK face (a wide sans) and the cached positions then drawn in the
 * real, condensed face: wide gaps. The files themselves are fine (same advances / units-per-em as the
 * foundry TTF / OTF, checked with fontTools).
 *
 * Fix: nothing measured in a face that is not loaded yet is cached (canvasFontReady), each glyph sits
 * at the width of the text before it (the font's own advances + kerning), library faces at tracking 0.
 *
 * Real frames (@napi-rs/canvas, CANVAS_MOD): each library face's rendered word ink width = the real
 * font's measureText ink width within 2 %, as the Big words font and as the Normal words font, also
 * when the font arrives after the first frames (a browser-like document.fonts.check stub).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { LYRIC_LIB_FONTS } from './lyricFontLibrary';
import { presetDefaults } from './styleSettings';
import { setScratchCanvasFactory } from './scratchCanvas';
import { computeUniformBigWordPx } from './lyrics';
import { primoV2BarsLines } from './primoV2WordFx';

const root = new URL('../../', import.meta.url).pathname;
type Canvas = { getContext: (k: '2d') => CanvasRenderingContext2D };
type Napi = { createCanvas: (w: number, h: number) => Canvas; GlobalFonts?: { registerFromPath: (p: string, f: string) => void }; Path2D?: unknown };

const loaded = new Set<string>();
function loadNapi(t: { skip: (m: string) => void }, late = false): Napi | null {
  try {
    const napi = createRequire(import.meta.url)(process.env.CANVAS_MOD || '@napi-rs/canvas') as Napi;
    const F = root + 'public/fonts/';
    if (!late)
      for (const f of LYRIC_LIB_FONTS) {
        napi.GlobalFonts?.registerFromPath(F + f.file, f.family);
        loaded.add(f.family);
      }
    napi.GlobalFonts?.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Arial Narrow');
    napi.GlobalFonts?.registerFromPath(F + 'Onest-VF.woff2', 'Coolvetica');
    (globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
    setScratchCanvasFactory((cw, ch) => napi.createCanvas(cw, ch) as unknown as HTMLCanvasElement);
    return napi;
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return null;
  }
}

const ln = (id: string, text: string, start: number, wd: number): LyricLine => {
  const words = text.split(' ').map((w, i) => ({ text: w, start: start + i * wd, end: start + (i + 1) * wd }));
  return { id, text, start, end: start + words.length * wd + 0.3, words } as unknown as LyricLine;
};
// verse rows on the even lines, big words on the odd ones (Primo v2's rule for uncut lines)
const SONG: LyricLine[] = [ln('a', 'i just wanna hear you', 0.5, 0.3), ln('b', 'say', 2.5, 0.5), ln('c', 'something so good', 3.5, 0.3), ln('d', 'beautiful', 5, 0.6)];
const W = 1200;
const H = 900; // 4:3, like the user's screenshot
const base = { ...presetDefaults('kinetic-flip'), tiktokWm: { enabled: false }, lyricIntro: { enabled: false }, watermarkMode: 'off', bottomSymbol: 'none' } as unknown as LyricStyleConfig;

/** The main word's ink extent in a frame: the row band with the most ink, and its x extent. */
function inkOf(cv: Canvas) {
  const d = cv.getContext('2d').getImageData(0, 0, W, H).data;
  const bg = [d[0], d[1], d[2]];
  const ink = (p: number) => Math.abs(d[p] - bg[0]) + Math.abs(d[p + 1] - bg[1]) + Math.abs(d[p + 2] - bg[2]) > 40;
  const rows = Array.from({ length: H }, (_, y) => {
    let n = 0;
    for (let x = 0; x < W; x++) if (ink((y * W + x) * 4)) n++;
    return n;
  });
  let ym = 0;
  for (let y = 0; y < H; y++) if (rows[y] > rows[ym]) ym = y;
  let y0 = ym;
  let y1 = ym;
  while (y0 > 0 && rows[y0 - 1] > 0) y0--;
  while (y1 < H - 1 && rows[y1 + 1] > 0) y1++;
  let x0 = W;
  let x1 = -1;
  for (let y = y0; y <= y1; y++) for (let x = 0; x < W; x++) if (ink((y * W + x) * 4)) {
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
  }
  return { w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

let renderLyricFrame: (typeof import('./canvasRenderer'))['renderLyricFrame'];
function frameOf(napi: Napi, style: LyricStyleConfig, t: number): Canvas {
  const cv = napi.createCanvas(W, H);
  renderLyricFrame({ ctx: cv.getContext('2d'), width: W, height: H, currentTimeSec: t, durationSec: 8, title: '', artist: '', lyrics: SONG, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
  return cv;
}

/**
 * The real font's own ink width of `text` at `px`: the word set normally - one fillText of the whole
 * word in that font (its advances + kerning, measureText's layout) - measured the same way as the frame.
 */
function naturalW(napi: Napi, family: string, px: number, text: string): number {
  const c0 = napi.createCanvas(8, 8).getContext('2d');
  c0.font = `400 ${px}px "${family}"`;
  const adv = c0.measureText(text).width;
  const w = Math.ceil(adv + px);
  const h = Math.ceil(px * 1.6);
  const cv = napi.createCanvas(w, h);
  const c = cv.getContext('2d');
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, w, h);
  c.fillStyle = '#000000';
  c.font = `400 ${px}px "${family}"`;
  c.fillText(text, px / 2, px * 1.2);
  const d = c.getImageData(0, 0, w, h).data;
  let x0 = w;
  let x1 = -1;
  for (let p = 0; p < d.length; p += 4) if (765 - d[p] - d[p + 1] - d[p + 2] > 40) {
    const x = (p / 4) % w;
    x0 = Math.min(x0, x);
    x1 = Math.max(x1, x);
  }
  return x1 - x0 + 1;
}
function naturalRatio(napi: Napi, family: string, text: string): number {
  const c = napi.createCanvas(8, 8).getContext('2d');
  c.font = `400 200px "${family}"`;
  const m = c.measureText(text);
  return (m.actualBoundingBoxRight + m.actualBoundingBoxLeft) / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent);
}

async function checkAll(napi: Napi, label: string, before?: (f: (typeof LYRIC_LIB_FONTS)[number], styles: LyricStyleConfig[]) => void) {
  renderLyricFrame = (await import('./canvasRenderer')).renderLyricFrame;
  const big = primoV2BarsLines(SONG).filter((s) => s.big);
  assert.equal(big.length, 2);
  const px = computeUniformBigWordPx(W, H, base.bigWordSize ?? 74, false);
  for (const f of LYRIC_LIB_FONTS) {
    const asBig = { ...base, fontFamily: 'Coolvetica', bigWordFont: f.name } as LyricStyleConfig;
    const asNormal = { ...base, fontFamily: f.name } as LyricStyleConfig;
    before?.(f, [asBig, asNormal]);
    for (const [i, word] of ['SAY', 'BEAUTIFUL'].entries()) {
      const t = big[i].start + 0.4; // the pop has settled (scale 1)
      for (const [which, st] of [['Big words font', asBig], ['Normal words font', asNormal]] as const) {
        const ink = inkOf(frameOf(napi, st, t));
        const c = napi.createCanvas(8, 8).getContext('2d');
        c.font = `400 ${px}px "${f.family}"`;
        const m = c.measureText(word);
        // width against the real font's own measureText ink width at the drawn size
        const rw = ink.w / naturalW(napi, f.family, px, word);
        const rh = ink.h / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent);
        assert.ok(Math.abs(rh - 1) < 0.05, `${label} ${f.name} as ${which}: "${word}" drawn at the expected size (${(rh * 100).toFixed(1)} %)`);
        assert.ok(Math.abs(rw - 1) < 0.02, `${label} ${f.name} as ${which}: "${word}" width ${(rw * 100).toFixed(1)} % of natural (height ${(rh * 100).toFixed(1)} %)`);
      }
    }
    // the verse row in the Normal words font: one row at the font's own spacing (width / height = the font's)
    const row = inkOf(frameOf(napi, asNormal, SONG[2].end - 0.05));
    const r = row.w / row.h / naturalRatio(napi, f.family, 'SOMETHING SO GOOD');
    assert.ok(Math.abs(r - 1) < 0.03, `${label} ${f.name} verse row: width / height ${(r * 100).toFixed(1)} % of the font's own`);
  }
}

test('font spacing: every library face draws at its natural width (measureText within 2 %), as Big words font and as Normal words font', async (t) => {
  const napi = loadNapi(t);
  if (!napi) return;
  await checkAll(napi, 'loaded');
});

test('font spacing: a face that arrives after the first frames (phone, slow network) still draws at its natural width - nothing measured in the fallback is kept', async (t) => {
  const napi = loadNapi(t, true);
  if (!napi) return;
  const g = globalThis as { document?: unknown };
  const had = 'document' in g;
  const prev = g.document;
  // a browser-like document.fonts: check() is false while a library face in the font is not loaded yet
  g.document = {
    fonts: { check: (font: string) => !LYRIC_LIB_FONTS.some((f) => font.includes(`"${f.family}"`) && !loaded.has(f.family)), size: 0, status: 'loaded' },
    createElement: () => napi.createCanvas(8, 8),
  };
  try {
    const F = root + 'public/fonts/';
    const big = primoV2BarsLines(SONG).filter((s) => s.big);
    renderLyricFrame = (await import('./canvasRenderer')).renderLyricFrame;
    await checkAll(napi, 'late', (f, styles) => {
      if (loaded.has(f.family)) return;
      // the first frames: drawn before the file is there (fallback face)
      for (const st of styles) for (const s of big) frameOf(napi, st, s.start + 0.4);
      for (const st of styles) frameOf(napi, st, SONG[2].end - 0.05);
      napi.GlobalFonts?.registerFromPath(F + f.file, f.family);
      loaded.add(f.family);
    });
  } finally {
    if (had) g.document = prev;
    else delete g.document;
  }
});
