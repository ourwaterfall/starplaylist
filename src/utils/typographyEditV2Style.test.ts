import test from 'node:test';
import assert from 'node:assert/strict';
import { presetDefaults } from './styleSettings';
import { TYPO_V2_DEFAULTS, TYPO_V2_PALETTES, typoV2HasBigStar, typoV2IsAccent, typoV2RedWord, typographyEditV2FontLoads, typographyEditV2Settings } from './typographyEditV2Style';
import { renderTypographyEditV2Frame, typoV2Look } from './typographyEditV2Renderer';
import { planSerifLines, serifGroupPose, serifLetterStart, serifLineState } from './typoEditSerif';
import { fakeCtx, lines, SAMPLE, useFakeScratch, type Rec } from './typoEditTestKit';
import type { LyricStyleConfig } from '../types/studio';

const L = lines(SAMPLE);

test('v2 defaults: night palette, Old Standard, 16:9; palettes are valid hex', () => {
  const d = presetDefaults('typography-edit-v2');
  assert.equal(d.aspectRatio, '16:9');
  assert.deepEqual(typographyEditV2Settings(d), TYPO_V2_DEFAULTS);
  assert.ok(TYPO_V2_PALETTES.length >= 10);
  for (const p of TYPO_V2_PALETTES) for (const c of [p.bg, p.bg2, p.text, p.accent, p.accent2]) assert.match(c, /^#[0-9A-F]{6}$/);
  assert.ok(typographyEditV2FontLoads(d).some((f) => f.includes('TypoEdit Old Standard')));
  assert.deepEqual(typographyEditV2FontLoads({ animationStyle: 'kenn-v1' } as LyricStyleConfig), []);
});

test('v2 old / broken saves load', () => {
  const s = typographyEditV2Settings({ typographyEditV2: { bg: 'red', glow: 500, textCase: 'weird', bokehCount: 12.4, font: 'custom:Times Pro' } as never });
  assert.equal(s.bg, TYPO_V2_DEFAULTS.bg);
  assert.equal(s.glow, 100);
  assert.equal(s.textCase, 'asis');
  assert.equal(s.bokehCount, 12);
  assert.equal(s.font, 'custom:Times Pro');
});

test('v2 accent, red word and big star rules', () => {
  assert.equal(typoV2IsAccent(TYPO_V2_DEFAULTS, 1, 4), true);
  assert.equal(typoV2IsAccent(TYPO_V2_DEFAULTS, 2, 4), false);
  assert.equal(typoV2IsAccent(TYPO_V2_DEFAULTS, 5, 4), true);
  assert.equal(typoV2IsAccent({ ...TYPO_V2_DEFAULTS, accentOn: false }, 1, 4), false);
  const r = typoV2RedWord(TYPO_V2_DEFAULTS, 2, 9);
  assert.ok(r >= 1 && r <= 7);
  assert.equal(typoV2RedWord(TYPO_V2_DEFAULTS, 1, 9), -1);
  assert.equal(typoV2HasBigStar(TYPO_V2_DEFAULTS, 0), true);
  assert.equal(typoV2HasBigStar({ ...TYPO_V2_DEFAULTS, starsOn: false }, 0), false);
});

test('v2 serif lines: letters start in order, lines fly past smoothly when the next arrives', () => {
  const look = typoV2Look(TYPO_V2_DEFAULTS, '#FFFFFF');
  const ls = planSerifLines(L, { seed: 5, maxChars: 15, tiltX: 14, tiltY: 26, roll: 8, wander: 30 }, (w) => w.text);
  assert.equal(ls.length, 4);
  assert.equal(ls[0].next, ls[1].start);
  const w = ls[0].words[5];
  assert.ok(serifLetterStart(w, 2, look) > serifLetterStart(w, 1, look));
  // line 0 flies past as line 1 arrives (no gap); line 2 -> 3 has a long gap and fades instead
  const st = serifLineState(ls[0], look, ls[1].start + 0.2);
  assert.ok(st.exit > 0 && st.fade === 0);
  const st2 = serifLineState(ls[2], look, ls[2].end + look.holdMax + 0.2);
  assert.ok(st2.fade > 0 && st2.exit === 0);
  const cam = { cx: 640, cy: 360, f: 1400 };
  let prev = serifGroupPose(ls[0], look, cam, 1280, 720, 1.0, 1).pose;
  let worst = 0;
  for (let t = 1.0; t < ls[1].start + look.exitSec; t += 1 / 240) {
    const p = serifGroupPose(ls[0], look, cam, 1280, 720, t, 1).pose;
    worst = Math.max(worst, Math.hypot(p.x - prev.x, p.y - prev.y) / 1280 + Math.abs(p.z - prev.z) / cam.f + Math.abs(p.ry - prev.ry));
    prev = p;
  }
  assert.ok(worst < 0.06, `largest step ${worst}`);
});

test('v2 renders the sample without throwing', () => {
  useFakeScratch();
  const style = presetDefaults('typography-edit-v2');
  let drew = 0;
  for (let t = 0; t < 14; t += 0.29) {
    const rec: Rec = { draws: 0, fills: 0, maxAlpha: 0, texts: [] };
    renderTypographyEditV2Frame({ ctx: fakeCtx(1280, 720, rec), width: 1280, height: 720, timeSec: t, lyrics: L, style, durationSec: 14 });
    drew += rec.draws;
  }
  assert.ok(drew > 100);
});
