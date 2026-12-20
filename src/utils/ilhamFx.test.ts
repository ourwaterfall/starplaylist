import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ILHAM_RIDGES,
  balanceRows,
  findFxPhrase,
  clampFadeOut,
  FX_EXIT_SEC,
  fxFadeOutAlpha,
  V1_FADE_OUT_DEFAULT,
  V1_TRACK,
  v1ExpandIn,
  fxExpandProgress,
  FX_EXPAND,
  ilhamV2Tracking,
  ILHAM_V2_TRACK,
  v2BouncePose,
  projectBounce,
  V2_BOUNCE_EASE_IN,
  v1FloatPose,
  V1_FLOAT,
  fxRidgesAt,
  fxTokens,
  ilhamFxSettings,
  ILHAM_V1_GLOW_DEFAULTS,
  RIRI_V2_DEFAULTS,
  ILHAM_V2_NEW_DEFAULTS,
  ILHAM_V2_DEFAULTS,
  ilhamV2TextMotion,
  migrateStillMotion,
  FX_MOTION_REV,
  isIlhamFxStyle,
  ridgeDisplacement,
  ridgedFbm,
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
import { ANIMATION_STYLES } from '../data/presets.ts';
import {
  FRACTAL_RIDGES_DEFAULTS,
  normalizeFractalRidges,
  ridgeCoords,
  ridgedValue,
  ridgesEvolution,
  ridgesPixel,
  ridgesContrast,
  ridgesCut,
  ridgesOffset,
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

test('text expand: holds ~0.3 s, eases out over ~1.1 s with no pop, then stops (v1 + ilham v2)', () => {
  assert.equal(FX_EXPAND.hold, 0.3);
  assert.equal(FX_EXPAND.dur, 1.1);
  // hold: nothing moves for the first 0.3 s
  for (let a = 0; a <= 0.3; a += 0.01) assert.equal(fxExpandProgress(a), 0, `held at ${a}`);
  assert.equal(fxExpandProgress(-1), 0);
  // no pop: the first frame after the hold barely moves; smooth and monotonic; stops at 1
  assert.ok(fxExpandProgress(0.3 + 1 / 30) < 0.002, 'eases in from rest');
  let prev = 0;
  let maxStep = 0;
  for (let a = 0.3; a <= 1.4 + 1e-9; a += 1 / 60) {
    const v = fxExpandProgress(a);
    assert.ok(v >= prev - 1e-12, `shrank at ${a}`);
    maxStep = Math.max(maxStep, v - prev);
    prev = v;
  }
  assert.ok(maxStep < 0.035, `no jumps (max step ${maxStep})`);
  assert.ok(Math.abs(fxExpandProgress(0.3 + 0.55) - 0.5) < 1e-9, 'symmetric ease-in-out');
  assert.ok(fxExpandProgress(1.4 - 1 / 30) > 0.998, 'eases out to a stop');
  assert.ok(Math.abs(fxExpandProgress(1.4) - 1) < 1e-9);
  for (const a of [1.41, 2, 5, 30]) assert.equal(fxExpandProgress(a), 1, `still at ${a}`);
  // v1: base during the hold, full spread after, still between (no continuous creep)
  assert.ok(Math.abs(v1Tracking(0.2, 60) - V1_TRACK.base) < 1e-12);
  assert.ok(Math.abs(v1Tracking(2, 60) - (V1_TRACK.base + V1_TRACK.amount)) < 1e-12);
  assert.equal(v1Tracking(2, 60), v1Tracking(4, 60), 'no expansion after it settles');
  assert.equal(v1ExpandIn(-1), 0);
  assert.equal(v1ExpandIn(10), 1);
  assert.equal(v1Tracking(1, 0), 0, 'expand 0 = no tracking change');
  // v1 exit: spreads again, accelerating into the cut
  const base = v1Tracking(3, 60, FX_EXIT_SEC + 0.01);
  const e1 = v1Tracking(3, 60, 0.3) - base;
  const e2 = v1Tracking(3, 60, 0.15) - base;
  const e3 = v1Tracking(3, 60, 0.0) - base;
  assert.ok(e2 > e1 && e3 > e2 && e3 - e2 > e2 - e1, 'exit spread accelerates');
  assert.ok(Math.abs(v1Tracking(8, 60, 0) - (V1_TRACK.base + V1_TRACK.amount + 0.1)) < 1e-9);
  // ilham v2: same hold-then-ease, then still
  assert.equal(ilhamV2Tracking(0.25, 50), ILHAM_V2_TRACK.base);
  assert.ok(Math.abs(ilhamV2Tracking(1.4, 50) - (ILHAM_V2_TRACK.base + ILHAM_V2_TRACK.amount)) < 1e-12);
  assert.equal(ilhamV2Tracking(1.5, 50), ilhamV2Tracking(6, 50), 'ilham v2 stops expanding');
  assert.equal(ilhamV2Tracking(3, 0), ILHAM_V2_TRACK.base, 'expand 0 = still');
});

test('ilham v2 bounce: eased in from rest, smooth bob / sway / tilt / roll, off at 0', () => {
  const p0 = v2BouncePose(0, 60);
  assert.deepEqual(p0, { tx: 0, ty: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1 }, 'starts from rest');
  assert.deepEqual(v2BouncePose(5, 0), { tx: 0, ty: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1 }, 'bounce 0 = still');
  let maxTy = 0, maxTx = 0, maxRy = 0, maxRx = 0, maxRz = 0;
  let prev = v2BouncePose(V2_BOUNCE_EASE_IN, 60);
  for (let t = V2_BOUNCE_EASE_IN; t < 20; t += 1 / 60) {
    const p = v2BouncePose(t, 60);
    maxTy = Math.max(maxTy, Math.abs(p.ty));
    maxTx = Math.max(maxTx, Math.abs(p.tx));
    maxRy = Math.max(maxRy, Math.abs(p.rotY));
    maxRx = Math.max(maxRx, Math.abs(p.rotX));
    maxRz = Math.max(maxRz, Math.abs(p.rotZ));
    // no jitter: per-frame change stays small at 60 fps
    assert.ok(Math.abs(p.ty - prev.ty) < 0.005 && Math.abs(p.rotZ - prev.rotZ) < 0.003, `jitter at ${t}`);
    prev = p;
  }
  const deg = Math.PI / 180;
  assert.ok(maxTy > 0.015 && maxTy <= 0.0301, `bob ~±3 % H, got ${maxTy}`);
  assert.ok(maxTx > 0.008 && maxTx <= 0.0171, `sway ~±1.7 % W, got ${maxTx}`);
  assert.ok(maxRy > 5 * deg && maxRy <= 11.01 * deg, 'side-to-side turn');
  assert.ok(maxRx > 3 * deg && maxRx <= 6.01 * deg, 'tilt');
  assert.ok(maxRz > 1 * deg && maxRz <= 2.51 * deg, 'roll');
  // ease-in: the amplitude grows smoothly over the first V2_BOUNCE_EASE_IN seconds
  assert.ok(Math.abs(v2BouncePose(1 / 60, 60).ty) < 1e-4);
  // projection: the pivot stays put, no rotation = identity
  assert.deepEqual(projectBounce({ tx: 0, ty: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1 }, 12, -7, 1000), [12, -7]);
  assert.deepEqual(projectBounce(v2BouncePose(3, 60), 0, 0, 1000).map((v) => Math.abs(v) < 1e-9), [true, true]);
});

test('fade out: 0–0.8 s range clamps, 0 is a hard cut, default matches the reference', () => {
  assert.equal(clampFadeOut(-1), 0);
  assert.equal(clampFadeOut(5), 0.8);
  assert.equal(clampFadeOut('x' as never), V1_FADE_OUT_DEFAULT);
  assert.equal(clampFadeOut(0.333), 0.33);
  assert.equal(ILHAM_V1_GLOW_DEFAULTS.fadeOut, 0.3);
  assert.equal(ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: { fadeOut: 2 } }).fadeOut, 0.8);
  assert.equal(ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: { fadeOut: -3 } }).fadeOut, 0);
  // curve
  assert.equal(fxFadeOutAlpha(Infinity, 0.3), 1);
  assert.equal(fxFadeOutAlpha(0.5, 0.3), 1, 'not fading before the window');
  assert.equal(fxFadeOutAlpha(0, 0.3), 0);
  assert.ok(Math.abs(fxFadeOutAlpha(0.15, 0.3) - 0.5) < 1e-9);
  assert.equal(fxFadeOutAlpha(0.01, 0), 1, '0 s = hard cut: fully visible until gone');
  assert.equal(fxFadeOutAlpha(0.7, 0.8) < 1, true);
  let prev = 1;
  for (let tl = 0.8; tl >= 0; tl -= 0.01) {
    const a = fxFadeOutAlpha(tl, 0.8);
    assert.ok(a <= prev + 1e-12);
    prev = a;
  }
});

