/**
 * ourplaylist v2, v19+ effects drawn for real (needs @napi-rs/canvas; set CANVAS_MOD to run): every
 * effect changes the frame only while it acts, the preview and the export draw the same pixels, a
 * frame does not depend on the frames drawn before it, and a save with every effect off draws exactly
 * what it drew before v19. Liquid text v2 draws on WebGL2, which node has not: there the Canvas 2D path
 * draws the same drips (op2Liq2Cover) behind letters that stay as they are.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { OP2_DEFAULTS } from './ourplaylist2Style';
import { renderOurplaylist2Frame } from './ourplaylist2Renderer';
import { setScratchCanvasFactory } from './scratchCanvas';
import { presetDefaults } from './styleSettings';
import { liq2Drips, probeSites } from './op2LiquidFxRender';
import { OP2_LIQUID_DEFAULTS } from './op2LiquidFx';

type Napi = { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D }; GlobalFonts?: { registerFromPath: (p: string, f: string) => void } };

const W = 320;
const H = 180;
const DUR = 9;
const w = (text: string, start: number, end: number, sungEnd = end) => ({ text, start, end, sungEnd });
const SONG = [
  { id: 'a', text: 'i love you', start: 0.5, end: 3, words: [w('i', 0.5, 0.8), w('love', 0.8, 2.3, 2.2), w('you', 2.3, 3, 2.8)] },
  { id: 'b', text: 'BREAK DOWN', start: 3.2, end: 4.6, words: [w('BREAK', 3.2, 3.8, 3.7), w('DOWN', 3.8, 4.6, 4.5)] },
  { id: 'c', text: 'drip drop slowly', start: 4.8, end: 8, words: [w('drip', 4.8, 5.2), w('drop', 5.2, 5.6), w('slowly', 5.6, 8, 6.5)] },
] as unknown as LyricLine[];

function loadNapi(t: { skip: (m: string) => void }): Napi | null {
  try {
    const napi = createRequire(import.meta.url)(process.env.CANVAS_MOD || '@napi-rs/canvas') as Napi;
    const F = new URL('../../public/fonts/', import.meta.url).pathname;
    napi.GlobalFonts?.registerFromPath(F + 'Onest-VF.woff2', 'Onest');
    napi.GlobalFonts?.registerFromPath(F + 'BebasNeue-Regular.woff2', 'OPB Bebas Neue');
    napi.GlobalFonts?.registerFromPath(F + 'ArchivoBlack-Regular.woff2', 'OPB Archivo Black');
    napi.GlobalFonts?.registerFromPath(F + 'BodoniModa-VogueCut-VF.woff2', 'Bodoni Moda');
    return napi;
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return null;
  }
}

function frame(napi: Napi, patch: Record<string, unknown>, time: number, exporting = false): Uint8ClampedArray {
  const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { ...OP2_DEFAULTS, wmShow: false, ...patch } } as LyricStyleConfig;
  const cv = napi.createCanvas(W, H);
  const ctx = cv.getContext('2d');
  renderOurplaylist2Frame({ ctx, width: W, height: H, timeSec: time, lyrics: SONG, style, durationSec: DUR, exporting } as never);
  return ctx.getImageData(0, 0, W, H).data;
}

/** Share of pixels that differ by more than 24 levels in any channel. */
function diff(a: Uint8ClampedArray, b: Uint8ClampedArray, rows?: [number, number], cols?: [number, number]): number {
  let n = 0;
  let all = 0;
  const [y0, y1] = rows ?? [0, H];
  const [x0, x1] = cols ?? [0, W];
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const i = (y * W + x) * 4;
      all++;
      if (Math.abs(a[i] - b[i]) > 24 || Math.abs(a[i + 1] - b[i + 1]) > 24 || Math.abs(a[i + 2] - b[i + 2]) > 24) n++;
    }
  return n / all;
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

const EFFECTS: Array<[string, Record<string, unknown>, number[]]> = [
  ['word extend', { extendOn: true }, [1.6, 2.1]],
  ['word pop', { popOn: true }, [3.3, 3.9]],
];

test('every effect changes the frame while it acts; preview == export; frames do not depend on history', (t) => {
  withNapi(t, (napi) => {
    for (const [name, patch, times] of EFFECTS) {
      for (const time of times) {
        const off = frame(napi, {}, time);
        const on = frame(napi, patch, time);
        assert.ok(diff(off, on) > 0.002, `${name} at ${time}: no visible change`);
        assert.equal(diff(on, frame(napi, patch, time, true)), 0, `${name} at ${time}: preview and export differ`);
      }
      // scrubbing: drawing other frames in between leaves a frame the same
      const a = frame(napi, patch, times[0]);
      frame(napi, patch, times[times.length - 1]);
      frame(napi, patch, 0.2);
      assert.equal(diff(a, frame(napi, patch, times[0])), 0, `${name}: depends on the frames drawn before`);
    }
  });
});

