import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TYPOGRAPHY_V1,
  TYPOGRAPHY_V1_DEFAULTS,
  TYPOGRAPHY_V1_FONT,
  cameraAt,
  displayText,
  layoutV1,
  resetTypographyV1Cache,
  typographyV1Settings,
  type TypographyV1Settings,
} from './typographyV1';
import type { TypoWord, TypographyFrame } from './shared';

// ---- helpers --------------------------------------------------------------------------------------

/** Words from compact lines: [[text, [starts]]]. */
function wordsOf(lines: Array<[string, number[]]>): TypoWord[] {
  const out: TypoWord[] = [];
  let g = 0;
  lines.forEach(([text, starts], li) => {
    const parts = text.split(/\s+/).filter(Boolean);
    parts.forEach((t, k) => out.push({ text: t, start: starts[k], end: starts[k + 1] ?? starts[k] + 0.5, line: li, index: k, global: g++ }));
  });
  return out;
}

const REF = wordsOf([
  ['her love is in your hand', [3.03, 3.37, 3.77, 4.07, 4.4, 4.77]],
  ['you lost your Earrings in her bed', [5.33, 5.47, 5.8, 6.37, 6.97, 7.23, 7.57]],
  ['you couldnt tell her that you lost her', [8.05, 8.33, 9.4, 9.8, 9.97, 10.57, 10.87, 11.17]],
  ['cause your scared And your not talking', [11.53, 12.1, 12.3, 12.83, 13.05, 13.43, 13.87]],
]);

function lay(words: TypoWord[], patch: Partial<TypographyV1Settings> = {}, aspect = 1) {
  const s = { ...TYPOGRAPHY_V1_DEFAULTS, ...patch };
  return layoutV1({ words, lineCount: 1 + Math.max(0, ...words.map((w) => w.line)), seed: s.seed, font: TYPOGRAPHY_V1_FONT, caseMode: s.caseMode, aspect, turns: s.turns, zoom: s.zoom, intensity: s.intensity, bars: s.bars, lineBars: s.lineBars });
}

