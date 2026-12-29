/**
 * Dev harness (rain lyrics v1): every effect forced on a real multi-line lyric, at 9:16 and 16:9, as
 * contact sheets (word landings, mid-word, line ends, between lines) plus the auto mix as frames for a GIF.
 *   CANVAS_MOD=/path/to/@napi-rs/canvas OUT=/dir npx tsx scripts/style-frames/rain-effects-sheet.ts [effects,...]
 * MIX_FRAMES=1 writes OUT/mix_<aspect>/f%04d.png at 15 fps of the auto mix (for ffmpeg).
 */
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { setScratchCanvasFactory } from '../../src/utils/scratchCanvas';
import { presetDefaults } from '../../src/utils/styleSettings';
import type { LyricLine } from '../../src/types/studio';
import { DEFAULT_LYRICS } from './lyrics';

const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, GlobalFonts } = napi;
const F = new URL('../../public/fonts/', import.meta.url).pathname;
const reg = (f: string, fam: string) => {
  try {
    GlobalFonts.registerFromPath(F + f, fam);
  } catch {
    /* missing font file */
  }
};
reg('LiberationSansNarrow-Regular.ttf', 'Arial Narrow');
reg('LiberationSansNarrow-Bold.ttf', 'Liberation Sans Narrow');
reg('LiberationSans-Regular.woff2', 'Cadence Arial');
reg('LiberationSans-Bold.woff2', 'Cadence Arial');
reg('LeagueGothic-Regular.woff2', 'League Gothic');
reg('Onest-VF.woff2', 'Onest');
reg('Anton-Regular.woff', 'Op2 Big');
reg('BebasNeue-Regular.woff2', 'OPB Bebas Neue');
reg('Italianno-Regular.woff2', 'Thunder Script');
reg('CormorantGaramond-Bold.woff2', 'Thunder Serif');
reg('FrauncesSoft-Bold.woff2', 'VibeyV1 Fade');
reg('LiberationSans-Bold.woff2', 'VibeyV1 Italic');
reg('PlayfairDisplay-VF.woff2', 'Playfair Display');
for (const pair of (process.env.EXTRA_FONTS || '').split(';').filter(Boolean)) {
  const [path, family] = pair.split('=');
  GlobalFonts.registerFromPath(path, family);
}
setScratchCanvasFactory((w, h) => createCanvas(w, h));
(globalThis as { Path2D?: unknown }).Path2D ??= napi.Path2D;
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;

const { renderRainLyricsV1Frame } = await import('../../src/utils/rainLyricsV1Renderer');
const { planRain, rainLyricsV1Settings, RAIN_EFFECTS } = await import('../../src/utils/rainLyricsV1Style');

const OUT = process.env.OUT || '/tmp/rain-sheets';
mkdirSync(OUT, { recursive: true });
const lyrics: LyricLine[] = DEFAULT_LYRICS.slice(0, 5);
const patch = process.env.STYLE_PATCH ? JSON.parse(process.env.STYLE_PATCH) : {};
const base = presetDefaults('rain-lyrics-v1');
const style = { ...base, rainLyricsV1: { ...(base.rainLyricsV1 ?? {}), ...patch } } as never;
const s = rainLyricsV1Settings(style);
const ASPECTS: Array<[string, number, number]> = [
  ['9x16', 270, 480],
  ['16x9', 480, 270],
];
const effects = (process.argv[2] ? process.argv[2].split(',') : RAIN_EFFECTS) as (typeof RAIN_EFFECTS)[number][];

function frame(W: number, H: number, t: number, plan?: ReturnType<typeof planRain>) {
  const cv = createCanvas(W, H);
  const ctx = cv.getContext('2d');
  renderRainLyricsV1Frame({ ctx, width: W, height: H, timeSec: t, lyrics, style, durationSec: 24, exporting: true, planOverride: plan });
  return cv;
}

if (process.env.MIX_FRAMES) {
  const t0 = Number(process.env.T0 ?? 0.8);
  const t1 = Number(process.env.T1 ?? 14);
  const fps = Number(process.env.FPS ?? 15);
  for (const [name, W, H] of ASPECTS) {
    const dir = `${OUT}/mix_${name}`;
    mkdirSync(dir, { recursive: true });
    const plan = planRain(lyrics, s);
    console.log(name, plan.segs.map((g) => g.effect).join(' '));
    let k = 0;
    for (let t = t0; t < t1; t += 1 / fps) writeFileSync(`${dir}/f${String(k++).padStart(4, '0')}.png`, frame(W, H, t, plan).toBuffer('image/png'));
  }
  process.exit(0);
}

for (const e of effects) {
  for (const [name, W, H] of ASPECTS) {
    const plan = planRain(lyrics, s, new Array(64).fill(e));
    // times: each word landing (+0.03), the middle of each word, the last frame of each line, just after it
    const ts: number[] = [];
    for (const g of plan.segs.slice(0, 3)) {
      for (const w of g.words) ts.push(w.start + 0.03, (w.start + Math.min(w.end, g.until)) / 2);
      ts.push(g.until - 0.04, g.until + 0.02);
    }
    const cols = name === '9x16' ? 10 : 7;
    const rows = Math.ceil(ts.length / cols);
    const sheet = createCanvas(W * cols, H * rows);
    const sc = sheet.getContext('2d');
    sc.fillStyle = '#f0f';
    sc.fillRect(0, 0, W * cols, H * rows);
    ts.forEach((t, i) => {
      const x = (i % cols) * W;
      const y = Math.floor(i / cols) * H;
      sc.drawImage(frame(W, H, t, plan), x, y);
      sc.strokeStyle = '#f0f';
      sc.strokeRect(x + 0.5, y + 0.5, W - 1, H - 1);
      sc.fillStyle = '#f0f';
      sc.font = '12px sans-serif';
      sc.fillText(t.toFixed(2), x + 4, y + 13);
    });
    writeFileSync(`${OUT}/${e}_${name}.png`, sheet.toBuffer('image/png'));
  }
  console.log('wrote', e);
}
