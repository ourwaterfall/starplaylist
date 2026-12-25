import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TYPOGRAPHY_V2, TYPOGRAPHY_V2_COMBOS, TYPOGRAPHY_V2_DEFAULTS, drawTypographyV2, typographyV2Scene, typographyV2Settings, typographyV2ShotFor, type TypographyV2Settings } from './typographyV2';
import { flattenWords, type TypographyFrame } from './shared';
import type { LyricLine, LyricStyleConfig } from '../../types/studio';

// ---- helpers ---------------------------------------------------------------------------------------

/** A recording 2D context: logs every call and property write (numbers rounded), returns stubs. */
function fakeCtx(W: number, H: number) {
  const log: string[] = [];
  const grad = { addColorStop: () => undefined };
  const target: Record<string, unknown> = { canvas: { width: W, height: H } };
  const ctx = new Proxy(target, {
    get(o, k: string) {
      if (k in o) return o[k];
      if (k === 'createRadialGradient' || k === 'createLinearGradient') return () => grad;
      if (k === 'measureText') return (s: string) => ({ width: s.length * 10 });
      if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      return (...args: unknown[]) => {
        log.push(`${k}(${args.map((a) => (typeof a === 'number' ? (Number.isFinite(a) ? a.toFixed(3) : `BAD:${a}`) : typeof a === 'string' ? a : typeof a)).join(',')})`);
        return undefined;
      };
    },
    set(o, k: string, v) {
      o[k] = v;
      log.push(`${k}=${typeof v === 'number' ? (Number.isFinite(v) ? v.toFixed(3) : `BAD:${v}`) : String(v)}`);
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log };
}

function compact(lines: { text: string; starts: number[]; end: number }[]): LyricLine[] {
  return lines.map((l, i) => {
    const texts = l.text.split(/\s+/).filter(Boolean);
    const words = texts.map((t, k) => ({ text: t, start: l.starts[k] ?? l.starts[l.starts.length - 1] ?? 0, end: l.starts[k + 1] ?? l.end }));
    return { id: `l${i}`, text: l.text, start: words[0]?.start ?? 0, end: l.end, words };
  });
}

function frame(t: number, lyrics: LyricLine[], patch: Partial<TypographyV2Settings> = {}, W = 1280, H = 720): TypographyFrame<TypographyV2Settings> & { log: string[] } {
  const settings = typographyV2Settings({ typographyV2: { ...patch } });
  const { ctx, log } = fakeCtx(W, H);
  const colors = TYPOGRAPHY_V2_COMBOS.find((c) => c.id === settings.combo) ?? TYPOGRAPHY_V2_COMBOS[0];
  return { ctx, width: W, height: H, timeSec: t, durationSec: 30, lyrics, words: flattenWords(lyrics), settings, seed: settings.seed, colors, style: {} as LyricStyleConfig, exporting: true, backdrop: null, log };
}

const REF = compact(JSON.parse(readFileSync(new URL('../../../scripts/typography/lyrics/typography-v2.json', import.meta.url), 'utf8')).lines);

function finiteScene(f: TypographyFrame<TypographyV2Settings>): void {
  const sc = typographyV2Scene(f);
  assert.ok(Number.isFinite(sc.env));
  for (const { shot } of sc.shots) {
    for (const v of [...shot.cam.pos, ...shot.cam.target, shot.cam.roll ?? 0, shot.focus]) assert.ok(Number.isFinite(v), `camera value ${v}`);
    for (const q of shot.quads) {
      for (let i = 0; i < 16; i++) assert.ok(Number.isFinite(q.model[i]), `quad "${q.text}" model ${q.model[i]}`);
      assert.ok(Number.isFinite(q.size) && q.size > 0, `quad size ${q.size}`);
      assert.ok(Number.isFinite(q.alpha ?? 1), 'quad alpha');
    }
    for (const st of shot.stars) for (let i = 0; i < 16; i++) assert.ok(Number.isFinite(st.model[i]), 'star model');
  }
}

// ---- tests -----------------------------------------------------------------------------------------

test('typography v2: settings normalise (defaults, ranges, choices, unknown combo)', () => {
  assert.deepEqual(typographyV2Settings(undefined), TYPOGRAPHY_V2_DEFAULTS);
  const s = typographyV2Settings({ typographyV2: { intensity: 999, combo: 'nope', seed: 5, layout: 'bogus' as never, pauses: 'hold', bokeh: -4 } });
  assert.equal(s.intensity, 200);
  assert.equal(s.combo, TYPOGRAPHY_V2_DEFAULTS.combo);
  assert.equal(s.seed, 5);
  assert.equal(s.layout, 'cycle');
  assert.equal(s.pauses, 'hold');
  assert.equal(s.bokeh, 0);
  assert.equal(typographyV2Settings({ typographyV2: { layout: 'road' } }).layout, 'road');
});

test('typography v2: module wiring and effects', () => {
  assert.equal(TYPOGRAPHY_V2.id, 'typography-v2');
  assert.equal(TYPOGRAPHY_V2.field, 'typographyV2');
  assert.ok(TYPOGRAPHY_V2.combos.some((c) => c.id === TYPOGRAPHY_V2_DEFAULTS.combo));
  assert.ok(TYPOGRAPHY_V2.fontLoads.length >= 2);
  assert.ok(TYPOGRAPHY_V2.effects.length >= 3);
  for (const e of TYPOGRAPHY_V2.effects) {
    assert.ok(e.hint && e.hint.length < 80, e.id);
    for (const p of e.parts) assert.ok(p.path.startsWith('typographyV2.'), p.path);
  }
});

test('typography v2: the reference transcript gets the reference shot order', () => {
  const kinds = REF.map((l, i) => typographyV2ShotFor(i, l.words.length, 'cycle', TYPOGRAPHY_V2_DEFAULTS.seed));
  assert.deepEqual(kinds, ['star', 'road', 'paragraph', 'caps', 'title']);
  // a forced layout is used when it fits the line, else the cycle picks one that does
  assert.equal(typographyV2ShotFor(0, 4, 'caps', 0), 'caps');
  assert.notEqual(typographyV2ShotFor(0, 1, 'road', 0), 'road');
  assert.equal(typographyV2ShotFor(3, 30, 'cycle', 0), 'paragraph');
});

test('typography v2: frames are pure of time (same frame twice / out of order = same drawing)', () => {
  for (const t of [0.4, 2.5, 8.6, 13.2, 21.4, 23.9, 26.5]) {
    const a = frame(t, REF);
    drawTypographyV2(a);
    const other = frame(t + 3.3, REF);
    drawTypographyV2(other);
    const b = frame(t, REF);
    drawTypographyV2(b);
    assert.ok(a.log.length > 10, `t=${t} draws something`);
    assert.deepEqual(a.log, b.log, `t=${t}`);
    assert.ok(!a.log.some((l) => l.includes('BAD:')), `t=${t} has no NaN / Infinity`);
  }
});

test('typography v2: scenes stay finite for the reference across the whole clip and every layout', () => {
  for (const layout of ['cycle', 'star', 'road', 'paragraph', 'caps', 'title'] as const) {
    for (let t = 0; t <= 30; t += 0.37) finiteScene(frame(t, REF, { layout }));
  }
  // pauses: fade goes black in the reference gaps, hold never does
  assert.equal(typographyV2Scene(frame(5, REF)).env, 0);
  assert.ok(typographyV2Scene(frame(5, REF, { pauses: 'hold' })).env > 0.9);
});

test('typography v2: any lyrics are safe (empty, one word, long lines, odd text, settings extremes)', () => {
  const cases: LyricLine[][] = [
    [],
    compact([{ text: 'hello', starts: [1], end: 2 }]),
    compact([{ text: 'a b', starts: [0.5, 0.6], end: 0.7 }, { text: 'c d e', starts: [0.71, 0.72, 0.73], end: 0.8 }]),
    compact([{ text: Array.from({ length: 30 }, (_, i) => `word${i}`).join(' '), starts: Array.from({ length: 30 }, (_, i) => 1 + i * 0.2), end: 8 }]),
    compact([{ text: "I'm  ¿qué?  💫 —  'em", starts: [2, 2, 2, 2], end: 3 }, { text: 'x', starts: [3], end: 3 }]),
    [{ id: 'w', text: 'no words here', start: 1, end: 3, words: [] }],
    [{ id: 'e', text: '', start: 1, end: 3, words: [{ text: ' ', start: 1, end: 2 }] }],
  ];
  const patches: Partial<TypographyV2Settings>[] = [{}, { intensity: 0, camera: 0, scatter: 0, variety: 0 }, { intensity: 200, camera: 100, bokeh: 100, stars: 0, glow: 0, dof: 100, extrude: 100 }, { pauses: 'hold' }];
  for (const lyr of cases) {
    for (const patch of patches) {
      for (const layout of ['cycle', 'road', 'caps', 'title'] as const) {
        for (const t of [0, 0.55, 0.72, 1.3, 2.2, 3.1, 5, 9]) {
          const f = frame(t, lyr, { ...patch, layout }, 720, 1280);
          finiteScene(f);
          drawTypographyV2(f);
          assert.ok(!f.log.some((l) => l.includes('BAD:')), `NaN at t=${t}`);
        }
      }
    }
  }
});
