/**
 * Dev harness (Word explode): plays a whole song through the real renderer (renderLyricFrame, the same
 * held + split display lyrics the preview and export draw) and counts how many lines actually explode
 * at each frequency setting.
 *
 *   CANVAS_MOD=/path/node_modules/@napi-rs/canvas npx tsx scripts/style-frames/explode-count.ts <lrclib.json> [fps]
 *
 * <lrclib.json> = an LRCLIB /api/get answer (syncedLyrics + duration). The LRC becomes lyric lines the
 * way the app's official-lyrics path does (parseLrc -> lrcEntriesToRawLines -> normalizeLyricLines).
 * Prints JSON: per style (Primo v2, ourplaylist v2) and setting, normal lines, exploding lines, and
 * whether every line / every other / one of every N was honoured.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { setScratchCanvasFactory } from '../../src/utils/scratchCanvas';
import { presetDefaults } from '../../src/utils/styleSettings';
import { parseLrc } from '../../src/utils/songProviders';
import { lrcEntriesToRawLines } from '../../src/utils/importPipeline';
import { normalizeLyricLines } from '../../src/utils/lyrics';
import { explodeWindow, setExplodeProbe, type ExplodeLine } from '../../src/utils/wordFx';

const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, GlobalFonts } = napi;
const F = new URL('../../public/fonts/', import.meta.url).pathname;
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Arial Narrow');
GlobalFonts.registerFromPath(F + 'Archivo-ExtraCondensedExtraBold.woff', 'Op2 Lines');
GlobalFonts.registerFromPath(F + 'Anton-Regular.woff', 'Op2 Big');
setScratchCanvasFactory((w, h) => createCanvas(w, h));
(globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;

const src = JSON.parse(readFileSync(process.argv[2], 'utf8')) as { syncedLyrics: string; duration: number; trackName?: string };
const fps = Number(process.argv[3] ?? 15);
const dur = Number(src.duration) || 120;
export const songLyrics = normalizeLyricLines(lrcEntriesToRawLines(parseLrc(src.syncedLyrics), dur) as never, dur);
if (process.env.LYRICS_OUT) (await import('node:fs')).writeFileSync(process.env.LYRICS_OUT, JSON.stringify(songLyrics, null, 1));

const { renderLyricFrame } = await import('../../src/utils/canvasRenderer');
const W = 180;
const H = 320;
const cv = createCanvas(W, H);
const ctx = cv.getContext('2d');

type Freq = { freq: 'every' | 'other' | 'everyN'; everyN?: number; room?: number };
const SETTINGS: Array<[string, Freq]> = [
  ['every line', { freq: 'every' }],
  ['every other line', { freq: 'other' }],
  ['once every 3 lines', { freq: 'everyN', everyN: 3 }],
];

function styleFor(styleId: 'kinetic-flip' | 'ourplaylist-v2', f: Freq) {
  const base = presetDefaults(styleId) as unknown as Record<string, unknown>;
  const wordFx = { v: 3, explode: { on: true, ...f }, bars: { on: false }, hideSymbols: true };
  return styleId === 'kinetic-flip' ? { ...base, wordFx } : { ...base, ourplaylist2: { ...((base.ourplaylist2 as object) || {}), wordFx } };
}
const frame = (style: unknown, t: number) =>
  renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: t, durationSec: dur, title: '', artist: '', lyrics: songLyrics, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
const pct = (xs: number[], q: number) => (xs.length ? +[...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))].toFixed(3) : null);

function run(styleId: 'kinetic-flip' | 'ourplaylist-v2', f: Freq) {
  // the screens as they are without 'Make room' (one frame is enough: the probe sees every line)
  let orig: readonly ExplodeLine[] = [];
  setExplodeProbe((_h, ls) => (orig = ls));
  frame(styleFor(styleId, { ...f, room: 0 }), 0);
  const style = styleFor(styleId, f);
  let lines: readonly ExplodeLine[] = [];
  const exploded = new Map<number, { dur: number; overrun: number }>();
  setExplodeProbe((hits, ls) => {
    lines = ls;
    for (const h of hits) {
      if (h.age >= h.dur || exploded.has(h.line)) continue;
      const L = ls[h.line];
      const win = explodeWindow(L, { duration: 1.4 });
      exploded.set(h.line, { dur: h.dur, overrun: win && Number.isFinite(L.nextStart) ? Math.max(0, win.end - (L.nextStart as number)) : 0 });
    }
  });
  for (let i = 0; i < Math.ceil(dur * fps); i++) frame(style, i / fps);
  setExplodeProbe(null);
  const pattern = lines.map((_, i) => (exploded.has(i) ? 'X' : '.')).join('');
  const delays = lines.map((l, i) => (Number.isFinite(l.nextStart) && orig[i] && Number.isFinite(orig[i].nextStart) ? (l.nextStart as number) - (orig[i].nextStart as number) : 0)).filter((d) => d > 1e-3);
  const ex = [...exploded.values()];
  return {
    normalLines: lines.length,
    exploding: exploded.size,
    pattern,
    nextScreenDelayed: delays.length,
    delayP50: pct(delays, 0.5),
    delayMax: pct(delays, 1),
    explosionSecP10: pct(ex.map((e) => e.dur), 0.1),
    explosionSecP50: pct(ex.map((e) => e.dur), 0.5),
    overranNextScreen: ex.filter((e) => e.overrun > 1e-3).length,
  };
}

const out: Record<string, unknown> = { song: src.trackName, lyricLines: songLyrics.length, fps };
for (const styleId of ['kinetic-flip', 'ourplaylist-v2'] as const) {
  const r: Record<string, unknown> = {};
  for (const [name, f] of SETTINGS) r[name] = run(styleId, f);
  out[styleId === 'kinetic-flip' ? 'primo v2' : 'ourplaylist v2'] = r;
}
console.log(JSON.stringify(out, null, 1));
process.exit(0);
