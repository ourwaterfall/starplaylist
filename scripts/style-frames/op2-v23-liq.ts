/**
 * Dev check (v23): Liquid text v2 + Word explode, at 1280x720, a side-by-side strip: the same frames
 * with Word explode off (every word drips) and on (the exploding words cast no drip).
 *
 *   CANVAS_MOD=/path/to/node_modules/@napi-rs/canvas npx tsx scripts/style-frames/op2-v23-liq.ts <out.png>
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { setScratchCanvasFactory } from '../../src/utils/scratchCanvas';
import { presetDefaults } from '../../src/utils/styleSettings';
import { OP2_DEFAULTS } from '../../src/utils/ourplaylist2Style';
import type { LyricAnimationStyle, LyricLine } from '../../src/types/studio';
import { lyricSet } from './lyrics';
const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, GlobalFonts } = napi;
const F = new URL('../../public/fonts/', import.meta.url).pathname;
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Regular.ttf', 'Arial Narrow');
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Arial Narrow');
GlobalFonts.registerFromPath(F + 'LiberationSans-Regular.woff2', 'Cadence Arial');
GlobalFonts.registerFromPath(F + 'LiberationSans-Bold.woff2', 'Cadence Arial');
GlobalFonts.registerFromPath(F + 'LeagueGothic-Regular.woff2', 'League Gothic');
GlobalFonts.registerFromPath(F + 'Onest-VF.woff2', 'Onest');
GlobalFonts.registerFromPath(F + 'Allison-Regular.woff2', 'Allison');
GlobalFonts.registerFromPath(F + 'Archivo-ExtraCondensedExtraBold.woff', 'Op2 Lines');
GlobalFonts.registerFromPath(F + 'Anton-Regular.woff', 'Op2 Big');
for (const [file, fam] of [['BebasNeue-Regular.woff2', 'OPB Bebas Neue'], ['Oswald-Bold.woff2', 'OPB Oswald'], ['BigShouldersDisplay-Black.woff2', 'OPB Big Shoulders'], ['SixCaps-Regular.woff2', 'OPB Six Caps'], ['Teko-Bold.woff2', 'OPB Teko'], ['ArchivoBlack-Regular.woff2', 'OPB Archivo Black'], ['BowlbyOne-Regular.woff2', 'OPB Bowlby One'], ['AlfaSlabOne-Regular.woff2', 'OPB Alfa Slab One'], ['DelaGothicOne-Regular.woff2', 'OPB Dela Gothic One'], ['RubikMonoOne-Regular.woff2', 'OPB Rubik Mono One']]) GlobalFonts.registerFromPath(F + file, fam);
(globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;
setScratchCanvasFactory((w: number, h: number) => createCanvas(w, h));
const { renderLyricFrame } = await import('../../src/utils/canvasRenderer');
const style = 'ourplaylist-v2' as LyricAnimationStyle;
const lyrics: LyricLine[] = lyricSet('op2fx');
const out = process.argv[2] || '/workspace/op2-effects-shots/v23/12-liquid-explode-720.png';
const W = 1280;
const H = 720;
const liq = { liq2On: true, liq2Target: 'both', liq2Every: 1.02, liq2Length: 100, liq2Count: 3, liq2Hollow: true, liq2Timing: 'overlap' };
const explode = { on: true, freq: 'every', everyN: 3, words: 'all', pattern: 'burst', distance: 100, spin: 100, duration: 1.4, room: 0.3 };
const times = [0.75, 0.95, 1.15, 1.3];
const rows: Array<{ title: string; patch: Record<string, unknown> }> = [
  { title: 'Liquid text v2, Word explode off', patch: { ...liq, wordFx: OP2_DEFAULTS.wordFx } },
  { title: 'Liquid text v2 + Word explode (every 3rd word)', patch: { ...liq, wordFx: { ...OP2_DEFAULTS.wordFx, explode: { ...OP2_DEFAULTS.wordFx.explode, ...explode } } } },
];
const sh = createCanvas(W * times.length, H * rows.length + 30);
const sc = sh.getContext('2d');
sc.fillStyle = '#101014';
sc.fillRect(0, 0, sh.width, sh.height);
times.forEach((t, i) => {
  rows.forEach((r, ri) => {
    const st = { ...presetDefaults(style), ourplaylist2: { ...OP2_DEFAULTS, ...r.patch } };
    const cv = createCanvas(W, H);
    const ctx = cv.getContext('2d');
    renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: t, durationSec: 24, title: '', artist: '', lyrics, style: st, timingOffsetMs: 0, renderQuality: 'export' } as never);
    const y = ri * H + 30;
    sc.drawImage(cv, i * W, y);
    sc.fillStyle = 'rgba(0,0,0,0.7)';
    sc.fillRect(i * W, y, 400, 26);
    sc.fillStyle = '#fff';
    sc.font = 'bold 16px sans-serif';
    sc.fillText(`${r.title}  t=${t.toFixed(2)}s`, i * W + 6, y + 19);
  });
});
writeFileSync(out, sh.toBuffer('image/png'));
console.log('wrote', out);