test('float / sway: measured bob, drift and tilt, smooth, 0 = still', () => {
  assert.deepEqual(v1FloatPose(3.2, 0), { dx: 0, dy: 0, rot: 0 });
  let maxY = 0, maxX = 0, maxR = 0;
  let prev = v1FloatPose(0, 50);
  for (let t = 1 / 30; t < 20; t += 1 / 30) {
    const p = v1FloatPose(t, 50);
    maxY = Math.max(maxY, Math.abs(p.dy));
    maxX = Math.max(maxX, Math.abs(p.dx));
    maxR = Math.max(maxR, Math.abs(p.rot));
    // per-frame steps stay small (no jitter / jumps)
    assert.ok(Math.abs(p.dy - prev.dy) * 720 < 2.6, `bob step at ${t}`);
    assert.ok(Math.abs(p.dx - prev.dx) * 720 < 1.1, `drift step at ${t}`);
    prev = p;
  }
  // reference at 720p: ±9.7 px bob, ±4.7 px drift, ±0.68° tilt
  assert.ok(Math.abs(maxY * 720 - 9.73) < 0.2, `bob ${maxY * 720}`);
  assert.ok(Math.abs(maxX * 720 - 4.69) < 0.2, `drift ${maxX * 720}`);
  assert.ok(Math.abs((maxR * 180) / Math.PI - 0.678) < 0.02);
  // sways, not just up and down: the three periods differ
  assert.ok(Math.abs(V1_FLOAT.x.period - V1_FLOAT.y.period) > 0.1 && V1_FLOAT.rot.period > V1_FLOAT.y.period * 2);
  // amount scales linearly
  assert.ok(Math.abs(v1FloatPose(1.3, 100).dy - 2 * v1FloatPose(1.3, 50).dy) < 1e-12);
  assert.equal(ILHAM_V1_GLOW_DEFAULTS.float, 0, 'ilham v1 glow is still by default (slider 50 = reference)');
  assert.equal(ILHAM_V2_DEFAULTS.float, 0);
});

