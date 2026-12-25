/**
 * liquid text v2 renderer (rules and measurements in liquidTextV2Style.ts). Per frame: one bg fill,
 * cached sprites for the caption, the handle and each word (1:1 or lightly scaled copies), and the
 * drips as a few path fills (liquidDrip.ts). The drip columns of a row are read once from that row's
 * sprite. A pure function of the lyric clock.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { textSprite, measureAdvance, capOf, type TextSprite } from './textSpriteCache';
import { withResolvedWatermark } from './watermarkCreator';
import { dripAt, dripColumnsOf, pathDrip, pathDrop, strokeDropShine, clamp01, type DripColumn } from './liquidDrip';
import { LIQUID_SUB_STACK, liquidDripOrder, liquidLineAt, liquidRows, liquidTextV2Settings, liquidV2Colors, liquidV2Face, type LiquidTextV2Settings } from './liquidTextV2Style';

export interface LiquidTextV2FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
}

const REF_CAP = 0.068;
const smooth = (x: number) => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};

function clean(text: string, style: LyricStyleConfig, upper: boolean): string {
  const t = style.blurProfanity === false ? text : text.split(/(\s+)/).map((w) => (shouldBlurLyricWord(w, true) ? maskCurseWord(w) : w)).join('');
  return upper ? t.toUpperCase() : t;
}

function drawSprite(ctx: CanvasRenderingContext2D, sp: TextSprite, x: number, baseline: number, sx: number, sy: number, alpha: number): void {
  if (alpha <= 0.004) return;
  ctx.globalAlpha = alpha;
  if (Math.abs(sx - 1) < 1e-3 && Math.abs(sy - 1) < 1e-3) ctx.drawImage(sp.canvas as CanvasImageSource, x - sp.ox, baseline - sp.oy);
  else ctx.drawImage(sp.canvas as CanvasImageSource, x - sp.ox * sx, baseline - sp.oy * sy, sp.w * sx, sp.h * sy);
}

/** Caption / handle: centred, optional bold first word (the handle's "NOMAD" VIKAS). */
function drawSub(ctx: CanvasRenderingContext2D, W: number, text: string, cy: number, cap: number, color: string, boldFirst: boolean, tracking: number): void {
  if (!text.trim()) return;
  const capK = capOf(LIQUID_SUB_STACK, 400, 0.71);
  const px = cap / capK;
  const parts = boldFirst && text.includes(' ') ? [text.slice(0, text.indexOf(' ')), text.slice(text.indexOf(' '))] : [text];
  const weights = boldFirst && parts.length > 1 ? [700, 400] : [400];
  const advs = parts.map((p, i) => measureAdvance(p, LIQUID_SUB_STACK, weights[i], px, tracking));
  const total = advs.reduce((a, b) => a + b, 0);
  let x = W / 2 - total / 2;
  parts.forEach((p, i) => {
    const sp = textSprite({ text: p, family: LIQUID_SUB_STACK, weight: weights[i], px, color, tracking, tight: true });
    if (sp) drawSprite(ctx, sp, x, cy + cap / 2, px / sp.px, px / sp.px, 1);
    x += advs[i];
  });
}

interface RowLayout {
  words: Array<{ text: string; x: number; w: number; start: number }>;
  x: number;
  w: number;
  baseline: number;
  text: string;
}

export function renderLiquidTextV2Frame(input: LiquidTextV2FrameInput): void {
  const { ctx, width: W, height: H, timeSec: t, style } = input;
  const s = withResolvedWatermark(liquidTextV2Settings(style), style) as LiquidTextV2Settings;
  const col = liquidV2Colors(s);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = col.bg;
  ctx.fillRect(0, 0, W, H);
  const U = Math.min(H, W * (16 / 9));
  // caption + handle (reference: cap 0.023 H at 0.112 H / 0.85 H)
  if (s.topOn && s.topText) drawSub(ctx, W, s.topText, H * 0.112, U * 0.0207 * (s.topSize / 100), col.sub, false, 0.04);
  if (s.wmShow && s.wmText) drawSub(ctx, W, handleText(s.wmText), H * 0.85, U * 0.0222 * (s.wmSize / 100), col.sub, true, 0.03);

  const at = liquidLineAt(input.lyrics, t);
  if (at) drawLine(ctx, W, H, U, t, input.lyrics[at.index], at.index, s, col, style);
  ctx.restore();
}

