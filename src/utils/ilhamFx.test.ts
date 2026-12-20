import test from 'node:test';
import assert from 'node:assert/strict';
import {
  balanceRows,
  findFxPhrase,
  flowerPose,
  fxRidgesAt,
  fxTokens,
  ilhamFxSettings,
  ILHAM_V1_GLOW_DEFAULTS,
  ILHAM_V2_DEFAULTS,
  isIlhamFxStyle,
  ridgeDisplacement,
  ridgedFbm,
  fxFadeOutAlpha,
  FX_EXIT_SEC,
  FX_FADE_OUT_MAX_SEC,
  V1_TRACK,
  splitV1Rows,
  v1BottomWordLook,
  v1TopWordLook,
  v1Tracking,
  v2Pose,
  v2Homography,
  applyHomography,
  V2_MOTION,
  capitalizeFirst,
  capitalizeRowStarts,
  v2WordLook,
  wrapRows,
} from './ilhamFx.ts';
import { presetDefaults } from './styleSettings.ts';
import {
  FRACTAL_RIDGES_DEFAULTS,
  normalizeFractalRidges,
  ridgeCoords,
  ridgeHighlight,
  ridgesFlow,
  ridgedValue,
  ridgesEvolution,
  ridgesPixel,
} from './fractalRidges.ts';
import { loopFrameIndex, loopTime, movingBackdropKind } from './movingBackdrop.ts';
import type { LyricLine } from '../types/studio';

const line = (text: string, start: number, end: number, words?: Array<[string, number, number]>): LyricLine =>
  ({
    id: text,
    text,
    start,
    end,
    words: words?.map(([t, s, e]) => ({ text: t, start: s, end: e })),
  }) as unknown as LyricLine;

test('v1 rows split like the reference (balanced, bottom row = the colour row)', () => {
  const sp = (s: string) => {
    const w = s.split(' ');
    const k = splitV1Rows(w);
    return [w.slice(0, k).join(' '), w.slice(k).join(' ')].filter(Boolean).join(' | ');
  };
  assert.equal(sp("BUT I'D RATHER"), "BUT I'D | RATHER");
  assert.equal(sp('IGNORE ALL THE SIGNS'), 'IGNORE ALL | THE SIGNS');
  assert.equal(sp('AND I COULD SAY I WANT YOU'), 'AND I COULD | SAY I WANT YOU');
  assert.equal(sp("STILL IT WOULDN'T BE ENOUGH"), "STILL IT WOULDN'T | BE ENOUGH");
  assert.equal(sp("CAUSE YOU'VE GOT A HOLD OF ME"), "CAUSE YOU'VE GOT | A HOLD OF ME");
  assert.equal(sp('THE KIND THAT MAKES YOU WEAK'), 'THE KIND THAT | MAKES YOU WEAK');
  assert.equal(sp('SO WEAK'), 'SO WEAK');
  assert.equal(sp('WORD'), 'WORD');
});

test('v2 wraps like the reference: row count from length, even and bottom-heavy rows', () => {
  // widths in em from Berkshire Swash at 88 % width (measured)
  const em = 100;
  const meas: Record<string, number> = {
    'Oh,': 120, "you're": 230, my: 105, everything: 385, Somebody: 381, could: 190, feel: 136, like: 117, this: 140,
    For: 108, 'you,': 152, "i'll": 85, risk: 125, it: 52, all: 72,
  };
  const space = 23;
  const run = (s: string) => {
    const w = s.split(' ');
    return balanceRows(w.map((x) => meas[x]), space, em).map((r) => r.map((i) => w[i]).join(' ')).join(' | ');
  };
  assert.equal(run("Oh, you're my everything"), "Oh, you're | my everything");
  assert.equal(run('Somebody could feel like this'), 'Somebody | could feel | like this');
  assert.equal(run("For you, i'll risk it all"), "For you, | i'll risk it all");
  assert.equal(run('Somebody'), 'Somebody');
  // never wider than the column when one is given
  const rows = balanceRows([300, 300, 300, 300], 20, 1000, 650);
  assert.ok(rows.length >= 2);
  // greedy helper still available
  assert.deepEqual(wrapRows(['a', 'b', 'c'], (s) => s.length * 10, 35), [[0, 1], [2]]);
});

