/**
 * Dev harness: the TikTok watermark (Watermark v3) on every style that has it, across a lyric run with
 * an intro, a short line, a gap, a big single word, a long line, another gap and a one-word line, at
 * 9:16 and 16:9. Writes one contact sheet per style (two rows: 9:16, 16:9) plus stats.json (where the
 * stamp sat against the text box the renderer reported, per frame).
 *   CANVAS_MOD=/path/to/node_modules/@napi-rs/canvas npx tsx scripts/style-frames/watermark-sheet.ts <outDir> [style,...]
 * WM_SHOW=always|every|... overrides the stamp's "When it shows"; WM_DEBUG=1 outlines the reported text box.
 * Frames are rendered as a continuous 30 fps stream (like an export), and the sheet keeps the sample times.
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setScratchCanvasFactory } from '../../src/utils/scratchCanvas';
import { presetDefaults } from '../../src/utils/styleSettings';
import type { LyricAnimationStyle, LyricLine } from '../../src/types/studio';
import { line, timed } from './lyrics';

const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, GlobalFonts } = napi;
const F = new URL('../../public/fonts/', import.meta.url).pathname;
for (const [file, fam] of [
  ['LiberationSansNarrow-Regular.ttf', 'Arial Narrow'],
  ['LiberationSansNarrow-Bold.ttf', 'Liberation Sans Narrow'],
  ['LiberationSans-Regular.woff2', 'Cadence Arial'],
  ['LiberationSans-Bold.woff2', 'Cadence Arial'],
  ['LeagueGothic-Regular.woff2', 'League Gothic'],
  ['Onest-VF.woff2', 'Onest'],
  ['Allison-Regular.woff2', 'Allison'],
  ['BerkshireSwash-Regular.woff2', 'Berkshire Swash'],
  ['PlayfairDisplay-VF.woff2', 'Playfair Display'],
  ['BodoniModa-VogueCut-VF.woff2', 'Bodoni Moda'],
  ['Archivo-ExtraCondensedExtraBold.woff', 'Op2 Lines'],
  ['Anton-Regular.woff', 'Op2 Big'],
  ['BebasNeue-Regular.woff2', 'OPB Bebas Neue'],
  ['Italianno-Regular.woff2', 'Thunder Script'],
  ['CormorantGaramond-Bold.woff2', 'Thunder Serif'],
  ['Sacramento-Regular.ttf', 'Thunder1 Hand'],
  ['Mickten.woff2', 'Mickten'],
  ['CedarvilleCursive-Regular.ttf', 'Primo Hand'],
] as const) {
  try {
    GlobalFonts.registerFromPath(F + file, fam);
  } catch {
    /* optional */
  }
}
setScratchCanvasFactory((w, h) => createCanvas(w, h));
(globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;

const outDir = process.argv[2];
mkdirSync(outDir, { recursive: true });
const ALL: LyricAnimationStyle[] = ['editorial', 'kinetic-flip', 'primo-v1', 'kenn-v1', 'rincvz-v1', 'natlusmd-v1', 'evxlyrics-v1', 'thunderclouds-v1', 'thunderclouds-v2', 'ourplaylist-v2', 'riri-v1', 'riri-v2', 'riri-v3', 'rain-lyrics-v1', 'ilham-v5', 'sir-erok-v1'];
const styles = (process.argv[3] ? process.argv[3].split(',') : ALL) as LyricAnimationStyle[];

export const WM_LYRICS: LyricLine[] = [
  line('we were young', 1.5, 0.3),
  timed('FOREVER', [4.0], 5.4),
  line('i keep on running through the city lights tonight', 5.6, 0.25),
  line('hey', 9.5, 0.8),
];
/** intro, line (2 words in), line done, gap, big word, long line x3, gap, one word */
const SAMPLES = [0.8, 1.9, 2.4, 3.3, 4.6, 5.9, 6.8, 7.9, 9.0, 9.9];
const FPS = 30;
const T_END = 10.4;

function patch(id: LyricAnimationStyle): Record<string, unknown> {
  const p: Record<string, unknown> = { watermarkText: 'starplaylist' };
  const base = presetDefaults(id) as unknown as Record<string, Record<string, unknown> | undefined>;
  const tw: Record<string, unknown> = { ...(base.tiktokWm ?? {}), username: 'starplaylist' };
  if (process.env.WM_SHOW) tw.show = process.env.WM_SHOW;
  if (id === 'sir-erok-v1') tw.enabled = true;
  p.tiktokWm = tw;
  if (id === 'ourplaylist-v2') p.ourplaylist2 = { ...(base.ourplaylist2 ?? {}), wmMode: 'v3' };
  if (id === 'rain-lyrics-v1') p.rainLyricsV1 = { ...(base.rainLyricsV1 ?? {}), wmMode: 'v3', wmShow: true };
  if (id === 'ilham-v5') p.ilhamV5 = { ...(base.ilhamV5 ?? {}), wmPos: 'lyrics', wmShow: true };
  return p;
}

const { renderLyricFrame } = await import('../../src/utils/canvasRenderer');
const tk = await import('../../src/utils/tiktokWatermark');
await (await import('../../src/utils/thunder1Lazy')).preloadThunder1();

function inkBox(st: Record<string, unknown>, W: number, H: number, t: number): { x0: number; y0: number; x1: number; y1: number } | null {
  const off = { ...st, tiktokWm: { ...(st.tiktokWm as object), enabled: false } };
  const grab = (lyr: LyricLine[]) => {
    const cv = createCanvas(W, H);
    const c = cv.getContext('2d');
    renderLyricFrame({ ctx: c, width: W, height: H, currentTimeSec: t, durationSec: 12, title: '', artist: '', lyrics: lyr, style: off, timingOffsetMs: 0, renderQuality: 'export' } as never);
    return c.getImageData(0, 0, W, H).data as Uint8ClampedArray;
  };
  const a = grab(WM_LYRICS);
  const b = grab([]);
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 90) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  if (x1 < 0) return null;
  // a flash / invert changes the whole frame: no usable ink box
  if ((x1 - x0) * (y1 - y0) > 0.6 * W * H) return null;
  return { x0, y0, x1: x1 + 1, y1: y1 + 1 };
}

