/**
 * 2026-12-29 Lyric font library + Normal words font / Big words font (Primo v2 + ourplaylist v2).
 *  - The six faces are bundled (WOFF2), registered with @font-face, documented with their licences.
 *  - Primo v2: the Normal words font is the old single font (no migration needed), Big words font
 *    defaults to 'Same as normal words' (old saves draw exactly as before), library faces draw at 400,
 *    every chosen face is in the preview + export font loads.
 *  - ourplaylist v2: Normal words font (lineFont) + Big words font (bigFont, new 'Same as normal words').
 *  - Real frames (@napi-rs/canvas, CANVAS_MOD): the big font changes ONLY the big-word screens, the
 *    normal font the verse rows / normal lines; the same frame twice is identical.
 */
import test from 'node:test';
import { SHARED_FONTS, sharedFont } from './fontCatalogue';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { LYRIC_LIB_FONTS, libFontById, libFontByName, libFontLoad } from './lyricFontLibrary';
import { FONT_OPTIONS } from '../data/presets';
import { PRIMO_BIG_FONT_SAME, primoBigFace, primoBigFontChoice, primoFontLoads, primoNormalFace } from './primoFonts';
import { classicFontWeight, formatCanvasFontStack } from './fonts';
import { fontsForAnimationStyle } from './styleFontLoads';
import { OP2_BIG_FONT_SAME, ourplaylist2Settings } from './ourplaylist2Style';
import { ourplaylist2Plan } from './ourplaylist2Renderer';
import { OP_BIG_FONTS, ourplaylistFontLoads } from './ourplaylistShared';
import { presetDefaults } from './styleSettings';
import { setScratchCanvasFactory } from './scratchCanvas';
import { primoV2BarsLines } from './primoV2WordFx';

const root = new URL('../../', import.meta.url).pathname;

test('font library: six faces bundled as WOFF2, @font-face registered, licences documented', () => {
  assert.deepEqual(
    LYRIC_LIB_FONTS.map((f) => f.name),
    ['Bebas Neue', 'Victory Striker Sans', 'Might', 'Breaking', 'Marathon', 'Biscora']
  );
  const css = readFileSync(root + 'src/index.css', 'utf8');
  const readme = readFileSync(root + 'public/fonts/README-fonts.md', 'utf8');
  for (const f of LYRIC_LIB_FONTS) {
    const p = root + 'public/fonts/' + f.file;
    assert.ok(existsSync(p), f.file);
    assert.equal(readFileSync(p).subarray(0, 4).toString('latin1'), 'wOF2', `${f.file} is WOFF2`);
    assert.ok(css.includes(`font-family: '${f.family}'`) && css.includes(`/fonts/${f.file}`), `@font-face for ${f.family}`);
    assert.ok(readme.includes(f.file), `README lists ${f.file}`);
    assert.equal(libFontByName(f.name), f);
    assert.equal(libFontById(f.id), f);
    assert.ok(FONT_OPTIONS.some((o) => o.value === f.name), `${f.name} in the font picker`);
    if (f.licence !== 'SIL OFL 1.1') assert.ok(existsSync(root + 'public/fonts/' + f.file.replace(/(-Regular)?\.woff2$/, '-License.txt')), `${f.name} licence file`);
  }
  assert.equal(LYRIC_LIB_FONTS.filter((f) => f.licence === 'Free for personal use').length, 5);
  assert.ok(/personal use only/i.test(readme));
});