test('letter spacing: holds, then eases into the expand and settles (not continuous), spreads on exit', () => {
  const at = (a: number) => v1Tracking(a, 60);
  const T = V1_TRACK;
  assert.ok(Math.abs(at(0) + 0.07) < 1e-9);
  // short hold: no expansion at all at the start
  assert.equal(at(T.hold * 0.5), at(0));
  assert.equal(at(T.hold), at(0));
  // monotonic, no jumps, and the expansion eases in (tiny first steps, no pop)
  let prev = at(0);
  for (let a = 0.01; a < 6; a += 0.01) {
    const v = at(a);
    assert.ok(v >= prev - 1e-12, `tracking shrank at ${a}`);
    assert.ok(v - prev < 0.004, `tracking jumped at ${a}`);
    prev = v;
  }
  assert.ok(at(T.hold + 0.05) - at(T.hold) < 0.0005, 'expansion starts at zero speed');
  // settles: no growth once the expand has finished
  const done = T.hold + T.dur;
  assert.ok(Math.abs(at(done) - (T.base + T.amount)) < 1e-9);
  assert.equal(at(done + 0.5), at(done));
  assert.equal(at(8), at(done));
  assert.ok(v1Tracking(1, 60, 0.03) > at(1) + 0.05, 'exit spreads the letters');
  assert.ok(v1Tracking(1, 60, FX_EXIT_SEC * 0.95) - at(1) < 0.001, 'exit spread eases in');
  assert.equal(v1Tracking(1, 60, 1), at(1), 'no spread before the exit window');
  assert.equal(v1Tracking(1, 0), 0, 'expand 0 = no tracking change');
});

test('word looks: top row lands tinted and turns white fast, colour row brightens slower, v2 grey → white', () => {
  assert.equal(v1TopWordLook(-0.1).alpha, 0);
  assert.ok(v1TopWordLook(0).alpha > 0.1 && v1TopWordLook(0).color < 0.05, 'lands faint and tinted');
  assert.ok(v1TopWordLook(0.05).alpha > 0.85, 'fully in within a couple of frames');
  assert.ok(v1TopWordLook(0.16).color > 0.85 && v1TopWordLook(0.45).color > 0.99);
  assert.ok(v1BottomWordLook(0.16).color < 0.6, 'colour row still brightening');
  assert.ok(v1BottomWordLook(0.93).color > 0.99);
  assert.ok(v2WordLook(0).alpha >= 0.5 && v2WordLook(0.3).color > 0.99);
});

test('phrases: last started line is shown, exits quickly before the next, holds briefly after the end', () => {
  const lines = [
    line("But I'd rather", 0.3, 1.75, [['But', 0.3, 0.5], ["I'd", 0.5, 0.9], ['rather', 0.9, 1.75]]),
    line('Ignore all the signs', 2.03, 4.0),
  ];
  assert.equal(findFxPhrase(lines, 0.1).visible, false);
  const p = findFxPhrase(lines, 1.0);
  assert.equal(p.lineIndex, 0);
  assert.equal(p.exitT, 0);
  assert.ok(findFxPhrase(lines, 1.98).exitT > 0, 'exiting just before the next phrase');
  assert.equal(findFxPhrase(lines, 2.1).lineIndex, 1);
  assert.equal(findFxPhrase(lines, 4.0 + 0.7).visible, false, 'gone after the hold');
  // tokens fall back to evenly spread words
  const toks = fxTokens(line('a b c d', 0, 2));
  assert.equal(toks.length, 4);
  assert.ok(Math.abs(toks[2].start - 1) < 1e-9);
});

test('flower pose (v2) sits right of centre, fades in, mirrors left', () => {
  const s = ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: {} });
  const f = flowerPose(0, 5, s, 16 / 9, 1);
  assert.ok(Math.abs(f.cx - 0.705) < 0.01 && Math.abs(f.cy - 0.5) < 0.02);
  assert.ok(f.size > 0.5 && f.size < 0.75, `main flower ~0.56–0.66 H, got ${f.size}`);
  assert.equal(flowerPose(0, 0, s, 16 / 9, 0).alpha, 0, 'flower fades in at the start');
  const left = flowerPose(0, 5, { ...s, flowerSide: 'left' }, 16 / 9, 1);
  assert.ok(left.cx < 0.5);
});

