import test from 'node:test';
import assert from 'node:assert/strict';
import { presetDefaults } from './styleSettings';
import { TYPO_V4_DEFAULTS, TYPO_V4_PALETTES, planTypoV4, typoV4DiveScale, typoV4MotionAt, typoV4RewindEnd, typoV4RewindTime, typographyEditV4FontLoads, typographyEditV4Settings } from './typographyEditV4Style';
import { renderTypographyEditV4Frame } from './typographyEditV4Renderer';
import { fakeCtx, lines, SAMPLE, useFakeScratch, type Rec } from './typoEditTestKit';

const L = lines(SAMPLE);

test('v4 defaults: Bebas, black & white, rewind on, 16:9', () => {
  const d = presetDefaults('typography-edit-v4');
  assert.equal(d.aspectRatio, '16:9');
  assert.deepEqual(typographyEditV4Settings(d), TYPO_V4_DEFAULTS);
  assert.ok(TYPO_V4_PALETTES.length >= 10);
  assert.ok(typographyEditV4FontLoads(d).some((f) => f.includes('OPB Bebas Neue')));
});

test('v4 old / broken saves load', () => {
  const s = typographyEditV4Settings({ typographyEditV4: { rewindSpeed: 99, portalChance: -4, font: 7 } as never });
  assert.equal(s.rewindSpeed, 4);
  assert.equal(s.portalChance, 0);
  assert.equal(s.font, 'bebas');
});

test('v4 plan: the first card spins in; portals only on letters with a counter; entries follow the switches', () => {
  const cards = planTypoV4(L, TYPO_V4_DEFAULTS);
  assert.equal(cards[0].entry, 'spin');
  for (const c of cards) if (c.exit === 'portal') assert.ok(c.portal >= 0);
  const flipOnly = planTypoV4(L, { ...TYPO_V4_DEFAULTS, spinIn: false, spreadIn: false, pushIn: false });
  assert.ok(flipOnly.every((c) => c.entry === 'flip'));
  const always = planTypoV4(L, { ...TYPO_V4_DEFAULTS, portalChance: 100 });
  assert.ok(always.some((c) => c.exit === 'portal'));
  assert.ok(typoV4DiveScale(1) > 50 && typoV4DiveScale(0) === 1);
});

test('v4 motion is continuous through entry, hold and exit', () => {
  for (const c of planTypoV4(L, TYPO_V4_DEFAULTS)) {
    let prev = typoV4MotionAt(c, TYPO_V4_DEFAULTS, c.start);
    let worst = 0;
    for (let t = c.start; t < c.leave + 0.3; t += 1 / 240) {
      const m = typoV4MotionAt(c, TYPO_V4_DEFAULTS, t);
      worst = Math.max(worst, Math.abs(m.rz - prev.rz) + Math.abs(m.rx - prev.rx) + Math.abs(m.ry - prev.ry) + Math.abs(Math.log(Math.max(1e-3, m.s) / Math.max(1e-3, prev.s))));
      prev = m;
    }
    assert.ok(worst < 0.12, `card ${c.i}: largest step ${worst}`);
  }
});

test('v4 rewind plays the end backwards, then stops', () => {
  const s = TYPO_V4_DEFAULTS;
  assert.equal(typoV4RewindTime(s, 10, 9), 9);
  assert.equal(typoV4RewindTime(s, 10, 11), 10 - s.rewindSpeed);
  assert.equal(typoV4RewindTime(s, 10, 100), 10 - s.rewindLen);
  assert.equal(typoV4RewindTime({ ...s, rewindOn: false }, 10, 11), 11);
  assert.equal(typoV4RewindEnd(s, 10), 10 + s.rewindLen / s.rewindSpeed);
});

test('v4 renders the sample without throwing', () => {
  useFakeScratch();
  const style = presetDefaults('typography-edit-v4');
  let drew = 0;
  for (let t = 0; t < 18; t += 0.27) {
    const rec: Rec = { draws: 0, fills: 0, maxAlpha: 0, texts: [] };
    renderTypographyEditV4Frame({ ctx: fakeCtx(1280, 720, rec), width: 1280, height: 720, timeSec: t, lyrics: L, style, durationSec: 18 });
    drew += rec.draws;
  }
  assert.ok(drew > 50);
});
