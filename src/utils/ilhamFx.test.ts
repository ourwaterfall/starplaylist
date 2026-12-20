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
  splitV1Rows,
  v1BottomWordLook,
  v1Bob,
  v1TopWordLook,
  v1Tracking,
  v2CardPose,
  v2WordLook,
  wrapRows,
} from './ilhamFx.ts';
import { presetDefaults } from './styleSettings.ts';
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

test('letter spacing expands smoothly, fast then creeping, and bursts on exit (fitted to the reference)', () => {
  const at = (a: number) => v1Tracking(a, 60);
  assert.ok(Math.abs(at(0) + 0.06) < 1e-9);
  // monotonic, no jumps
  let prev = at(0);
  for (let a = 0.02; a < 6; a += 0.02) {
    const v = at(a);
    assert.ok(v >= prev - 1e-12, `tracking shrank at ${a}`);
    assert.ok(v - prev < 0.01, `tracking jumped at ${a}`);
    prev = v;
  }
  // fitted points ("IGNORE ALL" in the reference): ~0.08 em at 0.93 s, ~0.14 em at 1.93 s
  assert.ok(Math.abs(at(0.93) - 0.083) < 0.012);
  assert.ok(Math.abs(at(1.93) - 0.143) < 0.012);
  assert.ok(v1Tracking(1, 60, 1) > at(1) + 0.05, 'exit spreads the letters');
  assert.equal(v1Tracking(1, 0), 0, 'expand 0 = no tracking change');
});

test('word looks: top row lands tinted and turns white fast, colour row brightens slower, v2 grey → white', () => {
  assert.equal(v1TopWordLook(-0.1).alpha, 0);
  assert.ok(v1TopWordLook(0).alpha > 0.3 && v1TopWordLook(0).color < 0.05);
  assert.ok(v1TopWordLook(0.16).color > 0.99);
  assert.ok(v1BottomWordLook(0.16).color < 0.6, 'colour row still brightening');
  assert.ok(v1BottomWordLook(0.45).color > 0.99);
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

test('motion is smooth and deterministic (bob, card pose, flower pose)', () => {
  for (let t = 0; t < 10; t += 1 / 30) {
    const a = v1Bob(t, 50, 100);
    const b = v1Bob(t + 1 / 30, 50, 100);
    assert.ok(Math.abs(a) <= 0.0171);
    assert.ok(Math.abs(a - b) < 0.0045, 'bob moves smoothly between frames');
    const p = v2CardPose(t, 60, 100);
    const q = v2CardPose(t + 1 / 30, 60, 100);
    assert.ok(Math.abs(p.rotY) <= (11 * Math.PI) / 180 + 1e-9);
    assert.ok(Math.abs(p.rotY - q.rotY) < 0.03);
    assert.ok(Math.abs(p.ty) <= 0.0301);
  }
  assert.deepEqual(v2CardPose(3.21, 60, 100), v2CardPose(3.21, 60, 100));
  assert.ok(Math.abs(v2CardPose(2, 0, 100).rotY) < 1e-12);
  // bob follows the song tempo when known (2 beats)
  const period = 120 / 120;
  assert.ok(Math.abs(v1Bob(0.25, 50, 100, 120) - 0.017) < 1e-9 && Math.abs(v1Bob(0.25 + period, 50, 100, 120) - 0.017) < 1e-9);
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
  assert.equal(v2.fontFamily, 'Berkshire Swash');
  assert.equal(v2.ilhamFx?.flower, 'lily');
});
