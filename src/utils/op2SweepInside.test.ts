/**
 * ourplaylist v2 v21 Line sweep (2026-12-26 feedback: "a deep glow light sweep INSIDE the text, not
 * outside ... sweep smoothly across the text before it finishes"):
 *  - the band is only ever painted onto the glyph layer with source-in (never straight on the frame);
 *  - real pixels (when @napi-rs/canvas is installed, or CANVAS_MOD points at it): a frame with the sweep
 *    differs from the same frame without it only inside the letters (normal line and big word, both
 *    colour options, light and dark screens);
 *  - the opposite colour keeps the render to the pair's two colours; white is the one allowed extra,
 *    and only inside the letters.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { OP2_DEFAULTS, OP2_PALETTES, buildOp2Plan, ourplaylist2Settings, type Ourplaylist2Settings } from './ourplaylist2Style';
import { op2SweepWindow, op2WordGoneAt } from './op2TextFx';
import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { setScratchCanvasFactory } from './scratchCanvas';
import { presetDefaults } from './styleSettings';

const mk = (id: string, text: string, t0: number, step = 0.32, hold = 1.4): LyricLine => {
  const ws = text.split(' ');
  return { id, text, start: t0, end: t0 + ws.length * step + hold, words: ws.map((w, k) => ({ text: w, start: t0 + k * step, end: t0 + (k + 1) * step - 0.02 })) } as LyricLine;
};
const SONG: LyricLine[] = [mk('a', 'i feel you creeping in', 0.6), mk('b', 'tonight', 3.4, 0.3, 1.6), mk('c', 'under neon skies we fall', 5.6), mk('d', 'forever', 8.6, 0.3, 1.6)];
const DUR = 12;
const W = 360;
const H = 640;

function styleOf(extra: Partial<Ourplaylist2Settings>): LyricStyleConfig {
  return { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { ...OP2_DEFAULTS, wmShow: false, endFade: false, sweepOn: true, sweepEvery: 1, sweepTarget: 'both', ...extra } } as LyricStyleConfig;
}

/** Mid-sweep times: [normal line, big word]. */
function midTimes(style: LyricStyleConfig): { normal: number; big: number } {
  const s = ourplaylist2Settings(style);
  const plan = buildOp2Plan(SONG, s, DUR);
  let normal = -1;
  let big = -1;
  for (const l of plan.lines) {
    if (l.big) {
      for (let w = 0; w < l.words.length && big < 0; w++) {
        const win = op2SweepWindow(plan, l, w, s);
        if (win) {
          big = (win.t0 + win.t1) / 2;
          assert.ok(win.t1 <= op2WordGoneAt(l, w) - 0.15 + 1e-9);
        }
      }
    } else if (normal < 0) {
      const win = op2SweepWindow(plan, l, null, s);
      if (win) {
        normal = (win.t0 + win.t1) / 2;
        assert.ok(win.t1 <= l.end - 0.15 + 1e-9);
      }
    }
  }
  assert.ok(normal > 0 && big > 0, `found sweeps ${normal} ${big}`);
  return { normal, big };
}

/** A recording context: logs every gradient fill with its composite op and whether it is a scratch layer. */
function recCtx(log: Array<{ scratch: boolean; op: string }>, scratch: boolean) {
  const props: Record<string | symbol, unknown> = { fillStyle: '#000000', strokeStyle: '#000000', globalAlpha: 1, font: '10px sans-serif', globalCompositeOperation: 'source-over' };
  const noop = () => undefined;
  const fill = () => {
    if ((props.fillStyle as { __grad?: boolean } | null)?.__grad) log.push({ scratch, op: String(props.globalCompositeOperation) });
  };
  const api: Record<string, unknown> = {
    fill,
    fillRect: fill,
    fillText: noop,
    measureText: (t: string) => {
      const px = parseFloat(String(props.font).match(/([\d.]+)px/)?.[1] ?? '10');
      return { width: String(t).length * px * 0.5, actualBoundingBoxAscent: px * 0.7, actualBoundingBoxDescent: px * 0.2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: String(t).length * px * 0.5 };
    },
    getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
    createPattern: () => ({ setTransform: noop }),
    createLinearGradient: () => ({ __grad: true, addColorStop: noop }),
    createRadialGradient: () => ({ __grad: true, addColorStop: noop }),
    isPointInPath: () => false,
  };
  return new Proxy({} as Record<string | symbol, unknown>, {
    get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : noop),
    set: (_t, k, v) => {
      props[k] = v;
      return true;
    },
    has: () => true,
  });
}

