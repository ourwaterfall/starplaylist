/**
 * dhan lyrics v1 renderer: draws one frame from the plan in dhanStyle.ts. Two flat colours, hard cuts,
 * condensed flared giant words dropping in with a vertical motion blur, small sans lines blurring in
 * word by word, outlined/filled pairs, a soft-serif top-left stack with a sliding side panel, and a
 * living surface (tone breathing, moving grain, slow push) so no frame is ever frozen.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import {
  buildDhanPlan,
  dhanColors,
  dhanEnter,
  dhanHash,
  dhanLetterPlay,
  dhanScreenAt,
  dhanSettings,
  easeOutCubic,
  type DhanPlan,
  type DhanScreen,
  type DhanSettings,
  type DhanWord,
} from './dhanStyle';

export interface DhanFrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec?: number;
  exporting?: boolean;
}

export const DHAN_FLARE_STACK = '"Dhan Flare", "Chonburi", "Abril Fatface", Georgia, serif';
export const DHAN_SOFT_STACK = '"Dhan Soft", "Fraunces", "Cooper Black", Georgia, serif';
export const DHAN_SANS_STACK = '"Dhan Sans", "Inter", "Helvetica Neue", Arial, sans-serif';

/** Horizontal squeeze of the flared serif (the reference's face is very condensed). */
const CONDENSE = 0.56;

let lastPlan: { key: string; plan: DhanPlan } | null = null;
function planFor(lines: LyricLine[], s: DhanSettings, dur: number): DhanPlan {
  let key = `${s.seed}|${s.startBright}|${s.giant}|${s.pair}|${s.stack}|${s.scatter}|${s.repeatCaps}|${dur}|${lines.length}`;
  for (const l of lines) key += `|${l?.start}:${l?.end}:${l?.text}:${l?.words?.length ?? 0}`;
  if (lastPlan?.key === key) return lastPlan.plan;
  const plan = buildDhanPlan(lines, s, dur);
  lastPlan = { key, plan };
  return plan;
}