test('fractal ridges: seeded per phrase, fade in and out, sharp crests and a displacement that pulls into the seam', () => {
  const seen = new Set<number>();
  for (let t = 0; t < 4; t += 0.05) for (const r of fxRidgesAt(3, 0, t, 55)) {
    seen.add(r.seed);
    assert.ok(r.strength >= 0 && r.strength <= 1);
    assert.ok(r.u >= 0.12 && r.u <= 0.88);
  }
  assert.ok(seen.size >= 1);
  assert.deepEqual(fxRidgesAt(3, 0, 1.3, 55), fxRidgesAt(3, 0, 1.3, 55));
  assert.deepEqual(fxRidgesAt(3, 0, 1.3, 0), []);
  for (let x = -3; x < 3; x += 0.37) {
    const v = ridgedFbm(x, 5);
    assert.ok(v >= 0 && v <= 1);
  }
  const r = { seed: 9, u: 0.5, strength: 1, age: 0.4 };
  // left of the seam pulls from the right (positive sample offset) and vice versa: antisymmetric
  const a = ridgeDisplacement(r, 0.3, -5, 10);
  const b = ridgeDisplacement(r, 0.3, 5, 10);
  assert.ok(a > 0 && b < 0 && Math.abs(a + b) < 1e-9);
  assert.ok(Math.abs(ridgeDisplacement(r, 0.3, 80, 10)) < 0.01, 'no effect far from the seam');
});

test('settings: defaults per style, clamping, presets select both styles', () => {
  assert.equal(isIlhamFxStyle('ilham-v1-glow'), true);
  assert.equal(isIlhamFxStyle('ilham-v1'), false);
  assert.deepEqual(ilhamFxSettings({ animationStyle: 'ilham-v1-glow' }), ILHAM_V1_GLOW_DEFAULTS);
  assert.deepEqual(ilhamFxSettings({ animationStyle: 'ilham-v2' }), ILHAM_V2_DEFAULTS);
  const c = ilhamFxSettings({
    animationStyle: 'ilham-v2',
    ilhamFx: { glow: 500, speed: 1, flowerCount: 9, flower: 'rose' as never, accentColor: 'nope', textColor: '#abcdef' },
  });
  assert.equal(c.glow, 100);
  assert.equal(c.speed, 50);
  assert.equal(c.flowerCount, 5);
  assert.equal(c.flower, 'lily');
  assert.equal(c.accentColor, ILHAM_V2_DEFAULTS.accentColor);
  assert.equal(c.textColor, '#ABCDEF');
  const v1 = presetDefaults('ilham-v1-glow');
  assert.equal(v1.animationStyle, 'ilham-v1-glow');
  assert.equal(v1.fontFamily, 'Playfair Display');
  assert.equal(v1.aspectRatio, '16:9');
  const v2 = presetDefaults('ilham-v2');
  assert.equal(v2.fontFamily, 'Mickten', 'Mickten is the v2 default (Berkshire Swash is the fallback stack)');
  assert.equal(v2.ilhamFx?.flower, 'lily');
});

