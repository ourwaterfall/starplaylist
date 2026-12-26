import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  RAIN_FX_EFFECTS,
  rainFxExit,
  rainFxLayout,
  rainFxPose,
  rainFxRings,
  rainFxSec,
  rainFxSplit,
  rainGlassAmp,
  rainGlassShift,
  rainMistFog,
  rainMistSharp,
  rainPuddleFade,
  rainRiseFill,
  rainRiseLevel,
  rainSquashEnv,
} from './rainFx';
import { RAIN_EFFECTS, RAIN_EFFECT_LABELS, RAIN_LYRICS_V1_DEFAULTS, planRain, rainLyricsV1Settings, rainResetToReference, type RainLyricsV1Settings } from './rainLyricsV1Style';
import { presetDefaults } from './styleSettings';

const L = (ws: Array<[string, number]>, end: number): LyricLine => {
  const words = ws.map(([text, start], i) => ({ text, start, end: ws[i + 1]?.[1] ?? end }));
  return { id: `l${ws[0][1]}`, text: words.map((w) => w.text).join(' '), start: words[0].start, end, words } as unknown as LyricLine;
};
const REF: LyricLine[] = [
  L([["that's", 0], ['the', 0.333], ['best', 0.6], ['part', 1.033]], 1.8),
  L([['baby,', 1.8], ['the', 2.033], ['trust', 2.3]], 2.967),
  L([['TRUST', 2.967], ['ME', 3.5]], 3.9),
  L([['I', 3.9], ['got', 4.167], ["nothin'", 4.433], ['for', 4.9], ['you', 5.167]], 5.433),
  L([['OTHER', 5.433], ['THAN', 5.8], ['LOVE', 6.067]], 6.6),
  L([['I', 6.933], ['can', 7.167], ['see', 7.333], ['it', 7.533]], 7.83),
];
const S = (p: Partial<RainLyricsV1Settings> = {}): RainLyricsV1Settings => ({ ...RAIN_LYRICS_V1_DEFAULTS, ...p });

test('rain animations: invisible before the word lands, exactly at rest when done', () => {
  for (const e of RAIN_FX_EFFECTS) {
    for (const sec of [0.15, 0.6, 1.5]) {
      const before = rainFxPose(e, -0.01, sec);
      // water rise shows the waiting word dimmed (its fill is 0 before it is sung); the others hide it
      if (e === 'rise') assert.equal(rainRiseFill(0.99, 1, 2), 0, e);
      else assert.equal(before.alpha, 0, `${e} visible before it lands`);
      const d = rainFxSec(e, sec);
      for (const dt of [d, d + 0.001, d * 3, 60]) {
        const p = rainFxPose(e, dt, sec);
        assert.deepEqual({ ...p }, { alpha: 1, dx: 0, dy: 0, sx: 1, sy: 1 }, `${e} not at rest at dt=${dt}`);
        assert.deepEqual(rainFxRings(e, dt + d * 2, sec), [], `${e} rings left behind`);
      }
      assert.ok(rainFxPose(e, 0, sec).alpha <= 0.02 || e === 'rise', `${e} pops in at full opacity`);
    }
  }
});

test('rain animations: deterministic by time and continuous (no jumps between 60 fps frames)', () => {
  for (const e of RAIN_FX_EFFECTS) {
    const sec = 0.6;
    const d = rainFxSec(e, sec);
    let prev = rainFxPose(e, 0, sec);
    for (let f = 1; f <= Math.ceil((d + 0.1) * 240); f++) {
      const dt = f / 240;
      const p = rainFxPose(e, dt, sec);
      assert.deepEqual(p, rainFxPose(e, dt, sec));
      assert.ok(Math.abs(p.alpha - prev.alpha) < 0.06, `${e} alpha jumps at ${dt}`);
      assert.ok(Math.abs(p.sx - prev.sx) < 0.01 && Math.abs(p.sy - prev.sy) < 0.01, `${e} scale jumps at ${dt}`);
      // the drop accelerates up to the landing: at most its whole height per 1/240 s near the end
      assert.ok(Math.abs(p.dy - prev.dy) < 0.05, `${e} position jumps at ${dt}`);
      prev = p;
    }
  }
});

test('Raindrops: falls from above, accelerating, never below its place; squash eases back', () => {
  const sec = 0.6;
  const d = rainFxSec('drop', sec);
  const ys = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3].map((u) => rainFxPose('drop', u * d, sec).dy);
  for (let i = 1; i < ys.length; i++) assert.ok(ys[i] > ys[i - 1], 'drop does not fall');
  // accelerating: each step longer than the one before
  for (let i = 2; i < ys.length; i++) assert.ok(ys[i] - ys[i - 1] > ys[i - 1] - ys[i - 2] - 1e-9, 'drop does not accelerate');
  for (let f = 0; f <= 200; f++) assert.ok(rainFxPose('drop', (f / 200) * d, sec).dy <= 1e-12, 'drop goes below its place');
  assert.equal(rainSquashEnv(0), 0);
  assert.equal(rainSquashEnv(1), 0);
  assert.ok(Math.abs(Math.max(...Array.from({ length: 101 }, (_, i) => rainSquashEnv(i / 100))) - 1) < 0.01);
});

test('Mist: fog gathers then clears completely as the sharp word comes in', () => {
  assert.equal(rainMistFog(0), 0);
  assert.equal(rainMistFog(1), 0);
  assert.ok(rainMistFog(0.3) > 0.8);
  assert.equal(rainMistSharp(0), 0);
  assert.equal(rainMistSharp(1), 1);
  for (let i = 1; i <= 100; i++) assert.ok(rainMistSharp(i / 100) >= rainMistSharp((i - 1) / 100));
});

