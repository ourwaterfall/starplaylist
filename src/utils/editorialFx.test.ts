import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import {
  applyCapFirst,
  capitalizeWord,
  editorialFontLoads,
  editorialFxSettings,
  editorialLineFont,
  editorialLineInverted,
  EDITORIAL_FX_DEFAULTS,
  fadeInAlpha,
  glintProgress,
  lineCapMode,
  lineFadeOut,
  READ_GLINT_SLOPE,
  readGlintPlan,
  readGlintU,
  RIRI4_FX_DEFAULTS,
  symbolTurnScaleX,
  wordInAt,
} from './editorialFx';
import { presetDefaults } from './styleSettings';
import { COLOR_COMBINATIONS, SYMBOL_OPTIONS } from '../data/presets';
import { hasLyricIntro, LYRIC_INTROS, RIRI4_INTROS, lyricIntroSettings } from './lyricIntro';

test('editorialFx: Primo v1 fades words in, riri v4 fills an outline in (per-style defaults, bad values fall back)', () => {
  assert.deepEqual(editorialFxSettings(undefined, 'editorial'), EDITORIAL_FX_DEFAULTS);
  assert.deepEqual(editorialFxSettings({ v: 1 }, 'riri-v4'), RIRI4_FX_DEFAULTS);
  assert.equal(EDITORIAL_FX_DEFAULTS.fadeIn, true);
  assert.equal(RIRI4_FX_DEFAULTS.fill, true);
  const s = editorialFxSettings({ fadeInSec: 99, sweep: 'nope', capFirst: 'every', fontA: 7 }, 'editorial');
  assert.equal(s.fadeInSec, 1.5);
  assert.equal(s.sweep, EDITORIAL_FX_DEFAULTS.sweep);
  assert.equal(s.capFirst, 'every');
  assert.equal(s.fontA, '');
});

test('fade / fill timing: nothing before the word, eased in over the set time, line fades out at its end', () => {
  const fx = { fadeIn: true, fadeInSec: 0.27, fadeFrom: 25 };
  assert.equal(fadeInAlpha(fx, 0.99, 1), 0);
  assert.equal(fadeInAlpha(fx, 1, 1), 0.25);
  assert.equal(fadeInAlpha(fx, 1.3, 1), 1);
  assert.equal(fadeInAlpha({ ...fx, fadeIn: false }, 1, 1), 1);
  assert.equal(wordInAt(0.5, 1, 0.27), 0);
  assert.ok(wordInAt(1.1, 1, 0.27) > 0 && wordInAt(1.1, 1, 0.27) < 1);
  assert.equal(wordInAt(1.3, 1, 0.27), 1);
  assert.equal(lineFadeOut(0.25, 1, 3, 2), 1);
  assert.equal(lineFadeOut(0.25, 3, 3, 2), 0);
  assert.equal(lineFadeOut(0, 3, 3, 2), 1);
  assert.equal(glintProgress(0.9, 1, 0.5), null);
  assert.equal(glintProgress(1, 1, 0.5), 0);
  assert.equal(glintProgress(1.5, 1, 0.5), 1);
});

test('capital first word, font switch on every invert, 3D symbol turn never vanishes', () => {
  assert.deepEqual(applyCapFirst(['when', 'you', 'looked'], 'line'), ['When', 'you', 'looked']);
  assert.deepEqual(applyCapFirst(['"what\'s', 'up?"'], 'every'), ['"What\'s', 'Up?"']);
  assert.deepEqual(applyCapFirst(['a', 'b'], 'off'), ['a', 'b']);
  assert.deepEqual(applyCapFirst(['When', 'You', 'Looked', "I'm"], 'lower'), ['when', 'you', 'looked', "i'm"]);
  assert.equal(capitalizeWord('(asi)'), '(Asi)');
  const fx = { fontA: 'Berkshire Swash', fontB: 'Mickten', fontSwitch: true };
  assert.equal(editorialLineFont(fx, false), 'Berkshire Swash');
  assert.equal(editorialLineFont(fx, true), 'Mickten');
  assert.equal(editorialLineFont({ ...fx, fontSwitch: false }, true), 'Berkshire Swash');
  for (let a = 0; a < 7; a += 0.05) assert.ok(Math.abs(symbolTurnScaleX(a)) >= 0.12);
  assert.deepEqual(editorialFontLoads({ animationStyle: 'riri-v4', fontFamily: 'Berkshire Swash' }), ['400 48px "Berkshire Swash"', '400 48px "Mickten"']);
  assert.deepEqual(editorialFontLoads({ animationStyle: 'editorial', fontFamily: 'Fraunces' }), ['700 48px "VibeyV1 Fade"']);
});