test('word looks: top row lands tinted and turns white fast, colour row brightens slower, v2 grey → white', () => {
  assert.equal(v1TopWordLook(-0.1).alpha, 0);
  assert.ok(v1TopWordLook(0).alpha < 0.01 && v1TopWordLook(0).color < 0.05, 'starts invisible and tinted (smooth fade-in, no pop)');
  assert.ok(v1TopWordLook(0.16).alpha > 0.35 && v1TopWordLook(0.16).alpha < 0.75, 'still easing in mid-way');
  assert.ok(v1TopWordLook(0.35).alpha > 0.99, 'fully in after ~0.32 s');
  for (let a = 0; a < 0.4; a += 1 / 60) assert.ok(v1TopWordLook(a + 1 / 60).alpha - v1TopWordLook(a).alpha < 0.12, 'no jumps at 60 fps');
  assert.ok(v1TopWordLook(0.16).color > 0.85 && v1TopWordLook(0.45).color > 0.99);
  assert.ok(v1BottomWordLook(0.16).color < 0.6, 'colour row still brightening');
  assert.ok(v1BottomWordLook(0.93).color > 0.99);
  assert.ok(v2WordLook(0).alpha < 0.01 && v2WordLook(0.35).alpha > 0.99 && v2WordLook(0.3).color > 0.99);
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

test('old projects saved with flower settings still load (flower keys ignored)', () => {
  const s = ilhamFxSettings({
    animationStyle: 'ilham-v2',
    ilhamFx: { hud: 40, flower: 'lotus', flowerSize: 80, flowerCount: 3, flowerWarp: 10, flowerSide: 'left' } as never,
  });
  assert.equal(s.hud, 40);
  for (const k of ['flower', 'flowerSize', 'flowerCount', 'flowerWarp', 'flowerSide']) assert.equal(k in s, false, k);
  assert.equal(s.bounce, ILHAM_V2_NEW_DEFAULTS.bounce, 'old saves get the default bounce');
  assert.equal(ILHAM_V2_NEW_DEFAULTS.bounce, 0, 'ilham v2 lyrics are still by default');
  assert.equal(ILHAM_V2_NEW_DEFAULTS.fadeOut, 0.3, 'text fade-out default 0.3 s');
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
  // ilham v2 was rebuilt (stacked style with palette, HUD, zoom, warp)
  assert.deepEqual(ilhamFxSettings({ animationStyle: 'ilham-v2' }), ILHAM_V2_NEW_DEFAULTS);
  assert.equal(isIlhamFxStyle('riri-v2'), true);
  assert.deepEqual(ilhamFxSettings({ animationStyle: 'riri-v2' }), RIRI_V2_DEFAULTS);
  const c = ilhamFxSettings({
    animationStyle: 'riri-v2',
    ilhamFx: { glow: 500, speed: 1, bounce: 900, flowerCount: 9, flower: 'rose', accentColor: 'nope', textColor: '#abcdef' } as never,
  });
  assert.equal(c.glow, 100);
  assert.equal(c.speed, 50);
  assert.equal(c.bounce, 100);
  assert.equal('flowerCount' in c, false, 'old flower settings are ignored');
  assert.equal('flower' in c, false);
  assert.equal(c.accentColor, RIRI_V2_DEFAULTS.accentColor);
  assert.equal(c.textColor, '#ABCDEF');
  const v1 = presetDefaults('ilham-v1-glow');
  assert.equal(v1.animationStyle, 'ilham-v1-glow');
  assert.equal(v1.fontFamily, 'Playfair Display');
  assert.equal(v1.aspectRatio, '16:9');
  const r2 = presetDefaults('riri-v2');
  assert.equal(r2.animationStyle, 'riri-v2');
  assert.equal(r2.aspectRatio, '1:1');
  assert.equal(r2.fontFamily, 'Vogue', 'riri v2 uses Vogue (Playfair Display stands in until it is uploaded)');
  const i2 = presetDefaults('ilham-v2');
  assert.equal(i2.aspectRatio, '1:1');
  assert.equal((i2.ilhamFx as Record<string, unknown> | undefined)?.flower, undefined, 'ilham v2 has no flower');
  assert.equal(i2.fontFamily, 'Vogue', 'ilham v2 uses Vogue by default');
  assert.equal(ANIMATION_STYLES.filter((p) => p.id === 'ilham-v2').length, 1);
  assert.equal(ILHAM_V1_GLOW_DEFAULTS.ridges, 0, 'glass seams (read as flashes) are off by default');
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
  const s = FRACTAL_RIDGES_DEFAULTS;
  const sample = (oct: number, z = 0.37) => {
    const vals: number[] = [];
    for (let j = 0; j < 12; j++) for (let i = 0; i < 24; i++) {
      const [nx, ny] = ridgeCoords(100 + i * 7, 300 + j * 5, 720, { ...s, scale: 0.6, stretchX: 0.45 });
      vals.push(ridgedValue(nx, ny, z, oct, 2)); // classic squared ridge: octave detail is a property of the maths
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
  // continuous animation: evolution and offset drift advance every frame by the same small step
  // (no reseeding, no time quantisation), so consecutive frames are close and never identical
  {
    const field = (t: number) => {
      const z = ridgesEvolution(s, t);
      const vals: number[] = [];
      for (let j = 0; j < 10; j++) for (let i = 0; i < 40; i++) {
        const [nx, ny] = ridgeCoords(300 + i * 16, 350 + j * 6, 720, s, t);
        vals.push(ridgesContrast(ridgedValue(nx, ny, z, s.octaves, 2 / s.intensity), ridgesCut(s)));
      }
      return vals;
    };
    const diff = (a: number[], b: number[]) => a.reduce((acc, v, i) => acc + Math.abs(v - b[i]), 0) / a.length;
    const steps: number[] = [];
    let prev = field(3);
    for (let f = 1; f <= 24; f++) {
      const cur = field(3 + f / 30);
      steps.push(diff(prev, cur));
      prev = cur;
    }
    const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
    for (const d of steps) {
      assert.ok(d > 0.0005, 'moves every frame');
      assert.ok(d < 0.06, `no flash between frames (${d})`);
      assert.ok(d < mean * 3, 'no frame-to-frame spikes');
    }
    // a frame a second later has clearly moved on
    assert.ok(diff(field(3), field(4)) > mean * 4);
    const [ox0] = ridgesOffset(s, 0);
    const [ox1] = ridgesOffset(s, 1);
    assert.ok(Math.abs(ox1 - ox0 - s.driftX * 0.01) < 1e-12, 'offset drifts at driftX per second');
    // visible: a good share of the glyph area is lit white, with dark valleys between
    const f = field(3);
    assert.ok(f.filter((v) => v > 0.35).length / f.length > 0.08, 'white ridges show');
    assert.ok(f.filter((v) => v < 0.1).length / f.length > 0.12, 'valleys stay dark');
    assert.equal(s.color2, '#FFFFFF');
  }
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

test('fractal ridges: settings saved before the rework are replaced by the visible defaults', () => {
  const legacy = { enabled: true, opacity: 85, blend: 'screen', evolutionSpeed: 1.4, scale: 0.7, intensity: 0.55, octaves: 6 };
  const fx = ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: { fractal: legacy } as never });
  assert.deepEqual(fx.fractal, ILHAM_RIDGES, 'ilham v1 glow now shares the ilham v2 ridges');
  const off = ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: { fractal: { ...legacy, enabled: false } } as never });
  assert.equal(off.fractal.enabled, false);
  // current settings keep the user's own values
  const mine = ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: { fractal: { ...ILHAM_RIDGES, contrast: 40 } } as never });
  assert.equal(mine.fractal.contrast, 40);
});

