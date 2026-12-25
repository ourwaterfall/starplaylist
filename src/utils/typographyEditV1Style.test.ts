import test from 'node:test';
import assert from 'node:assert/strict';
import { presetDefaults } from './styleSettings';
import { TYPO_V1_DEFAULTS, TYPO_V1_PALETTES, planTypoV1, typoV1CameraAt, typoV1IntroAt, typoV1LandAt, typographyEditV1FontLoads, typographyEditV1Settings } from './typographyEditV1Style';
import { renderTypographyEditV1Frame } from './typographyEditV1Renderer';
import { fakeCtx, lines, SAMPLE, useFakeScratch, type Rec } from './typoEditTestKit';
import type { LyricStyleConfig } from '../types/studio';

const L = lines(SAMPLE);
const measure = (s: string) => s.length * 0.62;

test('v1 defaults: the preset opens on the reference look (paper palette, Roboto Black caps, 1:1)', () => {
  const d = presetDefaults('typography-edit-v1');
  assert.equal(d.aspectRatio, '1:1');
  const s = typographyEditV1Settings(d);
  assert.deepEqual(s, TYPO_V1_DEFAULTS);
  assert.equal(s.palette, 'paper');
  assert.ok(TYPO_V1_PALETTES.length >= 10);
  for (const p of TYPO_V1_PALETTES) for (const c of [p.bg, p.text, p.accent]) assert.match(c, /^#[0-9A-F]{6}$/);
  assert.ok(typographyEditV1FontLoads(d).some((f) => f.includes('TypoEdit Roboto')));
});

test('v1 old / broken saves load: unknown values fall back, numbers are clamped, uploads kept', () => {
  const s = typographyEditV1Settings({ typographyEditV1: { palette: 'nope', wordSize: 9999, camSec: -3, underline: 'sideways', font: 'custom:My Face', rowWords: 2.6 } as never });
  assert.equal(s.palette, 'paper');
  assert.equal(s.wordSize, 220);
  assert.equal(s.camSec, 0.05);
  assert.equal(s.underline, 'first');
  assert.equal(s.font, 'custom:My Face');
  assert.equal(s.rowWords, 3);
  assert.deepEqual(typographyEditV1Settings({} as LyricStyleConfig), TYPO_V1_DEFAULTS);
});

test('v1 plan: every word placed once, one camera key per word, deterministic for the seed', () => {
  const a = planTypoV1(L, TYPO_V1_DEFAULTS, measure, (w) => w.text.toUpperCase());
  const b = planTypoV1(L, TYPO_V1_DEFAULTS, measure, (w) => w.text.toUpperCase());
  assert.equal(a.placed.length, 19);
  assert.equal(a.cam.length, 19);
  assert.deepEqual(a, b);
  assert.equal(a.bars.length, 1, 'underline under the first line only');
  const c = planTypoV1(L, { ...TYPO_V1_DEFAULTS, seed: 99 }, measure, (w) => w.text.toUpperCase());
  assert.notDeepEqual(c.placed.map((p) => [p.x, p.y]), a.placed.map((p) => [p.x, p.y]));
});

test('v1 camera glides continuously (no snapping between words)', () => {
  const plan = planTypoV1(L, TYPO_V1_DEFAULTS, measure, (w) => w.text.toUpperCase());
  let prev = typoV1CameraAt(plan, TYPO_V1_DEFAULTS, 0.5);
  let worst = 0;
  for (let t = 0.5 + 1 / 240; t < 9; t += 1 / 240) {
    const c = typoV1CameraAt(plan, TYPO_V1_DEFAULTS, t);
    // pan relative to the frame, zoom in log space
    const jump = Math.hypot((c.x - prev.x) * c.zoom, (c.y - prev.y) * c.zoom) + Math.abs(Math.log(c.zoom / prev.zoom)) + Math.abs(c.rot - prev.rot);
    worst = Math.max(worst, jump);
    prev = c;
  }
  assert.ok(worst < 0.08, `largest step between 240 fps samples: ${worst}`);
});

test('v1 land and intro timing', () => {
  assert.equal(typoV1LandAt(TYPO_V1_DEFAULTS, -0.1), 0);
  assert.equal(typoV1LandAt(TYPO_V1_DEFAULTS, 1), 1);
  assert.ok(typoV1LandAt(TYPO_V1_DEFAULTS, 0.05) > 0.5);
  assert.equal(typoV1LandAt({ landOn: false, landSec: 0.1 }, 0), 1);
  assert.equal(typoV1IntroAt(TYPO_V1_DEFAULTS, 3, 0.2), -1);
  assert.ok(typoV1IntroAt(TYPO_V1_DEFAULTS, 3, 1.8) > 0.4);
  assert.equal(typoV1IntroAt({ introOn: false, introSec: 2 }, 3, 1.8), -1);
});

test('v1 renders every frame of the sample without throwing, drawing words once they start', () => {
  useFakeScratch();
  const style = presetDefaults('typography-edit-v1');
  for (let t = 0; t < 14; t += 0.37) {
    const rec: Rec = { draws: 0, fills: 0, maxAlpha: 0, texts: [] };
    renderTypographyEditV1Frame({ ctx: fakeCtx(720, 720, rec), width: 720, height: 720, timeSec: t, lyrics: L, style, durationSec: 14 });
    // words are copied from sprites or, at readable sizes, filled as text
    if (t > 1.1 && t < 8) assert.ok(rec.draws + rec.texts.length > 0, `words drawn at ${t}`);
  }
});
