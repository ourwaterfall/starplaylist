/**
 * ilham v5 auto invert, drawn through the real renderer with a recording fake 2D context (no real
 * canvas): on every word, every syllable step and every word-finisher step everything swaps —
 * background fill, the video (negative), the text, its glow and shadow, and the watermark. The first
 * word stays normal.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { ILHAM_V5_DEFAULTS } from './ilhamV5Style';
import { renderIlhamV5Frame } from './ilhamV5Renderer';
import { setScratchCanvasFactory } from './scratchCanvas';

type Rgb = [number, number, number];
const css = (c: Rgb, a = 1) => `rgba(${Math.round(c[0])}, ${Math.round(c[1])}, ${Math.round(c[2])}, ${Math.max(0, Math.min(1, a)).toFixed(3)})`;
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];

interface Fill {
  text: string;
  fillStyle: string;
  shadowColor: string;
}
class FakeCanvas {
  width: number;
  height: number;
  fills: Fill[] = [];
  rects: Array<{ fillStyle: unknown }> = [];
  images: Array<{ filter: string }> = [];
  ctx: unknown;
  constructor(w: number, h: number) {
    this.width = w;
    this.height = h;
    this.ctx = fakeCtx(this);
  }
  getContext() {
    return this.ctx;
  }
}
function fakeCtx(canvas: FakeCanvas): unknown {
  const props: Record<string, unknown> = {
    font: '10px sans-serif',
    letterSpacing: '0px',
    filter: 'none',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    fillStyle: '#000000',
    textBaseline: 'alphabetic',
    textAlign: 'left',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
  };
  const api: Record<string, unknown> = {
    save: () => {},
    restore: () => {},
    setTransform: () => {},
    translate: () => {},
    scale: () => {},
    clearRect: () => {},
    resetTransform: () => {},
    fillRect: () => canvas.rects.push({ fillStyle: props.fillStyle }),
    drawImage: () => canvas.images.push({ filter: String(props.filter) }),
    fillText: (text: string) => canvas.fills.push({ text: String(text), fillStyle: String(props.fillStyle), shadowColor: String(props.shadowColor) }),
    measureText: (text: string) => {
      const px = parseFloat(String(props.font).match(/([\d.]+)px/)?.[1] ?? '10');
      return { width: Array.from(String(text)).length * px * 0.45, actualBoundingBoxAscent: px * 0.72, actualBoundingBoxDescent: px * 0.2 };
    },
    createRadialGradient: () => ({ addColorStop: () => {} }),
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createPattern: () => ({}),
  };
  return new Proxy(
    {},
    {
      get: (_t, k) => {
        if (typeof k !== 'string') return undefined;
        return k in api ? api[k] : k in props ? props[k] : () => undefined;
      },
      set: (_t, k, v) => {
        if (typeof k === 'string') props[k] = v;
        return true;
      },
      has: (_t, k) => k in api || k in props || k === 'letterSpacing',
    }
  );
}

const line = (text: string, starts: number[], end: number): LyricLine => {
  const parts = text.split(' ');
  return { id: `l${starts[0]}`, text, start: starts[0], end, words: parts.map((w, i) => ({ text: w, start: starts[i], end: starts[i + 1] ?? end })) };
};
const LYRICS = [line('you are perfection', [0.5, 0.8, 1.0], 2.2)];

function draw(t: number, ilhamV5: object = {}, finisher?: object, video = false): FakeCanvas {
  setScratchCanvasFactory(() => null as never);
  const main = new FakeCanvas(1280, 720);
  const style = { animationStyle: 'ilham-v5', blurProfanity: false, ilhamV5: { ...ILHAM_V5_DEFAULTS, wmText: '@me', ...ilhamV5 }, ...(finisher ? { finisher } : {}) } as unknown as LyricStyleConfig;
  const backdropVideo = video ? ({ readyState: 3, videoWidth: 640, videoHeight: 480 } as unknown as HTMLVideoElement) : null;
  renderIlhamV5Frame({ ctx: main.ctx as CanvasRenderingContext2D, width: 1280, height: 720, timeSec: t, lyrics: LYRICS, style, durationSec: 10, backdropVideo });
  setScratchCanvasFactory(null);
  return main;
}
const fillsOf = (c: FakeCanvas, text: string) => c.fills.filter((f) => f.text === text);
/** Every draw of each text uses the expected ink (glow / shadow passes draw the same fill). */
function assertInk(c: FakeCanvas, texts: string[], expected: string) {
  for (const text of texts) {
    const f = fillsOf(c, text);
    assert.ok(f.length > 0, `"${text}" is drawn (drew ${[...new Set(c.fills.map((x) => x.text))].join(' | ')})`);
    for (const x of f) assert.equal(x.fillStyle, expected, `"${text}" ink`);
  }
}
const shadowColours = (c: FakeCanvas, text: string) => new Set(fillsOf(c, text).map((f) => f.shadowColor));