function drawLine(ctx: CanvasRenderingContext2D, W: number, H: number, U: number, t: number, line: LyricLine, li: number, s: LiquidTextV2Settings, col: ReturnType<typeof liquidV2Colors>, style: LyricStyleConfig): void {
  const face = liquidV2Face(s.font);
  const words = (line.words && line.words.length ? line.words : [{ text: line.text, start: line.start, end: line.end }])
    .map((w) => ({ text: clean(w.text, style, s.upper), start: w.start }))
    .filter((w) => w.text.trim());
  if (!words.length) return;
  const rows = liquidRows(words, s.rowWords);
  const capK = capOf(face.stack, face.weight, 0.72);
  let cap = U * REF_CAP * (s.textSize / 100);
  const sx = s.stretch / 100;
  const spaceEm = 0.26;
  const widthAt = (c: number, ws: typeof words) => {
    const px = c / capK;
    return ws.reduce((a, w, i) => a + measureAdvance(w.text, face.stack, face.weight, px) * sx + (i ? px * spaceEm * sx : 0), 0);
  };
  const maxW = W * (s.maxWidth / 100);
  const widest = Math.max(...rows.map((r) => widthAt(cap, r)));
  if (widest > maxW) cap *= maxW / widest;
  const px = cap / capK;
  const gap = cap * 0.42;
  const blockH = rows.length * cap + (rows.length - 1) * gap;
  const top = H * (s.posY / 100) - blockH / 2;
  const layout: RowLayout[] = rows.map((r, ri) => {
    const w = widthAt(cap, r);
    let x = W / 2 - w / 2;
    const out: RowLayout['words'] = [];
    r.forEach((wd, i) => {
      if (i) x += px * spaceEm * sx;
      const ww = measureAdvance(wd.text, face.stack, face.weight, px) * sx;
      out.push({ text: wd.text, x, w: ww, start: wd.start });
      x += ww;
    });
    return { words: out, x: W / 2 - w / 2, w, baseline: top + (ri + 1) * cap + ri * gap, text: r.map((q) => q.text).join(' ') };
  });
  // line fade: in with its first word, out over lineFade before the next line / hold end
  const fadeOut = s.lineFade > 0 ? 1 - smooth((t - (line.end + 1.2 - s.lineFade)) / s.lineFade) : 1;
  const lineA = clamp01(fadeOut);
  for (const r of layout) {
    for (const w of r.words) {
      const p = s.wordFade > 0 ? smooth((t - w.start) / s.wordFade) : t >= w.start ? 1 : 0;
      if (p <= 0) continue;
      const sp = textSprite({ text: w.text, family: face.stack, weight: face.weight, px, color: col.ink, tight: true });
      if (!sp) continue;
      const k = px / sp.px;
      // fade up with a small settle (no pop)
      const dy = (1 - p) * cap * 0.06;
      drawSprite(ctx, sp, w.x, r.baseline + dy, k * sx, k, p * lineA);
    }
  }
  if (!s.dripOn) {
    ctx.globalAlpha = 1;
    return;
  }
  // drips along the bottom row: each word's columns read once from its own sprite
  const last = layout[layout.length - 1];
  const cols: Array<DripColumn & { x: number; start: number }> = [];
  for (const w of last.words) {
    const sp = textSprite({ text: w.text, family: face.stack, weight: face.weight, px, color: col.ink, tight: true });
    if (!sp) continue;
    const adv = measureAdvance(w.text, face.stack, face.weight, sp.px);
    for (const c of dripColumnsOf(`lq2|${w.text}|${face.stack}|${sp.px}`, sp.canvas as never, sp.w, sp.h, sp.oy, sp.cap, sp.ox, sp.ox + adv)) cols.push({ ...c, x: w.x + c.at * w.w, start: w.start });
  }
  if (!cols.length) return;
  const order = liquidDripOrder(cols.map((c) => c.width));
  const firstStart = last.words[0]?.start ?? line.start;
  const every = s.dripEvery;
  const ooze = s.dripOoze;
  const fallSec = 0.7 / Math.max(0.2, s.fallSpeed / 100);
  const period = ooze + fallSec;
  const pinchAt = ooze / period;
  const t0 = firstStart + 0.17;
  if (t < t0) return;
  const lanes = Math.max(1, s.dripsAtOnce);
  const jNow = Math.floor((t - t0) / every);
  const jFrom = Math.max(0, jNow - Math.ceil(period / every) - 1);
  ctx.globalAlpha = lineA;
  ctx.fillStyle = col.ink;
  const shines: Array<[number, number, number, number]> = [];
  ctx.beginPath();
  for (let j = jFrom; j <= jNow; j++) {
    for (let lane = 0; lane < lanes; lane++) {
      const idx = order[(j * lanes + lane) % order.length];
      const c = cols[idx];
      // the column's word must be on screen
      const xCol = c.x;
      if (t < c.start + s.wordFade) continue;
      const start = t0 + j * every + lane * (every / lanes) * 0.5;
      const u = (t - start) / period;
      if (u <= 0 || u >= 1) continue;
      const len = cap * 2.0 * (s.dripLength / 100) * (0.85 + 0.3 * frac(Math.sin((j + 1) * 12.9898 + s.seed) * 43758.5453));
      const st = dripAt(u, { maxLen: len, width: Math.max(2, c.width * cap * (s.dripWidth / 100) * 0.9), goo: s.dripGoo / 100, gravity: cap * 40 * Math.pow(s.fallSpeed / 100, 2), period, pinchAt });
      const y = last.baseline + c.below * cap - cap * 0.02;
      if (st.root > 0.3) pathDrip(ctx, xCol, y, st);
      if (st.drop && y + st.drop.y - st.drop.ry * 1.2 < H) {
        // the falling drop is a long thin spindle (the reference's is ~1.5 cap long)
        // it stretches with its fall (the reference's reaches ~4 caps long, ~0.2 cap wide)
        const fallen = Math.max(0, st.drop.y - len);
        const ry = cap * Math.min(2.3, 0.35 + fallen / (cap * 1.6));
        const rx = Math.max(1, cap * (0.075 + 0.035 * Math.min(1, fallen / (cap * 2))) * (s.dripWidth / 100));
        ctx.moveTo(xCol, y + st.drop.y - ry);
        pathDrop(ctx, xCol, y + st.drop.y, rx, ry);
        shines.push([xCol, y + st.drop.y, rx, ry]);
      }
    }
  }
  ctx.fill();
  if (s.shineOn) for (const [x, y, rx, ry] of shines) strokeDropShine(ctx, x, y, rx, ry, col.shine, 0.85 * lineA);
  ctx.globalAlpha = 1;
}

const frac = (x: number) => x - Math.floor(x);

/** The handle as drawn: no "@", capitals; the family handle reads as the reference's "NOMAD VIKAS". */
export function handleText(t: string): string {
  const x = t.trim().replace(/^@/, '');
  if (x.toLowerCase() === 'nomadvikas') return 'NOMAD VIKAS';
  return x.replace(/[._]+/g, ' ').toUpperCase();
}
