/**
 * Dev harness (Big word font, 2026-12-29): renders each big-word face on ourplaylist v2 and Primo v2
 * big words through the real renderer (renderLyricFrame, export quality) into one contact sheet, plus
 * optional raw frames of one face for an mp4.
 *
 *   CANVAS_MOD=/path/node_modules/@napi-rs/canvas npx tsx scripts/style-frames/big-fonts-sheet.ts <out.png> [W] [H]
 *   RAW_OUT=/tmp/x.rgba RAW_STYLE=kinetic-flip RAW_FONT=might ... (raw RGBA frames 0..DUR s at 30 fps)
 */
import { createRequire } from 'node:module';
import { writeFileSync, openSync, writeSync, closeSync } from 'node:fs';
import { setScratchCanvasFactory } from '../../src/utils/scratchCanvas';
import { presetDefaults } from '../../src/utils/styleSettings';
import { OP_BIG_FONTS } from '../../src/utils/ourplaylistShared';
import { timed } from './lyrics';

const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, GlobalFonts } = napi;
const F = new URL('../../public/fonts/', import.meta.url).pathname;
for (const [file, fam] of [
  ['LiberationSansNarrow-Bold.ttf', 'Arial Narrow'],
  ['LiberationSans-Bold.woff2', 'Cadence Arial'],
  ['Onest-VF.woff2', 'Onest'],
  ['Archivo-ExtraCondensedExtraBold.woff', 'Op2 Lines'],
  ['Anton-Regular.woff', 'Op2 Big'],
  ['LeagueGothic-Regular.woff2', 'League Gothic'],
] as const) GlobalFonts.registerFromPath(F + file, fam);
for (const f of OP_BIG_FONTS) GlobalFonts.registerFromPath(F + f.file, f.family);
setScratchCanvasFactory((w, h) => createCanvas(w, h));
(globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;

// verse / big / verse / big (Primo v2 alternates by line); long words test the width fit
const lyrics = [
  timed('you know i got it', [0.0, 0.25, 0.5, 0.75, 1.0], 1.6),
  timed('unstoppable tonight', [1.7, 2.6], 3.6),
  timed('watch me breaking hearts', [3.7, 4.0, 4.3, 5.0], 5.6),
  timed('breaking hearts', [5.7, 6.5], 7.4),
];
const DUR = 8;
const { renderLyricFrame } = await import('../../src/utils/canvasRenderer');
const W = Number(process.argv[3] ?? 360);
const H = Number(process.argv[4] ?? 640);

const FACES = ['default', 'bebas', 'victory-striker', 'might', 'marathon', 'breaking', 'biscora'];
function styleFor(styleId: 'kinetic-flip' | 'ourplaylist-v2', face: string) {
  const base = presetDefaults(styleId) as unknown as Record<string, unknown>;
  if (face === 'default') return base;
  if (styleId === 'kinetic-flip') return { ...base, bigWordFont: face };
  return { ...base, ourplaylist2: { ...((base.ourplaylist2 as object) || {}), bigFont: face } };
}
const draw = (ctx: unknown, style: unknown, t: number) =>
  renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: t, durationSec: DUR, title: '', artist: '', lyrics, style, timingOffsetMs: 0, renderQuality: 'export' } as never);

if (process.env.RAW_OUT) {
  const fps = 30;
  const cv = createCanvas(W, H);
  const ctx = cv.getContext('2d');
  const st = styleFor((process.env.RAW_STYLE as 'kinetic-flip') || 'kinetic-flip', process.env.RAW_FONT || 'might');
  const fd = openSync(process.env.RAW_OUT, 'w');
  for (let i = 0; i < DUR * fps; i++) {
    draw(ctx, st, i / fps);
    writeSync(fd, ctx.getImageData(0, 0, W, H).data);
  }
  closeSync(fd);
  console.log('wrote', DUR * fps, 'frames');
  process.exit(0);
}

// two big-word moments per style: Primo v2's big lines are lines 2 and 4 (UNSTOPPABLE, BREAKING);
// ourplaylist v2's big screens come from its own plan (the longest word of its first two big screens)
const { buildOp2Plan, ourplaylist2Settings } = await import('../../src/utils/ourplaylist2Style');
const plan = buildOp2Plan(lyrics as never, ourplaylist2Settings(presetDefaults('ourplaylist-v2') as never), DUR);
const op2Times = plan.lines
  .filter((l) => l.big)
  .slice(0, 2)
  .map((l) => {
    let w = 0;
    l.words.forEach((x, i) => (x.length > l.words[w].length ? (w = i) : 0));
    return +(l.wordTimes[w].start + 0.25).toFixed(2);
  });
const TIMES: Array<[string, 'kinetic-flip' | 'ourplaylist-v2', number]> = [
  ['Primo v2', 'kinetic-flip', 2.2],
  ['Primo v2', 'kinetic-flip', 6.1],
  ...op2Times.map((t): [string, 'ourplaylist-v2', number] => ['ourplaylist v2', 'ourplaylist-v2', t]),
];
const sc = 0.5;
const cw = W * sc;
const ch = H * sc;
const labelW = 120;
const headH = 22;
const sheet = createCanvas(labelW + cw * TIMES.length, headH + ch * FACES.length);
const sx = sheet.getContext('2d');
sx.fillStyle = '#111';
sx.fillRect(0, 0, sheet.width, sheet.height);
sx.fillStyle = '#eee';
sx.font = '12px "Cadence Arial"';
TIMES.forEach(([lab, , t], i) => sx.fillText(`${lab} @${t}s`, labelW + i * cw + 6, 15));
const frame = createCanvas(W, H);
const fctx = frame.getContext('2d');
FACES.forEach((face, r) => {
  sx.fillStyle = '#eee';
  sx.font = '13px "Cadence Arial"';
  sx.fillText(face === 'default' ? 'default (style)' : face, 6, headH + r * ch + ch / 2);
  TIMES.forEach(([, styleId, t], c) => {
    draw(fctx, styleFor(styleId, face), t);
    sx.drawImage(frame, labelW + c * cw, headH + r * ch, cw, ch);
  });
});
writeFileSync(process.argv[2], sheet.toBuffer('image/png'));
console.log('wrote', process.argv[2]);