test('riri v4 preset: its own style with the intro, 4:3, line invert, the planet; a wide varied palette library (no muted Riri combos); 90+ symbols; 12+ intros', () => {
  const d = presetDefaults('riri-v4');
  assert.equal(d.animationStyle, 'riri-v4');
  assert.equal(d.aspectRatio, '4:3');
  assert.equal(d.invertMode, 'line');
  assert.equal(d.bottomSymbol, 'planet');
  assert.equal(d.fontFamily, 'Berkshire Swash');
  assert.ok(hasLyricIntro('riri-v4'));
  // 2026-12-29: the 30 muted 'Riri' combos are gone; the library now spans many colour families.
  assert.equal(COLOR_COMBINATIONS.filter((c) => (c.category as string) === 'Riri').length, 0);
  assert.equal(COLOR_COMBINATIONS.some((c) => c.id.startsWith('riri-')), false);
  assert.ok(COLOR_COMBINATIONS.length >= 120, `only ${COLOR_COMBINATIONS.length} palettes`);
  const cats = new Set(COLOR_COMBINATIONS.map((c) => c.category));
  for (const cat of ['Editorial', 'Cinema', 'Pop & Y2K', 'Pastel', 'Earth', 'Mono', 'Jewel', 'Sunset', 'Ocean', 'Neon', 'Candy', 'Luxury', 'Vintage', 'Botanical', 'Dreamy']) {
    assert.ok(cats.has(cat as (typeof COLOR_COMBINATIONS)[number]['category']), `${cat} has palettes`);
  }
  // 2026-12-29: the 13 broken symbols are gone and 78 smooth new ones were added.
  assert.ok(SYMBOL_OPTIONS.filter((s) => s.id !== 'none').length >= 90, `only ${SYMBOL_OPTIONS.length} symbols`);
  for (const gone of ['moonstar', 'star4', 'clover', 'cherry', 'cloud', 'snowflake', 'lips', 'eye', 'smiley', 'spiral', 'peace', 'comet', 'yinyang']) {
    assert.equal(SYMBOL_OPTIONS.some((s) => s.id === gone), false, `${gone} removed from the picker`);
  }
  assert.ok(LYRIC_INTROS.length >= 12);
  // 2026-12-29: 14 riri v4 symbol intro & outro designs; the preset plays Star rise in, and the same design as the outro, 2.4 s
  assert.ok(RIRI4_INTROS.length >= 12, `${RIRI4_INTROS.length} riri4 designs`);
  assert.equal(RIRI4_INTROS.length, 14);
  const li = lyricIntroSettings(d.lyricIntro);
  assert.equal(li.pick, 'star-rise', 'the reference intro stays the default');
  assert.equal(li.outro, 'same');
  assert.equal(li.outroSec, 2.4);
  assert.equal(li.outroPick, 'riri4-rise-fill');
});