test('a save with every effect off draws exactly what it drew before v19', (t) => {
  withNapi(t, (napi) => {
    // later text effects that are on by default for new saves (light sweep, letter spacing) are effects
    // too: an old save keeps them off (op2TextFx), so "every effect off" turns them off here as well
    const allOff = { extendOn: false, popOn: false, liq2On: false, invertOff: false, sweepOn: false, spacingOn: false };
    for (const time of [0.9, 2.0, 3.4, 5.9, 7.5]) {
      const style = { ...presetDefaults('ourplaylist-v2'), ourplaylist2: { v: 18, wmShow: false } } as LyricStyleConfig;
      const cv = napi.createCanvas(W, H);
      const ctx = cv.getContext('2d');
      renderOurplaylist2Frame({ ctx, width: W, height: H, timeSec: time, lyrics: SONG, style, durationSec: DUR } as never);
      assert.equal(diff(ctx.getImageData(0, 0, W, H).data, frame(napi, allOff, time)), 0, `at ${time}`);
    }
  });
});

test('where each effect draws: the trail right of the word', (t) => {
  withNapi(t, (napi) => {
    const ext = frame(napi, { extendOn: true }, 2.1);
    const plain = frame(napi, {}, 2.1);
    assert.ok(diff(plain, ext, [0, H], [Math.round(W * 0.62), W]) > 0.002, 'trail right of the word');
  });
});

test('Liquid text v2 without WebGL2 (Canvas 2D): the letters stay intact, drips appear below them, every frame on its own', (t) => {
  withNapi(t, (napi) => {
    let dripped = 0;
    for (const patch of [{ liq2On: true }, { liq2On: true, liq2Count: 4, liq2Timing: 'sequential', liq2Length: 200, liq2MaxLen: 4 }]) {
      for (let time = 0.5; time < 8.2; time += 0.1) {
        const off = frame(napi, {}, time);
        const on = frame(napi, patch, time);
        // the text's pixels (far from the background in the clean frame) are all still there
        const bg = [off[0], off[1], off[2]];
        let mask = 0;
        let kept = 0;
        let added = 0;
        for (let i = 0; i < off.length; i += 4) {
          const dOff = Math.abs(off[i] - bg[0]) + Math.abs(off[i + 1] - bg[1]) + Math.abs(off[i + 2] - bg[2]);
          const d = Math.abs(on[i] - off[i]) + Math.abs(on[i + 1] - off[i + 1]) + Math.abs(on[i + 2] - off[i + 2]);
          if (dOff > 150) {
            mask++;
            if (d < 60) kept++;
          } else if (d > 60) added++;
        }
        if (mask) assert.ok(kept / mask >= 0.95, `${JSON.stringify(patch)} at ${time.toFixed(1)}: letters kept ${(kept / mask).toFixed(3)}`);
        if (added > 4) dripped++;
        // preview == export, and a frame does not depend on the frames drawn before it
        if (Math.round(time * 10) % 15 === 0) {
          assert.equal(diff(on, frame(napi, patch, time, true)), 0, `preview == export at ${time}`);
          frame(napi, patch, time + 1.3);
          assert.equal(diff(on, frame(napi, patch, time)), 0, `history-free at ${time}`);
        }
      }
    }
    assert.ok(dripped > 10, `drips drawn on Canvas 2D in ${dripped} frames`);
  });
});

