/**
 * Regression (2026-12-28, the user: "fix the primo v2 the bottom symbol isn't working or showing at all").
 *
 * Root cause: Watermark v3 (the TikTok stamp) is on by default for Primo v1 (editorial) and Primo v2
 * (kinetic-flip), and so is its "Hide the old handle and symbol" switch (old saves without it read as
 * on too). canvasRenderer took that switch as "no bottom symbol", so the Bottom symbol effect showed
 * on in the Effects list, its size / spin controls moved nothing, and the symbol never drew. The other
 * styles that honour the switch (riri v1 / v2, ilham) only ever hid their text handle. Now the stamp
 * replaces only the old text handle; the bottom symbol follows its own switch.
 *
 * Checked on whole frames from renderLyricFrame (the preview and the export call it) through a canvas
 * that tracks transforms: a path painted centred at (W/2, 0.91 H) is the bottom symbol.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { renderLyricFrame } from './canvasRenderer';
import { presetDefaults } from './styleSettings';
import { classicBottomSymbolShown } from './lyricIntroClassic';
import { tiktokHidesOldMarks } from './tiktokWatermark';

const W = 360;
const H = 640;
const SONG: LyricLine[] = [
  { id: 'a', text: 'hold me and love me', start: 0.4, end: 2.2, words: ['hold', 'me', 'and', 'love', 'me'].map((w, i) => ({ text: w, start: 0.4 + i * 0.35, end: 0.75 + i * 0.35 })) },
  { id: 'b', text: 'just wanna touch you', start: 2.3, end: 4.0, words: ['just', 'wanna', 'touch', 'you'].map((w, i) => ({ text: w, start: 2.3 + i * 0.4, end: 2.7 + i * 0.4 })) },
] as unknown as LyricLine[];

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];

/** Centres (translation of the current matrix) of every path painted in one frame. */
function paintedCentres(style: LyricStyleConfig, t: number, quality: 'export' | 'preview'): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let m: M = [1, 0, 0, 1, 0, 0];
  const stack: Array<[M, Record<string | symbol, unknown>]> = [];
  const props: Record<string | symbol, unknown> = { fillStyle: '#000', strokeStyle: '#000', font: '10px sans-serif', globalAlpha: 1, lineWidth: 1 };
  const api: Record<string, unknown> = {
    save: () => stack.push([m, { ...props }]),
    restore: () => {
      const top = stack.pop();
      if (!top) return;
      m = top[0];
      for (const k of Object.keys(props)) delete props[k];
      Object.assign(props, top[1]);
    },
    translate: (x: number, y: number) => (m = mul(m, [1, 0, 0, 1, x, y])),
    scale: (x: number, y: number) => (m = mul(m, [x, 0, 0, y, 0, 0])),
    rotate: (a: number) => (m = mul(m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0])),
    transform: (a: number, b: number, c: number, d: number, e: number, f: number) => (m = mul(m, [a, b, c, d, e, f])),
    setTransform: (...a: unknown[]) => {
      if (a.length === 6) m = a as M;
      else m = [1, 0, 0, 1, 0, 0];
    },
    resetTransform: () => (m = [1, 0, 0, 1, 0, 0]),
    getTransform: () => ({ a: m[0], b: m[1], c: m[2], d: m[3], e: m[4], f: m[5] }),
    fill: () => (props.globalAlpha as number) > 0.003 && out.push([m[4], m[5]]),
    stroke: () => (props.globalAlpha as number) > 0.003 && out.push([m[4], m[5]]),
    measureText: (s: string) => ({ width: String(s).length * 9, actualBoundingBoxAscent: 14, actualBoundingBoxDescent: 4, actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(s).length * 9, fontBoundingBoxAscent: 16, fontBoundingBoxDescent: 5 }),
    createPattern: () => ({ setTransform: () => undefined }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
    canvas: { width: W, height: H },
  };
  const ctx = new Proxy({}, { get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : () => undefined), set: (_t, k, v) => ((props[k] = v), true), has: () => true });
  renderLyricFrame({ ctx: ctx as never, width: W, height: H, currentTimeSec: t, durationSec: 6, title: '', artist: '', lyrics: SONG, style, timingOffsetMs: 0, ...(quality === 'export' ? { renderQuality: 'export' } : { previewScale: 1, isPlaying: true }) } as never);
  return out;
}

const atSymbol = (pts: Array<[number, number]>) => pts.some(([x, y]) => Math.abs(x - W / 2) < 1 && Math.abs(y - H * 0.91) < 1);

for (const anim of ['kinetic-flip', 'editorial'] as const) {
  test(`${anim}: the bottom symbol draws with the style's defaults (Watermark v3 on, "hide old" on)`, () => {
    const style = { ...presetDefaults(anim), animationStyle: anim, lyricIntro: { enabled: false } } as LyricStyleConfig;
    assert.equal(tiktokHidesOldMarks(style), true, 'the stamp still replaces the old text handle by default');
    assert.equal(classicBottomSymbolShown(style), true);
    for (const q of ['export', 'preview'] as const) for (const t of [0.2, 1.0, 2.6, 3.5]) assert.ok(atSymbol(paintedCentres(style, t, q)), `${anim} ${q} t=${t}: bottom symbol painted`);
  });
  test(`${anim}: an old save (no tiktokWm) and every symbol draw; Bottom symbol off hides it`, () => {
    for (const sym of ['star', 'moon', 'heart', 'sparkle', 'crown'] as const) {
      const style = { ...presetDefaults(anim), animationStyle: anim, tiktokWm: undefined, bottomSymbol: sym, lyricIntro: { enabled: false } } as unknown as LyricStyleConfig;
      assert.ok(atSymbol(paintedCentres(style, 1.0, 'export')), `${anim} ${sym}`);
    }
    const off = { ...presetDefaults(anim), animationStyle: anim, bottomSymbol: 'none', lyricIntro: { enabled: false } } as LyricStyleConfig;
    assert.equal(atSymbol(paintedCentres(off, 1.0, 'export')), false);
  });
}