test('riri v4 (2026-12-29 notes): line glint repeats across the whole line, gentle float, every word capital on Mickten lines, 3 rows max, planet spins flat', async () => {
  const { repeatGlintProgress, textFloat, lineCapMode } = await import('./editorialFx');
  const fx = editorialFxSettings({ v: 1 }, 'riri-v4');
  assert.equal(fx.sweep, 'read');
  assert.equal(fx.sweepEvery, 0);
  assert.equal(fx.maxRows, 3);
  assert.equal(fx.symbol3d, false);
  // glint: crosses, rests, crosses again
  assert.equal(repeatGlintProgress(0.9, 1, 0.9, 1.7), null);
  assert.equal(repeatGlintProgress(1, 1, 0.9, 1.7), 0);
  assert.equal(repeatGlintProgress(2.2, 1, 0.9, 1.7), null);
  assert.equal(repeatGlintProgress(2.7, 1, 0.9, 1.7), 0);
  assert.equal(repeatGlintProgress(1.2, 1, 0.9, 0), glintProgress(1.2, 1, 0.9));
  // float: small (under 1 % of the height), smooth frame to frame, off at 0
  let prev = textFloat(0, fx.float, 1080);
  for (let t = 1 / 60; t < 20; t += 1 / 60) {
    const f = textFloat(t, fx.float, 1080);
    assert.ok(Math.abs(f.dx) < 10.8 && Math.abs(f.dy) < 10.8);
    assert.ok(Math.abs(f.dx - prev.dx) < 0.8 && Math.abs(f.dy - prev.dy) < 0.8, 'never jitters');
    prev = f;
  }
  assert.deepEqual(textFloat(3, 0, 1080), { dx: 0, dy: 0, rot: 0 });
  assert.equal(lineCapMode(fx, true), 'every');
  assert.equal(lineCapMode(fx, false), 'lower');
  assert.equal(lineCapMode({ ...fx, capFontB: 'same' }, true), 'lower');
  // Berkshire Swash (font A) lines: all lowercase; Mickten (font B) lines: every word capitalised
  assert.equal(fx.capFirst, 'lower');
  assert.equal(editorialLineFont(fx, false), 'Berkshire Swash');
  assert.equal(editorialLineFont(fx, true), 'Mickten');
  const { ririPlanetPose } = await import('./ririPlanet');
  const a = ririPlanetPose(1);
  const b = ririPlanetPose(1 + 1 / 60);
  assert.ok(Math.abs(b.spin - a.spin) < 0.05, 'slow flat spin');
  const d = presetDefaults('riri-v4') as unknown as { verticalPosition: number; tiktokWm: { place: string } };
  assert.equal(d.verticalPosition, 51);
  assert.equal(d.tiktokWm.place, 'below-left');
});

test('riri v4 light sweep (2026-12-29): one straight "/" band (slope 1.30, 52.4 deg), ~0.49 frame widths a second, finishes before the line fades out', () => {
  assert.equal(READ_GLINT_SLOPE, 1.3);
  assert.equal(RIRI4_FX_DEFAULTS.sweep, 'read');
  assert.equal(RIRI4_FX_DEFAULTS.sweepSec, 2);
  assert.equal(RIRI4_FX_DEFAULTS.sweepStrength, 100);
  // a reference-length line (2.64 s, fade-out 0.2 s, 1440 wide, band travel 1080 u = 1.53 s at 705 px/s,
  // measured on 1000039829): starts ~0.75 s in and crosses at the frame width / sweepSec
  const long = readGlintPlan({ lineStart: 2.43, lineEnd: 5.07, lineDur: 2.64, fadeOutSec: 0.2, sweepSec: 2, width: 1440, uMin: 624, uMax: 1704 });
  assert.ok(long);
  assert.ok(long.t0 - 2.43 >= 0.6 && long.t0 - 2.43 <= 0.9, `starts ~0.75 s in, got ${long.t0 - 2.43}`);
  assert.ok(long.t1 <= 5.07 - 0.2 - 0.04 + 1e-9, 'done before the line starts fading out');
  assert.ok(Math.abs(long.uSpan / (long.t1 - long.t0) - 720) < 1, 'crosses at the frame width / sweepSec = 720 px/s');
  // a shorter line (2.08 s): still finishes before the next line, never slower than sweepSec
  const short = readGlintPlan({ lineStart: 0, lineEnd: 2.08, lineDur: 2.08, fadeOutSec: 0.2, sweepSec: 2, width: 1440, uMin: 500, uMax: 1700 });
  assert.ok(short);
  assert.ok(short.t0 >= 0.15 && short.t0 < 0.7, 'starts a little earlier on a short line');
  assert.ok(short.t1 <= 2.08 - 0.2 - 0.04 + 1e-9, 'still done before the fade-out');
  assert.ok(short.uSpan / (short.t1 - short.t0) >= 720, 'speeds up, never slows down, to fit');
  // a very short line: no room, no glint (rather than one that runs into the next line)
  assert.equal(readGlintPlan({ lineStart: 0, lineEnd: 0.3, lineDur: 0.3, fadeOutSec: 0.2, sweepSec: 2, width: 1440, uMin: 0, uMax: 1200 }), null);
  // the band moves at a constant speed across the block and is null outside its window
  assert.equal(readGlintU(long.t0 - 0.01, long), null);
  assert.equal(readGlintU(long.t1 + 0.01, long), null);
  assert.equal(readGlintU(long.t0, long), long.u0);
  assert.ok(Math.abs(readGlintU((long.t0 + long.t1) / 2, long)! - (long.u0 + long.uSpan / 2)) < 1e-6);
  assert.ok(Math.abs(readGlintU(long.t1, long)! - (long.u0 + long.uSpan)) < 1e-6);
});