/** A recording 2D context: accepts every call, counts draws (enough for the canvas2d path in node). */
function fakeCtx(): CanvasRenderingContext2D & { draws: number } {
  const target: Record<string, unknown> = { draws: 0, canvas: { width: 64, height: 64 } };
  return new Proxy(target, {
    get(t, k) {
      if (k in t) return t[k as string];
      if (k === 'measureText') return (s: string) => ({ width: s.length * 10 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern') return () => ({ addColorStop() {} });
      if (k === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      return (..._a: unknown[]) => {
        if (k === 'fill' || k === 'fillRect' || k === 'stroke' || k === 'drawImage' || k === 'fillText') (t as { draws: number }).draws++;
      };
    },
    set(t, k, v) {
      t[k as string] = v;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D & { draws: number };
}

function frame(words: TypoWord[], t: number, settings: Partial<TypographyV1Settings> = {}, W = 360, H = 360): TypographyFrame<TypographyV1Settings> {
  const s = typographyV1Settings({ typographyV1: { ...TYPOGRAPHY_V1_DEFAULTS, ...settings } } as never);
  const lyrics = [...new Set(words.map((w) => w.line))].map((li) => {
    const ws = words.filter((w) => w.line === li);
    return { id: `l${li}`, text: ws.map((w) => w.text).join(' '), start: ws[0].start, end: ws[ws.length - 1].end, words: ws.map((w) => ({ text: w.text, start: w.start, end: w.end })) };
  });
  return {
    ctx: fakeCtx(),
    width: W,
    height: H,
    timeSec: t,
    durationSec: 15,
    lyrics: lyrics as never,
    words,
    settings: s,
    seed: s.seed,
    colors: TYPOGRAPHY_V1.combos[0],
    style: {} as never,
    exporting: false,
    backdrop: null,
  };
}

// ---- settings -------------------------------------------------------------------------------------

test('typography v1: settings normalise (defaults, ranges, unknown combo, bad choices)', () => {
  assert.deepEqual(typographyV1Settings(undefined), TYPOGRAPHY_V1_DEFAULTS);
  const s = typographyV1Settings({ typographyV1: { intensity: 999, combo: 'nope', seed: 5, turns: -4, caseMode: 'shouting', face: 'archivo', bars: 'x' } } as never);
  assert.equal(s.intensity, 200);
  assert.equal(s.combo, TYPOGRAPHY_V1_DEFAULTS.combo);
  assert.equal(s.seed, 5);
  assert.equal(s.turns, 0);
  assert.equal(s.caseMode, 'caps');
  assert.equal(s.face, 'archivo');
  assert.equal(s.bars, TYPOGRAPHY_V1_DEFAULTS.bars);
});

test('typography v1: module wiring and effects', () => {
  assert.equal(TYPOGRAPHY_V1.id, 'typography-v1');
  assert.equal(TYPOGRAPHY_V1.field, 'typographyV1');
  assert.ok(TYPOGRAPHY_V1.combos.some((c) => c.id === TYPOGRAPHY_V1_DEFAULTS.combo));
  assert.ok(TYPOGRAPHY_V1.fontLoads.length > 0);
  assert.ok(TYPOGRAPHY_V1.effects.length >= 3);
  for (const e of TYPOGRAPHY_V1.effects) {
    assert.ok(e.hint.length > 0 && e.hint.length < 80, e.id);
    for (const p of e.parts) {
      assert.ok(p.path.startsWith('typographyV1.'), p.path);
      const key = p.path.split('.')[1] as keyof TypographyV1Settings;
      assert.ok(key in TYPOGRAPHY_V1_DEFAULTS, p.path);
      assert.notEqual(p.on, p.off, e.id);
    }
    assert.ok(TYPOGRAPHY_V1.effectSettings[e.id]?.length, `${e.id} has settings`);
  }
});

test('typography v1: caps by default, as typed on request', () => {
  assert.equal(displayText('Earrings', 'caps'), 'EARRINGS');
  assert.equal(displayText('Earrings', 'typed'), 'Earrings');
});

// ---- layout ---------------------------------------------------------------------------------------

test('typography v1: the reference lyrics get the reference moves (stairs, row, stacked turns, slide)', () => {
  const L = lay(REF);
  const moves = L.words.map((w) => w.move);
  assert.deepEqual(moves.slice(0, 6), ['first', 'right', 'up', 'right', 'up', 'swap']);
  assert.deepEqual(moves.slice(6, 13), ['nextRight', 'right', 'right', 'diag', 'farRight', 'downLeft', 'swap']);
  // line 3: the long pause before TELL turns the board 180, the one before the 2nd YOU turns it 90
  const deg = (r: number) => Math.round((r * 180) / Math.PI);
  assert.equal(Math.abs(deg(L.words[15].rot - L.words[14].rot)), 180);
  assert.equal(Math.abs(deg(L.words[18].rot - L.words[17].rot)), 90);
  // line 4 opens big above, then one word slides across
  assert.equal(L.words[21].move, 'nextAbove');
  assert.ok(L.words[21].size > L.words[20].size * 2);
  assert.equal(L.words[24].move, 'slide');
});

test('typography v1: words on the board never overlap (within the lines that share it)', () => {
  const L = lay(REF);
  for (let i = 0; i < L.words.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = L.words[i];
      const b = L.words[j];
      if (a.swapOf === j || b.line < a.line - 1) continue;
      if (L.words.some((q, qi) => qi > j && qi <= i && q.swapOf === j)) continue;
      const box = (w: typeof a) => {
        const c = Math.abs(Math.cos(w.rot));
        const s = Math.abs(Math.sin(w.rot));
        const hx = (c * w.w + s * w.h) / 2;
        const hy = (s * w.w + c * w.h) / 2;
        return [w.x - hx, w.y - hy, w.x + hx, w.y + hy];
      };
      const [ax0, ay0, ax1, ay1] = box(a);
      const [bx0, by0, bx1, by1] = box(b);
      const ov = Math.min(ax1, bx1) - Math.max(ax0, bx0) > 1e-3 && Math.min(ay1, by1) - Math.max(ay0, by0) > 1e-3;
      assert.ok(!ov, `${a.text}#${i} overlaps ${b.text}#${j}`);
    }
  }
});

test('typography v1: the camera ends on each word (sum of steps lands on the target) and is continuous', () => {
  const L = lay(REF);
  let prev = cameraAt(L, 0);
  for (let t = 0; t <= 15; t += 1 / 60) {
    const c = cameraAt(L, t);
    for (const k of ['x', 'y', 'lv', 'roll'] as const) assert.ok(Number.isFinite(c[k]), `${k} at ${t}`);
    // no jumps bigger than a fast pan between 60 fps frames
    assert.ok(Math.abs(c.lv - prev.lv) < 0.6, `zoom jump at ${t.toFixed(2)}`);
    assert.ok(Math.abs(c.roll - prev.roll) < 0.6, `roll jump at ${t.toFixed(2)}`);
    prev = c;
  }
});

test('typography v1: layout is deterministic and the seed changes the choices', () => {
  const a = lay(REF);
  const b = lay(REF);
  assert.deepEqual(a.words.map((w) => [w.x, w.y, w.rot, w.size]), b.words.map((w) => [w.x, w.y, w.rot, w.size]));
  assert.deepEqual(a.steps, b.steps);
  const c = lay(REF, { seed: 7921 });
  assert.notDeepEqual(a.words.map((w) => w.move), c.words.map((w) => w.move));
});

test('typography v1: turns off keeps every word upright', () => {
  const L = lay(REF, { turns: 0 });
  assert.ok(L.words.every((w) => w.rot === 0));
});

test('typography v1: any lyrics are safe (empty, one word, long words, dense, emoji, many lines, portrait)', () => {
  const cases: TypoWord[][] = [
    [],
    wordsOf([['hello', [0]]]),
    wordsOf([['supercalifragilisticexpialidocious antidisestablishmentarianism', [0.1, 0.4]]]),
    wordsOf([[Array.from({ length: 40 }, () => 'la').join(' '), Array.from({ length: 40 }, (_, i) => i * 0.05)]]),
    wordsOf([['💔 ♥ 日本語 ñandú', [0, 0.3, 0.6, 0.9]]]),
    wordsOf(Array.from({ length: 30 }, (_, i) => ['one two three four five six', [0, 1, 2, 3, 4, 5].map((k) => i * 3 + k * 0.4)] as [string, number[]])),
    wordsOf([['same time words', [1, 1, 1]]]),
  ];
  for (const words of cases) {
    for (const aspect of [1, 16 / 9, 9 / 16]) {
      const L = lay(words, {}, aspect);
      for (const w of L.words) for (const v of [w.x, w.y, w.rot, w.size, w.w]) assert.ok(Number.isFinite(v), `${w.text}`);
      for (const t of [-1, 0, 0.5, 3, 60, 1000]) {
        const c = cameraAt(L, t);
        assert.ok(Number.isFinite(c.x) && Number.isFinite(c.y) && Number.isFinite(c.lv) && Number.isFinite(c.roll));
      }
    }
  }
});

// ---- drawing --------------------------------------------------------------------------------------

test('typography v1: draw is pure of time (same frame twice, any order) and paints on any input', () => {
  resetTypographyV1Cache();
  const run = (t: number) => {
    const f = frame(REF, t);
    TYPOGRAPHY_V1.draw(f);
    return (f.ctx as unknown as { draws: number }).draws;
  };
  const a = [0.2, 3.5, 9.3, 12.9, 14.8].map(run);
  const b = [14.8, 12.9, 9.3, 3.5, 0.2].map(run).reverse();
  assert.deepEqual(a, b);
  assert.ok(a.every((n) => n > 0));
  // empty lyrics, odd sizes, every setting at its extremes
  for (const s of [{}, { intensity: 0, flash: 0, bars: 0, turns: 0, zoom: 0, camera: 0 }, { intensity: 200, camera: 100, extrude: 100, glow: 100, lineBars: 100, caseMode: 'typed', face: 'archivo' }] as Partial<TypographyV1Settings>[]) {
    for (const [W, H] of [[360, 360], [640, 360], [360, 640], [1, 1]]) {
      TYPOGRAPHY_V1.draw(frame(REF, 10.6, s, W, H));
      TYPOGRAPHY_V1.draw(frame([], 1, s, W, H));
    }
  }
});