test('Liquid text v2: drip sites over the whole line (no descender), drips deterministic and finite', (t) => {
  withNapi(t, (napi) => {
    const layer = napi.createCanvas(W * 2, H * 2);
    const c = layer.getContext('2d');
    c.font = '700 40px Onest';
    c.fillStyle = '#fff';
    c.fillText('drip drop slowly', 40, 200);
    const w = c.measureText('drip drop slowly').width;
    const runs = [{ text: 'drip drop slowly', x: 40, w, baseline: 200, cap: 29, font: c.font, sq: 1, ls: 0, word: 0 }];
    const pr = probeSites(layer as never, runs, W * 2, H * 2);
    assert.ok(pr.sites.length >= 6, `${pr.sites.length} sites`);
    const xs = pr.sites.map((st) => st.x);
    assert.ok(Math.min(...xs) < 40 + w * 0.2 && Math.max(...xs) > 40 + w * 0.8, 'sites span the line');
    // no site in the middle of a descender (p, y): every site's bottom is at the baseline
    for (const st of pr.sites) {
      assert.ok(Math.abs(st.bottom - 200) < 29 * 0.12, `site at ${st.x} bottom ${st.bottom}`);
      assert.equal(st.word, 0);
      assert.ok(st.contact > 0 && st.wall > 0);
    }
    const s = { ...OP2_LIQUID_DEFAULTS, liq2On: true };
    const used = new Set<number>();
    for (let tt = 0; tt < 8; tt += 1 / 30) {
      const ds = liq2Drips(pr.sites, tt, 0, s, H * 2, 99, 2, undefined, { end: 8 });
      assert.deepEqual(ds, liq2Drips(pr.sites, tt, 0, s, H * 2, 99, 2, undefined, { end: 8 }), 'deterministic');
      for (const d of ds) {
        for (const v of [d.x, d.y, d.g.b1, d.g.rb1, d.g.a1, d.g.sag, d.g.reach, d.g.halfW]) assert.ok(Number.isFinite(v), 'finite');
        used.add(Math.round(d.x));
      }
    }
    assert.ok(used.size >= 4, `drips from ${used.size} letters`);
    assert.equal(liq2Drips(pr.sites, 7.99, 0, s, H * 2, 99, 2, undefined, { end: 8 }).length, 0, 'all over before the text leaves');
  });
});

test('word extend (drawn): only the genuinely held word extends; normal words draw exactly as with it off', (t) =>
  withNapi(t, (napi) => {
    // song median 0.5 s: "love" (sung 1.4 s) is held; i / you / BREAK / DOWN / drip / drop (0.3-0.7 s) are not
    for (const at of [0.6, 2.5, 2.9, 3.4, 4.0, 5.0, 5.4]) {
      assert.equal(diff(frame(napi, { extendOn: true }, at), frame(napi, {}, at)), 0, `a normal word at ${at} s is untouched`);
    }
    assert.ok(diff(frame(napi, { extendOn: true }, 1.6), frame(napi, {}, 1.6)) > 0.003, 'the held "love" extends');
    // a higher ratio / floor switches it off
    assert.equal(diff(frame(napi, { extendOn: true, extendRatio: 4 }, 1.6), frame(napi, {}, 1.6)), 0);
    assert.equal(diff(frame(napi, { extendOn: true, extendMinSec: 2 }, 1.6), frame(napi, {}, 1.6)), 0);
  }));

test('word extend (drawn): the repeated letters are full-strength ink by default, the opacity setting dims them; same time = same frame', (t) =>
  withNapi(t, (napi) => {
    const fx = { extendOn: true, invertOff: true };
    const at = 2.1; // "love" held 0.8 - 2.2 s: the row has stopped
    const full = frame(napi, fx, at);
    const half = frame(napi, { ...fx, extendAlpha: 50 }, at);
    const px = (a: Uint8ClampedArray, x: number, y: number) => [a[(y * W + x) * 4], a[(y * W + x) * 4 + 1], a[(y * W + x) * 4 + 2]];
    const bg = px(full, 2, 2);
    const dist = (c: number[]) => Math.max(Math.abs(c[0] - bg[0]), Math.abs(c[1] - bg[1]), Math.abs(c[2] - bg[2]));
    const band: [number, number] = [Math.round(H * 0.45), Math.round(H * 0.57)];
    // pixels that are ink in the full frame: in the half frame most of them are half way
    let inkN = 0;
    let fullStrong = 0;
    let halfMid = 0;
    let inkD = 0;
    for (let y = band[0]; y < band[1]; y++) for (let x = 0; x < W; x++) inkD = Math.max(inkD, dist(px(full, x, y)));
    for (let y = band[0]; y < band[1]; y++)
      for (let x = Math.round(W * 0.2); x < Math.round(W * 0.8); x++) {
        const d = dist(px(full, x, y));
        if (d < inkD * 0.9) continue;
        inkN++;
        fullStrong++;
        const h = dist(px(half, x, y)) / inkD;
        if (h > 0.35 && h < 0.65) halfMid++;
      }
    assert.ok(inkN > 200, `a long row of ink: ${inkN}`);
    assert.ok(halfMid / inkN > 0.5, `at 50 % most of the row is half strength (${(halfMid / inkN).toFixed(2)})`);
    assert.ok(fullStrong === inkN);
    // deterministic from the song time, whatever was drawn before
    const m1 = frame(napi, { extendOn: true }, 1.3);
    frame(napi, { extendOn: true }, 2.0);
    assert.equal(diff(m1, frame(napi, { extendOn: true }, 1.3)), 0);
    assert.equal(diff(frame(napi, { extendOn: true }, 1.3, true), m1), 0, 'preview == export');
  }));