test('Primo v2 fonts: Big words font defaults to Same as normal (old saves unchanged), library faces at 400, loads for preview + export', () => {
  const base = presetDefaults('kinetic-flip') as LyricStyleConfig;
  // an old save (one font setting): big = normal, exactly as before
  assert.equal(primoBigFontChoice(undefined), PRIMO_BIG_FONT_SAME);
  assert.deepEqual(primoBigFace(base), primoNormalFace(base));
  const up = { ...base, customFontFamily: 'My Font' };
  assert.deepEqual(primoBigFace(up), primoNormalFace(up), 'an uploaded font still sets both by default');
  // separate faces
  const two = { ...base, fontFamily: 'Bebas Neue', bigWordFont: 'Might' } as LyricStyleConfig;
  assert.equal(primoNormalFace(two).fontStack, formatCanvasFontStack('Bebas Neue'));
  assert.ok(primoBigFace(two).fontStack.startsWith('"Might"'));
  assert.equal(primoBigFace(two).fontWeight, 400);
  assert.equal(classicFontWeight('Might', 700), 400, 'single-weight faces never faux-bold');
  assert.equal(classicFontWeight('Coolvetica', 700), 400);
  assert.equal(classicFontWeight('Fraunces', 0), 600);
  assert.equal(primoBigFontChoice('custom:"Up"'), 'custom:Up');
  assert.equal(primoBigFontChoice(''), PRIMO_BIG_FONT_SAME);
  assert.ok(primoBigFace({ ...base, bigWordFont: 'custom:Up' }).fontStack.startsWith('"Up"'));
  // both chosen faces are loaded before preview AND export frames
  for (const mode of ['preview', 'export'] as const) {
    const loads = fontsForAnimationStyle(two, mode);
    assert.ok(loads.includes(libFontLoad(libFontByName('Bebas Neue')!)) && loads.includes(libFontLoad(libFontByName('Might')!)), `${mode}: ${loads}`);
  }
  assert.deepEqual(primoFontLoads({ animationStyle: 'kinetic-flip', fontFamily: 'Coolvetica' }), []);
});

test('ourplaylist v2 fonts: Normal words font (library faces) + Big words font (Same as normal words), sanitised, loaded', () => {
  const st = (o: object) => ourplaylist2Settings({ ...presetDefaults('ourplaylist-v2'), ourplaylist2: { ...ourplaylist2Settings(presetDefaults('ourplaylist-v2') as LyricStyleConfig), ...o } } as LyricStyleConfig);
  assert.equal(st({ lineFont: 'might' }).lineFont, 'might');
  assert.equal(st({ lineFont: 'comic' }).lineFont, 'coolvetica');
  assert.equal(st({ bigFont: OP2_BIG_FONT_SAME }).bigFont, OP2_BIG_FONT_SAME);
  assert.equal(st({ bigFont: 'biscora' }).bigFont, 'biscora');
  // 2026-12-31 the big-word default is the shared list's Bebas Neue id ('bebas' still resolves to it)
  assert.equal(st({ bigFont: 'nope' }).bigFont, 'bebas-neue', 'the reference big face stays the default');
  assert.equal(st({ bigFont: 'bebas' }).bigFont, 'bebas-neue', 'the old id maps to the shared Bebas Neue');
  for (const id of ['victory-striker', 'might', 'breaking', 'marathon', 'biscora']) assert.ok(OP_BIG_FONTS.some((f) => f.id === id), id);
  // and the shared list itself is offered in the big-word picker
  for (const f of SHARED_FONTS) assert.ok(sharedFont(f.id) !== null, f.id);
  const loads = ourplaylistFontLoads({ animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 30, lineFont: 'marathon', bigFont: 'breaking' } });
  assert.ok(loads.includes('400 48px "Marathon"') && loads.includes('400 48px "Breaking"'), String(loads));
});

// ---- real frames ---------------------------------------------------------------------------------------

