import test from 'node:test';
import assert from 'node:assert/strict';
import { TYPOGRAPHY_V4, TYPOGRAPHY_V4_COMBOS, TYPOGRAPHY_V4_DEFAULTS, drawTypographyV4, typographyV4Scene, typographyV4Settings, type TypographyV4Settings } from './typographyV4';
import type { TypoWord } from './shared';

// Owned by the typography v4 builder.

const words = (spec: Array<[string, number]>, line = 0): TypoWord[] =>
  spec.map(([text, start], i) => ({ text, start, end: spec[i + 1]?.[1] ?? start + 0.6, line, index: i, global: i }));

const REF: TypoWord[] = words([
  ['get', 0], ['in', 0.6], ['your', 1.05], ['car', 1.17], ['and', 1.55], ['you', 1.79], ['lean', 2.04], ['to', 2.27], ['kiss', 2.5], ['me', 2.6],
  ['we', 3.2], ['will', 3.33], ['talk', 3.46], ['for', 3.85], ['hours', 4.08], ['and', 4.3], ['lie', 4.4], ['on', 4.95], ['the', 5.02], ['backseat', 5.22],
]);

const colors = TYPOGRAPHY_V4_COMBOS[0];
const scene = (t: number, w: TypoWord[] = REF, s: Partial<TypographyV4Settings> = {}, size: [number, number] = [1024, 576]) => {
  const settings = typographyV4Settings({ typographyV4: s });
  return typographyV4Scene({ width: size[0], height: size[1], timeSec: t, words: w, settings, seed: settings.seed, colors });
};
const sig = (sc: ReturnType<typeof scene>) =>
  sc ? JSON.stringify({ cam: sc.camera, q: sc.quads.map((q) => [q.text, q.color, (q.alpha ?? 1).toFixed(5), (q.blur ?? 0).toFixed(5), Array.from(q.model).map((v) => v.toFixed(4))]) }) : 'null';

test('typography v4: settings normalise (defaults, ranges, unknown combo)', () => {
  assert.deepEqual(typographyV4Settings(undefined), TYPOGRAPHY_V4_DEFAULTS);
  const s = typographyV4Settings({ typographyV4: { intensity: 999, combo: 'nope', seed: 5, trail: 2.6, portal: -4, size: 1000, pairs: 'yes' as unknown as boolean } });
  assert.equal(s.intensity, 200);
  assert.equal(s.combo, TYPOGRAPHY_V4_DEFAULTS.combo);
  assert.equal(s.seed, 5);
  assert.equal(s.trail, 3);
  assert.equal(s.portal, 0);
  assert.equal(s.size, 150);
  assert.equal(s.pairs, TYPOGRAPHY_V4_DEFAULTS.pairs);
  assert.equal(typographyV4Settings({ typographyV4: { combo: 'paper' } }).combo, 'paper');
});

test('typography v4: module wiring and effects', () => {
  assert.equal(TYPOGRAPHY_V4.id, 'typography-v4');
  assert.equal(TYPOGRAPHY_V4.field, 'typographyV4');
  assert.ok(TYPOGRAPHY_V4.combos.some((c) => c.id === TYPOGRAPHY_V4_DEFAULTS.combo));
  assert.ok(TYPOGRAPHY_V4.fontLoads.length > 0);
  assert.ok(TYPOGRAPHY_V4.effects.length >= 3);
  for (const e of TYPOGRAPHY_V4.effects) {
    assert.ok(e.hint.length < 80, e.id);
    for (const p of e.parts) assert.ok(p.path.startsWith('typographyV4.'), p.path);
    assert.ok(TYPOGRAPHY_V4.effectSettings[e.id], `settings for ${e.id}`);
  }
});

test('typography v4: deterministic and pure of time (any frame order gives the same frame)', () => {
  const times = [0.1, 0.5, 1.3, 2.6, 2.75, 3.6, 4.2, 4.4, 4.55, 5.5, 6.4];
  const fwd = times.map((t) => sig(scene(t)));
  const back = [...times].reverse().map((t) => sig(scene(t))).reverse();
  assert.deepEqual(back, fwd);
  // a different seed changes the choreography
  assert.notEqual(sig(scene(3.6, REF, { seed: 99 })), fwd[5]);
});