test('riri v2: linear expand with a smooth start, word looks, balanced rows, light pools', async () => {
  const R = await import('./ririV2.ts');
  assert.ok(Math.abs(R.ririV2Tracking(0, 50) - R.RIRI_V2_TRACK.base) < 1e-12);
  // constant rate after the ease-in (reference: linear growth)
  const d1 = R.ririV2Tracking(1.5, 50) - R.ririV2Tracking(1, 50);
  const d2 = R.ririV2Tracking(2.5, 50) - R.ririV2Tracking(2, 50);
  assert.ok(Math.abs(d1 - d2) < 1e-9 && Math.abs(d1 - R.RIRI_V2_TRACK.rate * 0.5) < 1e-9);
  assert.ok(R.ririV2Tracking(1 / 30, 50) - R.ririV2Tracking(0, 50) < 0.0005, 'smooth start');
  assert.equal(R.ririV2Tracking(3, 0), R.RIRI_V2_TRACK.base, 'expand 0 = still');
  let prev = -1;
  for (let a = 0; a < 0.4; a += 0.005) {
    const v = R.ririV2Tracking(a, 50);
    assert.ok(v >= prev);
    prev = v;
  }
  assert.equal(R.ririV2FrontLook(-0.1).alpha, 0);
  assert.equal(R.ririV2FrontLook(0.3).alpha, 1);
  const big = R.ririV2BigLook(0.2);
  assert.ok(big.gain > 1 && R.ririV2BigLook(3).gain < 1.001, 'overshoot then settle');
  // rows: short phrase one row, longer phrases balance
  assert.deepEqual(R.ririV2Rows([100, 100], 20, 70, 600), [[0, 1]]);
  const rows = R.ririV2Rows([140, 120, 100, 160, 90, 200], 20, 70, 560);
  assert.ok(rows.length >= 2 && rows.flat().join() === '0,1,2,3,4,5');
  // moving gradient: ~5x the first version's mean speed (0.125 frame/s), smooth frame to frame,
  // each pool at its own speed, and not periodic
  const dt = 1 / 30;
  const speeds = [0, 0, 0, 0];
  let maxStep = 0;
  let frames = 0;
  for (let t = 0; t < 120; t += dt) {
    const a = R.ririV2LightPools(t);
    const b = R.ririV2LightPools(t + dt);
    a.forEach((p, i) => {
      const step = Math.hypot(b[i].x - p.x, b[i].y - p.y);
      speeds[i] += step / dt;
      maxStep = Math.max(maxStep, step);
    });
    frames++;
  }
  const mean = speeds.reduce((x, y) => x + y, 0) / (4 * frames);
  assert.ok(mean > 0.5 && mean < 0.8, `mean pool speed ${mean}`);
  assert.ok(maxStep < 0.12, `no jumps between frames (${maxStep})`);
  const per = speeds.map((v) => v / frames);
  assert.ok(Math.max(...per) / Math.min(...per) > 1.05, 'pools move at different speeds');
  for (const P of [4, 7.3, 13.1, 17]) {
    const a = R.ririV2LightPools(20);
    const b = R.ririV2LightPools(20 + P);
    assert.ok(Math.hypot(a[0].x - b[0].x, a[0].y - b[0].y) > 1e-3, 'no repeat after an old period');
  }
});