type Napi = { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D; toBuffer?: (m: string) => Buffer }; GlobalFonts?: { registerFromPath: (p: string, f: string) => void }; Path2D?: unknown };
function loadNapi(t: { skip: (m: string) => void }): Napi | null {
  try {
    const napi = createRequire(import.meta.url)(process.env.CANVAS_MOD || '@napi-rs/canvas') as Napi;
    const F = root + 'public/fonts/';
    for (const f of LYRIC_LIB_FONTS) napi.GlobalFonts?.registerFromPath(F + f.file, f.family);
    napi.GlobalFonts?.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Arial Narrow');
    napi.GlobalFonts?.registerFromPath(F + 'Archivo-ExtraCondensedExtraBold.woff', 'Op2 Lines');
    napi.GlobalFonts?.registerFromPath(F + 'Onest-VF.woff2', 'Onest');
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
  return { id, text, start, end: start + words.length * wd + 0.25, words } as unknown as LyricLine;
};
const SONG: LyricLine[] = Array.from({ length: 6 }, (_, i) => ln(`l${i}`, i % 2 ? 'hold me close' : 'late night drive', 0.3 + i * 1.4, 0.3));
const W = 180;
const H = 320;

test('frames: the Big words font changes only the big-word screens; the Normal words font only the normal ones (Primo v2 + ourplaylist v2)', async (t) => {
  const napi = loadNapi(t);
  if (!napi) return;
  const { renderLyricFrame } = await import('./canvasRenderer');
  const frame = (style: LyricStyleConfig, at: number) => {
    const cv = napi.createCanvas(W, H);
    const ctx = cv.getContext('2d');
    renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: at, durationSec: 9, title: '', artist: '', lyrics: SONG, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
    return Buffer.from(ctx.getImageData(0, 0, W, H).data);
  };
  // Primo v2
  const pBase = { ...presetDefaults('kinetic-flip'), tiktokWm: { enabled: false }, lyricIntro: { enabled: false }, watermarkMode: 'off', fontFamily: 'Bebas Neue' } as LyricStyleConfig;
  // (the @handle watermark is drawn in the Normal words font, so it is off here)
  const pBig = { ...pBase, bigWordFont: 'Might' } as LyricStyleConfig;
  const pNormal = { ...pBase, fontFamily: 'Marathon' } as LyricStyleConfig;
  const segs = primoV2BarsLines(SONG);
  let bigDiff = 0;
  let normalDiff = 0;
  for (const seg of segs) {
    const at = seg.start + 0.5;
    const changedBig = !frame(pBig, at).equals(frame(pBase, at));
    const changedNormal = !frame({ ...pNormal, bigWordFont: 'Bebas Neue' }, at).equals(frame(pBase, at));
    if (seg.big) {
      assert.ok(changedBig, `Primo big screen at ${at} uses the Big words font`);
      assert.ok(!changedNormal, `Primo big screen at ${at} ignores the Normal words font when a Big font is set`);
      bigDiff++;
    } else {
      assert.ok(!changedBig, `Primo verse row at ${at} ignores the Big words font`);
      assert.ok(changedNormal, `Primo verse row at ${at} uses the Normal words font`);
      normalDiff++;
    }
  }
  assert.ok(bigDiff > 0 && normalDiff > 0);
  assert.ok(frame(pBig, 2.0).equals(frame(pBig, 2.0)), 'deterministic');
  // ourplaylist v2
  const o0 = presetDefaults('ourplaylist-v2') as LyricStyleConfig;
  const os = (o: object) => ({ ...o0, tiktokWm: { enabled: false }, lyricIntro: { enabled: false }, ourplaylist2: { ...ourplaylist2Settings(o0), ...o } }) as LyricStyleConfig;
  const oSame = os({ lineFont: 'might', bigFont: OP2_BIG_FONT_SAME });
  const oBig = os({ lineFont: 'might', bigFont: 'biscora' });
  const plan = ourplaylist2Plan(SONG, ourplaylist2Settings(oSame), 9);
  let ob = 0;
  let on = 0;
  for (const l of plan.lines) {
    const at = l.start + Math.min(0.4, (l.end - l.start) / 2);
    const changed = !frame(oBig, at).equals(frame(oSame, at));
    if (l.big) {
      assert.ok(changed, `op2 big screen at ${at.toFixed(2)} uses the Big words font`);
      ob++;
    } else {
      assert.ok(!changed, `op2 normal line at ${at.toFixed(2)} ignores the Big words font`);
      on++;
    }
  }
  assert.ok(ob > 0 && on > 0, `${ob} big / ${on} normal`);
});