test('auto invert: the first word is normal, the second swaps everything, the third swaps back', () => {
  // word 1 "you" (0.5): normal — black background, white words, white watermark
  const a = draw(0.6);
  assert.equal(a.rects[0].fillStyle, css(BLACK), 'background black');
  assertInk(a, ['you'], css(WHITE));
  assertInk(a, ['@me'], css(WHITE));
  assert.ok(shadowColours(a, 'you').has(css(WHITE, 0.26)), 'glow in the text colour');
  assert.ok(shadowColours(a, 'you').has(css(BLACK, 0.85 * (ILHAM_V5_DEFAULTS.shadow / 100))), 'dark shadow under light letters');
  // word 2 "are" (0.8): inverted — white background, black words, black watermark, white glow & shadow
  const b = draw(0.9);
  assert.equal(b.rects[0].fillStyle, css(WHITE), 'background white');
  assertInk(b, ['you', 'are'], css(BLACK));
  assertInk(b, ['@me'], css(BLACK));
  assert.ok(shadowColours(b, 'you').has(css(BLACK, 0.26)), 'glow follows the inverted ink');
  assert.ok(shadowColours(b, 'you').has(css(WHITE, 0.85 * (ILHAM_V5_DEFAULTS.shadow / 100))), 'shadow follows the inverted ink');
  // word 3 "perfection" (1.0): back to normal
  const c = draw(1.1);
  assert.equal(c.rects[0].fillStyle, css(BLACK), 'background black again');
  assertInk(c, ['you', 'are'], css(WHITE));
  assert.ok(c.fills.some((f) => f.text.startsWith('per') && f.fillStyle === css(WHITE)), 'new word white again');
  assertInk(c, ['@me'], css(WHITE));
});

test('auto invert: each syllable step and each word-finisher step swaps too', () => {
  // syllable typing (default): "per–" at 1.0 (3rd word, normal), "perfect–" at 1.4 (inverted), "perfection" at 1.8 (normal)
  const s1 = draw(1.05);
  assertInk(s1, ['per\u2013'], css(WHITE));
  assert.equal(s1.rects[0].fillStyle, css(BLACK));
  const s2 = draw(1.45);
  assertInk(s2, ['perfect\u2013'], css(BLACK));
  assert.equal(s2.rects[0].fillStyle, css(WHITE), 'background inverted on the syllable step');
  assertInk(s2, ['@me'], css(BLACK));
  const s3 = draw(1.85);
  assertInk(s3, ['perfection'], css(WHITE));
  assert.equal(s3.rects[0].fillStyle, css(BLACK));
  // typing word finisher: "per-" (1.0, normal), "perfect-" (~1.39, inverted), "perfection" (~1.81, normal)
  const fin = { mode: 'typing', symbol: '-' };
  const f1 = draw(1.05, {}, fin);
  assertInk(f1, ['per-'], css(WHITE));
  const f2 = draw(1.45, {}, fin);
  assertInk(f2, ['perfect-'], css(BLACK));
  assert.equal(f2.rects[0].fillStyle, css(WHITE), 'background inverted on the finisher step');
  const f3 = draw(1.85, {}, fin);
  assertInk(f3, ['perfection'], css(WHITE));
  assert.equal(f3.rects[0].fillStyle, css(BLACK));
});

test('auto invert: by line, or off, and the video turns into its negative', () => {
  // line mode: the whole line (all words in at once) stays normal until the next line
  const lm = draw(1.1, { invertBy: 'line', reveal: 'line' });
  assert.equal(lm.rects[0].fillStyle, css(BLACK), 'line mode: first line normal');
  assertInk(lm, ['you', 'are'], css(WHITE));
  // off: the second word does not swap
  const off = draw(0.9, { autoInvert: false });
  assert.equal(off.rects[0].fillStyle, css(BLACK), 'auto invert off: background stays');
  assertInk(off, ['you', 'are'], css(WHITE));
  // the video is graded and then inverted on the inverted word only
  const v1 = draw(0.6, {}, undefined, true);
  assert.ok(v1.images.length > 0, 'video drawn');
  assert.ok(!v1.images[0].filter.includes('invert'), 'normal word: video not inverted');
  assert.ok(v1.images[0].filter.includes('grayscale'), 'video still graded');
  const v2 = draw(0.9, {}, undefined, true);
  assert.ok(v2.images[0].filter.includes('invert(100%)'), `inverted word: video negative (${v2.images[0].filter})`);
});
