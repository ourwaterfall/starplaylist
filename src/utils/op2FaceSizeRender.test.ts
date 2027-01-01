/**
 * ourplaylist v2 Two faces per-face size (v22d, 2027-01-01): the user asked to change BOTH face fonts'
 * sizes on ourplaylist v2. Face A size and Face B size each set the drawn px of their own face's big
 * words, independently of each other (and the shared Font size no longer moves them in Two faces),
 * while the frame's width / height fit still clamps a face that would be too big to fit.
 *
 * Whole frames drawn through the real renderer on a stand-in 2D context that measures like a face
 * (half an em a glyph, 0.7 em ascent, 0.2 em descent) and records the font of every fillText, so the
 * px read here is the px the frame really draws.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { OP2_MAX_W, OP2_VERSION } from './ourplaylist2Style';
import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { presetDefaults } from './styleSettings';

const mk = (id: string, text: string, t0: number, t1: number): LyricLine =>
  ({ id, text, start: t0, end: t1, words: [{ text, start: t0, end: t1 - 0.02, sungEnd: t1 - 0.02 }] }) as LyricLine;
// four one-word big lines: word 0 is Face A, word 1 Face B, word 2 Face A, word 3 Face B
const SONG: LyricLine[] = [mk('a', 'one', 0.5, 2.0), mk('b', 'two', 2.1, 3.6), mk('c', 'three', 3.7, 5.2), mk('d', 'four', 5.3, 6.8)];
const DUR = 8;
const W = 360;
const H = 640;
const T_A = 1.0; // "one" (Face A)
const T_B = 2.6; // "two" (Face B)
const T_FOUR = 5.8; // "four" (Face B, four glyphs: fits at 100 %, too wide at 140 %)

interface Drawn {
  text: string;
  font: string;
}
/** Stand-in 2D context: a face's proportions, and every fillText with the font it was drawn in. */
function fakeCtx(): { ctx: CanvasRenderingContext2D; drawn: Drawn[] } {
  const drawn: Drawn[] = [];
  const props: Record<string | symbol, unknown> = { fillStyle: '#000', strokeStyle: '#000', font: '10px sans-serif', globalAlpha: 1, textAlign: 'left', textBaseline: 'alphabetic' };
  const pxOf = (font: string) => {
    const m = /(\d+(?:\.\d+)?)px/.exec(font);
    return m ? Number(m[1]) : 10;
  };
  const api: Record<string, unknown> = {
    fillText: (text: string) => {
      drawn.push({ text: String(text), font: String(props.font) });
    },
    measureText: (text: string) => {
      const px = pxOf(String(props.font));
      const w = Array.from(String(text)).length * 0.5 * px;
      return { width: w, actualBoundingBoxAscent: 0.7 * px, actualBoundingBoxDescent: 0.2 * px, actualBoundingBoxLeft: 0, actualBoundingBoxRight: w };
    },
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    createPattern: () => ({ setTransform: () => undefined }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
  };
  const ctx = new Proxy(
    {},
    {
      get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : () => undefined),
      set: (_t, k, v) => ((props[k] = v), true),
      has: () => true,
    }
  );
  return { ctx: ctx as never, drawn };
}
const style = (o: Record<string, unknown>): LyricStyleConfig =>
  ({
    ...presetDefaults('ourplaylist-v2'),
    ourplaylist2: { v: OP2_VERSION, bigRule: 'all', reveal: 'word', sweepOn: false, spacingOn: false, wmText: '', symbol: false, decoOn: false, fontRandOn: true, fontRandPick: 'alternate', ...o },
  }) as LyricStyleConfig;

/** The big word's drawn font size (px) at `t`: the largest text in the frame is the big word. */
function bigPx(o: Record<string, unknown>, t: number): number {
  const { ctx, drawn } = fakeCtx();
  renderOurplaylist2Frame({ ctx, width: W, height: H, timeSec: t, lyrics: SONG, style: style(o), durationSec: DUR } as never);
  const pxs = drawn.map((d) => {
    const m = /(\d+(?:\.\d+)?)px/.exec(d.font);
    return m ? Number(m[1]) : 0;
  });
  assert.ok(drawn.length > 0, 'a big word was drawn');
  return Math.max(0, ...pxs);
}
const near = (a: number, b: number, tol = 0.05) => Math.abs(a - b) <= tol;

