/**
 * Dev harness: contact sheet of every ourplaylist v2 two-colour pair (v10), each as real frames
 * from the renderer with the style's own defaults (corner bursts, spinning star, watermark): a
 * normal line on the dark colour and a big word on the light colour. Each row also reports how many
 * pixels are NOT one of the two colours or a blend between them (anti-aliasing): it must be 0.
 *   CANVAS_MOD=/path/to/node_modules/@napi-rs/canvas npx tsx scripts/style-frames/op2-pairs-sheet.ts <out.png>
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { setScratchCanvasFactory } from '../../src/utils/scratchCanvas';
import { presetDefaults } from '../../src/utils/styleSettings';
import { OP2_PALETTES, buildOp2Plan, op2LineAt, op2ToneAt, ourplaylist2Settings, type Op2Tone } from '../../src/utils/ourplaylist2Style';
import { op2OffPairShare } from '../../src/utils/op2TwoColourCheck';
import { renderOurplaylist2Frame } from '../../src/utils/ourplaylist2Renderer';
import { OP2_CREEP_LYRICS } from './lyrics';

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
GlobalFonts.registerFromPath(F + 'PlayfairDisplay-VF.woff2', 'Playfair Display');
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
GlobalFonts.registerFromPath(F + 'DelaGothicOne-Regular.woff2', 'OPB Dela Gothic One');
GlobalFonts.registerFromPath(F + 'RubikMonoOne-Regular.woff2', 'OPB Rubik Mono One');
// thunderclouds v2
GlobalFonts.registerFromPath(F + 'Italianno-Regular.woff2', 'Thunder Script');
GlobalFonts.registerFromPath(F + 'CormorantGaramond-Bold.woff2', 'Thunder Serif');
// thunderclouds v1
GlobalFonts.registerFromPath(F + 'Sacramento-Regular.ttf', 'Thunder1 Hand');
// primo v1 handle
GlobalFonts.registerFromPath(F + 'CedarvilleCursive-Regular.ttf', 'Primo Hand');
// fonts the user uploads in the app (never committed), for checks: EXTRA_FONTS="/path/a.otf=Family;/path/b.ttf=Other"
for (const pair of (process.env.EXTRA_FONTS || '').split(';').filter(Boolean)) {
  const [path, family] = pair.split('=');
  GlobalFonts.registerFromPath(path, family);
}
setScratchCanvasFactory((w, h) => createCanvas(w, h));
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;

const out = process.argv[2] || 'op2-pairs-sheet.png';
const FW = 400;
const FH = 225;
const lyrics = OP2_CREEP_LYRICS;
const base = presetDefaults('ourplaylist-v2');
// the style's real defaults; only the watermark text is filled so it shows on every line
const op2 = (palette: string) => ({ ...(base.ourplaylist2 as object), palette, wmEvery: 1, wmText: '@ourwaterfall' });

const s0 = ourplaylist2Settings({ ourplaylist2: op2('ink-parchment') } as never);
const plan = buildOp2Plan(lyrics, s0, 30);
function find(tone: Op2Tone, big: boolean): number {
  let best = -1;
  let bestLen = -1;
  for (let t = 0.5; t < 28; t += 0.01) {
    const l = op2LineAt(plan, t);
    if (!l || l.big !== big || op2ToneAt(plan, t, s0.startDark) !== tone) continue;
    // keep clear of strobe flashes (they swap the colours, which is fine, but the sheet should show the screen's own tone)
    if (op2ToneAt(plan, t, s0.startDark, true) === tone) continue;
    const shown = l.steps.filter((x) => x.t <= t).length;
    if (shown > bestLen && t - l.start > 0.7) {
      bestLen = shown;
      best = t;
    }
  }
  return best;
}
const T: Array<[Op2Tone, number]> = [['dark', find('dark', false)], ['light', find('light', true)]];
console.log('times', T);

const COLS = 2;
const LABEL = 22;
const cellW = FW * 2 + 16;
const cellH = FH + LABEL + 10;
const rows = Math.ceil(OP2_PALETTES.length / COLS);
const sheet = createCanvas(cellW * COLS, cellH * rows);
const sc = sheet.getContext('2d');
sc.fillStyle = '#ffffff';
sc.fillRect(0, 0, sheet.width, sheet.height);
let worst = 0;
OP2_PALETTES.forEach((p, i) => {
  const x0 = (i % COLS) * cellW;
  const y0 = Math.floor(i / COLS) * cellH;
  let rowOff = 0;
  T.forEach(([, t], j) => {
    const cv = createCanvas(FW, FH);
    const ctx = cv.getContext('2d');
    renderOurplaylist2Frame({ ctx, width: FW, height: FH, timeSec: t, lyrics, durationSec: 30, style: { ...base, ourplaylist2: op2(p.id) } as never, exporting: true } as never);
    const img = ctx.getImageData(0, 0, FW, FH);
    rowOff = Math.max(rowOff, op2OffPairShare(img.data, p.bgDark, p.bgLight));
    sc.drawImage(cv, x0 + j * FW, y0 + LABEL);
  });
  worst = Math.max(worst, rowOff);
  sc.fillStyle = '#111';
  sc.font = 'bold 15px Onest';
  sc.fillText(`${i + 1}. ${p.label}   ${p.bgDark} + ${p.bgLight}`, x0 + 4, y0 + 16);
  sc.fillStyle = p.bgDark;
  sc.fillRect(x0 + cellW - 64, y0 + 3, 22, 16);
  sc.fillStyle = p.bgLight;
  sc.fillRect(x0 + cellW - 40, y0 + 3, 22, 16);
  sc.strokeStyle = '#999';
  sc.strokeRect(x0 + cellW - 64.5, y0 + 2.5, 47, 17);
  console.log(`${p.id}: off-pair pixels ${(rowOff * 100).toFixed(3)} %`);
});
writeFileSync(out, sheet.toBuffer('image/png'));
console.log('wrote', out, OP2_PALETTES.length, 'pairs; worst off-pair share', worst);
