/**
 * Dev check for thunderclouds v2 (node, @napi-rs/canvas): renders frames with a background photo
 * standing in for the night video, at any size, into one PNG strip.
 *   CANVAS_MOD=/path/@napi-rs/canvas npx tsx scripts/style-frames/thunder2-check.mts <photo in src/assets/images> <out.png> '[{"w":640,"h":360,"t":6}]'
 */
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync } from 'node:fs';
const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, GlobalFonts, loadImage } = napi;
const root = new URL('../../', import.meta.url).pathname;
GlobalFonts.registerFromPath(root + 'public/fonts/Italianno-Regular.woff2', 'Thunder Script');
GlobalFonts.registerFromPath(root + 'public/fonts/CormorantGaramond-Bold.woff2', 'Thunder Serif');
const { setScratchCanvasFactory } = await import(root + 'src/utils/scratchCanvas.ts');
setScratchCanvasFactory((w: number, h: number) => createCanvas(w, h));
const { renderThunder2Frame } = await import(root + 'src/utils/thunder2Renderer.ts');
const { THUNDER_LYRICS } = await import(root + 'scripts/style-frames/lyrics.ts');
const { presetDefaults } = await import(root + 'src/utils/styleSettings.ts');
const img = await loadImage(readFileSync(root + 'src/assets/images/' + process.argv[2]));
const photo = { id: 'p', sharp: img, soft: img, width: img.width, height: img.height };
const out = process.argv[3];
const cases = JSON.parse(process.argv[4]);
const tiles: any[] = [];
for (const c of cases) {
  const cv = createCanvas(c.w, c.h);
  const st = { ...presetDefaults('thunderclouds-v2'), thunder2: { v: 1, wmText: '@yourhandle', ...(c.patch || {}) } };
  renderThunder2Frame({ ctx: cv.getContext('2d'), width: c.w, height: c.h, timeSec: c.t, lyrics: THUNDER_LYRICS, style: st, durationSec: 30, exporting: true, isPlaying: false, backdropPhotos: c.photo === false ? null : [photo] } as never);
  tiles.push(cv);
}
const W = tiles.reduce((a, c) => Math.max(a, c.width), 0);
const H = tiles.reduce((a, c) => a + c.height + 6, 0);
const sheet = createCanvas(W, H); const sc = sheet.getContext('2d'); sc.fillStyle = '#f00'; sc.fillRect(0, 0, W, H);
let y = 0; for (const t of tiles) { sc.drawImage(t, 0, y); y += t.height + 6; }
writeFileSync(out, sheet.toBuffer('image/png'));
console.log('ok');