test('Two faces: Face A size and Face B size each size their own face (independent), the shared Font size does not move them', () => {
  const a100 = bigPx({ fontRandAltASize: 100, fontRandAltBSize: 100 }, T_A);
  const a130 = bigPx({ fontRandAltASize: 130, fontRandAltBSize: 100 }, T_A);
  const b100 = bigPx({ fontRandAltASize: 100, fontRandAltBSize: 100 }, T_B);
  const b70 = bigPx({ fontRandAltASize: 100, fontRandAltBSize: 70 }, T_B);
  assert.ok(a100 > 20 && b100 > 20, `sane sizes ${a100} / ${b100}`);
  // Face A 130 % draws Face A's word 1.3x bigger (the width / height fit is not reached on "one")
  assert.ok(near(a130 / a100, 1.3, 0.005), `Face A 130 %: ${a100} -> ${a130}`);
  // Face B 70 % draws Face B's word 0.7x the size
  assert.ok(near(b70 / b100, 0.7, 0.005), `Face B 70 %: ${b100} -> ${b70}`);
  // independent: Face B's size never changes Face A's word, Face A's size never changes Face B's word
  assert.equal(bigPx({ fontRandAltASize: 130, fontRandAltBSize: 100 }, T_A), a130, 'Face A word unchanged by Face B size');
  assert.equal(bigPx({ fontRandAltASize: 130, fontRandAltBSize: 70 }, T_A), a130, 'Face A word unchanged by Face B size');
  assert.equal(bigPx({ fontRandAltASize: 100, fontRandAltBSize: 70 }, T_B), b70, 'Face B word unchanged by Face A size');
  assert.equal(bigPx({ fontRandAltASize: 130, fontRandAltBSize: 70 }, T_B), b70, 'Face B word unchanged by Face A size');
  // the shared Font size is ignored in Two faces (Face A / Face B sizes rule)
  assert.equal(bigPx({ fontRandAltASize: 130, fontRandAltBSize: 70, fontRandSize: 60 }, T_A), a130);
  assert.equal(bigPx({ fontRandAltASize: 130, fontRandAltBSize: 70, fontRandSize: 140 }, T_A), a130);
  assert.equal(bigPx({ fontRandAltASize: 130, fontRandAltBSize: 70, fontRandSize: 60 }, T_B), b70);
  assert.equal(bigPx({ fontRandAltASize: 130, fontRandAltBSize: 70, fontRandSize: 140 }, T_B), b70);
  // Face B first: the two faces keep their own sizes, only their order changes
  assert.equal(bigPx({ fontRandAltASize: 130, fontRandAltBSize: 70, fontRandAltStart: 'b' }, T_A), b70);
  assert.equal(bigPx({ fontRandAltASize: 130, fontRandAltBSize: 70, fontRandAltStart: 'b' }, T_B), a130);
});

test('Two faces: an oversized face still fits the frame (the width fit clamps it)', () => {
  // "four": four glyphs, half an em each -> 2 em wide at any px. At 100 % the face's height target fits
  // (132.7 px); at 140 % the height target (185.8 px) would be wider than the frame allows, so the
  // width fit takes over: 2 em * px <= W * OP2_MAX_W * 0.96
  const fitW = (W * OP2_MAX_W * 0.96) / 2;
  const p100 = bigPx({ fontRandAltASize: 100, fontRandAltBSize: 100 }, T_FOUR);
  const p140 = bigPx({ fontRandAltASize: 100, fontRandAltBSize: 140 }, T_FOUR);
  assert.ok(p100 < fitW - 1, `100 % fits on its own (${p100} < ${fitW})`);
  assert.ok(near(p140, fitW, 0.05), `140 % clamped to the frame width (${p140} vs ${fitW})`);
  assert.ok(p140 > p100, 'still bigger than 100 %, just not 1.4x');
  assert.ok(p140 < p100 * 1.4 - 1, 'clamped below the unclamped 1.4x');
  // Face A on the same word (Starts with Face A): the same clamp holds for Face A's size
  const a140 = bigPx({ fontRandAltASize: 140, fontRandAltBSize: 100, fontRandAltStart: 'b' }, T_FOUR);
  assert.ok(near(a140, fitW, 0.05), `Face A 140 % clamped too (${a140} vs ${fitW})`);
});

test('Random / In turn still use the shared Font size (unchanged by the per-face sizes)', () => {
  const cycle = (size: number, extra: Record<string, unknown> = {}) => bigPx({ fontRandPick: 'cycle', fontRandList: ['mickten'], fontRandSize: size, fontRandAltASize: 60, fontRandAltBSize: 140, ...extra }, T_A);
  const p60 = cycle(60);
  const p140 = cycle(140);
  assert.ok(near(p140 / p60, 140 / 60, 0.01), `In turn Font size 60 -> 140: ${p60} -> ${p140}`);
  assert.equal(cycle(100, { fontRandAltASize: 60, fontRandAltBSize: 140 }), cycle(100, { fontRandAltASize: 140, fontRandAltBSize: 60 }), 'per-face sizes do nothing in In turn');
});
