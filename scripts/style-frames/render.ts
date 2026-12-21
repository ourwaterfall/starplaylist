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
GlobalFonts.registerFromPath(F + 'Anton-Regular.woff', 'Anton');
GlobalFonts.registerFromPath(F + 'Rubik-VF.woff', 'Rubik');
GlobalFonts.registerFromPath(F + 'Poppins-SemiBold.woff', 'Rain Poppins');
GlobalFonts.registerFromPath(F + 'BerkshireSwash-Regular.woff2', 'Berkshire Swash');
setScratchCanvasFactory((w, h) => createCanvas(w, h));
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;

const style = process.argv[2] as LyricAnimationStyle;
const out = process.argv[3];
const t0 = Number(process.argv[4] ?? 0);
const t1 = Number(process.argv[5] ?? 12);
const fps = Number(process.argv[6] ?? 2);
const W = 640;
const H = 360;

function line(text: string, start: number, per = 0.32): LyricLine {
  const ws = text.split(' ').map((w, i) => ({ text: w, start: start + i * per, end: start + (i + 1) * per }));
  return { id: `l${start}`, text, start, end: start + ws.length * per + 0.2, words: ws } as unknown as LyricLine;
}
const lyrics: LyricLine[] = process.env.LYRICS_SET === 'rain2' ? [
  line('I am so cool with my fashion', 0.2, 0.3),
  line('my knee rolls down', 2.4, 0.35),
  line('All the boys say wow', 4.0, 0.3),
  line('wow girls in the back say wow wow', 5.8, 0.28),
  line('candy cause I\'m high high', 8.4, 0.4),
  line('I\'m so super duper', 11.0, 0.3),
] : process.env.LYRICS_SET === 'rain' ? [
  line('the winner takes it', 0.5, 0.35),
  line('ALL', 2.4, 3.2),
  line('so the winner', 6.0, 0.6),
  line('takes it all', 9.0, 0.8),
  line('she was a', 12.4, 0.3),
  line('fairy', 13.4, 1.4),
  line('her love was extraordinary', 15.0, 0.5),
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
  // raw RGBA frames at 1280x720 for ffmpeg: VIDEO=1 RAW_OUT=/tmp/x.rgba ... then ffmpeg -f rawvideo
  const { openSync, writeSync, closeSync } = await import('node:fs');
  const VW = 1280;
  const VH = 720;
  const fd = openSync(process.env.RAW_OUT, 'w');
  const cv = createCanvas(VW, VH);
  const ctx = cv.getContext('2d');
  const total = Math.round((t1 - t0) * fps);
  for (let i = 0; i < total; i++) {
    renderLyricFrame({ ctx, width: VW, height: VH, currentTimeSec: t0 + i / fps, durationSec: 24, title: '', artist: '', lyrics, style: st, timingOffsetMs: 0, renderQuality: 'export' } as never);
    writeSync(fd, ctx.getImageData(0, 0, VW, VH).data);
  }
  closeSync(fd);
  console.log('wrote', total, 'frames');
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
