/**
 * Big word fonts (2026-12-29): Bebas Neue + five 1001fonts.com display faces (personal use only) for
 * the big words of ourplaylist v1 / v2, Primo v2, ezret v1, rincvz v1 and rain lyrics v1.
 *  - The files: woff2 in public/fonts, readme beside each, registered in src/index.css + the frame
 *    harness, small.
 *  - Each style's list / sanitizer keeps the new ids, and its font loads (preview AND export wait on the
 *    same list) include the chosen face, so the first frame is never the fallback.
 *  - Primo v2: default = the style font, byte-identical frames; the panel's own update function
 *    (PrimoBigFontControl -> onUpdateStyle) writes the key the renderer reads; a chosen face draws the
 *    big word at the style font's cap height and fits 92 % of the width.
 *  - ourplaylist v2: the panel's set({ bigFont }) reaches the renderer; the big word still fits.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { LyricStyleConfig } from '../types/studio';
import { BIG_WORD_DISPLAY_FONT_IDS, DISPLAY_BIG_FONTS, displayFontSqueeze } from './bigWordDisplayFonts';
import { OP_BIG_FONTS, ourplaylistFontLoads } from './ourplaylistShared';
import { ourplaylist2Settings } from './ourplaylist2Style';
import { ourplaylistSettings } from './ourplaylistStyle';
import { EZRET_BIG_FONTS, ezretV1FontLoads, ezretV1Settings } from './ezretV1Style';
import { RINC_BIG_FONTS, rincvzV1FontLoads, rincvzV1Settings } from './rincvzV1Style';
import { RAIN_BIG_FONTS, rainLyricsV1FontLoads, rainLyricsV1Settings } from './rainLyricsV1Style';
import { PRIMO_BIG_FIT_W, PRIMO_BIG_FONT_LINE, primoV2BigFace, primoV2BigFontId, primoV2BigFontLoads, primoV2BigWordPx } from './primoV2BigFont';
import { fontsForAnimationStyle } from './styleFontLoads';
import { presetDefaults } from './styleSettings';
import { setScratchCanvasFactory } from './scratchCanvas';
import { PrimoBigFontControl, primoBigFontPatch } from '../components/PrimoBigFontControl';
import { groupOfStyleKey } from './settingsCopy';

const FONTS = new URL('../../public/fonts/', import.meta.url).pathname;
const NEW = DISPLAY_BIG_FONTS.map((f) => f.id);

test('the five display faces: woff2 + readme in public/fonts, registered in index.css and the harness, small', () => {
  assert.deepEqual(NEW, ['victory-striker', 'might', 'marathon', 'breaking', 'biscora']);
  assert.deepEqual(BIG_WORD_DISPLAY_FONT_IDS, ['bebas', ...NEW]);
  const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');
  const harness = readFileSync(new URL('../../scripts/style-frames/render.ts', import.meta.url), 'utf8');
  let total = 0;
  for (const f of DISPLAY_BIG_FONTS) {
    const path = FONTS + f.file;
    assert.ok(existsSync(path), f.file);
    assert.equal(readFileSync(path).subarray(0, 4).toString('latin1'), 'wOF2', `${f.file} is woff2`);
    total += statSync(path).size;
    const readme = FONTS + f.file.replace(/-Regular\.woff2$/, '-README.txt');
    assert.ok(existsSync(readme), `licence readme beside ${f.file}`);
    assert.match(readFileSync(readme, 'utf8'), /personal use/i);
    assert.ok(css.includes(`font-family: '${f.family}';\n  src: url('/fonts/${f.file}')`), `index.css registers ${f.family}`);
    assert.ok(harness.includes(`'${f.file.replace('.woff2', '')}.woff2', '${f.family}'`), `harness registers ${f.family}`);
    assert.ok(OP_BIG_FONTS.some((o) => o.id === f.id && o.personalUse), `${f.id} is a big-word font, marked personal use`);
  }
  assert.ok(total < 40_000, `added ${total} bytes`);
  assert.ok(existsSync(FONTS + 'BebasNeue-Regular.woff2'), 'Bebas Neue already bundled');
});

test('ourplaylist v1 / v2 keep a new face and load it', () => {
  for (const id of BIG_WORD_DISPLAY_FONT_IDS) {
    const fam = OP_BIG_FONTS.find((f) => f.id === id)!.family;
    assert.equal(ourplaylist2Settings({ ourplaylist2: { v: 30, bigFont: id } } as never).bigFont, id);
    assert.equal(ourplaylistSettings({ ourplaylist: { bigFont: id } } as never).bigFont, id);
    assert.ok(ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 30, bigFont: id } }).includes(`400 96px "${fam}"`), id);
    const exp = fontsForAnimationStyle({ ...presetDefaults('ourplaylist-v2'), animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 30, bigFont: id } } as never, 'export');
    assert.ok(exp.includes(`400 96px "${fam}"`), `export waits for ${fam}`);
  }
  assert.equal(ourplaylist2Settings({ ourplaylist2: {} } as never).bigFont, 'bebas', 'default unchanged');
});

test('ezret v1, rincvz v1, rain lyrics v1: the faces are in their own lists, kept, loaded, squeezed to their Bebas width', () => {
  for (const id of NEW) {
    const e = EZRET_BIG_FONTS.find((f) => f.id === id)!;
    const r = RINC_BIG_FONTS.find((f) => f.id === id)!;
    const n = RAIN_BIG_FONTS.find((f) => f.id === id)!;
    assert.ok(e && r && n, id);
    assert.equal(e.squeeze, displayFontSqueeze(id, 0.6));
    assert.equal(r.squeeze, displayFontSqueeze(id, 0.45));
    assert.equal(n.squeeze, 1, 'rain draws Bebas unsqueezed, so the narrower faces too');
    assert.ok(e.squeeze > 0.6 && e.squeeze <= 1 && r.squeeze > 0.45 && r.squeeze <= 1);
    assert.equal(ezretV1Settings({ ezretV1: { bigFont: id } } as never).bigFont, id);
    assert.equal(rincvzV1Settings({ rincvzV1: { bigFont: id } } as never).bigFont, id);
    assert.equal(rainLyricsV1Settings({ rainLyricsV1: { bigFont: id } } as never).bigFont, id);
    assert.ok(ezretV1FontLoads({ animationStyle: 'ezret-v1', ezretV1: { bigFont: id } } as never).includes(e.load));
    assert.ok(rincvzV1FontLoads({ animationStyle: 'rincvz-v1', rincvzV1: { bigFont: id } } as never).includes(r.load));
    assert.ok(rainLyricsV1FontLoads({ animationStyle: 'rain-lyrics-v1', rainLyricsV1: { bigFont: id } } as never).includes(n.load));
  }
  // defaults unchanged
  assert.equal(ezretV1Settings({}).bigFont, 'oswald');
  assert.equal(rincvzV1Settings({}).bigFont, 'league');
});

test('Primo v2: default = style font; saved id validated; loads only when chosen; copied with Text & font', () => {
  assert.equal(primoV2BigFontId({}), PRIMO_BIG_FONT_LINE);
  assert.equal(primoV2BigFontId({ bigWordFont: 'nope' }), PRIMO_BIG_FONT_LINE);
  assert.equal(primoV2BigFontId({ bigWordFont: 'might' }), 'might');
  assert.equal(primoV2BigFontId({ bigWordFont: 'user:My Font' }), 'user:My Font');
  assert.deepEqual(primoV2BigFontLoads({ animationStyle: 'kinetic-flip' }), []);
  assert.deepEqual(primoV2BigFontLoads({ animationStyle: 'kinetic-flip', bigWordFont: 'might' }), ['400 96px "OPB Might"']);
  assert.deepEqual(primoV2BigFontLoads({ animationStyle: 'editorial', bigWordFont: 'might' }), [], 'Primo v2 only');
  const base = { ...presetDefaults('kinetic-flip'), animationStyle: 'kinetic-flip' } as LyricStyleConfig;
  assert.deepEqual(fontsForAnimationStyle(base, 'export'), fontsForAnimationStyle({ ...base, bigWordFont: 'line' }, 'export'));
  for (const mode of ['preview', 'export'] as const) assert.ok(fontsForAnimationStyle({ ...base, bigWordFont: 'victory-striker' }, mode).includes('400 96px "OPB Victory Striker"'), mode);
  assert.equal(groupOfStyleKey('bigWordFont'), 'text');
});

test('Primo v2 panel: PrimoBigFontControl writes style.bigWordFont through onUpdateStyle', () => {
  const patches: Array<Partial<LyricStyleConfig>> = [];
  const style = { ...presetDefaults('kinetic-flip'), animationStyle: 'kinetic-flip' } as LyricStyleConfig;
  const el = PrimoBigFontControl({ style, onUpdateStyle: (p) => patches.push(p) }) as unknown as { props: { value: string; onChange: (v: string) => void; extra: Array<[string, string, string?]> } };
  assert.equal(el.props.value, 'line');
  assert.equal(el.props.extra[0][0], 'line');
  el.props.onChange('might');
  assert.deepEqual(patches, [{ bigWordFont: 'might' }]);
  assert.deepEqual(primoBigFontPatch('line'), { bigWordFont: 'line' });
  const next = { ...style, ...patches[0] };
  assert.equal(primoV2BigFace(next, { fontWeight: 400, fontStack: 'X' }).stack.startsWith('"OPB Might"'), true, 'the renderer reads it');
});

test('primoV2BigWordPx: style font untouched; a face matches the cap height and fits 92 % of the width', () => {
  const line = primoV2BigFace({}, { fontWeight: 400, fontStack: '"Coolvetica"' });
  assert.equal(primoV2BigWordPx(line, 94, 360, () => 9999), 94, 'never refitted');
  const might = primoV2BigFace({ bigWordFont: 'might' }, { fontWeight: 400, fontStack: '"Coolvetica"' });
  assert.equal(primoV2BigWordPx(might, 94, 360, (px) => px * 2), Math.round((94 * 0.72) / 0.68));
  const px = primoV2BigWordPx(might, 94, 360, (p) => p * 6);
  assert.ok(px * 6 <= 360 * PRIMO_BIG_FIT_W + 1e-9 && px * 6 > 360 * PRIMO_BIG_FIT_W - 7, String(px));
});

// ---- real frames ----------------------------------------------------------------------------------------

type Napi = { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D }; GlobalFonts?: { registerFromPath: (p: string, f: string) => void }; Path2D?: unknown };
function loadNapi(t: { skip: (m: string) => void }): Napi | null {
  try {
    const napi = createRequire(import.meta.url)(process.env.CANVAS_MOD || '@napi-rs/canvas') as Napi;
    for (const [file, fam] of [
      ['Archivo-ExtraCondensedExtraBold.woff', 'Op2 Lines'],
      ['Anton-Regular.woff', 'Op2 Big'],
      ['Onest-VF.woff2', 'Onest'],
      ['LiberationSansNarrow-Bold.ttf', 'Arial Narrow'],
    ]) napi.GlobalFonts?.registerFromPath(FONTS + file, fam);
    for (const f of OP_BIG_FONTS) napi.GlobalFonts?.registerFromPath(FONTS + f.file, f.family);
    (globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
    setScratchCanvasFactory((cw, ch) => napi.createCanvas(cw, ch) as unknown as HTMLCanvasElement);
    return napi;
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return null;
  }
}

const W = 360;
const H = 640;
const ws = (text: string, starts: number[], end: number) => ({
  id: `l${starts[0]}`,
  text,
  start: starts[0],
  end,
  words: text.split(' ').map((w, i, a) => ({ text: w, start: starts[i], end: i + 1 < a.length ? starts[i + 1] : end })),
});
const LYRICS = [ws('you know i got it', [0, 0.25, 0.5, 0.75, 1.0], 1.6), ws('unstoppable tonight', [1.7, 2.6], 3.6), ws('watch me breaking hearts', [3.7, 4.0, 4.3, 5.0], 5.6), ws('breaking hearts', [5.7, 6.5], 7.4)];

/** Ink columns (non-background pixels) of the middle band: [left, right]. */
function inkSpan(ctx: CanvasRenderingContext2D, y0 = 0.3, y1 = 0.6): [number, number] {
  const d = ctx.getImageData(0, 0, W, H).data;
  const bg = [d[0], d[1], d[2]];
  let l = W;
  let r = -1;
  for (let y = Math.round(H * y0); y < Math.round(H * y1); y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) > 60) {
        if (x < l) l = x;
        if (x > r) r = x;
      }
    }
  return [l, r];
}

