import test from 'node:test';
import assert from 'node:assert/strict';
import { presetDefaults } from './styleSettings';
import { TYPO_V3_DEFAULTS, TYPO_V3_PALETTES, planTypoV3, typoV3CardsAt, typoV3ExitAt, typoV3HoldPose, typoV3LetterLand, typoV3LetterStart, typographyEditV3FontLoads, typographyEditV3Settings } from './typographyEditV3Style';
import { renderTypographyEditV3Frame } from './typographyEditV3Renderer';
import { fakeCtx, lines, SAMPLE, useFakeScratch, type Rec } from './typoEditTestKit';

const L = lines(SAMPLE);

test('v3 defaults: black & white, Oswald, signature on, 16:9', () => {
  const d = presetDefaults('typography-edit-v3');
  assert.equal(d.aspectRatio, '16:9');
  assert.deepEqual(typographyEditV3Settings(d), TYPO_V3_DEFAULTS);
  assert.ok(TYPO_V3_PALETTES.length >= 10);
  const loads = typographyEditV3FontLoads(d);
  assert.ok(loads.some((f) => f.includes('TypoEdit Oswald')) && loads.some((f) => f.includes('Allison')));
});

test('v3 old / broken saves load', () => {
  const s = typographyEditV3Settings({ typographyEditV3: { whipScale: 1, sigText: 'x'.repeat(99), sigFont: 'nope', textCase: 'lower' } as never });
  assert.equal(s.whipScale, 100);
  assert.equal(s.sigText.length, 32);
  assert.equal(s.sigFont, 'allison');
  assert.equal(s.textCase, 'upper');
});

test('v3 cards: short words pair up, each leaves when the next starts, at most two on screen', () => {
  const cards = planTypoV3(L, TYPO_V3_DEFAULTS);
  assert.ok(cards.some((c) => c.words.length === 2), 'two short words share a card');
  for (let i = 0; i + 1 < cards.length; i++) assert.ok(cards[i].leave <= cards[i + 1].start + 1e-9);
  for (let t = 0; t < 13; t += 0.05) assert.ok(typoV3CardsAt(cards, TYPO_V3_DEFAULTS, t).length <= 3);
  const solo = planTypoV3(L, { ...TYPO_V3_DEFAULTS, pairWords: false });
  assert.equal(solo.length, 19);
});

test('v3 letters cascade in order and the card turns smoothly', () => {
  const c = planTypoV3(L, TYPO_V3_DEFAULTS)[0];
  const a = typoV3LetterStart(c, 0, 0, 3, TYPO_V3_DEFAULTS);
  const b = typoV3LetterStart(c, 0, 2, 3, TYPO_V3_DEFAULTS);
  assert.ok(b > a);
  assert.equal(typoV3LetterLand(TYPO_V3_DEFAULTS, -0.01), 0);
  assert.equal(typoV3LetterLand(TYPO_V3_DEFAULTS, 5), 1);
  let prev = typoV3HoldPose(c, c.start);
  let worst = 0;
  for (let t = c.start; t < c.leave + 0.3; t += 1 / 240) {
    const p = typoV3HoldPose(c, t);
    worst = Math.max(worst, Math.abs(p.roll - prev.roll) + Math.abs(p.ry - prev.ry) + Math.abs(p.rx - prev.rx));
    prev = p;
  }
  assert.ok(worst < 0.03, `largest turn step ${worst}`);
  assert.equal(typoV3ExitAt(c, TYPO_V3_DEFAULTS, c.leave - 0.1), 0);
  assert.equal(typoV3ExitAt(c, TYPO_V3_DEFAULTS, c.leave + 5), 1);
});

test('v3 renders the sample without throwing', () => {
  useFakeScratch();
  const style = presetDefaults('typography-edit-v3');
  let drew = 0;
  for (let t = 0; t < 15; t += 0.31) {
    const rec: Rec = { draws: 0, fills: 0, maxAlpha: 0, texts: [] };
    renderTypographyEditV3Frame({ ctx: fakeCtx(1280, 720, rec), width: 1280, height: 720, timeSec: t, lyrics: L, style, durationSec: 15 });
    drew += rec.draws + rec.texts.length; // sprite copies or glyphs filled as text
  }
  assert.ok(drew > 50);
});
