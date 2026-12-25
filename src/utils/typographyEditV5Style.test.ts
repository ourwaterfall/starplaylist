import test from 'node:test';
import assert from 'node:assert/strict';
import { presetDefaults } from './styleSettings';
import { TYPO_V5_DEFAULTS, TYPO_V5_PALETTES, typoV5SceneOf, typoV5SceneStarts, typographyEditV5FontLoads, typographyEditV5Settings } from './typographyEditV5Style';
import { renderTypographyEditV5Frame } from './typographyEditV5Renderer';
import { groupLyricLines } from './typoEditSerif';
import { fakeCtx, lines, SAMPLE, useFakeScratch, type Rec } from './typoEditTestKit';

const L = lines(SAMPLE);

test('v5 defaults: grey & cyan, Old Standard caps, the reference credit, 16:9', () => {
  const d = presetDefaults('typography-edit-v5');
  assert.equal(d.aspectRatio, '16:9');
  const s = typographyEditV5Settings(d);
  assert.deepEqual(s, TYPO_V5_DEFAULTS);
  assert.equal(s.textCase, 'upper');
  assert.equal(s.wmText, 'LEGENDAVFX');
  assert.ok(TYPO_V5_PALETTES.length >= 10);
  assert.ok(typographyEditV5FontLoads(d).length >= 1);
});

test('v5 old / broken saves load', () => {
  const s = typographyEditV5Settings({ typographyEditV5: { sceneLines: 0, echoCount: 3.7, scenesOn: 'yes' } as never });
  assert.equal(s.sceneLines, 1);
  assert.equal(s.echoCount, 4);
  assert.equal(s.scenesOn, true);
});

test('v5 scenes cycle grey -> cyan -> hearts', () => {
  const s2 = { ...TYPO_V5_DEFAULTS, sceneLines: 2 };
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((i) => typoV5SceneOf(s2, i)), ['grey', 'grey', 'cyan', 'cyan', 'hearts', 'hearts', 'grey']);
  assert.equal(typoV5SceneStarts(s2, 2), true);
  assert.equal(typoV5SceneStarts(s2, 3), false);
  assert.equal(typoV5SceneOf({ scenesOn: false, sceneLines: 2 }, 3), 'grey');
});

test('v5 renders the sample without throwing', () => {
  useFakeScratch();
  const style = presetDefaults('typography-edit-v5');
  let drew = 0;
  for (let t = 0; t < 14; t += 0.29) {
    const rec: Rec = { draws: 0, fills: 0, maxAlpha: 0, texts: [] };
    renderTypographyEditV5Frame({ ctx: fakeCtx(1024, 576, rec), width: 1024, height: 576, timeSec: t, lyrics: L, style, durationSec: 14 });
    drew += rec.draws;
  }
  assert.ok(drew > 100);
});

test('v5 groups words like the reference: a short word joins the next, two at a time', () => {
  const g = groupLyricLines(lines([[['inside', 0], ['this', 0.5], ['place', 0.8], ['is', 1.2], ['warm', 1.5], 2.3], [['coming', 3], ['down', 3.6], 4.2]]), 2);
  assert.deepEqual(g.map((l) => l.text), ['inside', 'this place', 'is warm', 'coming', 'down']);
  for (let i = 0; i + 1 < g.length; i++) assert.ok(g[i].end <= g[i + 1].start + 1e-9);
  const whole = lines(SAMPLE);
  assert.equal(groupLyricLines(whole, 0), whole);
});