test('Primo v2 frames: no key / "line" = byte-identical; panel -> Might draws it, the long word fits', async (t) => {
  const napi = loadNapi(t);
  if (!napi) return;
  const { renderLyricFrame } = await import('./canvasRenderer');
  const cv = napi.createCanvas(W, H);
  const ctx = cv.getContext('2d');
  const base = { ...presetDefaults('kinetic-flip'), animationStyle: 'kinetic-flip', tiktokWm: { enabled: false }, lyricIntro: { enabled: false } } as LyricStyleConfig;
  const frame = (style: LyricStyleConfig, tm: number) => {
    renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: tm, durationSec: 8, title: '', artist: '', lyrics: LYRICS, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
    return Buffer.from(ctx.getImageData(0, 0, W, H).data);
  };
  let patched: LyricStyleConfig = base;
  (PrimoBigFontControl({ style: base, onUpdateStyle: (p) => (patched = { ...base, ...p }) }) as unknown as { props: { onChange: (v: string) => void } }).props.onChange('might');
  for (const tm of [0.6, 2.2, 4.4, 6.1]) {
    const a = frame(base, tm);
    assert.ok(a.equals(frame({ ...base, bigWordFont: 'line' }, tm)), `line = default @${tm}`);
    const m = frame(patched, tm);
    if (tm === 0.6 || tm === 4.4) assert.ok(m.equals(a), `verse rows untouched @${tm}`);
    else {
      assert.ok(!m.equals(a), `big word in Might @${tm}`);
      const [l, r] = inkSpan(ctx);
      assert.ok(l >= W * 0.03 && r <= W * 0.97, `fits: ${l}..${r}`);
      assert.ok(m.equals(frame(patched, tm)), 'deterministic');
    }
  }
});

