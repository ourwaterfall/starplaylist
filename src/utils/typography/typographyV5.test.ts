import test from 'node:test';
import assert from 'node:assert/strict';
import { TYPOGRAPHY_V5, TYPOGRAPHY_V5_COMBOS, TYPOGRAPHY_V5_DEFAULTS, drawTypographyV5, typographyV5Plan, typographyV5Settings, type TypographyV5Settings } from './typographyV5';
import { flattenWords, typoRenderOptions, type TypographyFrame } from './shared';
import { setScratchCanvasFactory } from '../scratchCanvas';
import type { LyricLine, LyricStyleConfig } from '../../types/studio';

// ---- a recording fake 2D canvas (no native canvas in the test runner) ---------------------------

type Log = string[];
function fakeCanvas(w: number, h: number, log: Log): { width: number; height: number; getContext: (k: string) => unknown } {
  const canvas = { width: w, height: h, getContext: (k: string) => (k === '2d' ? ctx : null) };
  const grad = { addColorStop: () => undefined };
  const state: Record<string, unknown> = { font: '10px serif', globalAlpha: 1 };
  const ctx: unknown = new Proxy(state, {
    get(target, prop: string) {
      if (prop === 'canvas') return canvas;
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') return () => grad;
      if (prop === 'measureText') return (s: string) => ({ width: s.length * 50 });
      if (prop === 'getImageData') return (_x: number, _y: number, iw: number, ih: number) => ({ data: new Uint8ClampedArray(iw * ih * 4), width: iw, height: ih });
      if (prop in target) return target[prop];
      return (...args: unknown[]) => {
        const nums = args.filter((a) => typeof a === 'number') as number[];
        for (const n of nums) if (!Number.isFinite(n)) log.push(`NONFINITE ${prop}`);
        if (prop === 'drawImage' || prop === 'fillRect' || prop === 'arc' || prop === 'lineTo' || prop === 'moveTo') log.push(`${prop}(${nums.map((n) => n.toFixed(2)).join(',')})`);
      };
    },
    set(target, prop: string, v) {
      target[prop] = v;
      if (prop === 'globalAlpha' && typeof v === 'number' && !Number.isFinite(v)) log.push('NONFINITE alpha');
      return true;
    },
  });
  return canvas;
}

function lines(spec: Array<[string, number, number]>): LyricLine[] {
  return spec.map(([text, start, step], i) => {
    const ws = text.split(' ').filter(Boolean);
    return { id: `l${i}`, text, start, end: start + ws.length * step, words: ws.map((w, k) => ({ text: w, start: start + k * step, end: start + (k + 1) * step })) };
  });
}

function frame(t: number, lyr: LyricLine[], log: Log, patch: Partial<TypographyV5Settings> = {}, W = 320, H = 180): TypographyFrame<TypographyV5Settings> {
  const settings = typographyV5Settings({ typographyV5: { ...TYPOGRAPHY_V5_DEFAULTS, ...patch } } as Pick<LyricStyleConfig, 'typographyV5'>);
  const cv = fakeCanvas(W, H, log);
  return {
    ctx: cv.getContext('2d') as CanvasRenderingContext2D,
    width: W,
    height: H,
    timeSec: t,
    durationSec: 20,
    lyrics: lyr,
    words: flattenWords(lyr),
    settings,
    seed: settings.seed,
    colors: TYPOGRAPHY_V5_COMBOS.find((c) => c.id === settings.combo) ?? TYPOGRAPHY_V5_COMBOS[0],
    style: {} as LyricStyleConfig,
    exporting: true,
    backdrop: null,
  };
}

function withFakes<T>(fn: (log: Log) => T): T {
  const scratchLog: Log = [];
  setScratchCanvasFactory((w, h) => fakeCanvas(w, h, scratchLog) as never);
  typoRenderOptions.forceCanvas2D = true;
  try {
    return fn(scratchLog);
  } finally {
    setScratchCanvasFactory(null);
    typoRenderOptions.forceCanvas2D = false;
  }
}

const SONG = lines([
  ['inside this place is warm', 0.1, 0.3],
  ['outside it starts to pour', 2.3, 0.3],
  ['coming down', 4.9, 0.55],
  ['one love two mouths', 6.1, 0.45],
  ['one love one house', 8.15, 0.45],
  ['no shirt no blouse', 10.0, 0.45],
]);

// ---- tests ----------------------------------------------------------------------------------------

test('typography v5: settings normalise (defaults, ranges, choices, unknown combo)', () => {
  assert.deepEqual(typographyV5Settings(undefined), TYPOGRAPHY_V5_DEFAULTS);
  const s = typographyV5Settings({ typographyV5: { intensity: 999, combo: 'nope', seed: 5, motif: 'lasers', grade: 'graded', size: 10, font: 'cormorant' } } as never);
  assert.equal(s.intensity, 200);
  assert.equal(s.combo, TYPOGRAPHY_V5_DEFAULTS.combo);
  assert.equal(s.seed, 5);
  assert.equal(s.motif, TYPOGRAPHY_V5_DEFAULTS.motif);
  assert.equal(s.grade, 'graded');
  assert.equal(s.size, 60);
  assert.equal(s.font, 'cormorant');
});

