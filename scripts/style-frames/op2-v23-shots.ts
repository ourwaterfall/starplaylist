/**
 * Dev check (v23, ourplaylist v2): contact sheets of the four reference-video text effects (Ghost big
 * word, Circle iris, Big-word zoom burst, Band backdrop), the effect pattern selector (which words /
 * lines an effect applies to) and the Liquid text v2 + Word explode fix.
 *
 *   CANVAS_MOD=/path/to/node_modules/@napi-rs/canvas npx tsx scripts/style-frames/op2-v23-shots.ts <outDir>
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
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
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Bold.ttf', 'Liberation Sans Narrow');
GlobalFonts.registerFromPath(F + 'LiberationSans-Regular.woff2', 'Cadence Arial');
GlobalFonts.registerFromPath(F + 'LiberationSans-Bold.woff2', 'Cadence Arial');
GlobalFonts.registerFromPath(F + 'LeagueGothic-Regular.woff2', 'League Gothic');
GlobalFonts.registerFromPath(F + 'Onest-VF.woff2', 'Onest');
GlobalFonts.registerFromPath(F + 'Allison-Regular.woff2', 'Allison');
GlobalFonts.registerFromPath(F + 'BerkshireSwash-Regular.woff2', 'Berkshire Swash');
GlobalFonts.registerFromPath(F + 'PlayfairDisplay-VF.woff2', 'Playfair Display');
GlobalFonts.registerFromPath(F + 'Archivo-ExtraCondensedExtraBold.woff', 'Op2 Lines');
GlobalFonts.registerFromPath(F + 'Anton-Regular.woff', 'Op2 Big');
for (const [file, fam] of [['BebasNeue-Regular.woff2', 'OPB Bebas Neue'], ['Oswald-Bold.woff2', 'OPB Oswald']]) GlobalFonts.registerFromPath(F + file, fam);
GlobalFonts.registerFromPath(F + 'BigShouldersDisplay-Black.woff2', 'OPB Big Shoulders');
GlobalFonts.registerFromPath(F + 'SixCaps-Regular.woff2', 'OPB Six Caps');
GlobalFonts.registerFromPath(F + 'Teko-Bold.woff2', 'OPB Teko');
GlobalFonts.registerFromPath(F + 'ArchivoBlack-Regular.woff2', 'OPB Archivo Black');
GlobalFonts.registerFromPath(F + 'BowlbyOne-Regular.woff2', 'OPB Bowlby One');
GlobalFonts.registerFromPath(F + 'AlfaSlabOne-Regular.woff2', 'OPB Alfa Slab One');
GlobalFonts.registerFromPath(F + 'DelaGothicOne-Regular.woff2', 'OPB Dela Gothic One');
GlobalFonts.registerFromPath(F + 'RubikMonoOne-Regular.woff2', 'OPB Rubik Mono One');
for (const [file, fam] of [['VictoryStrikerSansDemo.woff2', 'Victory Striker Sans'], ['Might-Regular.woff2', 'Might'], ['Breaking-Regular.woff2', 'Breaking'], ['Marathon-Regular.woff2', 'Marathon'], ['Biscora-Regular.woff2', 'Biscora'], ['Mickten.woff2', 'Mickten']]) GlobalFonts.registerFromPath(F + file, fam);
(globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;
// scratch canvases for the liquid / effect layers
setScratchCanvasFactory((w: number, h: number) => createCanvas(w, h));

const { renderLyricFrame } = await import('../../src/utils/canvasRenderer');
const style = 'ourplaylist-v2' as LyricAnimationStyle;
const base = { ourplaylist2: OP2_DEFAULTS as unknown as Record<string, unknown> & { wordFx: { explode: Record<string, unknown> } } };
const lyrics: LyricLine[] = lyricSet('op2fx');
const outDir = process.argv[2] || '/workspace/op2-effects-shots/v23';
mkdirSync(outDir, { recursive: true });
const W = 640;
const H = 360;
type Patch = { op2?: Record<string, unknown>; explode?: Record<string, unknown> };
const styleFor = (p: Patch) => ({
  ...presetDefaults(style),
  ourplaylist2: {
    ...base.ourplaylist2,
    ...(p.op2 ?? {}),
    ...(p.explode ? { wordFx: { ...base.ourplaylist2.wordFx, explode: { ...base.ourplaylist2.wordFx.explode, ...p.explode } } } : {}),
  },
});
function sheet(name: string, title: string, times: number[], p: Patch, cols = 4) {
  const st = styleFor(p);
  const rows = Math.ceil(times.length / cols);
  const sh = createCanvas(W * cols, H * rows + 28);
  const sc = sh.getContext('2d');
  sc.fillStyle = '#101014';
  sc.fillRect(0, 0, sh.width, sh.height);
  sc.fillStyle = '#fff';
  sc.font = 'bold 16px sans-serif';
  sc.fillText(title, 8, 20);
  times.forEach((t, i) => {
    const cv = createCanvas(W, H);
    const ctx = cv.getContext('2d');
    renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: t, durationSec: 24, title: '', artist: '', lyrics, style: st, timingOffsetMs: 0, renderQuality: 'export' } as never);
    const x = (i % cols) * W;
    const y = Math.floor(i / cols) * H + 28;
    sc.drawImage(cv, x, y);
    sc.fillStyle = 'rgba(0,0,0,0.65)';
    sc.fillRect(x, y, 62, 20);
    sc.fillStyle = '#fff';
    sc.font = '13px sans-serif';
    sc.fillText(t.toFixed(2) + 's', x + 5, y + 15);
  });
  const out = `${outDir}/${name}.png`;
  writeFileSync(out, sh.toBuffer('image/png'));
  console.log('wrote', out, times.length, 'frames');
}
const fr = (a: number, b: number, n: number) => Array.from({ length: n }, (_, i) => +(a + ((b - a) * i) / (n - 1)).toFixed(3));

// 1. Ghost big word: the big word's faint echo behind a normal line (ref 1000043261: "OUAIS" behind "OUAIS")
sheet('01-ghost-big-word', 'Ghost big word: big word echo behind normal lines (size 78, opacity 45)', fr(0.4, 2.5, 8), { op2: { ghostOn: true, ghostSize: 78, ghostOpacity: 45, ghostPattern: { kind: 'normal', pick: 'all', every: 2, picked: [] } } });
// 2. Circle iris: the opposite colour opens as a circle from the middle of the frame
sheet('02-circle-iris', 'Circle iris: soft-edged circle opening over the line (0 -> 100 %, soft edge 18)', fr(0.32, 1.5, 8), { op2: { irisOn: true, irisFrom: 0, irisTo: 100, irisPace: 100, irisSoft: 18, irisPattern: { kind: 'both', pick: 'all', every: 2, picked: [] } } });
// 3. Big-word zoom burst: the big word lands huge and settles (ref 1000043260 "CALL" / 1000043261 "BOMBAR")
sheet('03-zoom-burst', 'Big-word zoom burst: the big word lands at 300 % and settles over 140 ms (Fast settle)', fr(1.45, 1.85, 8), { op2: { zoomOn: true, zoomFrom: 300, zoomMs: 140, zoomEase: 'out', zoomPattern: { kind: 'big', pick: 'all', every: 2, picked: [] } } });
// 4. Band backdrop: the opposite colour as a wavy band behind the lyrics (ref 1000043260's dark split)
sheet('04-band-backdrop', 'Band backdrop: opens from the middle, closes to the middle, wavy edges', fr(2.55, 5.1, 8), { op2: { bandOn: true, bandHeight: 62, bandWave: 60, bandIn: 'open', bandOut: 'close', bandMs: 260, bandPattern: { kind: 'normal', pick: 'all', every: 2, picked: [] } } });
// 5. All four together on the big screens, as in the reference clips
sheet('05-all-four-together', 'All four together on a big screen: zoom burst + circle iris + band backdrop (ghost is on the normal lines)', fr(5.12, 7.4, 8), {
  op2: {
    ghostOn: true, ghostSize: 78, ghostOpacity: 40, ghostPattern: { kind: 'normal', pick: 'all', every: 2, picked: [] },
    irisOn: true, irisSoft: 18, irisFrom: 30, irisTo: 100, irisPattern: { kind: 'big', pick: 'all', every: 2, picked: [] },
    zoomOn: true, zoomFrom: 300, zoomMs: 140, zoomPattern: { kind: 'big', pick: 'all', every: 2, picked: [] },
    bandOn: true, bandHeight: 62, bandWave: 60, bandIn: 'open', bandOut: 'close', bandMs: 260, bandPattern: { kind: 'big', pick: 'all', every: 2, picked: [] },
  },
});
// 6. Patterns: Fade in text on picked words only (words 2 and 4 of each normal line) vs every word
const fadeBase = { fadeOn: true, fadeMs: 600, fadeRise: 40, fadeKind: 'normal' };
sheet('06-pattern-fade-picked', 'Pattern: Fade in text on picked words only (words 2 and 4 of each line)', fr(5.12, 6.2, 8), { op2: { ...fadeBase, fadePick: 'picked', fadePicked: [2, 4] } });
sheet('07-pattern-fade-all', 'Same frames, Fade in text on every word (the default)', fr(5.12, 6.2, 8), { op2: { ...fadeBase, fadePick: 'all' } });
// 7. Patterns: Text spacing on big words every 2nd big word only vs all big words
sheet('08-pattern-spacing-every2', 'Pattern: Text spacing on every 2nd big word (words 1 and 3 of the big screen)', fr(5.15, 7.5, 8), { op2: { spacingOn: true, spacingDir: 'out', spacingIntensity: 100, spacingPace: 100, spacingKind: 'big', spacingPick: 'every', spacingEvery: 2 } });
sheet('08b-pattern-spacing-all', 'Same frames, Text spacing on every big word (the default)', fr(5.15, 7.5, 8), { op2: { spacingOn: true, spacingDir: 'out', spacingIntensity: 100, spacingPace: 100, spacingKind: 'big', spacingPick: 'all' } });
// 8. Patterns: Line sweep on picked lines only (lines 1 and 3)
sheet('09-pattern-sweep-picked', 'Pattern: Line sweep on picked lines only (normal lines 1 and 3 picked: line 1 sweeps, line 2 does not)', [0.95, 1.05, 1.15, 1.25, 1.35, 1.42, 2.8, 3.1, 3.6, 4.0, 4.4, 4.9], { op2: { sweepOn: true, sweepTarget: 'both', sweepPick: 'picked', sweepPicked: [1, 3], sweepMs: 900, sweepWidth: 120, sweepOpacity: 95 } }, 6);
// 9. Liquid text v2 + Word explode: drips stop for the exploding word (explode every 3rd word)
sheet('10-liquid-explode', 'Liquid text v2 + Word explode (every 3rd word): no drips under the exploding word', fr(0.3, 2.2, 8), {
  op2: { liq2On: true, liq2Target: 'both', liq2Every: 1.02, liq2Length: 100, liq2Count: 3, liq2Hollow: true, liq2Timing: 'overlap' },
  explode: { on: true, freq: 'every', everyN: 3, words: 'all', pattern: 'burst', distance: 100, spin: 100, duration: 1.4, room: 0.3 },
});
// 10. Liquid text v2 alone on the same frames, for comparison (drips on every word)
sheet('11-liquid-only', 'Liquid text v2 alone, same frames: every word drips', fr(0.3, 2.2, 8), {
  op2: { liq2On: true, liq2Target: 'both', liq2Every: 1.02, liq2Length: 100, liq2Count: 3, liq2Hollow: true, liq2Timing: 'overlap' },
});
console.log('done');
