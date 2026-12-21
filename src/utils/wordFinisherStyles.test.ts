/**
 * Word finisher in the self-contained styles that lay whole phrases out ahead of time (kenn v1,
 * evxlyrics v1, primo v1 CD, riri v3): the sung word is drawn "per-" -> "perfect-" -> "perfection"
 * from the finished word's left edge, and the layout never moves. Drawn with a recording fake 2D
 * context (no real canvas needed).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { finisherDrawText, lineEndFinisherLyrics, typingFinisherFor } from './wordFinisher';
import { setScratchCanvasFactory } from './scratchCanvas';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { renderKennFrame } from './kennRenderer';
import { renderRiri3Frame } from './riri3Renderer';
import { renderPrimoFrame } from './primoRenderer';
import { renderEvxFrame } from './evxRenderer';

// ---- a recording fake canvas ---------------------------------------------------------------------

interface Drawn {
  text: string;
  x: number;
  y: number;
  /** the canvas it was drawn on (sprites are blitted later) */
  canvas: FakeCanvas;
  /** font px and the transform's x scale (to place the words of a multi-word string) */
  px: number;
  sx: number;
}

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1],
  m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3],
  m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4],
  m[1] * n[4] + m[3] * n[5] + m[5],
];

class FakeCanvas {
  width: number;
  height: number;
  log: Drawn[];
  texts: string[] = [];
  ctx: object;
  constructor(w: number, h: number, log: Drawn[]) {
    this.width = w;
    this.height = h;
    this.log = log;
    this.ctx = fakeCtx(this);
  }
  getContext() {
    return this.ctx;
  }
}

const noop: unknown = new Proxy(function () {}, {
  get: (_t, k) => (k === Symbol.toPrimitive ? () => 0 : noop),
  apply: () => noop,
});

function fakeCtx(canvas: FakeCanvas): object {
  let m: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  const props: Record<string | symbol, unknown> = { font: '10px sans-serif', letterSpacing: '0px', canvas };
  const pxOf = () => parseFloat(String(props.font).match(/([\d.]+)px/)?.[1] ?? '10');
  const record = (text: string, x: number, y: number) => {
    canvas.texts.push(String(text));
    // word sprites (small canvases) are logged when they are blitted, not when they are made
    if (canvas.width !== 1280 || canvas.height !== 720) return;
    canvas.log.push({ text: String(text), x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5], canvas, px: pxOf(), sx: m[0] });
  };
  // a cached word sprite blitted (evx): logged as its text at the sprite's left edge (first strip only)
  const blit = (src: unknown, ...a: number[]) => {
    if (!(src instanceof FakeCanvas) || src === canvas || !src.texts.length) return;
    if (a.length === 8 && a[0] !== 0) return;
    const x = a.length === 8 ? a[4] : a[0];
    const y = a.length === 8 ? a[5] : a[1];
    for (const text of src.texts) canvas.log.push({ text, x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5], canvas, px: 0, sx: m[0] });
  };
  const api: Record<string, unknown> = {
    save: () => stack.push(m.slice() as M),
    restore: () => (m = stack.pop() ?? m),
    setTransform: (a: number | object, b = 0, c = 0, d = 1, e = 0, f = 0) => (m = typeof a === 'number' ? [a, b, c, d, e, f] : [1, 0, 0, 1, 0, 0]),
    resetTransform: () => (m = [1, 0, 0, 1, 0, 0]),
    getTransform: () => ({ a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }),
    translate: (x: number, y: number) => (m = mul(m, [1, 0, 0, 1, x, y])),
    scale: (x: number, y: number) => (m = mul(m, [x, 0, 0, y, 0, 0])),
    rotate: (r: number) => (m = mul(m, [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0])),
    transform: (a: number, b: number, c: number, d: number, e: number, f: number) => (m = mul(m, [a, b, c, d, e, f])),
    fillText: record,
    drawImage: blit,
    strokeText: record,
    measureText: (text: string) => {
      const px = pxOf();
      return { width: Array.from(String(text)).length * px * 0.5, actualBoundingBoxAscent: px * 0.7, actualBoundingBoxDescent: px * 0.2 };
    },
  };
  return new Proxy(
    {},
    {
      get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : typeof k === 'string' && /^[a-z]+[A-Z]|^(fill|stroke|clip|arc|rect|beginPath|closePath|moveTo|lineTo|drawImage|clearRect|fillRect|ellipse|bezierCurveTo|quadraticCurveTo|createRadialGradient|createLinearGradient|createPattern|getImageData|putImageData|setLineDash)$/.test(k) && !(k in props) ? noop : undefined),
      set: (_t, k, v) => {
        props[k] = v;
        return true;
      },
      has: (_t, k) => k in api || k in props || k === 'letterSpacing',
    }
  );
}