test('typography v4: the camera dives through an O into the next word (portal)', () => {
  // FOR then HOURS: with portal at 100 % the inner word sits inside FOR's O, then the O frames it
  const w = words([['for', 1], ['hours', 2]]);
  const before = scene(1.95, w, { portal: 100 });
  const after = scene(2.6, w, { portal: 100 });
  assert.ok(before && after);
  const o = (sc: NonNullable<ReturnType<typeof scene>>) => sc.quads.find((q) => q.text === 'O' && sc.quads.indexOf(q) < 3);
  assert.ok(o(before), 'the O of FOR is drawn before the dive');
  // after the dive the O of FOR is over twice as big relative to the camera distance (it frames the frame)
  const rel = (sc: NonNullable<ReturnType<typeof scene>>) => {
    const q = sc.quads.find((x) => x.text === 'F')!;
    const d = Math.hypot(q.model[12] - sc.camera.pos[0], q.model[13] - sc.camera.pos[1], q.model[14] - sc.camera.pos[2]);
    return Math.hypot(q.model[0], q.model[1], q.model[2]) / d;
  };
  assert.ok(rel(after) > rel(before) * 2, `${rel(after)} vs ${rel(before)}`);
  // without portals the same words swing instead (no inner placement)
  assert.notEqual(sig(scene(2.6, w, { portal: 0 })), sig(after));
});

test('typography v4: any lyrics are safe (empty, one word, long words, dense, odd sizes)', () => {
  assert.equal(scene(1, []), null);
  assert.equal(scene(-1), null);
  const dense = words(Array.from({ length: 80 }, (_, i) => [i % 3 ? 'oh' : 'supercalifragilistic', i * 0.07] as [string, number]));
  const cases: Array<[TypoWord[], number[]]> = [
    [words([['hello', 0.2]]), [0, 0.2, 1, 10]],
    [dense, [0, 1, 2.5, 5.5, 9]],
    [words([['  ', 0.2], ['ok', 0.5]]), [0.3, 0.8]],
    [REF, [0, 3, 30]],
  ];
  for (const [w, ts] of cases) {
    for (const t of ts) {
      for (const size of [[1024, 576], [720, 1280], [64, 64]] as Array<[number, number]>) {
        const sc = scene(t, w, {}, size);
        if (!sc) continue;
        for (const q of sc.quads) {
          assert.ok(Array.from(q.model).every(Number.isFinite), 'finite model');
          assert.ok((q.alpha ?? 1) >= 0 && (q.alpha ?? 1) <= 1);
          assert.ok((q.blur ?? 0) >= 0 && (q.blur ?? 0) <= 1);
        }
        assert.ok(sc.camera.pos.every(Number.isFinite));
      }
    }
  }
  // extreme settings
  for (const s of [{ intensity: 0, camera: 0, portal: 0, letterSlide: 0, motionBlur: 0, slide: 0 }, { intensity: 200, camera: 100, portal: 100, trail: 6, size: 150, glow: 100, extrude: 100 }]) {
    const sc = scene(4.4, REF, s);
    assert.ok(sc && sc.quads.length > 0);
  }
});

test('typography v4: draw paints the background even without words', () => {
  const calls: string[] = [];
  const ctx = new Proxy({} as Record<string, unknown>, {
    get: (_t, k) => (k === 'canvas' ? { width: 100, height: 100 } : (...a: unknown[]) => calls.push(`${String(k)}(${a.length})`)),
    set: () => true,
  }) as unknown as CanvasRenderingContext2D;
  const settings = typographyV4Settings(undefined);
  drawTypographyV4({ ctx, width: 100, height: 100, timeSec: 0, durationSec: 1, lyrics: [], words: [], settings, seed: settings.seed, colors, style: {} as never, exporting: false, backdrop: null });
  assert.ok(calls.some((c) => c.startsWith('fillRect')));
});