function show(text: string, style: LyricStyleConfig, upper: boolean): string {
  const cased = upper ? text.toUpperCase() : applyTextCase(text, style.textCase ?? 'none');
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

// cap height per em of a face, measured once
const capCache = new Map<string, number>();
function capPerEm(ctx: ScratchCtx, stack: string, weight: number): number {
  const k = `${weight}|${stack}`;
  const hit = capCache.get(k);
  if (hit) return hit;
  ctx.save();
  ctx.font = `${weight} 100px ${stack}`;
  const m = ctx.measureText('H');
  ctx.restore();
  const v = m.actualBoundingBoxAscent > 1 ? m.actualBoundingBoxAscent / 100 : 0.72;
  capCache.set(k, v);
  return v;
}

/** Draw `fn` smeared along an axis (motion / soft blur without ctx.filter). amt in px. */
function smeared(ctx: ScratchCtx, amt: number, axis: 'x' | 'y' | 'r', alpha: number, fn: (dx: number, dy: number) => void) {
  if (amt < 0.6) {
    ctx.globalAlpha = alpha;
    fn(0, 0);
    ctx.globalAlpha = 1;
    return;
  }
  const n = Math.min(9, 4 + Math.round(amt / 6));
  for (let i = 0; i < n; i++) {
    const f = n === 1 ? 0 : i / (n - 1) - 0.5;
    let dx = 0;
    let dy = 0;
    if (axis === 'x') dx = f * amt;
    else if (axis === 'y') dy = f * amt;
    else {
      const a = (i / n) * Math.PI * 2;
      dx = Math.cos(a) * amt * 0.5;
      dy = Math.sin(a) * amt * 0.5;
    }
    ctx.globalAlpha = Math.min(1, (alpha * 2.2) / n);
    fn(dx, dy);
  }
  ctx.globalAlpha = 1;
}

function glowOn(ctx: ScratchCtx, color: string, s: DhanSettings, u: number) {
  if (s.glow <= 0) return;
  ctx.shadowColor = color;
  ctx.shadowBlur = u * 0.022 * (s.glow / 100);
}
function glowOff(ctx: ScratchCtx) {
  ctx.shadowBlur = 0;
  ctx.shadowColor = 'transparent';
}

// ---- small sans lines ---------------------------------------------------------------------------------

interface Placed {
  text: string;
  x: number;
  y: number;
}

function layoutWords(ctx: ScratchCtx, texts: string[], maxW: number, cx: number, cy: number, lh: number): Placed[] {
  const space = ctx.measureText(' ').width;
  const rows: string[][] = [[]];
  let w = 0;
  for (const t of texts) {
    const tw = ctx.measureText(t).width;
    const row = rows[rows.length - 1];
    if (row.length && w + space + tw > maxW) {
      rows.push([t]);
      w = tw;
    } else {
      row.push(t);
      w += (row.length > 1 ? space : 0) + tw;
    }
  }
  const out: Placed[] = [];
  const y0 = cy - ((rows.length - 1) * lh) / 2;
  rows.forEach((row, r) => {
    const rw = row.reduce((acc, t, i) => acc + ctx.measureText(t).width + (i ? space : 0), 0);
    let x = cx - rw / 2;
    for (const t of row) {
      out.push({ text: t, x, y: y0 + r * lh });
      x += ctx.measureText(t).width + space;
    }
  });
  return out;
}

function drawLine(ctx: ScratchCtx, W: number, H: number, u: number, sc: DhanScreen, t: number, s: DhanSettings, style: LyricStyleConfig, fg: string, bold: boolean) {
  const px = u * (bold ? 0.16 : 0.088) * (s.textSize / 100);
  ctx.font = `${bold ? 700 : 600} ${px}px ${DHAN_SANS_STACK}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = fg;
  const texts = sc.words.slice(0, sc.word + 1).map((w) => show(w.text, style, sc.upper));
  const placed = layoutWords(ctx, texts, W * 0.86, W / 2, H / 2, px * 1.22);
  glowOn(ctx, fg, s, u);
  placed.forEach((p, i) => {
    if (i < sc.word) {
      ctx.fillText(p.text, p.x, p.y);
      return;
    }
    const e = dhanEnter(t - sc.start, s.blurMs);
    const first = i === 0;
    const amt = (1 - e) * px * (first ? 2.2 : 0.7);
    smeared(ctx, amt, first ? 'x' : 'r', 0.25 + 0.75 * e, (dx, dy) => ctx.fillText(p.text, p.x + dx, p.y + dy));
  });
  glowOff(ctx);
  return px;
}

function drawScatter(ctx: ScratchCtx, W: number, H: number, u: number, sc: DhanScreen, t: number, s: DhanSettings, style: LyricStyleConfig, fg: string) {
  const px = u * 0.088 * (s.textSize / 100);
  ctx.font = `600 ${px}px ${DHAN_SANS_STACK}`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillStyle = fg;
  const text = show(sc.words[sc.word].text, style, sc.upper);
  const e = dhanEnter(t - sc.start, s.blurMs);
  glowOn(ctx, fg, s, u);
  smeared(ctx, (1 - e) * px * 1.6, 'x', 0.3 + 0.7 * e, (dx, dy) => ctx.fillText(text, W * (sc.x ?? 0.5) + dx, H * (sc.y ?? 0.5) + dy));
  glowOff(ctx);
}

// ---- giant flared serif --------------------------------------------------------------------------------

/** Fit a word in the flared serif: font px and horizontal squeeze so its cap is `cap` and it fits maxW. */
function fitFlare(ctx: ScratchCtx, text: string, cap: number, maxW: number): { px: number; sx: number; w: number } {
  const cpe = capPerEm(ctx, DHAN_FLARE_STACK, 400);
  let px = cap / cpe;
  ctx.font = `400 ${px}px ${DHAN_FLARE_STACK}`;
  let raw = ctx.measureText(text).width;
  let sx = CONDENSE;
  if (raw * sx > maxW) sx = Math.max(0.4, maxW / raw);
  if (raw * sx > maxW) {
    px *= maxW / (raw * sx);
    ctx.font = `400 ${px}px ${DHAN_FLARE_STACK}`;
    raw = ctx.measureText(text).width;
  }
  return { px, sx, w: raw * sx };
}

function flareText(ctx: ScratchCtx, text: string, cx: number, baseline: number, f: { px: number; sx: number; w: number }, outline: number) {
  ctx.save();
  ctx.font = `400 ${f.px}px ${DHAN_FLARE_STACK}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.translate(cx, baseline);
  ctx.scale(f.sx, 1);
  if (outline > 0) {
    ctx.lineWidth = outline / f.sx;
    ctx.lineJoin = 'miter';
    ctx.strokeText(text, 0, 0);
  } else ctx.fillText(text, 0, 0);
  ctx.restore();
}

function drawGiant(ctx: ScratchCtx, W: number, H: number, u: number, sc: DhanScreen, t: number, s: DhanSettings, style: LyricStyleConfig, fg: string, bg: string): boolean {
  const w = sc.words[sc.word];
  const full = show(w.text, style, true);
  const age = t - sc.start;
  const play = s.letterPlay ? dhanLetterPlay(full, age, w.end - w.start) : { from: 0, to: full.length, step: 0 };
  const text = full.slice(play.from, play.to);
  const flip = play.step % 2 === 1;
  const color = flip ? bg : fg;
  const cap = H * 0.7 * (s.bigSize / 100);
  const f = fitFlare(ctx, text, cap, W * 0.92);
  const e = easeOutCubic(age / 0.14);
  const dy = play.step > 0 ? 0 : -sc.dir * H * 0.32 * (1 - e);
  const blur = play.step > 0 ? 0 : (1 - e) * H * 0.22 * (s.motionBlur / 100);
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  glowOn(ctx, color, s, u);
  smeared(ctx, blur, 'y', 1, (dx, yy) => flareText(ctx, text, W / 2 + dx, H / 2 + cap / 2 + dy + yy, f, 0));
  glowOff(ctx);
  return flip;
}

function drawPairWords(ctx: ScratchCtx, W: number, H: number, words: DhanWord[], upto: number, t: number, startOf: (k: number) => number, s: DhanSettings, style: LyricStyleConfig, color: string, u: number) {
  const cap = H * 0.35 * (s.bigSize / 100);
  const base = [H * 0.47, H * 0.47 + cap * 1.18];
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  for (let k = 0; k <= Math.min(upto, 1); k++) {
    const text = show(words[k].text, style, true);
    const f = fitFlare(ctx, text, cap, W * 0.86);
    const age = t - startOf(k);
    const e = easeOutCubic(age / 0.14);
    const outline = k === 0 ? Math.max(1, cap * 0.022) : 0;
    const dy = k === 1 ? H * 0.12 * (1 - e) : 0;
    const blur = (1 - e) * cap * (k === 1 ? 0.5 * (s.motionBlur / 100) : 0.25);
    smeared(ctx, blur, k === 1 ? 'y' : 'r', 0.35 + 0.65 * Math.min(1, age / 0.1), (dx, yy) => flareText(ctx, text, W / 2 + dx, base[k] + dy + yy, f, outline));
  }
  void u;
}

// ---- top-left soft-serif stack -------------------------------------------------------------------------

function drawStack(ctx: ScratchCtx, W: number, H: number, u: number, sc: DhanScreen, t: number, s: DhanSettings, style: LyricStyleConfig, fg: string, bg: string) {
  const words = sc.words;
  const side = sc.side ?? -1;
  const bigIdx = side >= 0 ? side - 1 : words.length - 1;
  const px = u * 0.16 * (s.textSize / 100);
  const bigPx = u * 0.36 * (s.textSize / 100);
  const x0 = W * 0.035;
  const lh = px * 0.95;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  // rows of the small words (a new row once a row holds ~5 letters)
  const rows: number[][] = [[]];
  let chars = 0;
  for (let k = 0; k < bigIdx; k++) {
    const row = rows[rows.length - 1];
    if (row.length && chars + 1 + words[k].text.length > 8) {
      rows.push([k]);
      chars = words[k].text.length;
    } else {
      row.push(k);
      chars += words[k].text.length + (row.length > 1 ? 1 : 0);
    }
  }
  ctx.fillStyle = fg;
  glowOn(ctx, fg, s, u);
  let y = H * 0.06 + px * 0.78;
  ctx.font = `900 ${px}px ${DHAN_SOFT_STACK}`;
  const space = ctx.measureText(' ').width * 0.8;
  for (const row of rows) {
    if (!row.length) continue;
    let x = x0;
    for (const k of row) {
      const text = show(words[k].text, style, sc.upper);
      if (k <= sc.word) {
        const age = t - words[k].start;
        const e = easeOutCubic(age / 0.13);
        const lift = k === sc.word ? (1 - e) * px * 0.5 : 0;
        smeared(ctx, k === sc.word ? (1 - e) * px * 0.6 : 0, 'y', 0.3 + 0.7 * Math.min(1, age / 0.1), (dx, dy) => ctx.fillText(text, x + dx, y + lift + dy));
      }
      x += ctx.measureText(text).width + space;
    }
    y += lh;
  }
  if (bigIdx >= 0 && sc.word >= bigIdx) {
    ctx.font = `900 ${bigPx}px ${DHAN_SOFT_STACK}`;
    const text = show(words[bigIdx].text, style, sc.upper || letters(words[bigIdx].text).length <= 5);
    const age = t - words[bigIdx].start;
    const e = easeOutCubic(age / 0.15);
    const by = y - lh + bigPx * 0.86 + px * 0.1;
    const rise = (1 - e) * bigPx * 0.6;
    smeared(ctx, (1 - e) * bigPx * 0.45 * (s.motionBlur / 100), 'y', 1, (dx, dy) => ctx.fillText(text, x0 + dx, by + rise + dy));
  }
  glowOff(ctx);
  // side panel of the other colour sliding in with the turned word
  if (side >= 0 && sc.word >= side) {
    const age = t - words[side].start;
    const e = easeOutCubic(age / 0.2);
    const pw = W * 0.15;
    const px0 = W - pw * e;
    ctx.fillStyle = fg;
    ctx.fillRect(px0, 0, pw + 2, H);
    ctx.save();
    ctx.translate(px0 + pw / 2, H / 2);
    ctx.rotate(Math.PI / 2);
    ctx.fillStyle = bg;
    const sp = Math.min(pw * 0.62, u * 0.1);
    ctx.font = `700 ${sp}px ${DHAN_SANS_STACK}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(show(words[side].text, style, sc.upper), 0, 0);
    ctx.restore();
  }
}
const letters = (t: string) => t.replace(/[^A-Za-z0-9]/g, '');

// ---- living surface ------------------------------------------------------------------------------------

const GRAIN = 256;
let grainTiles: ScratchCanvas[] | null = null;
function grainSet(): ScratchCanvas[] | null {
  if (grainTiles) return grainTiles;
  const out: ScratchCanvas[] = [];
  for (let k = 0; k < 4; k++) {
    const cv = newCanvas(GRAIN, GRAIN);
    const g = cv?.getContext('2d') as ScratchCtx | null;
    if (!cv || !g) return null;
    const img = g.createImageData(GRAIN, GRAIN);
    let x = (k + 3) * 2246822519;
    for (let i = 0; i < img.data.length; i += 4) {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      const v = 128 + (((x >>> 0) % 255) - 127) * 0.9;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    out.push(cv);
  }
  grainTiles = out;
  return out;
}

function drawGrain(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, amount: number) {
  if (amount <= 0) return;
  const tiles = grainSet();
  if (!tiles) return;
  const f = Math.floor(t * 30);
  const pat = ctx.createPattern(tiles[f % tiles.length] as CanvasImageSource, 'repeat');
  if (!pat) return;
  const k = Math.max(1, Math.min(W, H) / 720) * 1.2;
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.12 * (amount / 100);
  ctx.translate(-dhanHash(f, 1, 3) * GRAIN * k, -dhanHash(f, 2, 5) * GRAIN * k);
  ctx.scale(k, k);
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, W / k + GRAIN * 2, H / k + GRAIN * 2);
  ctx.restore();
}

// ---- frame ---------------------------------------------------------------------------------------------

export function renderDhanFrame(i: DhanFrameInput): void {
  const { ctx, width: W, height: H, style } = i;
  const t = i.timeSec;
  const s = dhanSettings(style);
  const col = dhanColors(s);
  const dur = i.durationSec ?? 0;
  const plan = planFor(Array.isArray(i.lyrics) ? i.lyrics : [], s, dur);
  const u = Math.min(H, W * 0.5625);
  const idx = dhanScreenAt(plan, t);
  const sc = idx >= 0 ? plan.screens[idx] : null;
  const bright = sc ? sc.bright : s.startBright;
  let bg = bright ? col.a : col.b;
  let fg = bright ? col.b : col.a;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';

  // a held giant word's letter play flips the colours each step
  if (sc && sc.kind === 'giant' && s.letterPlay) {
    const w = sc.words[sc.word];
    const play = dhanLetterPlay(show(w.text, style, true), t - sc.start, w.end - w.start);
    if (play.step % 2 === 1) [bg, fg] = [fg, bg];
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  // tone breathing: a slow, smooth swell of the background (never a flash)
  if (s.breathe > 0) {
    const b = Math.sin(t * 1.7) * 0.6 + Math.sin(t * 4.3 + 1.3) * 0.4;
    ctx.globalAlpha = 0.045 * (s.breathe / 100) * Math.abs(b);
    ctx.fillStyle = b > 0 ? '#ffffff' : '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  if (sc && sc.kind !== 'blank') {
    // slow push in over the screen (eased, capped), so held screens keep moving
    const span = Math.max(0.3, Math.min(3, sc.end - sc.start));
    const lineStart = sc.kind === 'giant' || sc.kind === 'scatter' ? sc.start : sc.words[0]?.start ?? sc.start;
    const p = Math.max(0, Math.min(1, (t - lineStart) / Math.max(span, (sc.end - lineStart) || span)));
    const z = 1 + 0.035 * (s.push / 100) * (1 - Math.pow(1 - p, 2));
    ctx.translate(W / 2, H / 2);
    ctx.scale(z, z);
    ctx.translate(-W / 2, -H / 2);

    const c = ctx as unknown as ScratchCtx;
    if (sc.kind === 'small' || sc.kind === 'bold') {
      if (sc.ghost && sc.ghost.length) {
        // the pair stays behind as a ghost, cut by a band that carries the line
        ctx.save();
        ctx.globalAlpha = 0.3;
        drawPairWords(c, W, H, sc.ghost, 1, t + 99, () => -99, s, style, fg, u);
        ctx.restore();
        const px = u * 0.088 * (s.textSize / 100);
        const bh = px * 2.1;
        ctx.fillStyle = bg;
        ctx.fillRect(0, H / 2 - bh / 2, W, bh);
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = fg;
        ctx.fillRect(0, H / 2 - bh / 2, W, Math.max(1, u * 0.0025));
        ctx.fillRect(0, H / 2 + bh / 2, W, Math.max(1, u * 0.0025));
        ctx.globalAlpha = 1;
      }
      drawLine(c, W, H, u, sc, t, s, style, fg, sc.kind === 'bold');
    } else if (sc.kind === 'scatter') drawScatter(c, W, H, u, sc, t, s, style, fg);
    else if (sc.kind === 'giant') drawGiant(c, W, H, u, sc, t, s, style, bright ? col.b : col.a, bright ? col.a : col.b);
    else if (sc.kind === 'pair') {
      glowOn(c, fg, s, u);
      drawPairWords(c, W, H, sc.words, sc.word, t, (k) => sc.words[k].start, s, style, fg, u);
      glowOff(c);
    } else if (sc.kind === 'stack') drawStack(c, W, H, u, sc, t, s, style, fg, bg);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  drawGrain(ctx, W, H, t, s.grain);

  // the song ends on a fade to black
  if (s.fadeOut && dur > 2) {
    const a = Math.max(0, Math.min(1, (t - (dur - 1.4)) / 1.2));
    if (a > 0) {
      ctx.globalAlpha = a;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
}