test('Rain on glass: the wave settles flat; Puddle reflection fades with depth', () => {
  assert.ok(rainGlassAmp(0) > 0);
  assert.equal(rainGlassAmp(1), 0);
  assert.equal(rainGlassAmp(-0.1), 0);
  assert.equal(rainGlassShift(0.4, 3.2, 0, 1), 0);
  for (let i = 1; i <= 50; i++) assert.ok(rainGlassAmp(i / 50) <= rainGlassAmp((i - 1) / 50));
  assert.equal(rainPuddleFade(0), 1);
  assert.equal(rainPuddleFade(1.1), 0);
  assert.ok(rainPuddleFade(0.5) < rainPuddleFade(0.2));
});

test('Water rise: empty before the word, full (flat, above the caps) when it is done', () => {
  assert.equal(rainRiseFill(1, 1, 1.5), 0);
  assert.equal(rainRiseFill(3, 1, 1.5), 1);
  assert.ok(rainRiseFill(1.2, 1, 1.5) > 0 && rainRiseFill(1.2, 1, 1.5) < 1);
  // a full word: the surface is flat and above the cap line at every x and time
  for (const x of [0, 0.3, 0.77, 2]) for (const t of [0, 1.3, 9]) assert.ok(rainRiseLevel(1, x, t, 0.2) >= 1 - 1e-9);
  // empty: below the baseline (nothing filled)
  for (const x of [0, 0.5, 1]) assert.ok(rainRiseLevel(0, x, 2, 0.2) <= -0.2 + 1e-9);
});

test('line exit: fades over 0.28 s into a gap, cuts into the next line', () => {
  assert.equal(rainFxExit(5, 6, false), 1);
  assert.equal(rainFxExit(6, 6, false), 0);
  assert.equal(rainFxExit(5.999, 6, true), 1);
});

test('layout: fewest rows that fit, centred, inside the frame, words never overlap', () => {
  assert.deepEqual(rainFxSplit([1, 1, 1, 1], 0, 2), [0, 2]);
  assert.deepEqual(rainFxSplit([3, 1, 1, 1], 0, 2), [0, 1]);
  const adv = [0.42 * 7, 0.42 * 7, 0.42 * 3, 0.42 * 4];
  for (const [W, H] of [
    [360, 640],
    [1280, 720],
    [1080, 1080],
  ]) {
    const l = rainFxLayout(adv, 0.22, 0.72, W, H, 12, 50);
    assert.ok(l.box.x0 >= 0.06 * W - 1 && l.box.x1 <= 0.94 * W + 1, `${W}x${H} outside`);
    assert.ok(Math.abs((l.box.x0 + l.box.x1) / 2 - W / 2) < W * 0.12);
    for (let i = 1; i < l.words.length; i++) {
      const a = l.words[i - 1];
      const b = l.words[i];
      if (a.row === b.row) assert.ok(b.x - b.w / 2 >= a.x + a.w / 2 - 1e-6, 'words overlap');
      else assert.ok(b.y > a.y, 'rows out of order');
    }
  }
  assert.equal(rainFxLayout(adv, 0.22, 0.72, 1280, 720, 12, 50).rows, 1);
  assert.ok(rainFxLayout(adv, 0.22, 0.72, 360, 640, 12, 50).rows >= 2);
});

test('settings v4: new projects get the rain animations; older saves keep their exact mix', () => {
  for (const e of RAIN_FX_EFFECTS) assert.ok(RAIN_EFFECTS.includes(e) && RAIN_EFFECT_LABELS[e]);
  const fresh = rainLyricsV1Settings(presetDefaults('rain-lyrics-v1'));
  assert.ok(fresh.wDrop > 0 && fresh.wMist > 0 && fresh.wRipple > 0 && fresh.wPuddle > 0 && fresh.wRise > 0 && fresh.wGlass > 0);
  for (const v of [1, 2, 3]) {
    const old = rainLyricsV1Settings({ rainLyricsV1: { v, seed: 7 } as never });
    assert.equal(old.wDrop + old.wMist + old.wRipple + old.wPuddle + old.wRise + old.wGlass, 0, `v${v}`);
    // the old plan is unchanged: same effect on every line as the four-effect planner
    const plan = planRain(REF, old).segs.map((x) => x.effect);
    for (const e of plan) assert.ok(['random', 'big', 'circle', 'bars'].includes(e), e);
    assert.equal(old.v, 4);
    // and once saved again (v 4, weights 0) it stays that way
    assert.equal(rainLyricsV1Settings({ rainLyricsV1: old as never }).wMist, 0);
  }
  // a user who set one on an old save keeps it
  assert.equal(rainLyricsV1Settings({ rainLyricsV1: { v: 3, wMist: 40 } as never }).wMist, 40);
  // "Reset to reference" leaves the rain animation switches as they were
  assert.equal(rainResetToReference(S({ wGlass: 0, wDrop: 77 })).wGlass, 0);
  assert.equal(rainResetToReference(S({ wGlass: 0, wDrop: 77 })).wDrop, 77);
});

test('plan: every rain animation can be forced, shows whole words, and the mix picks them', () => {
  for (const e of RAIN_FX_EFFECTS) {
    const segs = planRain(REF, S({ only: e })).segs;
    for (const sg of segs) {
      assert.equal(sg.effect, e);
      for (const w of sg.words) assert.deepEqual(w.parts, [w.text]);
    }
  }
  const seen = new Set<string>();
  for (let seed = 0; seed < 60; seed++) for (const sg of planRain(REF, S({ seed })).segs) seen.add(sg.effect);
  for (const e of RAIN_FX_EFFECTS) assert.ok(seen.has(e), `${e} never picked by the mix`);
});