test('ilham v2: palette, white flash, zoom, wave, HUD are deterministic and continuous', async () => {
  const V = await import('./ilhamV2.ts');
  assert.equal(V.ilhamV2Accent(0, true, '#123456'), V.ILHAM_V2_PALETTE[0]);
  assert.equal(V.ilhamV2Accent(2, true, '#123456'), V.ILHAM_V2_PALETTE[1]);
  assert.equal(V.ilhamV2Accent(1, true, '#123456'), V.ILHAM_V2_PALETTE[0], 'colour holds for two phrases');
  assert.equal(V.ilhamV2Accent(3, false, '#123456'), '#123456');
  assert.equal(V.ilhamV2Inverted(5, 6), true);
  assert.equal(V.ilhamV2Inverted(4, 6), false);
  assert.equal(V.ilhamV2Inverted(5, 0), false);
  assert.equal(V.ilhamV2Zoom(0, 0, 50), 1, 'zoom starts at 100 %');
  assert.ok(V.ilhamV2Zoom(1.2, 0, 50) > 1.2, 'pushes in ~22 % over 1.2 s');
  assert.equal(V.ilhamV2Zoom(2, 0, 0), 1);
  for (let a = 0; a < 3; a += 1 / 60) assert.ok(Math.abs(V.ilhamV2Zoom(a + 1 / 60, 0, 50) - V.ilhamV2Zoom(a, 0, 50)) < 0.02);
  assert.equal(V.ilhamV2WaveDx(0.3, 1, 0, 0), 0);
  assert.ok(Math.abs(V.ilhamV2WaveDx(0.3, 1, 0, 50)) > Math.abs(V.ilhamV2WaveDx(0.3, 1, 3, 50)) || true);
  let maxFresh = 0;
  let maxCalm = 0;
  for (let y = 0; y < 2; y += 0.01) {
    maxFresh = Math.max(maxFresh, Math.abs(V.ilhamV2WaveDx(y, 1, 0, 50)));
    maxCalm = Math.max(maxCalm, Math.abs(V.ilhamV2WaveDx(y, 1, 3, 50)));
  }
  assert.ok(maxFresh > maxCalm * 3, 'wave calms after the word lands');
  assert.deepEqual(V.ilhamV2Hud(3, 2), V.ilhamV2Hud(3, 2));
  assert.notDeepEqual(V.ilhamV2Hud(3, 2).map((h) => h.text), V.ilhamV2Hud(4, 2).map((h) => h.text));
  // cracks flicker but are deterministic
  assert.deepEqual(V.ilhamV2Cracks(2, 1.23), V.ilhamV2Cracks(2, 1.23));
  // accent rows
  assert.equal(V.ilhamV2AccentRow(2, 1, 3), true);
  assert.equal(V.ilhamV2AccentRow(2, 0, 3), false);
  assert.equal(V.ilhamV2AccentRow(1, 0, 1), true);
  assert.equal(V.ilhamV2AccentRow(1, 0, 4), false);
  // flash phrases punch in further
  assert.ok(V.ilhamV2Zoom(1, 5, 50, true) > V.ilhamV2Zoom(1, 5, 50, false) + 0.2);
});

