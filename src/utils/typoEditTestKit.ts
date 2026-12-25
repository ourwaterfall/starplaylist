/**
 * Test helpers for the typography edit styles: a recording 2D context (counts drawImage calls and
 * remembers the alpha / transform of each) and a scratch-canvas factory built on it, so a renderer
 * runs in node without a canvas library. Used by typographyEditV1..V5Style.test.ts only.
 */
import { setScratchCanvasFactory } from './scratchCanvas';
import type { LyricLine } from '../types/studio';

export interface Rec {
  draws: number;
  fills: number;
  maxAlpha: number;
  texts: string[];
}

export function fakeCtx(W: number, H: number, rec: Rec): CanvasRenderingContext2D {
  const props: Record<string | symbol, unknown> = { globalAlpha: 1, letterSpacing: '0px', imageSmoothingEnabled: true };
  const api: Record<string, unknown> = {
    drawImage: () => {
      rec.draws++;
      rec.maxAlpha = Math.max(rec.maxAlpha, Number(props.globalAlpha));
    },
    fillRect: () => {
      rec.fills++;
    },
    fillText: (s: string) => {
      rec.texts.push(String(s));
    },
    measureText: (s: string) => ({ width: String(s).length * 50, actualBoundingBoxAscent: 70, actualBoundingBoxDescent: 18, actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(s).length * 50 }),
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    createRadialGradient: () => ({ addColorStop: () => undefined }),
    canvas: { width: W, height: H },
  };
  return new Proxy(
    {},
    {
      get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : () => undefined),
      set: (_t, k, v) => ((props[k] = v), true),
      has: () => true,
    }
  ) as unknown as CanvasRenderingContext2D;
}

/** Scratch canvases (sprites, layers) as fake canvases. */
export function useFakeScratch(): void {
  setScratchCanvasFactory((w, h) => {
    const rec: Rec = { draws: 0, fills: 0, maxAlpha: 0, texts: [] };
    const ctx = fakeCtx(w, h, rec);
    return { width: w, height: h, getContext: () => ctx } as unknown as HTMLCanvasElement;
  });
}

/** Lines from [word, start] pairs and an end time. */
export function lines(spec: Array<Array<[string, number] | number>>): LyricLine[] {
  return spec.map((l, i) => {
    const end = l[l.length - 1] as number;
    const ws = l.slice(0, -1) as Array<[string, number]>;
    const words = ws.map(([text, start], k) => ({ text, start, end: ws[k + 1]?.[1] ?? end }));
    return { id: `l${i}`, text: words.map((w) => w.text).join(' '), start: words[0].start, end, words } as unknown as LyricLine;
  });
}

export const SAMPLE: Array<Array<[string, number] | number>> = [
  [['her', 1.0], ['love', 1.4], ['is', 1.8], ['in', 2.1], ['your', 2.4], ['hand', 2.8], 3.4],
  [['you', 3.5], ['lost', 3.8], ['your', 4.2], ['earrings', 4.6], 5.6],
  [['and', 5.8], ['your', 6.1], ['not', 6.5], ['talking', 7.0], 8.2],
  [['cause', 10.0], ['he', 10.3], ['will', 10.6], ['never', 11.0], ['leave', 11.8], 13.0],
];