// ---- lyrics ----------------------------------------------------------------------------------------

const line = (id: string, words: Array<[string, number, number]>): LyricLine => ({
  id,
  text: words.map((w) => w[0]).join(' '),
  start: words[0][1],
  end: words[words.length - 1][2],
  words: words.map(([text, start, end]) => ({ text, start, end })),
});
const LYRICS = [line('a', [['you', 0.5, 0.8], ['are', 0.8, 1.0], ['perfection', 1.0, 2.2]]), line('b', [['glamorous', 4, 5], ['everything', 5, 6.2]])];

const TYPING = { mode: 'typing' as const, symbol: '-' as const };

function draw(kind: string, t: number, finisher: object | undefined, extra: Partial<LyricStyleConfig> = {}): Drawn[] {
  const log: Drawn[] = [];
  setScratchCanvasFactory((w, h) => new FakeCanvas(w, h, log) as never);
  const main = new FakeCanvas(1280, 720, log);
  const style = { animationStyle: kind, textCase: 'none', blurProfanity: true, ...(finisher ? { finisher } : {}), ...extra } as unknown as LyricStyleConfig;
  const base = { ctx: main.ctx as CanvasRenderingContext2D, width: 1280, height: 720, timeSec: t, lyrics: lineEndFinisherLyrics(LYRICS, style), style, durationSec: 10 };
  if (kind === 'kenn-v1') renderKennFrame(base);
  else if (kind === 'riri-v3') renderRiri3Frame({ ...base, mediaTimeSec: t });
  else if (kind === 'primo-v1') renderPrimoFrame(base);
  else renderEvxFrame(base);
  setScratchCanvasFactory(null);
  return log;
}

/** Every word drawn, with its origin (a multi-word string is split with the fake measure: 0.5 em a character). */
function words(log: Drawn[]): Drawn[] {
  const out: Drawn[] = [];
  for (const d of log) {
    const parts = d.text.split(' ');
    let off = 0;
    for (const w of parts) {
      out.push({ ...d, text: w, x: d.x + d.sx * off });
      off += Array.from(w + ' ').length * d.px * 0.5;
    }
  }
  return out;
}
/** Drawn words that are this word (any case), with their origin. */
const find = (log: Drawn[], word: string) => words(log).filter((d) => d.text.toLowerCase() === word.toLowerCase());

for (const kind of ['kenn-v1', 'riri-v3', 'primo-v1', 'evxlyrics-v1']) {
  test(`${kind}: the sung word finishes "per-" -> "perfect-" -> "perfection" in place`, () => {
    // primo's camera loop and evx's cluster camera move with time, so compare within one frame:
    // "per-" must start where "perfection" starts when that same frame is drawn with the finisher off
    for (const [t, step] of [
      [1.05, 'per-'],
      [1.6, 'perfect-'],
    ] as const) {
      // no decorative whole-word copies here (kenn's faint giant ghost, evx's blurred echoes)
      const only = { kenn: { ghost: false }, evx: { v: 4, echo: false } } as never;
      const on = draw(kind, t, TYPING, only);
      const off = draw(kind, t, undefined, only);
      const a = find(on, step);
      const b = find(off, 'perfection');
      assert.ok(a.length > 0, `${kind} t=${t}: draws "${step}" (drew ${[...new Set(on.map((d) => d.text))].join(' | ')})`);
      assert.ok(b.length > 0, `${kind} t=${t}: draws "perfection" with the finisher off`);
      assert.equal(find(on, 'perfection').length, 0, `${kind} t=${t}: not the whole word yet`);
      {
        // same origin (evx: the sprite's left edge, each sprite padded the same at one size)
        assert.ok(Math.abs(a[a.length - 1].x - b[b.length - 1].x) < 0.01, `${kind} t=${t}: anchored at the word's left edge`);
        assert.ok(Math.abs(a[a.length - 1].y - b[b.length - 1].y) < 0.01, `${kind} t=${t}: same baseline`);
      }
      // the other words never move
      for (const other of ['you', 'are']) {
        const oa = find(on, other).map((d) => d.x.toFixed(2)).join(',');
        const ob = find(off, other).map((d) => d.x.toFixed(2)).join(',');
        assert.equal(oa, ob, `${kind} t=${t}: "${other}" stays put`);
      }
    }
    // finished: the whole word again
    const done = draw(kind, 2.4, TYPING);
    assert.ok(find(done, 'perfection').length > 0, `${kind}: finished word`);
    assert.equal(words(done).some((d) => d.text.endsWith('-')), false, `${kind}: no mark left`);
  });

  test(`${kind}: finisher off draws exactly what it drew before`, () => {
    for (const t of [1.05, 1.6, 4.2, 5.3]) {
      const off = draw(kind, t, undefined).map((d) => `${d.text}@${d.x.toFixed(2)},${d.y.toFixed(2)}`);
      const none = draw(kind, t, { mode: 'none', symbol: '-' }).map((d) => `${d.text}@${d.x.toFixed(2)},${d.y.toFixed(2)}`);
      assert.deepEqual(none, off);
      assert.equal(off.some((d) => /-@/.test(d)), false);
      void 0;
    }
  });

  test(`${kind}: same frame twice draws the same (preview = export)`, () => {
    const a = draw(kind, 5.2, TYPING).map((d) => `${d.text}@${d.x.toFixed(3)},${d.y.toFixed(3)}`);
    const b = draw(kind, 5.2, TYPING).map((d) => `${d.text}@${d.x.toFixed(3)},${d.y.toFixed(3)}`);
    assert.deepEqual(a, b);
  });
}

