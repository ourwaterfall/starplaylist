/**
 * Dev harness: renders frames of a style to PNG contact sheets with @napi-rs/canvas (node), so a style
 * can be checked against its reference clips without a browser.
 *   CANVAS_MOD=/path/to/node_modules/@napi-rs/canvas npx tsx scripts/style-frames/render.ts <style> <out.png> [t0] [t1] [fps]
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { setScratchCanvasFactory } from '../../src/utils/scratchCanvas';
import { presetDefaults } from '../../src/utils/styleSettings';
import type { LyricAnimationStyle, LyricLine } from '../../src/types/studio';

const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, GlobalFonts } = napi;
const F = new URL('../../public/fonts/', import.meta.url).pathname;
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Regular.ttf', 'Arial Narrow');
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Liberation Sans Narrow');
GlobalFonts.registerFromPath(F + 'LiberationSans-Regular.woff2', 'Cadence Arial');
GlobalFonts.registerFromPath(F + 'LiberationSans-Bold.woff2', 'Cadence Arial');
GlobalFonts.registerFromPath(F + 'LeagueGothic-Regular.woff2', 'League Gothic');
GlobalFonts.registerFromPath(F + 'Onest-VF.woff2', 'Onest');
GlobalFonts.registerFromPath(F + 'Allison-Regular.woff2', 'Allison');
GlobalFonts.registerFromPath(F + 'BerkshireSwash-Regular.woff2', 'Berkshire Swash');
GlobalFonts.registerFromPath(F + 'Elsie-Black.ttf', 'Dhan Flare');
GlobalFonts.registerFromPath(F + 'Chonburi-Regular.woff', 'Dhan Flare Alt');
GlobalFonts.registerFromPath(F + 'Fraunces-SoftBlack.woff', 'Dhan Soft');
GlobalFonts.registerFromPath(F + 'SpaceGrotesk-500.woff2', 'Dhan Sans');
GlobalFonts.registerFromPath(F + 'SpaceGrotesk-600.woff2', 'Dhan Sans');
GlobalFonts.registerFromPath(F + 'SpaceGrotesk-700.woff2', 'Dhan Sans');
GlobalFonts.registerFromPath(F + 'Inter-SemiBold.woff', 'Dhan Inter');
GlobalFonts.registerFromPath(F + 'Inter-Bold.woff', 'Dhan Inter');
// node canvas draws the LAST registered weight of a family for every weight: register vibey's
// default (300) last, or pick one with VIBEY_WEIGHT=500 / 700
for (const w of [700, 500, 300].filter((x) => x !== Number(process.env.VIBEY_WEIGHT ?? 300)).concat(Number(process.env.VIBEY_WEIGHT ?? 300))) {
  GlobalFonts.registerFromPath(F + `Outfit-${w}.woff2`, 'Vibey Sans');
}
GlobalFonts.registerFromPath(F + 'InstrumentSerif-Regular.woff2', 'Vibey Serif');
GlobalFonts.registerFromPath(F + 'InstrumentSerif-Italic.woff2', 'Vibey Serif');
GlobalFonts.registerFromPath(F + 'PlayfairDisplay-VF.woff2', 'Playfair Display');
// fonts the user uploads in the app (never committed), for checks: EXTRA_FONTS="/path/a.otf=Family;/path/b.ttf=Other"
for (const pair of (process.env.EXTRA_FONTS || '').split(';').filter(Boolean)) {
  const [path, family] = pair.split('=');
  GlobalFonts.registerFromPath(path, family);
}
setScratchCanvasFactory((w, h) => createCanvas(w, h));
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;

const style = process.argv[2] as LyricAnimationStyle;
const out = process.argv[3];
const t0 = Number(process.argv[4] ?? 0);
const t1 = Number(process.argv[5] ?? 12);
const fps = Number(process.argv[6] ?? 2);
const W = Number(process.env.FRAME_W ?? 640);
const H = Number(process.env.FRAME_H ?? 360);

function line(text: string, start: number, per = 0.32): LyricLine {
  const ws = text.split(' ').map((w, i) => ({ text: w, start: start + i * per, end: start + (i + 1) * per }));
  return { id: `l${start}`, text, start, end: start + ws.length * per + 0.2, words: ws } as unknown as LyricLine;
}
/** Words at given start times (the last word ends at `end`). */
function timed(text: string, starts: number[], end: number): LyricLine {
  const parts = text.split(' ');
  const ws = parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end }));
  return { id: `l${starts[0]}`, text, start: starts[0], end, words: ws } as unknown as LyricLine;
}
// dhan: the reference clip's lyric, timed from its frames (word start = the frame the word lands)
const vibeySet: LyricLine[] = [
  line('late night drive with the windows down', 1.0, 0.3),
  line("you're my favourite kind of dream", 3.6, 0.3),
  ({ ...line('stay', 5.9, 1.4) }),
  line('under neon skies we fall', 7.6, 0.32),
  line('under neon skies we fall', 10.0, 0.32),
  line('hold me SLOWLY in the glow', 12.4, 0.3),
  line('floating', 14.8, 1.2),
  line("and I don't wanna wake up", 16.6, 0.3),
];
const lyrics: LyricLine[] = process.env.LYRICS_SET === 'vibey' ? vibeySet : process.env.LYRICS_SET === 'dhan' ? [
  timed('dishes breaking', [0.5, 1.167], 2.05),
  timed('dishes breaking', [2.1, 2.933], 3.75),
  timed('dishes', [3.8], 4.12),
  timed("I'm breaking dishes up in here", [4.167, 4.367, 4.933, 5.5, 5.767, 6.067], 6.62),
  timed('all night', [6.69, 7.167], 8.45),
  timed("I ain't gon stop until", [8.62, 8.95, 9.15, 9.37, 9.72], 10.34),
  timed('i see police lights', [10.467, 10.667, 10.933, 11.533], 12.8),
  timed("i'mma fight a man tonight", [12.867, 13.4, 13.667, 13.933, 14.633], 15.15),
  timed("i'mma fight a man tonight", [15.2, 15.633, 16.03, 16.3, 16.867], 17.4),
  timed("i'mma fight a man", [17.433, 17.967, 18.267, 18.5], 19.4),
  timed('man', [19.467], 23.0),
] : [
  line('In the sun all you took away from me', 1.0),
  line('These days I think are so strange', 4.6),
  line("And what the hell were we?", 7.6, 0.26),
  line('Tell me we were just friends', 9.6, 0.28),
  line("I'm good without you no no no", 11.6, 0.3),
  line('scared of my own image IMMATURITY', 14.2, 0.36),
  line('fear might be the death of me', 17.0, 0.3),
  line("Don't know what's inside of me", 19.4, 0.3),
];
const extra = process.env.STYLE_PATCH ? JSON.parse(process.env.STYLE_PATCH) : {};
const st = { ...presetDefaults(style), ...extra };

