/**
 * Primo v2 "Moving line" (2026-12-29, the user: "add the moving lines to primo v2 ... either for normal
 * words, big words or both"): ourplaylist v2's Moving line (movingLineFx.ts, the same drawing code) on
 * Primo v2, with 'Show line on' = Normal words / Big words / Both (default Both).
 *  - The effect picker row: off by default, the panel's controls write style.movingLine.
 *  - Show line on: a pass only starts on a verse row / a big-word screen (timer and lyric-line modes),
 *    a started pass always finishes, Both = the old schedule exactly.
 *  - Real frames (@napi-rs/canvas, set CANVAS_MOD; Canvas 2D stand-in): off = unchanged frame, on = a
 *    line, the same frame twice and in preview / export, Big words only = the verse-row passes gone.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { MOVING_LINE_DEFAULTS, mlLinePasses, mlPassAt, sanitizeMovingLine, type MovingLineSettings } from './movingLineFx';
import { KINETIC_FLIP_FX } from './styleFx/legacy';
import { fxCtlPatch, fxStylePatch } from './styleFx/types';
import { presetDefaults } from './styleSettings';
import { setScratchCanvasFactory } from './scratchCanvas';
import { primoV2MlPlan } from './primoV2WordFx';
import type { LyricLine, LyricStyleConfig } from '../types/studio';

const ON: MovingLineSettings = { ...MOVING_LINE_DEFAULTS, on: true };
// alternating normal / big screens, 1.2 s each
const plan = { lines: Array.from({ length: 40 }, (_, i) => ({ start: 0.5 + i * 1.2, big: i % 2 === 1 })) };
const screenAt = (t: number) => {
  let at = -1;
  plan.lines.forEach((l, i) => {
    if (l.start <= t) at = i;
  });
  return at;
};

test('Primo v2 picker: Moving line row, off by default, Show line on = Normal / Big / Both (Both default); controls write style.movingLine', () => {
  const rows = KINETIC_FLIP_FX.groups[0].rows;
  const row = rows.find((r) => r.id === 'movingLine');
  assert.ok(row, 'the row is in the Primo v2 effect picker');
  const base = { ...presetDefaults('kinetic-flip') } as LyricStyleConfig;
  const s0 = KINETIC_FLIP_FX.read(base);
  assert.equal(s0.movingLine.on, false);
  assert.equal(s0.movingLine.apply, 'both');
  assert.equal(MOVING_LINE_DEFAULTS.apply, 'both');
  const ctls = [...(row!.main ?? []), ...(row!.more ?? [])];
  const apply = ctls.find((c) => c.key === 'ml_apply');
  assert.ok(apply && apply.t === 'seg');
  assert.deepEqual((apply as { options: Array<[string, string]> }).options, [
    ['normal', 'Normal words'],
    ['big', 'Big words'],
    ['both', 'Both'],
  ]);
  let style = { ...base, ...fxStylePatch(KINETIC_FLIP_FX, base, row!.set(s0, true) as never) } as LyricStyleConfig;
  assert.equal(sanitizeMovingLine(style.movingLine).on, true);
  style = { ...style, ...fxCtlPatch(KINETIC_FLIP_FX, style, apply!, 'big') } as LyricStyleConfig;
  assert.equal(sanitizeMovingLine(style.movingLine).apply, 'big');
  const mat = ctls.find((c) => c.key === 'ml_material')!;
  assert.deepEqual((mat as { options: Array<[string, string]> }).options, [
    ['plain', 'Plain'],
    ['glow', 'Glow'],
    ['star', 'Star line'],
  ]);
  style = { ...style, ...fxCtlPatch(KINETIC_FLIP_FX, style, mat, 'star') } as LyricStyleConfig;
  assert.equal(sanitizeMovingLine(style.movingLine).material, 'star');
  assert.equal(sanitizeMovingLine(style.movingLine).apply, 'big', 'other settings kept');
  // junk falls back
  assert.equal(sanitizeMovingLine({ apply: 'sideways' }).apply, 'both');
});

test('Show line on: passes start only on the chosen screens (timer + lyric-line modes), always finish; Both = unchanged', () => {
  for (const timing of ['interval', 'line'] as const) {
    const starts = (apply: MovingLineSettings['apply']) => {
      const s = { ...ON, timing, apply, every: 2.5 };
      const seen = new Map<number, number>();
      for (let t = 0; t < 48; t += 1 / 60) {
        const p = mlPassAt(s, plan, t);
        if (p && !seen.has(p.start)) seen.set(p.start, p.dur);
        if (p) assert.ok(t - p.start < p.dur, 'inside its pass');
      }
      return [...seen.keys()];
    };
    const both = starts('both');
    const normal = starts('normal');
    const big = starts('big');
    assert.ok(both.length > 6 && normal.length > 2 && big.length > 2, `${timing}: ${both.length} ${normal.length} ${big.length}`);
    for (const st of normal) assert.equal(plan.lines[screenAt(st)].big, false, `${timing}: normal pass on a big screen at ${st}`);
    for (const st of big) assert.equal(plan.lines[screenAt(st)].big, true, `${timing}: big pass on a normal screen at ${st}`);
    // Both = the schedule without the setting (old saves draw exactly what they drew)
    const old = new Set<number>();
    for (let t = 0; t < 48; t += 1 / 60) {
      const p = mlPassAt({ ...ON, timing, every: 2.5 }, { lines: plan.lines.map((l) => ({ start: l.start })) }, t);
      if (p) old.add(p.start);
    }
    assert.deepEqual(both, [...old]);
  }
  // line mode: the kept lines are only those of the chosen kind
  const kept = mlLinePasses(plan, 1, 'big');
  assert.ok(kept.length > 5 && kept.every((p) => plan.lines[p.k].big));
});

// ---- real frames ---------------------------------------------------------------------------------------

type Napi = { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D }; GlobalFonts?: { registerFromPath: (p: string, f: string) => void }; Path2D?: unknown };

function loadNapi(t: { skip: (m: string) => void }): Napi | null {
  try {
    const napi = createRequire(import.meta.url)(process.env.CANVAS_MOD || '@napi-rs/canvas') as Napi;
    const F = new URL('../../public/fonts/', import.meta.url).pathname;
    napi.GlobalFonts?.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Arial Narrow');
    (globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
    setScratchCanvasFactory((cw, ch) => napi.createCanvas(cw, ch) as unknown as HTMLCanvasElement);
    return napi;
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return null;
  }
}

const ln = (id: string, text: string, start: number, wd: number): LyricLine => {
  const words = text.split(' ').map((w, i) => ({ text: w, start: start + i * wd, end: start + (i + 1) * wd }));
  return { id, text, start, end: start + words.length * wd + 0.25, words } as unknown as LyricLine;
};
const SONG: LyricLine[] = Array.from({ length: 10 }, (_, i) => ln(`l${i}`, i % 2 ? 'stay here' : 'late night drive with you', 0.3 + i * 1.5, 0.25));

test('Primo v2 frames: off = unchanged; on = the line drawn, deterministic, preview = export; Big words only skips verse-row passes', async (t) => {
  const napi = loadNapi(t);
  if (!napi) return;
  const { renderLyricFrame } = await import('./canvasRenderer');
  const W = 180;
  const H = 320;
  const frame = (style: LyricStyleConfig, at: number, quality: 'export' | 'preview' = 'export') => {
    const cv = napi.createCanvas(W, H);
    const ctx = cv.getContext('2d');
    renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: at, durationSec: 16, title: 'Song', artist: 'Artist', lyrics: SONG, style, timingOffsetMs: 0, renderQuality: quality } as never);
    return Buffer.from(ctx.getImageData(0, 0, W, H).data);
  };
  const base = { ...presetDefaults('kinetic-flip'), tiktokWm: { enabled: false }, lyricIntro: { enabled: false } } as LyricStyleConfig;
  const off = { ...base, movingLine: { ...MOVING_LINE_DEFAULTS, on: false } } as LyricStyleConfig;
  const on = { ...base, movingLine: { ...MOVING_LINE_DEFAULTS, on: true, material: 'plain', timing: 'interval', every: 2 } } as LyricStyleConfig;
  for (const at of [1.1, 4.4, 7.7]) assert.ok(frame(off, at).equals(frame(base, at)), `off unchanged at ${at}`);
  // a frame in the middle of a pass shows the line
  const ml = sanitizeMovingLine(on.movingLine);
  const mlPlan = primoV2MlPlan(SONG);
  let diff = 0;
  let checked = 0;
  for (let at = 0.5; at < 14; at += 0.37) {
    const p = mlPassAt(ml, mlPlan, at);
    if (!p || at - p.start < p.dur * 0.3 || at - p.start > p.dur * 0.6) continue;
    checked++;
    if (!frame(on, at).equals(frame(base, at))) diff++;
  }
  assert.ok(checked >= 3 && diff >= checked - 1, `the line is drawn (${diff}/${checked})`);
  // deterministic: the same frame twice, after other frames, and in preview vs export
  const f1 = frame(on, 5.05);
  frame(on, 9.3);
  assert.ok(frame(on, 5.05).equals(f1), 'same frame twice');
  assert.ok(frame(on, 5.05, 'preview').equals(f1), 'preview = export');
  // Big words only: wherever the 'both' schedule has a pass that started on a verse row, nothing is drawn
  const onBig = { ...on, movingLine: { ...on.movingLine, apply: 'big' } } as LyricStyleConfig;
  let normalPasses = 0;
  for (let at = 0.5; at < 14; at += 0.29) {
    const p = mlPassAt(ml, mlPlan, at);
    if (!p) continue;
    let si = -1;
    mlPlan.lines.forEach((l, i) => {
      if (l.start <= p.start) si = i;
    });
    if (si >= 0 && !mlPlan.lines[si].big) {
      normalPasses++;
      assert.ok(frame(onBig, at).equals(frame(base, at)), `no verse-row pass with Big words only at ${at.toFixed(2)}`);
    }
  }
  assert.ok(normalPasses > 2);
});