test('v2 motion: continuous, bounded, deterministic, two measured beats', () => {
  assert.deepEqual([...V2_MOTION.periods], [0.7411, 1.1323]);
  const dt = 1 / 60;
  const keys = ['tx', 'ty', 'sx', 'sy', 'rz', 'k', 'gx', 'gy'] as const;
  // Lipschitz bound per parameter from its own coefficients: |dv/dt| <= Σ |c| · 2πh / period
  const maxStep = Object.fromEntries(
    keys.map((k) => {
      const c = V2_MOTION[k];
      let b = 0;
      for (let i = 0; i < 8; i++) b += (Math.abs(c[i]) * 2 * Math.PI * (Math.floor((i % 4) / 2) + 1)) / V2_MOTION.periods[i < 4 ? 0 : 1];
      return [k, b * dt + 1e-12];
    })
  ) as Record<(typeof keys)[number], number>;
  let prev = v2Pose(0);
  for (let t = dt; t < 20; t += dt) {
    const p = v2Pose(t);
    for (const k of keys) {
      assert.ok(Number.isFinite(p[k]));
      assert.ok(Math.abs(p[k] - prev[k]) <= maxStep[k], `${k} jumped at ${t.toFixed(3)}`);
    }
    assert.ok(Math.abs(p.ty) < 0.04 && Math.abs(p.tx) < 0.03, 'bob/sway stay small (frame heights)');
    assert.ok(Math.abs(p.sx - 1) < 0.1 && Math.abs(p.sy - 1) < 0.1);
    prev = p;
  }
  assert.deepEqual(v2Pose(7.77), v2Pose(7.77));
  assert.deepEqual(v2Pose(NaN), v2Pose(0));
  // the vertical bob repeats on the 0.741 s beat (its B-beat part is the only difference)
  const tyA = (t: number) => {
    const c = V2_MOTION.ty;
    const w = (2 * Math.PI * t) / V2_MOTION.periods[0];
    return c[0] * Math.sin(w) + c[1] * Math.cos(w) + c[2] * Math.sin(2 * w) + c[3] * Math.cos(2 * w);
  };
  assert.ok(Math.abs(tyA(1.3) - tyA(1.3 + V2_MOTION.periods[0])) < 1e-12);
  // the homography keeps the block centre near the centre and maps smoothly
  const h = v2Homography(v2Pose(2.5));
  const [cx, cy] = applyHomography(h, 0, 0);
  assert.ok(Math.abs(cx) < 0.03 && Math.abs(cy) < 0.04);
  const ident = v2Homography({ tx: 0, ty: 0, sx: 1, sy: 1, rz: 0, k: 0, gx: 0, gy: 0 });
  assert.deepEqual(applyHomography(ident, 0.3, -0.2), [0.3, -0.2]);
});

test('per-row capitalisation: only the first letter of each displayed row', () => {
  assert.equal(capitalizeFirst("i'll"), "I'll");
  assert.equal(capitalizeFirst('"oh,'), '"Oh,');
  assert.equal(capitalizeFirst('123'), '123');
  assert.equal(capitalizeFirst('éclat'), 'Éclat');
  const w = ['for', 'you,', "i'll", 'risk', 'it', 'all'];
  assert.deepEqual(capitalizeRowStarts(w, [[0, 1], [2, 3, 4, 5]]), ['For', 'you,', "I'll", 'risk', 'it', 'all']);
  assert.deepEqual(w, ['for', 'you,', "i'll", 'risk', 'it', 'all'], 'input untouched');
  assert.deepEqual(capitalizeRowStarts(['somebody'], [[0]]), ['Somebody']);
  assert.deepEqual(capitalizeRowStarts(['a', 'b'], [[], [1]]), ['a', 'B']);
});