test('sweep: the band is painted only on the glyph layer, source-in (never on the frame itself)', () => {
  for (const mode of ['opposite', 'white'] as const) {
    const style = styleOf({ sweepColorMode: mode, symbolOn: false, decoOn: false } as Partial<Ourplaylist2Settings>);
    const { normal, big } = midTimes(style);
    for (const t of [normal, big]) {
      const log: Array<{ scratch: boolean; op: string }> = [];
      setScratchCanvasFactory((w, h) => ({ width: w, height: h, getContext: () => recCtx(log, true) }) as never);
      try {
        renderOurplaylist2Frame({ ctx: recCtx(log, false) as never, width: W, height: H, timeSec: t, lyrics: SONG, style, durationSec: DUR } as never);
      } finally {
        setScratchCanvasFactory(null);
      }
      const sweepFills = log.filter((e) => e.op === 'source-in');
      assert.ok(sweepFills.length >= 1, `${mode} @${t}: the sweep was drawn`);
      assert.ok(sweepFills.every((e) => e.scratch), 'on a scratch layer');
      assert.deepEqual(log.filter((e) => !e.scratch), [], `${mode} @${t}: no gradient is painted on the frame itself`);
    }
  }
});

test('sweep pixels: with vs without the sweep, only pixels inside the letters change (needs @napi-rs/canvas)', (t) => {
  const req = createRequire(import.meta.url);
  let napi: { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D } };
  try {
    napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return;
  }
  setScratchCanvasFactory((w, h) => napi.createCanvas(w, h) as never);
  try {
    const pal = OP2_PALETTES[0].id;
    for (const mode of ['opposite', 'white'] as const) {
      const base = { palette: pal, sweepColorMode: mode, symbolOn: false, decoOn: false, grunge: 0, shadowOn: false } as Partial<Ourplaylist2Settings>;
      const on = styleOf(base);
      const off = styleOf({ ...base, sweepOn: false });
      const { normal, big } = midTimes(on);
      for (const time of [normal, big]) {
        const draw = (style: LyricStyleConfig) => {
          const cv = napi.createCanvas(W, H);
          const ctx = cv.getContext('2d');
          renderOurplaylist2Frame({ ctx, width: W, height: H, timeSec: time, lyrics: SONG, style, durationSec: DUR } as never);
          return ctx.getImageData(0, 0, W, H).data;
        };
        const a = draw(on);
        const b = draw(off);
        // the background colour: the corner pixel of the frame without the sweep
        const bg = [b[0], b[1], b[2]];
        const isText = (i: number) => Math.abs(b[i] - bg[0]) + Math.abs(b[i + 1] - bg[1]) + Math.abs(b[i + 2] - bg[2]) > 6;
        let changed = 0;
        let outside = 0;
        for (let y = 0; y < H; y++) {
          for (let x = 0; x < W; x++) {
            const i = (y * W + x) * 4;
            const d = Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
            if (d <= 3) continue;
            changed++;
            // inside the glyph mask (its anti-aliased edge counts as inside)
            let inMask = false;
            for (let dy = -1; dy <= 1 && !inMask; dy++)
              for (let dx = -1; dx <= 1 && !inMask; dx++) {
                const xx = x + dx;
                const yy = y + dy;
                if (xx >= 0 && yy >= 0 && xx < W && yy < H && isText((yy * W + xx) * 4)) inMask = true;
              }
            if (!inMask) outside++;
          }
        }
        assert.ok(changed > 50, `${mode} @${time.toFixed(2)}: the sweep shows (${changed} px)`);
        assert.equal(outside, 0, `${mode} @${time.toFixed(2)}: ${outside} changed pixels outside the letters`);
      }
    }
  } finally {
    setScratchCanvasFactory(null);
  }
});
