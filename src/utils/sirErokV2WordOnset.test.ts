/**
 * sir.erok v2 "white word glitch" regression, drawn for real (needs @napi-rs/canvas; set CANVAS_MOD to
 * run): on the frames where a new word appears, the text region must not get brighter or more covered
 * than the same words a moment later (the steady state). v6 drew a 12-copy source-over smear plus the
 * block at its old, larger size on each word's first frame, and the camera glow pushed the smear's grey
 * edges to white: ~2.9x the steady brightness. Checked at 30 and 60 fps, 4:3 and 9:16, preview and export.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { SIR_EROK_V2_DEFAULTS } from './sirErokV2Style';
import { renderSirErokV2Frame } from './sirErokV2Renderer';
import { setScratchCanvasFactory } from './scratchCanvas';
import { presetDefaults } from './styleSettings';

type Napi = { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D }; GlobalFonts?: { registerFromPath: (p: string, f: string) => void } };

const DUR = 6;
const w = (text: string, start: number, end: number) => ({ text, start, end });
// words held >= 0.3 s so each has a steady state with the same words on screen
const SONG = [
  { id: 'a', text: 'I like hanging with', start: 0.5, end: 2.1, words: [w('I', 0.5, 0.8), w('like', 0.8, 1.1), w('hanging', 1.1, 1.5), w('with', 1.5, 2.1)] },
  { id: 'b', text: 'Crazy fans', start: 2.2, end: 3.4, words: [w('Crazy', 2.2, 2.8), w('fans', 2.8, 3.4)] },
  { id: 'c', text: 'Screaming my name', start: 3.5, end: 5.2, words: [w('Screaming', 3.5, 3.9), w('my', 3.9, 4.3), w('name', 4.3, 5.2)] },
] as unknown as LyricLine[];
const ONSETS = SONG.flatMap((l) => (l as unknown as { words: { start: number }[] }).words.map((x) => x.start));

function loadNapi(t: { skip: (m: string) => void }): Napi | null {
  try {
    const napi = createRequire(import.meta.url)(process.env.CANVAS_MOD || '@napi-rs/canvas') as Napi;
    const F = new URL('../../public/fonts/', import.meta.url).pathname;
    napi.GlobalFonts?.registerFromPath(F + 'Roboto-Typo-VF.woff2', 'TypoEdit Roboto');
    napi.GlobalFonts?.registerFromPath(F + 'ZillaSlab-600.woff2', 'Erok2 Slab');
    return napi;
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return null;
  }
}

/** Text-region stats of one frame: mean luma and share of pixels brighter than 128. */
function textStats(napi: Napi, W: number, H: number, patch: Record<string, unknown>, time: number, exporting: boolean): { lum: number; cov: number } {
  const style = { ...presetDefaults('sir-erok-v2'), sirErokV2: { ...SIR_EROK_V2_DEFAULTS, introSec: 0, ...patch } } as LyricStyleConfig;
  const cv = napi.createCanvas(W, H);
  const ctx = cv.getContext('2d');
  renderSirErokV2Frame({ ctx, width: W, height: H, timeSec: time, lyrics: SONG, style, durationSec: DUR, exporting } as never);
  const d = ctx.getImageData(0, 0, W, H).data;
  // landscape: the text sits left of the CD; portrait: below it
  const [x0, x1, y0, y1] = W > H ? [0, Math.round(W * 0.55), 0, H] : [0, W, Math.round(H * 0.62), H];
  let sum = 0;
  let bright = 0;
  let n = 0;
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      sum += l;
      if (l > 128) bright++;
      n++;
    }
  return { lum: sum / n, cov: bright / n };
}

/** Worst onset-vs-steady ratio over all onsets: the onset frames (first 1/15 s) against 0.15-0.25 s later. */
function worstOnset(napi: Napi, W: number, H: number, fps: number, patch: Record<string, unknown>, exporting: boolean) {
  let lum = 0;
  let cov = 0;
  for (const s0 of ONSETS) {
    const f0 = Math.ceil(s0 * fps - 1e-6);
    const onF = Array.from({ length: Math.max(2, Math.round(fps / 15)) }, (_, i) => f0 + i);
    const stF = [0.15, 0.2, 0.25].map((d) => f0 + Math.round(d * fps));
    const on = onF.map((f) => textStats(napi, W, H, patch, f / fps, exporting));
    const st = stF.map((f) => textStats(napi, W, H, patch, f / fps, exporting));
    const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const stL = med(st.map((x) => x.lum));
    const stC = med(st.map((x) => x.cov));
    lum = Math.max(lum, Math.max(...on.map((x) => x.lum)) / Math.max(1e-6, stL));
    cov = Math.max(cov, Math.max(...on.map((x) => x.cov)) / Math.max(1e-6, stC));
  }
  return { lum, cov };
}

function withNapi(t: { skip: (m: string) => void }, fn: (napi: Napi) => void) {
  const napi = loadNapi(t);
  if (!napi) return;
  setScratchCanvasFactory((cw, ch) => napi.createCanvas(cw, ch) as never);
  try {
    fn(napi);
  } finally {
    setScratchCanvasFactory(null);
  }
}

// the camera (riri v1 zoom / roll, CD loop) and its glow keep moving between the onset and the steady
// frames, which alone moves these ratios by up to ~10 %; v6 was ~2.9x brightness, ~3.2x coverage
const MAX_RATIO = 1.2;

test('a new word pops in clean: no white flash, smear or oversized block on its first frames (defaults)', (t) => {
  withNapi(t, (napi) => {
    for (const [W, H] of [[320, 240], [240, 427]] as const)
      for (const fps of [30, 60])
        for (const exporting of [false, true]) {
          const r = worstOnset(napi, W, H, fps, {}, exporting);
          const tag = `${W}x${H} ${fps} fps ${exporting ? 'export' : 'preview'}`;
          assert.ok(r.lum < MAX_RATIO, `${tag}: onset brightness ${r.lum.toFixed(2)}x steady`);
          assert.ok(r.cov < MAX_RATIO, `${tag}: onset coverage ${r.cov.toFixed(2)}x steady`);
        }
  });
});

test('the optional word blur never brightens: an average of shifted copies drawn after the camera glow', (t) => {
  withNapi(t, (napi) => {
    for (const kick of [100, 200]) {
      const r = worstOnset(napi, 320, 240, 30, { wordKick: kick }, true);
      assert.ok(r.lum < MAX_RATIO, `kick ${kick}: onset brightness ${r.lum.toFixed(2)}x steady`);
    }
  });
});