test('fractal ridges: deterministic, octaves add detail, masked by the text alpha', () => {
  // the classic field (large features), so octaves are clearly resolved at this sample spacing
  const s = { ...FRACTAL_RIDGES_DEFAULTS, scale: 0.7, intensity: 0.55 };
  const sample = (oct: number, z = 0.37) => {
    const vals: number[] = [];
    for (let j = 0; j < 12; j++) for (let i = 0; i < 24; i++) {
      const [nx, ny] = ridgeCoords(100 + i * 7, 300 + j * 5, 720, s);
      vals.push(ridgedValue(nx, ny, z, oct, 2 / s.intensity));
    }
    return vals;
  };
  const a = sample(6);
  assert.deepEqual(a, sample(6), 'same inputs, same pixels');
  for (const v of a) assert.ok(v >= 0 && v <= 1);
  assert.notDeepEqual(a, sample(6, 2.1), 'evolution changes the field');
  // more octaves = more high-frequency detail (larger neighbour differences)
  const rough = (v: number[]) => v.reduce((acc, x, i) => (i % 24 ? acc + Math.abs(x - v[i - 1]) : acc), 0);
  assert.ok(rough(sample(6)) > rough(sample(1)), 'octaves add detail');
  assert.notDeepEqual(sample(1), sample(2));
  // octave count clamps to 1..9
  assert.deepEqual(sample(0), sample(1));
  assert.deepEqual(sample(40), sample(9));
  // evolution advances with media time and seed
  assert.ok(ridgesEvolution({ ...s, evolutionSpeed: 1.4 }, 2) - ridgesEvolution({ ...s, evolutionSpeed: 1.4 }, 1) - 1.4 < 1e-9);
  assert.notEqual(ridgesEvolution({ ...s, seed: 1 }, 0), ridgesEvolution(s, 0));
  // alpha mask: outside the glyph nothing shows, inside it is the colour mix
  assert.equal(ridgesPixel(0.8, 0, [0, 0, 0], [1, 1, 1])[3], 0);
  assert.deepEqual(ridgesPixel(1, 1, [0, 0, 0], [1, 1, 1]), [255, 255, 255, 255]);
  assert.deepEqual(ridgesPixel(0, 0.5, [0, 0, 0], [1, 1, 1]), [0, 0, 0, 128]);
  // settings clamp
  const n = normalizeFractalRidges({ octaves: 12.6, scale: -1, intensity: 9, blend: 'bogus', color1: '#abcdef' });
  assert.equal(n.octaves, 9);
  assert.equal(n.scale, 0.01);
  assert.equal(n.intensity, 1.5);
  assert.equal(n.blend, s.blend);
  assert.equal(n.color1, '#ABCDEF');
});

test('moving backdrop: timeline time loops onto the clip and picks the right GIF frame', () => {
  assert.equal(loopTime(0, 4), 0);
  assert.ok(Math.abs(loopTime(9.5, 4) - 1.5) < 1e-9);
  assert.ok(Math.abs(loopTime(-0.5, 4) - 3.5) < 1e-9);
  assert.equal(loopTime(3, 0), 0);
  assert.equal(loopTime(NaN, 4), 0);
  const starts = [0, 0.1, 0.25, 0.5];
  const total = 0.8;
  assert.equal(loopFrameIndex(starts, total, 0), 0);
  assert.equal(loopFrameIndex(starts, total, 0.099), 0);
  assert.equal(loopFrameIndex(starts, total, 0.1), 1);
  assert.equal(loopFrameIndex(starts, total, 0.3), 2);
  assert.equal(loopFrameIndex(starts, total, 0.79), 3);
  assert.equal(loopFrameIndex(starts, total, 0.8), 0, 'wraps');
  assert.equal(loopFrameIndex(starts, total, 1.9), 2);
  assert.equal(loopFrameIndex([], 1, 3), 0);
  assert.equal(movingBackdropKind({ type: 'video/mp4' }), 'video');
  assert.equal(movingBackdropKind({ type: 'image/gif' }), 'gif');
  assert.equal(movingBackdropKind({ type: 'image/png', name: 'x.png' }), null);
});

test('text fade-out: 0–0.8 s control, smooth fade into the moment the phrase is gone', () => {
  assert.equal(ILHAM_V1_GLOW_DEFAULTS.fadeOut, 0.3);
  assert.equal(ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: { fadeOut: 5 } }).fadeOut, FX_FADE_OUT_MAX_SEC);
  assert.equal(ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: { fadeOut: -1 } }).fadeOut, 0);
  assert.equal(ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: { fadeOut: 0.45 } }).fadeOut, 0.45);
  assert.equal(ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: {} }).fadeOut, 0.3, 'old saves get the default');
  // full before the fade window, 0 when gone, smooth and monotonic in between
  assert.equal(fxFadeOutAlpha(0.31, 0.3), 1);
  assert.equal(fxFadeOutAlpha(0, 0.3), 0);
  let prev = 0;
  for (let tl = 0; tl <= 0.3; tl += 0.005) {
    const a = fxFadeOutAlpha(tl, 0.3);
    assert.ok(a >= prev - 1e-12 && a - prev < 0.04, `fade stepped at ${tl}`);
    prev = a;
  }
  // 0 = clean cut
  assert.equal(fxFadeOutAlpha(0.01, 0), 1);
  assert.equal(fxFadeOutAlpha(0, 0), 0);
  // the longest fade is capped to half of a short phrase
  assert.equal(fxFadeOutAlpha(0.3, 0.8, 0.6), 1);
  assert.ok(fxFadeOutAlpha(0.2, 0.8, 0.6) < 1);
});