test('ourplaylist v2 frames: the panel set({ bigFont }) draws the face and the big word still fits', async (t) => {
  const napi = loadNapi(t);
  if (!napi) return;
  const { renderLyricFrame } = await import('./canvasRenderer');
  const { buildOp2Plan } = await import('./ourplaylist2Style');
  const cv = napi.createCanvas(W, H);
  const ctx = cv.getContext('2d');
  const base = { ...presetDefaults('ourplaylist-v2'), animationStyle: 'ourplaylist-v2', tiktokWm: { enabled: false } } as LyricStyleConfig;
  const s = ourplaylist2Settings(base);
  const big = buildOp2Plan(LYRICS as never, s, 8).lines.filter((l) => l.big);
  assert.ok(big.length > 0);
  const tm = big[big.length - 1].wordTimes[0].start + 0.3;
  const frame = (style: LyricStyleConfig) => {
    renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: tm, durationSec: 8, title: '', artist: '', lyrics: LYRICS, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
    return Buffer.from(ctx.getImageData(0, 0, W, H).data);
  };
  const a = frame(base);
  for (const id of NEW) {
    // Ourplaylist2Panel: set = (patch) => onUpdateStyle({ ourplaylist2: { ...s, ...patch } }); BigFontPicker onChange -> set({ bigFont })
    const style = { ...base, ourplaylist2: { ...s, bigFont: id } } as LyricStyleConfig;
    assert.ok(!frame(style).equals(a), id);
    const [l, r] = inkSpan(ctx, 0.42, 0.56);
    assert.ok(r > l && l >= 1 && r <= W - 2, `${id} fits: ${l}..${r}`);
  }
});
