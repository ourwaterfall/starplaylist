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
import { lyricSet } from './lyrics';

const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, GlobalFonts } = napi;
const F = new URL('../../public/fonts/', import.meta.url).pathname;
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Regular.ttf', 'Arial Narrow');
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Arial Narrow');
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Liberation Sans Narrow');
GlobalFonts.registerFromPath(F + 'LiberationSans-Regular.woff2', 'Cadence Arial');
GlobalFonts.registerFromPath(F + 'LiberationSans-Bold.woff2', 'Cadence Arial');
GlobalFonts.registerFromPath(F + 'LeagueGothic-Regular.woff2', 'League Gothic');
GlobalFonts.registerFromPath(F + 'Onest-VF.woff2', 'Onest');
GlobalFonts.registerFromPath(F + 'Allison-Regular.woff2', 'Allison');
GlobalFonts.registerFromPath(F + 'BerkshireSwash-Regular.woff2', 'Berkshire Swash');
GlobalFonts.registerFromPath(F + 'PlayfairDisplay-VF.woff2', 'Playfair Display');
// ourplaylist v2 Liquid text v1 (and sir.erok v1)
GlobalFonts.registerFromPath(F + 'BodoniModa-VogueCut-VF.woff2', 'Bodoni Moda');
// ourplaylist v2
GlobalFonts.registerFromPath(F + 'Archivo-ExtraCondensedExtraBold.woff', 'Op2 Lines');
GlobalFonts.registerFromPath(F + 'Anton-Regular.woff', 'Op2 Big');
// ourplaylist v1 / v2 big-word font choices
GlobalFonts.registerFromPath(F + 'BebasNeue-Regular.woff2', 'OPB Bebas Neue');
GlobalFonts.registerFromPath(F + 'Oswald-Bold.woff2', 'OPB Oswald');
GlobalFonts.registerFromPath(F + 'BigShouldersDisplay-Black.woff2', 'OPB Big Shoulders');
GlobalFonts.registerFromPath(F + 'SixCaps-Regular.woff2', 'OPB Six Caps');
GlobalFonts.registerFromPath(F + 'Teko-Bold.woff2', 'OPB Teko');
GlobalFonts.registerFromPath(F + 'ArchivoBlack-Regular.woff2', 'OPB Archivo Black');
GlobalFonts.registerFromPath(F + 'BowlbyOne-Regular.woff2', 'OPB Bowlby One');
GlobalFonts.registerFromPath(F + 'AlfaSlabOne-Regular.woff2', 'OPB Alfa Slab One');
GlobalFonts.registerFromPath(F + 'VictoryStrikerSansDemo-Regular.woff2', 'OPB Victory Striker');
GlobalFonts.registerFromPath(F + 'Might-Regular.woff2', 'OPB Might');
GlobalFonts.registerFromPath(F + 'Marathon-Regular.woff2', 'OPB Marathon');
GlobalFonts.registerFromPath(F + 'Breaking-Regular.woff2', 'OPB Breaking');
GlobalFonts.registerFromPath(F + 'Biscora-Regular.woff2', 'OPB Biscora');
GlobalFonts.registerFromPath(F + 'DelaGothicOne-Regular.woff2', 'OPB Dela Gothic One');
GlobalFonts.registerFromPath(F + 'RubikMonoOne-Regular.woff2', 'OPB Rubik Mono One');
// thunderclouds v2
GlobalFonts.registerFromPath(F + 'Italianno-Regular.woff2', 'Thunder Script');
GlobalFonts.registerFromPath(F + 'CormorantGaramond-Bold.woff2', 'Thunder Serif');
// thunderclouds v1
GlobalFonts.registerFromPath(F + 'Sacramento-Regular.ttf', 'Thunder1 Hand');
// vibey v1 fading rows / italic lines
GlobalFonts.registerFromPath(F + 'FrauncesSoft-Bold.woff2', 'VibeyV1 Fade');
GlobalFonts.registerFromPath(F + 'LiberationSans-Bold.woff2', 'VibeyV1 Italic');
// Mickten (ilham v2 font option)
GlobalFonts.registerFromPath(F + 'Mickten.woff2', 'Mickten');
// primo v1 handle
GlobalFonts.registerFromPath(F + 'CedarvilleCursive-Regular.ttf', 'Primo Hand');
// ezret v1 lyric lines (italic serif choices) and the italic sans used by some line fonts
GlobalFonts.registerFromPath(F + 'InstrumentSerif-Italic.woff2', 'Ezret Serif');
GlobalFonts.registerFromPath(F + 'BodoniModa-MediumItalic.woff2', 'Ezret Bodoni');
GlobalFonts.registerFromPath(F + 'DMSerifDisplay-Italic.woff2', 'Ezret DM Serif');
GlobalFonts.registerFromPath(F + 'CrimsonPro-MediumItalic.woff2', 'Ezret Crimson');
GlobalFonts.registerFromPath(F + 'EBGaramond-MediumItalic.woff2', 'Ezret Garamond');
GlobalFonts.registerFromPath(F + 'Fraunces-SemiBoldItalic.woff2', 'Ezret Fraunces');
GlobalFonts.registerFromPath(F + 'Cardo-Italic.woff2', 'Ezret Cardo');
GlobalFonts.registerFromPath(F + 'PlayfairDisplay-MediumItalic.woff2', 'Op2 Playfair Italic');
GlobalFonts.registerFromPath(F + 'CormorantGaramond-MediumItalic.woff2', 'Op2 Cormorant Italic');
// sir.erok v2 (lyrics: Roboto; handle: Zilla Slab SemiBold)
GlobalFonts.registerFromPath(F + 'Roboto-Typo-VF.woff2', 'TypoEdit Roboto');
GlobalFonts.registerFromPath(F + 'ZillaSlab-600.woff2', 'Erok2 Slab');
// fonts the user uploads in the app (never committed), for checks: EXTRA_FONTS="/path/a.otf=Family;/path/b.ttf=Other"
for (const pair of (process.env.EXTRA_FONTS || '').split(';').filter(Boolean)) {
  const [path, family] = pair.split('=');
  GlobalFonts.registerFromPath(path, family);
}
setScratchCanvasFactory((w, h) => createCanvas(w, h));
// vector paths (TikTok watermark note) need Path2D like the browser
(globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;

const style = process.argv[2] as LyricAnimationStyle;
const out = process.argv[3];
const t0 = Number(process.argv[4] ?? 0);
const t1 = Number(process.argv[5] ?? 12);
const fps = Number(process.argv[6] ?? 2);
const W = Number(process.env.FRAME_W ?? 640);
const H = Number(process.env.FRAME_H ?? 360);

// LYRICS_JSON=/path/lyrics.json: your own LyricLine[] (e.g. a reference clip's words and times)
const lyrics: LyricLine[] = process.env.LYRICS_JSON ? JSON.parse((await import('node:fs')).readFileSync(process.env.LYRICS_JSON, 'utf8')) : lyricSet(process.env.LYRICS_SET);
const extra = process.env.STYLE_PATCH ? JSON.parse(process.env.STYLE_PATCH) : {};
const st = { ...presetDefaults(style), ...extra };

const { renderLyricFrame: renderRaw } = await import('../../src/utils/canvasRenderer');
// lazily loaded renderers (thunderclouds v1) are loaded up front
await (await import('../../src/utils/thunder1Lazy')).preloadThunder1();
// DISC_IMAGE=/path.jpg: the first background photo (CD styles); BG_IMAGE=/path.jpg: stands in for the imported video
const { loadImage } = napi;
const discImg = process.env.DISC_IMAGE ? await loadImage(process.env.DISC_IMAGE) : null;
const bgImg = process.env.BG_IMAGE ? await loadImage(process.env.BG_IMAGE) : null;
const media = {
  backdropPhotos: discImg ? [{ id: 'harness_photo', sharp: discImg, soft: discImg, width: discImg.width, height: discImg.height }] : null,
  backdropVideo: bgImg,
};
// BEATS_JSON=/path/beats.json: the song's beats (s), for styles that cut on the beat (rincvz v1 holds)
const beatsOpt = process.env.BEATS_JSON ? { beats: JSON.parse((await import('node:fs')).readFileSync(process.env.BEATS_JSON, 'utf8')) as number[] } : {};
// PEAKS_JSON=/path/peaks.json: normalised audio peaks (0..1) spread over DUR, for audio-reactive bars
const peaksOpt = process.env.PEAKS_JSON ? { waveformPeaks: JSON.parse((await import('node:fs')).readFileSync(process.env.PEAKS_JSON, 'utf8')) as number[] } : {};
const renderLyricFrame = (o: Record<string, unknown>) => renderRaw({ ...media, ...beatsOpt, ...peaksOpt, ...o } as never);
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
    renderLyricFrame({ ctx, width: VW, height: VH, currentTimeSec: t0 + i / fps, durationSec: Number(process.env.DUR ?? 24), title: '', artist: '', lyrics, style: st, timingOffsetMs: 0, renderQuality: process.env.RENDER_QUALITY || 'export' } as never);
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