test('typography v5: module wiring (effects on the nested field, hints short, on differs from off)', () => {
  assert.equal(TYPOGRAPHY_V5.id, 'typography-v5');
  assert.equal(TYPOGRAPHY_V5.field, 'typographyV5');
  assert.ok(TYPOGRAPHY_V5.combos.some((c) => c.id === TYPOGRAPHY_V5_DEFAULTS.combo));
  assert.ok(TYPOGRAPHY_V5.fontLoads.length > 0);
  assert.ok(TYPOGRAPHY_V5.effects.length >= 3);
  for (const e of TYPOGRAPHY_V5.effects) {
    assert.ok(e.hint.length < 80, e.id);
    for (const p of e.parts) {
      assert.ok(p.path.startsWith('typographyV5.'), p.path);
      assert.notDeepEqual(p.on, p.off, e.id);
    }
  }
});

test('typography v5: lines split into one- and two-word cards (short pairs stack)', () => {
  const plan = typographyV5Plan({ lyrics: SONG, words: flattenWords(SONG), seed: TYPOGRAPHY_V5_DEFAULTS.seed, settings: TYPOGRAPHY_V5_DEFAULTS });
  const cards = plan.map((c) => c.words.join(' '));
  assert.deepEqual(cards.slice(0, 3), ['INSIDE', 'THIS PLACE', 'IS WARM']);
  assert.ok(cards.includes('COMING') && cards.includes('DOWN'), 'a long pair is split');
  assert.ok(plan.every((c) => c.words.length >= 1 && c.words.length <= 2));
  // every card leaves after it arrives, cards arrive in order
  for (let i = 0; i < plan.length; i++) {
    assert.ok(plan[i].exitAt >= plan[i].start && plan[i].leaveAt >= plan[i].exitAt, `card ${i}`);
    if (i) assert.ok(plan[i].start >= plan[i - 1].start);
  }
  // no more than two lingering cards in a row
  for (let i = 2; i < plan.length; i++) assert.ok(!(plan[i].exit.startsWith('linger') && plan[i - 1].exit.startsWith('linger') && plan[i - 2].exit.startsWith('linger')));
});

test('typography v5: the cut before a colour flash is a clean fly-through', () => {
  const plan = typographyV5Plan({ lyrics: SONG, words: flattenWords(SONG), seed: TYPOGRAPHY_V5_DEFAULTS.seed, settings: TYPOGRAPHY_V5_DEFAULTS });
  const mouths = plan.find((c) => c.words.join(' ') === 'TWO MOUTHS');
  assert.equal(mouths?.exit, 'through');
});

test('typography v5: frames are a pure function of time (any order, same drawing)', () => {
  withFakes(() => {
    const draw = (t: number) => {
      const log: Log = [];
      drawTypographyV5(frame(t, SONG, log));
      return log.join('|');
    };
    const a = draw(3.0);
    const b = draw(7.7);
    draw(0.2);
    draw(11.4);
    assert.equal(draw(3.0), a);
    assert.equal(draw(7.7), b);
    assert.notEqual(a, b);
  });
});

test('typography v5: any lyrics draw without throwing or non-finite numbers', () => {
  withFakes((scratch) => {
    const cases: LyricLine[][] = [
      [],
      lines([['supercalifragilisticexpialidocious', 0.5, 2]]),
      lines([['a b c d e f g h i j k l m n o p', 0, 0.05]]),
      lines([["don't   stop  —  café ünïcödé 💫", 1, 0.4]]),
      lines([['zero', 2, 0]]),
      [{ id: 'x', text: '', start: 1, end: 2, words: [] }],
      SONG,
    ];
    const patches: Array<Partial<TypographyV5Settings>> = [{}, { intensity: 0, glow: 0, extrude: 0, camera: 0, particles: 0, shapes: 0, flashes: 0, echo: 0 }, { intensity: 200, motif: 'snow', grade: 'graded', font: 'oldstandard' }, { motif: 'hearts', grade: 'mono', combo: 'ember' }];
    for (const lyr of cases) {
      for (const patch of patches) {
        for (const t of [-1, 0, 0.3, 1.1, 2.05, 4.0, 8.1, 12.5, 400]) {
          const log: Log = [];
          assert.doesNotThrow(() => drawTypographyV5(frame(t, lyr, log, patch)));
          assert.ok(!log.some((l) => l.startsWith('NONFINITE')), `non-finite draw at t=${t}`);
        }
      }
      // portrait too
      const log: Log = [];
      assert.doesNotThrow(() => drawTypographyV5(frame(1.5, lyr, log, {}, 180, 320)));
    }
    assert.ok(!scratch.some((l) => l.startsWith('NONFINITE')));
  });
});