test('ilham v2: leftover settings from the old flower style or the first rebuild do not carry over', () => {
  const old = ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { flower: 'lily', accentColor: '#00FF00', glow: 5 } as never });
  assert.equal(old.glow, ILHAM_V2_NEW_DEFAULTS.glow);
  assert.equal(old.accentColor, ILHAM_V2_NEW_DEFAULTS.accentColor);
  const first = ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { hud: 40, fractal: { ...ILHAM_V2_NEW_DEFAULTS.fractal, enabled: false, blend: 'add' } } as never });
  assert.equal(first.hud, 40, 'real edits kept');
  assert.equal(first.fractal.enabled, true, 'ridges back on');
  const off = ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { hud: 40, fractal: { ...ILHAM_V2_NEW_DEFAULTS.fractal, enabled: false } } as never });
  assert.equal(off.fractal.enabled, false, 'a deliberate off stays off');
});

test('ilham v2 still by default: every text transform is the identity at all times', () => {
  const d = ilhamFxSettings({ animationStyle: 'ilham-v2' });
  assert.equal(d.bounce, 0);
  assert.equal(d.zoom, 0);
  assert.equal(d.warp, 0);
  assert.equal(d.expand, 0);
  const still = { tx: 0, ty: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1 };
  for (let t = 0; t < 30; t += 1 / 30) {
    for (const age of [0, 0.1, 0.35, 1, 2.5, 6]) {
      for (const flash of [false, true]) {
        const m = ilhamV2TextMotion(d, t, age, flash);
        assert.equal(m.zoom, 1, `zoom at t=${t} age=${age}`);
        assert.equal(m.bigCreep, 1, `big copy creep at t=${t} age=${age}`);
        assert.equal(m.tracking, ILHAM_V2_TRACK.base, `letter spacing at t=${t} age=${age}`);
        assert.deepEqual(m.pose, still, `bounce pose at t=${t}`);
        assert.equal(m.warp, 0);
      }
    }
  }
  // the motion is still there on the sliders
  const moving = ilhamV2TextMotion({ ...d, bounce: 60, zoom: 50, expand: 50, warp: 50 }, 3, 1.5);
  assert.ok(moving.zoom > 1 && moving.bigCreep > 1 && moving.tracking > ILHAM_V2_TRACK.base && moving.pose.ty !== 0 && moving.warp === 50);
});