test('fractal ridges flow: visible white crests that glide smoothly (no pulsing), old saves upgraded', () => {
  const s = FRACTAL_RIDGES_DEFAULTS;
  assert.equal(s.color2, '#FFFFFF');
  assert.ok(s.opacity >= 95 && s.flowSpeed > 0 && Math.abs(s.evolutionSpeed) < 0.5);
  // the flow drifts steadily with time
  const [fx1, fy1] = ridgesFlow(s, 1);
  const [fx2, fy2] = ridgesFlow(s, 2);
  assert.ok(Math.hypot(fx2 - fx1, fy2 - fy1) - s.flowSpeed < 1e-9);
  // highlight shaping: valleys clear, crests bright, smooth in between
  assert.equal(ridgeHighlight(0.2, 70), 0);
  assert.equal(ridgeHighlight(0.99, 70), 1);
  for (let v = 0; v < 1; v += 0.01) assert.ok(ridgeHighlight(v + 0.01, 70) - ridgeHighlight(v, 70) < 0.12);
  // sample a colour-row sized band (1080p, ~70 px tall) over time
  const frameH = 1080;
  const field = (t: number) => {
    const vals: number[] = [];
    for (let j = 0; j < 10; j++) for (let i = 0; i < 60; i++) {
      const [nx, ny] = ridgeCoords(400 + i * 18, 520 + j * 7, frameH, s, t);
      vals.push(ridgeHighlight(ridgedValue(nx, ny, ridgesEvolution(s, t), s.octaves, 2 / s.intensity), s.highlight));
    }
    return vals;
  };
  const f0 = field(1);
  const bright = f0.filter((v) => v > 0.6).length / f0.length;
  const dark = f0.filter((v) => v < 0.05).length / f0.length;
  assert.ok(bright > 0.04, `visible bright crests inside the row (${bright})`);
  assert.ok(dark > 0.2, `clean valleys between crests (${dark})`);
  // it moves inside the text: the pattern changes over a second
  const f1 = field(2);
  const moved = f0.reduce((a, v, i) => a + Math.abs(v - f1[i]), 0) / f0.length;
  assert.ok(moved > 0.05, `ridges move (${moved})`);
  // ...smoothly: frame to frame at 30 fps the per-pixel change is small, and the row's mean
  // brightness never pulses (the old flashing came from the whole row brightening at once)
  let prev = field(0);
  const means: number[] = [];
  for (let k = 1; k <= 60; k++) {
    const cur = field(k / 30);
    const step = cur.reduce((a, v, i) => a + Math.abs(v - prev[i]), 0) / cur.length;
    assert.ok(step < 0.08, `frame ${k} jumped (${step})`);
    means.push(cur.reduce((a, b) => a + b, 0) / cur.length);
    prev = cur;
  }
  for (let k = 1; k < means.length; k++) assert.ok(Math.abs(means[k] - means[k - 1]) < 0.03, `mean brightness popped at frame ${k}`);
  // saved before flow existed: untouched old defaults take the new look, user changes are kept
  const old = normalizeFractalRidges({ enabled: true, opacity: 85, scale: 0.7, intensity: 0.55, evolutionSpeed: 1.4, octaves: 6, seed: 2 });
  assert.equal(old.scale, s.scale);
  assert.equal(old.opacity, s.opacity);
  assert.equal(old.evolutionSpeed, s.evolutionSpeed);
  assert.equal(old.seed, 2);
  const tweaked = normalizeFractalRidges({ scale: 1.3, intensity: 0.55 });
  assert.equal(tweaked.scale, 1.3);
  const v2Off = ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { fractal: { opacity: 50 } as never } });
  assert.equal(v2Off.fractal.enabled, false, 'style defaults are the base');
});