const ASPECTS: Array<[string, number, number]> = [
  ['9x16', 360, 640],
  ['16x9', 640, 360],
];
const stats: Record<string, unknown[]> = {};
for (const id of styles) {
  const st = { ...presetDefaults(id), ...patch(id) };
  const tileH = 340;
  const tiles: Array<{ cv: ReturnType<typeof createCanvas>; w: number; h: number; t: number; row: number }> = [];
  ASPECTS.forEach(([name, W, H], row) => {
    tk._resetTikTokFollow();
    const cv = createCanvas(W, H);
    const ctx = cv.getContext('2d');
    const rowStats: unknown[] = [];
    let si = 0;
    for (let f = 0; f <= Math.round(T_END * FPS); f++) {
      const t = f / FPS;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, W, H);
      renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: t, durationSec: 12, title: '', artist: '', lyrics: WM_LYRICS, style: st, timingOffsetMs: 0, renderQuality: 'export' } as never);
      const s = tk.tiktokStats;
      rowStats.push({ t: +t.toFixed(3), drawn: s.drawn, a: +s.alpha.toFixed(3), x: +s.x.toFixed(1), y: +s.y.toFixed(1), r: +s.r.toFixed(1), w: +s.w.toFixed(1), spot: s.spot, box: s.box && { x0: +s.box.x0.toFixed(1), y0: +s.box.y0.toFixed(1), x1: +s.box.x1.toFixed(1), y1: +s.box.y1.toFixed(1) } });
      if (si < SAMPLES.length && Math.abs(t - SAMPLES[si]) < 0.5 / FPS) {
        // the lyrics' real ink: this frame without the stamp, minus the same frame without lyrics
        const ink = inkBox(st, W, H, t);
        (rowStats[rowStats.length - 1] as Record<string, unknown>).ink = ink;
        (rowStats[rowStats.length - 1] as Record<string, unknown>).sample = true;
        if (process.env.WM_DEBUG && ink) {
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.strokeStyle = 'rgba(255,0,255,0.7)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.strokeRect(ink.x0, ink.y0, ink.x1 - ink.x0, ink.y1 - ink.y0);
          ctx.restore();
        }
        if (process.env.WM_DEBUG && s.drawn && s.box) {
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.strokeStyle = 'rgba(0,255,255,0.8)';
          ctx.lineWidth = 1;
          ctx.strokeRect(s.box.x0, s.box.y0, s.box.x1 - s.box.x0, s.box.y1 - s.box.y0);
          ctx.restore();
        }
        const k = row === 0 ? tileH / H : 1;
        const tile = createCanvas(Math.round(W * k), Math.round(H * k));
        tile.getContext('2d').drawImage(cv, 0, 0, W * k, H * k);
        tiles.push({ cv: tile, w: Math.round(W * k), h: Math.round(H * k), t: SAMPLES[si], row });
        si++;
      }
    }
    stats[`${id}@${name}`] = rowStats;
  });
  // 9:16 frames in one row, 16:9 frames in two rows of five, same total width
  const cols16 = 5;
  const w9 = tiles.find((x) => x.row === 0)?.w ?? 0;
  const SW = w9 * SAMPLES.length + 4 * (SAMPLES.length - 1);
  const w16 = Math.floor((SW - 4 * (cols16 - 1)) / cols16);
  const h16 = Math.round((w16 * 9) / 16);
  const sheet = createCanvas(SW, 22 + tileH + 4 + 2 * (h16 + 4));
  const sc = sheet.getContext('2d');
  sc.fillStyle = '#111';
  sc.fillRect(0, 0, sheet.width, sheet.height);
  sc.fillStyle = '#fff';
  sc.font = '16px sans-serif';
  sc.fillText(`${id}  (${process.env.LABEL ?? ''})   top: 9:16   bottom: 16:9`, 6, 16);
  let i9 = 0;
  let i16 = 0;
  for (const tl of tiles) {
    let x: number, y: number, w: number, h: number;
    if (tl.row === 0) {
      x = i9 * (w9 + 4);
      y = 22;
      w = tl.w;
      h = tl.h;
      i9++;
    } else {
      x = (i16 % cols16) * (w16 + 4);
      y = 22 + tileH + 4 + Math.floor(i16 / cols16) * (h16 + 4);
      w = w16;
      h = h16;
      i16++;
    }
    sc.drawImage(tl.cv, x, y, w, h);
    sc.fillStyle = '#ff0';
    sc.font = '13px sans-serif';
    sc.fillText(tl.t.toFixed(1) + 's', x + 4, y + 14);
  }
  writeFileSync(`${outDir}/${id}.jpg`, sheet.toBuffer('image/jpeg', 82));
  console.log('wrote', id);
}
writeFileSync(`${outDir}/stats.json`, JSON.stringify(stats));