test('primo v1: the "Fade in" reveal takes no finisher', () => {
  const log = draw('primo-v1', 1.05, TYPING, { primo: { reveal: 'fade' } } as never);
  assert.equal(log.some((d) => d.text.endsWith('-')), false);
});

test('evxlyrics v1: words that fade in (Fade in > 0 ms) take no finisher', () => {
  const log = draw('evxlyrics-v1', 1.05, TYPING, { evx: { v: 4, fadeMs: 200 } } as never);
  assert.equal(log.some((d) => d.text.endsWith('-')), false);
});

test('line-end mark reaches the pre-laid-out styles through their lyrics', () => {
  const st = { finisher: { mode: 'line-end' as const, symbol: '~' as const } };
  const out = lineEndFinisherLyrics(LYRICS, st);
  assert.equal(out[0].words[2].text, 'perfection~');
  assert.equal(out[1].words[1].text, 'everything~');
  assert.equal(lineEndFinisherLyrics(LYRICS, st), out, 'cached: same array every frame');
  assert.equal(lineEndFinisherLyrics(LYRICS, { finisher: TYPING }), LYRICS, 'typing is drawn, not baked in');
  assert.equal(lineEndFinisherLyrics(LYRICS, {}), LYRICS);
});

test('finisherDrawText: style casing, keep mark, masked words stay whole', () => {
  const fin = typingFinisherFor({ finisher: TYPING })!;
  assert.ok(fin);
  assert.equal(typingFinisherFor({}), null);
  assert.equal(typingFinisherFor({ finisher: { mode: 'line-end', symbol: '-' } }), null);
  const up = (s: string) => s.toUpperCase();
  assert.equal(finisherDrawText(fin, 'perfection', 1, 2.2, 0.9, up, '-'), null, 'not reached yet');
  assert.equal(finisherDrawText(fin, 'perfection', 1, 2.2, 1.05, up, '-'), 'PER-');
  assert.equal(finisherDrawText(fin, 'perfection', 1, 2.2, 3, up, '-'), null, 'finished: as laid out');
  assert.equal(finisherDrawText(fin, 'I', 1, 2.2, 1.05, up, '-'), null, 'one syllable: whole');
  const keep = typingFinisherFor({ finisher: { ...TYPING, keepMark: true } })!;
  assert.equal(finisherDrawText(keep, 'perfection', 1, 2.2, 3, up, '-'), 'PERFECTION-');
  // a mask that changes the letters is never undone part way
  const mask = (s: string) => (shouldBlurLyricWord(s, true) ? maskCurseWord(s) : s);
  for (const t of [1.05, 1.5, 1.9]) {
    const shown = finisherDrawText(fin, 'motherfucker', 1, 2, t, mask, '-');
    assert.ok(shown === null || !/uck/i.test(shown), `t=${t}: ${shown}`);
  }
  // a mask that changes the letters before the cut is never undone part way
  const odd = (s: string) => (s === 'perfection' ? 'p********n' : s);
  assert.equal(finisherDrawText(fin, 'perfection', 1, 2.2, 1.05, odd, '-'), null);
});
