import test from 'node:test';
import assert from 'node:assert/strict';
import type { TypoWord } from './shared';
import {
  TYPOGRAPHY_V3,
  TYPOGRAPHY_V3_DEFAULTS,
  typographyV3Plan,
  typographyV3Scene,
  typographyV3Settings,
  type TypographyV3Settings,
} from './typographyV3';

function words(lines: Array<{ text: string; starts: number[]; end: number }>): TypoWord[] {
  const out: TypoWord[] = [];
  lines.forEach((l, li) => {
    const ts = l.text.split(/\s+/).filter(Boolean);
    ts.forEach((t, k) => out.push({ text: t, start: l.starts[k], end: l.starts[k + 1] ?? l.end, line: li, index: k, global: out.length }));
  });
  return out;
}

// the reference's first phrase (scripts/typography/lyrics/typography-v3.json)
const REF = words([
  { text: 'sometimes you wait a little while to see what’s wrong and right', starts: [0.17, 1.85, 2.22, 2.8, 2.92, 3.45, 4.62, 4.68, 5.35, 5.7, 6.05, 6.4], end: 7.45 },
  { text: 'you wait a little while', starts: [7.45, 7.85, 8.3, 8.42, 8.92], end: 11.0 },
  { text: 'sometimes you wait', starts: [11.34, 13.02, 13.39], end: 14.5 },
]);

const S = (patch: Partial<TypographyV3Settings> = {}): TypographyV3Settings => ({ ...TYPOGRAPHY_V3_DEFAULTS, ...patch });

test('typography v3: settings normalise (defaults, ranges, unknown combo / weight)', () => {
  assert.deepEqual(typographyV3Settings(undefined), TYPOGRAPHY_V3_DEFAULTS);
  const s = typographyV3Settings({ typographyV3: { intensity: 999, combo: 'nope', seed: 5, motionBlur: -4, size: 1000, weight: 'heavy', speed: 'x' } as never });
  assert.equal(s.intensity, 200);
  assert.equal(s.combo, TYPOGRAPHY_V3_DEFAULTS.combo);
  assert.equal(s.seed, 5);
  assert.equal(s.motionBlur, 0);
  assert.equal(s.size, 140);
  assert.equal(s.weight, 'regular');
  assert.equal(s.speed, TYPOGRAPHY_V3_DEFAULTS.speed);
  assert.equal(typographyV3Settings({ typographyV3: { weight: 'bold' } as never }).weight, 'bold');
});

test('typography v3: module wiring', () => {
  assert.equal(TYPOGRAPHY_V3.id, 'typography-v3');
  assert.equal(TYPOGRAPHY_V3.field, 'typographyV3');
  assert.ok(TYPOGRAPHY_V3.combos.some((c) => c.id === TYPOGRAPHY_V3_DEFAULTS.combo));
  assert.ok(TYPOGRAPHY_V3.fontLoads.length >= 2);
  assert.ok(TYPOGRAPHY_V3.effects.length >= 3);
  for (const e of TYPOGRAPHY_V3.effects) {
    assert.ok(e.hint.length < 80, e.id);
    for (const p of e.parts) {
      assert.ok(p.path.startsWith('typographyV3.'), p.path);
      assert.notEqual(p.on, p.off, e.id);
    }
    assert.ok(TYPOGRAPHY_V3.effectSettings[e.id]?.length, `settings for ${e.id}`);
  }
});

test('typography v3: the default seed reproduces the reference move order', () => {
  const plan = typographyV3Plan(REF, S());
  const got = plan.map((u) => `${u.text}:${u.kind}`);
  assert.deepEqual(got.slice(0, 16), [
    'SOMETIMES:intro',
    'YOU:dive',
    'WAIT:tumble',
    'A:emerge',
    'LITTLE:scatter',
    'WHILE:roll',
    'TO SEE:roll',
    'WHAT’S:roll',
    'WRONG:overlap',
    'AND:roll',
    'RIGHT:scatter',
    'YOU:dive',
    'WAIT:flip',
    'A:emerge',
    'LITTLE:scatter',
    'WHILE:roll',
  ]);
  // the phrase-final WHILE does the letter spiral on its I, then a new phrase starts
  assert.ok(plan[15].spiral);
  assert.equal(plan[15].letters[plan[15].spiral!.e].ch, 'I');
  assert.equal(plan[16].kind, 'intro');
});

test('typography v3: switches change the moves (no mirror, no zoom-through, no spiral)', () => {
  const plan = typographyV3Plan(REF, S({ mirror: 0, zoomThrough: 0, spiral: 0 }));
  assert.ok(!plan.some((u) => u.kind === 'flip'));
  assert.ok(!plan.some((u) => u.kind === 'dive'));
  assert.ok(!plan.some((u) => u.spiral));
});

test('typography v3: frames are pure functions of time (any order, same data)', () => {
  const times = [0, 0.5, 1.9, 2.81, 3.3, 7.7, 9.9, 10.9, 12, 14.4];
  const a = times.map((t) => JSON.stringify(typographyV3Scene(REF, S(), t)));
  const b = [...times].reverse().map((t) => JSON.stringify(typographyV3Scene(REF, S(), t))).reverse();
  assert.deepEqual(a, b);
  // a different seed rotates the move pattern
  const other = typographyV3Plan(REF, S({ seed: 7 })).map((u) => u.kind).join(',');
  assert.notEqual(other, typographyV3Plan(REF, S()).map((u) => u.kind).join(','));
});

test('typography v3: any lyrics are safe (empty, one word, long lines, odd text, fast and slow)', () => {
  const cases: TypoWord[][] = [
    [],
    words([{ text: 'hello', starts: [1], end: 30 }]),
    words([{ text: 'a b c d e f g h i j k l m n o p q r s t u v w x y z', starts: Array.from({ length: 26 }, (_, i) => i * 0.05), end: 2 }]),
    words([{ text: 'supercalifragilisticexpialidocious ¿qué? 🎵 ... ****', starts: [0, 0.4, 0.5, 3, 3.1], end: 9 }]),
    words([{ text: 'i i i i', starts: [0, 0, 0, 0], end: 0 }]),
  ];
  for (const w of cases) {
    for (const t of [-1, 0, 0.3, 1, 2.5, 5, 40]) {
      for (const patch of [{}, { intensity: 0 }, { intensity: 200, scatter: 200, speed: 50 }, { camera: 0, size: 60 }]) {
        const sc = typographyV3Scene(w, S(patch), t, 9 / 16);
        for (const q of sc) {
          assert.ok(q.model.every(Number.isFinite), `finite model ${q.id} @${t}`);
          assert.ok(q.alpha >= 0 && q.alpha <= 1.0001, `alpha ${q.id} @${t}`);
        }
      }
    }
  }
});
