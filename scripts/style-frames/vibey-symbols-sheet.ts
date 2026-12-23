/**
 * Dev harness: a contact sheet of every vibey v1 intro symbol (Path2D, its fill rule), on both of the
 * reference colours, at a big and a small size, with the covering circle marked in red.
 *   CANVAS_MOD=/path/to/node_modules/@napi-rs/canvas npx tsx scripts/style-frames/vibey-symbols-sheet.ts out.png
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { VIBEY_SYMBOLS, vibeySymbolGeo, vibeySymbolPathData } from '../../src/utils/vibeySymbols';

const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, Path2D } = napi;
const out = process.argv[2] || 'vibey-symbols.png';
const CELL = 200;
const COLS = 8;
const rows = Math.ceil(VIBEY_SYMBOLS.length / COLS);
const cv = createCanvas(COLS * CELL, rows * CELL);
const ctx = cv.getContext('2d');
VIBEY_SYMBOLS.forEach((sym, i) => {
  const x = (i % COLS) * CELL;
  const y = Math.floor(i / COLS) * CELL;
  const light = (i + Math.floor(i / COLS)) % 2 === 0;
  ctx.fillStyle = light ? '#F7F6F5' : '#120E0A';
  ctx.fillRect(x, y, CELL, CELL);
  const path = new Path2D(vibeySymbolPathData(sym));
  ctx.save();
  ctx.translate(x + CELL / 2, y + CELL / 2 - 10);
  ctx.scale(70, 70);
  ctx.fillStyle = light ? '#120E0A' : '#CAC6C2';
  ctx.fill(path, sym.rule);
  const g = vibeySymbolGeo(sym);
  if (process.env.MARK) {
    ctx.beginPath();
    ctx.arc(g.ax, g.ay, g.inR, 0, Math.PI * 2);
    ctx.lineWidth = 0.02;
    ctx.strokeStyle = '#ff2a2a';
    ctx.stroke();
  }
  ctx.restore();
  // small copy (crispness check)
  ctx.save();
  ctx.translate(x + 18, y + CELL - 18);
  ctx.scale(10, 10);
  ctx.fillStyle = light ? '#120E0A' : '#CAC6C2';
  ctx.fill(path, sym.rule);
  ctx.restore();
  ctx.fillStyle = light ? '#555' : '#999';
  ctx.font = '13px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(`${sym.label}  r${g.inR.toFixed(2)}`, x + CELL / 2 + 10, y + CELL - 10);
});
writeFileSync(out, cv.toBuffer('image/png'));
console.log('wrote', out, VIBEY_SYMBOLS.length, 'symbols');