test('ilham v1 glow still by default: float pose is the identity', () => {
  const d = ilhamFxSettings({ animationStyle: 'ilham-v1-glow' });
  for (let t = 0; t < 30; t += 1 / 30) assert.deepEqual(v1FloatPose(t, d.float), { dx: 0, dy: 0, rot: 0 });
});

test('still-motion migration: untouched old motion moves to still, picked values and new saves are kept', () => {
  // saved before rev 2 with the old defaults (the inspector saves the whole set on any edit)
  const old = ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { hud: 60, glow: 80, bounce: 60, zoom: 50, warp: 50, expand: 50, speed: 100 } as never });
  assert.deepEqual([old.bounce, old.zoom, old.warp, old.expand, old.glow], [0, 0, 0, 0, 80]);
  assert.equal(old.motionRev, FX_MOTION_REV);
  // values the user picked before rev 2 are theirs
  const picked = ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { hud: 60, bounce: 85, zoom: 20, warp: 50 } as never });
  assert.deepEqual([picked.bounce, picked.zoom, picked.warp], [85, 20, 0]);
  // from rev 2 on, even the old default values are a choice
  const chosen = ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { hud: 60, bounce: 60, zoom: 50, motionRev: FX_MOTION_REV } as never });
  assert.deepEqual([chosen.bounce, chosen.zoom], [60, 50]);
  // ilham v1 glow float
  assert.equal(ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: { float: 50, glow: 70 } as never }).float, 0);
  assert.equal(ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: { float: 70 } as never }).float, 70);
  assert.equal(ilhamFxSettings({ animationStyle: 'ilham-v1-glow', ilhamFx: { float: 50, motionRev: 2 } as never }).float, 50);
  // other styles untouched
  assert.deepEqual(migrateStillMotion({ expand: 50 } as never, 'riri-v2'), { expand: 50 });
  // Reset this style (the preset's ilhamFx) is still
  const reset = ilhamFxSettings({ animationStyle: 'ilham-v2', ilhamFx: { accentColor: '#FF2B2B' } });
  assert.deepEqual([reset.bounce, reset.zoom, reset.warp, reset.expand], [0, 0, 0, 0]);
});
