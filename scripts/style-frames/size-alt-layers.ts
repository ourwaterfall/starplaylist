/**
 * Dev harness (Text size alternator, Apply to): plays a whole song through the real renderer
 * (renderLyricFrame, the same display lyrics the preview and export draw) with the effect off, on
 * 'Normal words' and on 'Big words', and checks the other layer is untouched: every frame either
 * matches the off frame byte for byte or belongs to the chosen layer's screens (never both).
 *
 *   CANVAS_MOD=/path/node_modules/@napi-rs/canvas npx tsx scripts/style-frames/size-alt-layers.ts <lrclib.json> [fps]
 *
 * Layer of a frame = the renderer's own screens: Primo v2 primoV2BarsLines (verse row / big screen),
 * ourplaylist v2 the plan's line (normal / big). Runs plain and with Word explode (every line) +
 * Closing bars + watermarks on. Prints JSON.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { setScratchCanvasFactory } from '../../src/utils/scratchCanvas';
import { presetDefaults } from '../../src/utils/styleSettings';
import { parseLrc } from '../../src/utils/songProviders';
import { lrcEntriesToRawLines } from '../../src/utils/importPipeline';
import { normalizeLyricLines } from '../../src/utils/lyrics';
import { setSizeAltProbe } from '../../src/utils/sizeAlternator';

const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, GlobalFonts } = napi;
const F = new URL('../../public/fonts/', import.meta.url).pathname;
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Arial Narrow');
GlobalFonts.registerFromPath(F + 'Archivo-ExtraCondensedExtraBold.woff', 'Op2 Lines');
GlobalFonts.registerFromPath(F + 'Anton-Regular.woff', 'Op2 Big');
GlobalFonts.registerFromPath(F + 'Onest-VF.woff2', 'Onest');
setScratchCanvasFactory((w, h) => createCanvas(w, h));
(globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;

const src = JSON.parse(readFileSync(process.argv[2], 'utf8')) as { syncedLyrics: string; duration: number; trackName?: string };
const fps = Number(process.argv[3] ?? 10);
const dur = Number(src.duration) || 120;
const songLyrics = normalizeLyricLines(lrcEntriesToRawLines(parseLrc(src.syncedLyrics), dur) as never, dur);

const { renderLyricFrame } = await import('../../src/utils/canvasRenderer');
const W = 180;
const H = 320;
const cv = createCanvas(W, H);
const ctx = cv.getContext('2d');

type Target = 'off' | 'normal' | 'big';
function styleFor(styleId: 'kinetic-flip' | 'ourplaylist-v2', target: Target, extras: boolean) {
  const base = presetDefaults(styleId) as unknown as Record<string, unknown>;
  const sizeAlt = target === 'off' ? undefined : { on: true, target };
  const wordFx = extras ? { v: 3, explode: { on: true, freq: 'every' }, bars: { on: true }, hideSymbols: false } : undefined;
  const common = { ...base, lyricIntro: { enabled: false }, tiktokWm: extras ? { enabled: true, username: '@starplaylist' } : { enabled: false } };
  if (styleId === 'kinetic-flip') return { ...common, ...(sizeAlt ? { sizeAlt } : {}), ...(wordFx ? { wordFx } : {}) };
  const op = { ...((base.ourplaylist2 as object) || {}), ...(sizeAlt ? { sizeAlt } : {}), ...(wordFx ? { wordFx } : {}), ...(extras ? { wmText: '@ourplaylist', wmShow: true, wmEvery: 1 } : {}) };
  return { ...common, ourplaylist2: op };
}

/** Frame pixels, plus which layers the size alternator was asked about while drawing it. */
function frame(style: unknown, t: number): { px: Buffer; layers: Set<string> } {
  const layers = new Set<string>();
  setSizeAltProbe((layer, applied) => {
    if (applied) layers.add(layer);
  });
  renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: t, durationSec: dur, title: '', artist: '', lyrics: songLyrics, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
  setSizeAltProbe(null);
  return { px: Buffer.from(ctx.getImageData(0, 0, W, H).data), layers };
}

function pngOf(px: Buffer): Buffer {
  const c = createCanvas(W, H);
  const g = c.getContext('2d');
  const id = g.createImageData(W, H);
  id.data.set(px);
  g.putImageData(id, 0, 0);
  return c.toBuffer('image/png');
}

async function run(styleId: 'kinetic-flip' | 'ourplaylist-v2', extras: boolean) {
  const off = styleFor(styleId, 'off', extras);
  const nrm = styleFor(styleId, 'normal', extras);
  const big = styleFor(styleId, 'big', extras);
  const r = { bothAt: [] as number[], frames: 0, changedByNormal: 0, changedByBig: 0, changedByBoth: 0, normalChangedOutsideNormal: 0, bigChangedOutsideBig: 0 };
  for (let i = 0; i < Math.ceil(dur * fps); i++) {
    const t = i / fps;
    const o = frame(off, t);
    const n = frame(nrm, t);
    const b = frame(big, t);
    r.frames++;
    const dn = !n.px.equals(o.px);
    const db = !b.px.equals(o.px);
    if (dn) r.changedByNormal++;
    if (db) r.changedByBig++;
    if (dn && db) {
      r.changedByBoth++;
      r.bothAt.push(+t.toFixed(2));
      if (process.env.DUMP) for (const [k, f] of [['off', o], ['normal', n], ['big', b]] as const) (await import('node:fs')).writeFileSync(`${process.env.DUMP}/${styleId}_${extras ? 'x' : 'p'}_${t.toFixed(2)}_${k}.png`, pngOf(f.px));
    }
    // a changed frame must be one where the renderer applied the effect to that layer only
    if (dn && (!n.layers.has('normal') || n.layers.has('big'))) r.normalChangedOutsideNormal++;
    if (db && (!b.layers.has('big') || b.layers.has('normal'))) r.bigChangedOutsideBig++;
  }
  return r;
}

const out: Record<string, unknown> = { song: src.trackName, lyricLines: songLyrics.length, fps };
for (const styleId of ['kinetic-flip', 'ourplaylist-v2'] as const) {
  out[styleId === 'kinetic-flip' ? 'primo v2' : 'ourplaylist v2'] = { plain: await run(styleId, false), withExplodeBarsWatermarks: await run(styleId, true) };
}
console.log(JSON.stringify(out, null, 1));
process.exit(0);