test('riri v4 preset: fractal warp on by default, tuned values, and its own effects row', async () => {
  const d = presetDefaults('riri-v4');
  assert.equal(d.fractalWarpEnabled, true);
  // calibrated against 1000039829: about 6 px typical / 12 px max bend on 1440x1080 (was 22 before tuning)
  assert.ok((d.fractalWarpMagnitude ?? 0) >= 5 && (d.fractalWarpMagnitude ?? 0) <= 40);
  assert.ok((d.fractalWarpDetail ?? 0) > 100, 'finer than the default 100 so single letters flex');
  const { RIRI_V4_FX } = await import('./styleFx/legacy');
  const warp = RIRI_V4_FX.groups[0].rows.find((r) => r.id === 'edWarp');
  assert.ok(warp, 'riri v4 has a Fractal warp row in its Effects panel');
  const s = RIRI_V4_FX.read(d);
  assert.equal(warp!.on(s), true);
  assert.equal(warp!.on(RIRI_V4_FX.read({ ...d, fractalWarpEnabled: false } as never)), false);
  const keys = [...(warp!.main ?? []), ...(warp!.more ?? [])].map((c) => c.key).filter(Boolean);
  assert.deepEqual(keys, ['fractalWarpMagnitude', 'fractalWarpDetail', 'fractalWarpParallaxY', 'fractalWarpParallaxYSpeed', 'fractalWarpOctaves']);
});

test('riri v4 auto-invert: face and letter case follow the LINE parity only, never the per-word colour beat', () => {
  const fx = editorialFxSettings({ v: 1 }, 'riri-v4');
  for (let line = 0; line < 6; line++) {
    const inv = editorialLineInverted(line);
    assert.equal(inv, line % 2 === 1);
    assert.equal(editorialLineFont(fx, inv), inv ? 'Mickten' : 'Berkshire Swash');
    assert.equal(lineCapMode(fx, inv), inv ? 'every' : 'lower');
    // the same face and case whatever word beat of the line is lit
    for (let beat = 0; beat < 5; beat++) assert.equal(lineCapMode(fx, inv), inv ? 'every' : 'lower');
  }
  // the renderer keys the editorial face and case on the line parity, not on the per-word invert state
  const src = readFileSync(new URL('./canvasRenderer.ts', import.meta.url), 'utf8');
  assert.ok(src.includes('editorialLineFont(edFx, lineInverted)'));
  assert.ok(src.includes('lineCapMode(edFx, lineInverted)'));
  assert.ok(!/editorialLineFont\(edFx,\s*isInverted\)/.test(src));
  assert.ok(!/lineCapMode\(edFx,\s*isInverted\)/.test(src));
});