const { renderLyricFrame } = await import('../../src/utils/canvasRenderer');
if (process.env.RAW_OUT) {
  // raw RGBA frames at 1280x720 for ffmpeg (RAW_OUT=/tmp/x.rgba ... then ffmpeg -f rawvideo -pix_fmt rgba -s 1280x720)
  const { openSync, writeSync, closeSync } = await import('node:fs');
  const VW = Number(process.env.FRAME_W ?? 1280);
  const VH = Number(process.env.FRAME_H ?? 720);
  const fd = openSync(process.env.RAW_OUT, 'w');
  const cv = createCanvas(VW, VH);
  const ctx = cv.getContext('2d');
  const total = Math.round((t1 - t0) * fps);
  for (let i = 0; i < total; i++) {
    renderLyricFrame({ ctx, width: VW, height: VH, currentTimeSec: t0 + i / fps, durationSec: Number(process.env.DUR ?? 24), title: '', artist: '', lyrics, style: st, timingOffsetMs: 0, renderQuality: 'export' } as never);
    writeSync(fd, ctx.getImageData(0, 0, VW, VH).data);
  }
  closeSync(fd);
  console.log('wrote', total, 'frames');
  process.exit(0);
}
if (process.env.FRAMES_AT && process.env.FRAMES_DIR) {
  // single frames at given times (comma separated), FRAME_W x FRAME_H (default 720x404), for side-by-side checks
  const FW = Number(process.env.FRAME_W ?? 720);
  const FH = Number(process.env.FRAME_H ?? 404);
  for (const ts of process.env.FRAMES_AT.split(',')) {
    const cv = createCanvas(FW, FH);
    const ctx = cv.getContext('2d');
    renderLyricFrame({ ctx, width: FW, height: FH, currentTimeSec: Number(ts), durationSec: Number(process.env.DUR ?? 24), title: '', artist: '', lyrics, style: st, timingOffsetMs: 0, renderQuality: 'export' } as never);
    writeFileSync(`${process.env.FRAMES_DIR}/t${Number(ts).toFixed(3)}.png`, cv.toBuffer('image/png'));
  }
  console.log('wrote frames');
  process.exit(0);
}
const n = Math.max(1, Math.round((t1 - t0) * fps));
const cols = Math.min(6, n);
const rows = Math.ceil(n / cols);
const sheet = createCanvas(W * cols, H * rows);
const sc = sheet.getContext('2d');
for (let i = 0; i < n; i++) {
  const cv = createCanvas(W, H);
  const ctx = cv.getContext('2d');
  const t = t0 + i / fps;
  renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: t, durationSec: 24, title: '', artist: '', lyrics, style: st, timingOffsetMs: 0, renderQuality: 'export' } as never);
  sc.drawImage(cv, (i % cols) * W, Math.floor(i / cols) * H);
  sc.fillStyle = '#f00';
  sc.font = '14px sans-serif';
  sc.fillText(t.toFixed(2), (i % cols) * W + 6, Math.floor(i / cols) * H + 16);
}
writeFileSync(out, sheet.toBuffer('image/png'));
console.log('wrote', out, n, 'frames');
