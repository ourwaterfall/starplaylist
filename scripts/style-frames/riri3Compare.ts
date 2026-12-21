/**
 * Dev harness for riri v3: renders frames of the style with @napi-rs/canvas (node) on the word timings
 * measured from reference clip 1000032851, so they can be put side by side with the reference.
 *   CANVAS_MOD=/path/to/node_modules/@napi-rs/canvas npx tsx scripts/style-frames/riri3Compare.ts <outDir> <f0> <f1> [bgDir]
 * Frames f0..f1 (30 fps) are written as <outDir>/NNNN.png (1-based like ffmpeg's %04d). bgDir holds
 * NNNN.jpg stand-in background video frames (the reference with its text removed).
 */
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { setScratchCanvasFactory } from '../../src/utils/scratchCanvas';
import { presetDefaults } from '../../src/utils/styleSettings';
import { renderRiri3Frame } from '../../src/utils/riri3Renderer';
import type { LyricStyleConfig } from '../../src/types/studio';
import { ref51Lyrics } from './riri3RefLyrics';

const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, GlobalFonts, loadImage } = napi;
const F = new URL('../../public/fonts/', import.meta.url).pathname;
GlobalFonts.registerFromPath(F + 'LiberationSansNarrow-Regular.ttf', 'Arial Narrow');
GlobalFonts.registerFromPath(F + 'LiberationSans-Regular.woff2', 'Cadence Arial');
setScratchCanvasFactory((w, h) => createCanvas(w, h));

async function main() {
  const out = process.argv[2];
  const f0 = Number(process.argv[3] ?? 1);
  const f1 = Number(process.argv[4] ?? 30);
  const bgDir = process.argv[5] || '';
  const W = Number(process.env.FRAME_W ?? 1280);
  const H = Number(process.env.FRAME_H ?? 720);
  if (!existsSync(out)) mkdirSync(out, { recursive: true });
  const patch = process.env.RIRI3 ? JSON.parse(process.env.RIRI3) : {};
  const style = { ...presetDefaults('riri-v3'), riri3: { v: 1, colourLines: 2, ...patch } } as LyricStyleConfig;
  const lyrics = ref51Lyrics();
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  for (let f = f0; f <= f1; f++) {
    const t = (f - 1) / 30;
    const bgPath = bgDir ? `${bgDir}/${String(f).padStart(4, '0')}.jpg` : '';
    const bg = bgPath && existsSync(bgPath) ? await loadImage(bgPath) : null;
    ctx.save();
    renderRiri3Frame({ ctx, width: W, height: H, timeSec: t, lyrics, style, durationSec: 21.9, exporting: true, backdropImage: bg });
    ctx.restore();
    writeFileSync(`${out}/${String(f).padStart(4, '0')}.png`, canvas.toBuffer('image/png'));
  }
}

void main();
