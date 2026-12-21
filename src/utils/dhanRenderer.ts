/**
 * dhan lyrics v1 renderer: draws one frame from the plan in dhanStyle.ts (see the measurements there).
 *
 * Sizes are fractions of the picture's 16:9 "unit" U = min(H, W * 9/16), so a 16:9 frame matches the
 * reference exactly and other shapes keep the same type sizes, centred. Blurs are drawn as smears
 * (several offset passes) rather than ctx.filter, so they look the same in every browser and in export.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { newCanvas, scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { canvasFontReady } from './fonts';
import {
  DHAN_FLARE_FONTS,
  DHAN_SANS_FONTS,
  DHAN_SOFT_FONTS,
  buildDhanPlan,
  dhanColors,
  dhanEnter,
  dhanFace,
  dhanHash,
  dhanLetterPlay,
  dhanLetters,
  dhanScreenAt,
  dhanSettings,
  dhanStarRadius,
  easeOutCubic,
  easeOutQuad,
  smoothstep,
  type DhanFace,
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

/** Kept for callers that preload fonts. */
export const DHAN_FLARE_STACK = DHAN_FLARE_FONTS[0].stack;
export const DHAN_SOFT_STACK = DHAN_SOFT_FONTS[0].stack;
export const DHAN_SANS_STACK = DHAN_SANS_FONTS[0].stack;

type C = ScratchCtx;

interface Frame {
  ctx: C;
  W: number;
  H: number;
  /** 16:9 size unit. */
  U: number;
  t: number;
  s: DhanSettings;
  style: LyricStyleConfig;
  flare: string;
  soft: string;
  sans: string;
  /** Giant face's horizontal scale (font's own width x the Squeeze setting). */
  flareSq: number;
  /** The line face (size, spacing, weight handling). */
  sansFace: DhanFace;
}

// ---- which fonts are really drawn (Coolvetica Rg / Veere only once installed or uploaded) ----------

const drawnCache = new Map<string, { ok: boolean; at: number }>();
function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
/** Is `family` really drawn (not a fallback)? Re-checked every 2 s until it shows up (e.g. after an upload). */
function familyDrawn(ctx: C, family: string): boolean {
  const t = nowMs();
  const hit = drawnCache.get(family);
  if (hit && (hit.ok || t - hit.at < 2000)) return hit.ok;
  const probe = 'Hamburgefonstiv NIGHT 0123';
  const fam = `"${family.replace(/"/g, '')}"`;
  let ok = false;
  ctx.save();
  for (const generic of ['monospace', 'serif']) {
    ctx.font = `400 40px ${generic}`;
    const a = ctx.measureText(probe).width;
    ctx.font = `400 40px ${fam}, ${generic}`;
    if (Math.abs(ctx.measureText(probe).width - a) > 0.5) {
      ok = true;
      break;
    }
  }
  ctx.restore();
  drawnCache.set(family, { ok, at: t });
  return ok;
}

/** Line weight for the face (a single-weight face such as Coolvetica Rg is never faux-bolded). */
const sw = (f: Frame, w: number) => (f.sansFace.oneWeight ? 400 : w);

/** y of a fraction of the 16:9 picture (0 top, 1 bottom), centred in any frame shape. */
const Y = (f: Frame, frac: number) => f.H / 2 + (frac - 0.5) * f.U;

let lastPlan: { key: string; plan: DhanPlan } | null = null;
function planFor(lines: LyricLine[], s: DhanSettings, dur: number): DhanPlan {
  let key = `${JSON.stringify(s)}|${dur}|${lines.length}`;
  for (const l of lines) key += `|${l?.start}:${l?.end}:${l?.text}:${l?.words?.map((w) => `${w.start},${w.end}`).join(';') ?? ''}`;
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
function capPerEm(ctx: C, font: string): number {
  const hit = capCache.get(font);
  if (hit) return hit;
  ctx.save();
  ctx.font = font.replace('{px}', '100');
  const m = ctx.measureText('H');
  ctx.restore();
  const v = m.actualBoundingBoxAscent > 1 ? m.actualBoundingBoxAscent / 100 : 0.7;
  // only once the face has loaded: a cap height measured on the fallback (the first frames on a slow
  // network) would size every giant word wrong for the rest of the session
  if (canvasFontReady(font.replace('{px}', '100'))) capCache.set(font, v);
  return v;
}

/** Draw `fn` smeared: n passes along x / y, around a ring ('r') or through scales ('z'). amt in px (z: fraction). */
function smeared(ctx: C, amt: number, axis: 'x' | 'y' | 'r' | 'z', alpha: number, fn: (dx: number, dy: number, dz: number) => void) {
  if (amt <= (axis === 'z' ? 0.004 : 0.6)) {
    ctx.globalAlpha = alpha;
    fn(0, 0, 1);
    ctx.globalAlpha = 1;
    return;
  }
  const n = axis === 'z' ? 8 : Math.min(12, 4 + Math.round(amt / 5));
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1) - 0.5;
    let dx = 0;
    let dy = 0;
    let dz = 1;
    if (axis === 'x') dx = f * amt;
    else if (axis === 'y') dy = f * amt;
    else if (axis === 'z') dz = 1 + f * amt;
    else {
      const a = (i / n) * Math.PI * 2;
      dx = Math.cos(a) * amt * 0.5;
      dy = Math.sin(a) * amt * 0.5;
    }
    ctx.globalAlpha = Math.min(1, (alpha * 2.4) / n);
    fn(dx, dy, dz);
  }
  ctx.globalAlpha = 1;
}

function glowOn(f: Frame, color: string) {
  if (f.s.glow <= 0) return;
  f.ctx.shadowColor = color;
  f.ctx.shadowBlur = f.U * 0.03 * (f.s.glow / 100);
}
function glowOff(f: Frame) {
  f.ctx.shadowBlur = 0;
  f.ctx.shadowColor = 'transparent';
}

function setTracking(ctx: C, em: number, px: number) {
  const c = ctx as unknown as { letterSpacing?: string };
  if ('letterSpacing' in c) c.letterSpacing = em ? `${(em / 100) * px}px` : '0px';
}

// ---- small sans lines ---------------------------------------------------------------------------------

interface Placed {
  x: number;
  y: number;
  w: number;
}

function layoutWords(ctx: C, texts: string[], maxW: number, cx: number, cy: number, lh: number): Placed[] {
  const space = ctx.measureText(' ').width;
  const widths = texts.map((t) => ctx.measureText(t).width);
  const rows: number[][] = [[]];
  let w = 0;
  texts.forEach((_, i) => {
    const row = rows[rows.length - 1];
    if (row.length && w + space + widths[i] > maxW) {
      rows.push([i]);
      w = widths[i];
    } else {
      row.push(i);
      w += (row.length > 1 ? space : 0) + widths[i];
    }
  });
  const out: Placed[] = new Array(texts.length);
  const y0 = cy - ((rows.length - 1) * lh) / 2;
  rows.forEach((row, r) => {
    const rw = row.reduce((acc, i, k) => acc + widths[i] + (k ? space : 0), 0);
    let x = cx - rw / 2;
    for (const i of row) {
      out[i] = { x, y: y0 + r * lh, w: widths[i] };
      x += widths[i] + space;
    }
  });
  return out;
}

interface LineOpts {
  px: number;
  weight: number;
  cy: number;
  /** Slide the new word in from the left (band). */
  slideIn?: boolean;
}

function lineFont(f: Frame, weight: number, px: number) {
  return `${sw(f, weight)} ${px}px ${f.sans}`;
}

function drawLine(f: Frame, sc: DhanScreen, fg: string, o: LineOpts) {
  const { ctx, W, t, s, style } = f;
  ctx.font = lineFont(f, o.weight, o.px);
  setTracking(ctx, s.tracking + f.sansFace.track, o.px);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = fg;
  const texts = sc.words.map((w) => show(w.text, style, sc.upper));
  const maxW = W * (s.lineWidth / 100);
  const lh = o.px * 1.2;
  // baseline so the x-height sits on cy
  const base = o.cy + o.px * 0.26;
  const k = sc.word;
  const age = t - sc.start;
  let cur: Placed[];
  let prev: Placed[] | null = null;
  if (sc.anchored) cur = layoutWords(ctx, texts, maxW, W / 2, base, lh);
  else {
    cur = layoutWords(ctx, texts.slice(0, k + 1), maxW, W / 2, base, lh);
    if (k > 0) prev = layoutWords(ctx, texts.slice(0, k), maxW, W / 2, base, lh);
  }
  const slide = prev ? easeOutCubic(dhanEnter(age, s.recenterMs)) : 1;
  glowOn(f, fg);
  for (let i = 0; i <= k; i++) {
    let x = cur[i].x;
    let y = cur[i].y;
    if (prev && i < k) {
      x = prev[i].x + (cur[i].x - prev[i].x) * slide;
      y = prev[i].y + (cur[i].y - prev[i].y) * slide;
    } else if (prev && i === k) {
      x = cur[i].x - (cur[k - 1].x - prev[k - 1].x) * (1 - slide);
    }
    if (i < k) {
      ctx.fillText(texts[i], x, y);
      continue;
    }
    // the new word: the first blurs in over wordInMs, later words land faster (about a frame)
    const e = dhanEnter(age, i === 0 ? s.wordInMs : s.wordInMs * 0.35);
    if (sc.stretch && age < s.stretchMs / 1000) {
      const p = age / Math.max(0.001, s.stretchMs / 1000);
      const sy = 1 + (s.stretchAmt - 1) * (1 - 0.15 * p);
      const mid = y - o.px * 0.27;
      ctx.save();
      ctx.translate(0, mid);
      ctx.scale(1, sy);
      ctx.fillText(texts[i], x, y - mid);
      ctx.restore();
      continue;
    }
    if (o.slideIn) {
      const es = easeOutCubic(dhanEnter(age, s.bandInMs));
      const off = -W * 0.35 * (1 - es);
      smeared(ctx, (1 - es) * W * 0.3 * (s.wordInBlur / 100), 'x', 0.3 + 0.7 * es, (dx) => ctx.fillText(texts[i], x + off + dx, y));
      continue;
    }
    const first = i === 0;
    const amt = (1 - e) * o.px * (first ? 0.9 : 0.18) * (s.wordInBlur / 100);
    smeared(ctx, amt, first ? 'x' : 'r', first ? 0.45 + 0.55 * e : 0.75 + 0.25 * e, (dx, dy) => ctx.fillText(texts[i], x + dx, y + dy));
  }
  glowOff(f);
  setTracking(ctx, 0, o.px);
}

function smallPx(f: Frame, sc: DhanScreen): number {
  const s = f.s;
  let px = f.U * 0.114 * (s.lineSize / 100) * f.sansFace.scale;
  if (sc.words.length <= 2) px *= s.shortBoost / 100;
  if (sc.upper) px *= s.capsBoost / 100;
  return px;
}

// ---- giant flared serif --------------------------------------------------------------------------------

interface Fit {
  px: number;
  sx: number;
  w: number;
  cap: number;
}

/** Fit a word in the flared serif: cap height `cap` (shrunk to fit maxW), squeezed by `condense`. */
function fitFlare(f: Frame, text: string, cap: number, maxW: number, sx = f.flareSq): Fit {
  const { ctx } = f;
  const font = `400 {px}px ${f.flare}`;
  const cpe = capPerEm(ctx, font);
  let px = cap / cpe;
  ctx.font = font.replace('{px}', String(px));
  const raw = ctx.measureText(text).width;
  let w = raw * sx;
  if (w > maxW) {
    px *= maxW / w;
    w = maxW;
  }
  return { px, sx, w, cap: px * cpe };
}

/** Draw a flared word with its cap centred on (cx, cy), scaled by z about that point. */
function flareText(f: Frame, text: string, cx: number, cy: number, fit: Fit, outline: number, z = 1) {
  const { ctx } = f;
  ctx.save();
  ctx.font = `400 ${fit.px}px ${f.flare}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.translate(cx, cy);
  ctx.scale(fit.sx * z, z);
  if (outline > 0) {
    ctx.lineWidth = outline / (fit.sx * z);
    ctx.lineJoin = 'miter';
    ctx.strokeText(text, 0, fit.cap / 2);
  } else ctx.fillText(text, 0, fit.cap / 2);
  ctx.restore();
}

/** Giant entry animation: offset (px), zoom and blur for an age. */
function entryAnim(f: Frame, entry: DhanScreen['entry'], age: number): { dy: number; z: number; blurY: number; blurZ: number; alpha: number } {
  const s = f.s;
  const d = s.entryMs / 1000;
  if (entry === 'cut' || d <= 0 || age >= d) return { dy: 0, z: 1, blurY: 0, blurZ: 0, alpha: 1 };
  const p = Math.max(0, age / d);
  const e = easeOutQuad(p);
  const mb = s.motionBlur / 100;
  const alpha = Math.min(1, 0.45 + p * 1.2);
  const dist = f.U * (s.entryDist / 100);
  // a small overshoot past the rest position near the end of a drop / rise
  const over = (s.overshoot / 100) * 0.06 * Math.sin(Math.PI * Math.min(1, p * 1.25));
  if (entry === 'drop') return { dy: -dist * (1 - e) + dist * over, z: 1, blurY: dist * (1 - e) * 0.9 * mb + f.U * 0.02 * mb * (1 - p), blurZ: 0, alpha };
  if (entry === 'rise') return { dy: dist * (1 - e) - dist * over, z: 1, blurY: dist * (1 - e) * 0.9 * mb + f.U * 0.02 * mb * (1 - p), blurZ: 0, alpha };
  const zoom = s.entryZoom / 100;
  if (entry === 'zoomIn') return { dy: 0, z: 1 - zoom * (1 - e), blurY: f.U * 0.05 * mb * (1 - e), blurZ: zoom * 1.1 * mb * (1 - e), alpha };
  return { dy: 0, z: 1 + zoom * 1.2 * (1 - e), blurY: 0, blurZ: zoom * 0.9 * mb * (1 - e), alpha };
}

function drawFlareAnimated(f: Frame, text: string, cx: number, cy: number, fit: Fit, color: string, outline: number, an: ReturnType<typeof entryAnim>) {
  const { ctx } = f;
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  glowOn(f, color);
  if (an.blurZ > 0.004) smeared(ctx, an.blurZ, 'z', an.alpha, (_dx, _dy, dz) => flareText(f, text, cx, cy + an.dy, fit, outline, an.z * dz));
  else smeared(ctx, an.blurY, 'y', an.alpha, (_dx, dy) => flareText(f, text, cx, cy + an.dy + dy, fit, outline, an.z));
  glowOff(f);
}

/** The colours a giant screen ends up on (a letter-play step can swap them). */
function giantColours(f: Frame, sc: DhanScreen, fg: string, bg: string): { fg: string; bg: string; text: string; step: ReturnType<typeof dhanLetterPlay> | null } {
  const full = show(sc.words[sc.word].text, f.style, true);
  if (!sc.hero || !f.s.letterPlay) return { fg, bg, text: full, step: null };
  const step = dhanLetterPlay(full, f.t - sc.start, f.s);
  const text = full.slice(step.from, step.to);
  return step.flip ? { fg: bg, bg: fg, text, step } : { fg, bg, text, step };
}

function drawGiant(f: Frame, sc: DhanScreen, fg: string, text: string, step: ReturnType<typeof dhanLetterPlay> | null, fill = false) {
  const { W, U, s, t } = f;
  const big = s.bigSize / 100;
  const long = !sc.hero && !fill && dhanLetters(text).length >= 6 ? s.longScale / 100 : 1;
  const cap = U * ((sc.hero || fill ? s.heroCap : s.giantCap) / 100) * big * long;
  const fit = fitFlare(f, text, cap, W * ((fill ? Math.min(88, s.giantMaxW) : s.giantMaxW) / 100));
  const cy = Y(f, s.giantY / 100);
  const age = t - sc.start;
  let an = entryAnim(f, sc.entry, age);
  if (step && step.step === 0 && step.since > 0) an = entryAnim(f, 'zoomIn', age - step.since);
  else if (step && step.step === -1) {
    const p = dhanEnter(age, s.entryMs);
    an = { dy: 0, z: 1, blurY: f.U * 0.08 * (1 - p) * (s.motionBlur / 100), blurZ: 0, alpha: 1 };
  }
  else if (step && step.step > 0) {
    // each letter step pops in a touch bigger and settles over two frames
    const p = dhanEnter(age - step.since, 70);
    an = { dy: 0, z: 1 + (s.letterPop / 100) * (1 - easeOutCubic(p)), blurY: f.U * 0.012 * (1 - p) * (s.motionBlur / 100), blurZ: 0, alpha: 1 };
  }
  drawFlareAnimated(f, text, W / 2, cy, fit, fg, 0, an);
}

// ---- pair + band ---------------------------------------------------------------------------------------

function pairGeometry(f: Frame) {
  const s = f.s;
  const cap = f.U * (s.pairCap / 100) * (s.bigSize / 100);
  const gap = f.U * 0.007;
  const mid = Y(f, (s.giantY - 0.65) / 100);
  return { cap, top: mid - gap / 2 - cap / 2, bottom: mid + gap / 2 + cap / 2 };
}

function drawPair(f: Frame, words: DhanWord[], upto: number, color: string, settled: boolean) {
  const { W, U, s, t } = f;
  const g = pairGeometry(f);
  const outline = Math.max(1, U * 0.0037 * (s.outlineW / 100));
  for (let k = 0; k <= Math.min(upto, 1); k++) {
    const text = show(words[k].text, f.style, true);
    const fit = fitFlare(f, text, g.cap, W * (s.giantMaxW / 100));
    const age = settled ? 99 : t - words[k].start;
    const d = s.pairInMs / 1000;
    const p = d > 0 ? Math.min(1, age / d) : 1;
    const e = easeOutQuad(p);
    const mb = s.motionBlur / 100;
    const an =
      k === 0
        ? { dy: 0, z: 1 - 0.07 * (1 - e), blurY: 0, blurZ: 0.05 * mb * (1 - e), alpha: Math.min(1, 0.35 + p) }
        : { dy: U * (s.entryDist / 100) * 0.7 * (1 - e), z: 1, blurY: U * 0.25 * (1 - e) * mb, blurZ: 0, alpha: Math.min(1, 0.6 + p) };
    drawFlareAnimated(f, text, W / 2, k === 0 ? g.top : g.bottom, fit, color, k === 0 ? outline : 0, an);
  }
}

function drawBand(f: Frame, sc: DhanScreen, fg: string, bg: string) {
  const { ctx, W, U, s } = f;
  if (sc.ghost?.length) {
    ctx.save();
    ctx.globalAlpha = s.ghostOpacity / 100;
    drawPair(f, sc.ghost, 1, fg, true);
    ctx.restore();
  }
  const cy = Y(f, s.giantY / 100);
  const bh = U * (s.bandH / 100);
  ctx.fillStyle = bg;
  ctx.fillRect(0, cy - bh / 2, W, bh);
  if (s.bandLines) {
    const lw = Math.max(1, U * 0.0025);
    const grad = ctx.createLinearGradient(0, 0, W, 0);
    grad.addColorStop(0, fg);
    grad.addColorStop(0.85, fg);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save();
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = grad;
    ctx.fillRect(0, cy - bh / 2 - lw / 2, W, lw);
    ctx.fillRect(0, cy + bh / 2 - lw / 2, W, lw);
    ctx.restore();
  }
  drawLine(f, sc, fg, { px: smallPx(f, sc), weight: s.lineWeight, cy: cy + U * 0.02, slideIn: true });
}

// ---- top-left soft-serif stack -------------------------------------------------------------------------

function drawStack(f: Frame, sc: DhanScreen, fg: string, bg: string) {
  const { ctx, W, U, s, t, style } = f;
  const words = sc.words;
  const side = sc.side ?? -1;
  const bigIdx = side >= 0 ? side - 1 : words.length - 1;
  const px = U * 0.28 * (s.stackSize / 100);
  const bigPx = U * 0.557 * (s.stackBig / 100);
  const sq = s.stackSqueeze / 100;
  const x0 = W * (s.stackX / 100);
  const lh = px * 0.67;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  // rows of the small words (a new row once a row would pass ~8 characters)
  const rows: number[][] = [[]];
  let chars = 0;
  for (let k = 0; k < bigIdx; k++) {
    const row = rows[rows.length - 1];
    const len = words[k].text.length;
    if (row.length && chars + 1 + len > 8) {
      rows.push([k]);
      chars = len;
    } else {
      row.push(k);
      chars += len + (row.length > 1 ? 1 : 0);
    }
  }
  ctx.fillStyle = fg;
  glowOn(f, fg);
  const font = `900 ${px}px ${f.soft}`;
  ctx.font = font;
  const cpe = capPerEm(ctx, `900 {px}px ${f.soft}`);
  let y = Y(f, s.stackY / 100) + px * cpe;
  const space = ctx.measureText(' ').width * 0.75 * sq;
  const mb = s.motionBlur / 100;
  for (const row of rows) {
    if (!row.length) continue;
    let x = x0;
    for (const k of row) {
      const text = show(words[k].text, style, sc.upper);
      const tw = ctx.measureText(text).width * sq;
      if (k <= sc.word) {
        const age = t - words[k].start;
        const p = dhanEnter(age, s.wordInMs);
        const e = easeOutCubic(p);
        const isNew = k === sc.word;
        // the first word drops in from above, the rest blur in
        const dy = isNew ? (k === 0 ? -px * 0.9 * (1 - e) : px * 0.2 * (1 - e)) : 0;
        const blur = isNew ? (1 - e) * px * (k === 0 ? 0.8 : 0.45) * mb : 0;
        const xx = x;
        const yy = y;
        smeared(ctx, blur, 'y', isNew ? 0.3 + 0.7 * p : 1, (_dx, by) => {
          ctx.save();
          ctx.translate(xx, yy + dy + by);
          ctx.scale(sq, 1);
          ctx.fillText(text, 0, 0);
          ctx.restore();
        });
      }
      x += tw + space;
    }
    y += lh;
  }
  if (bigIdx >= 0 && sc.word >= bigIdx) {
    const text = show(words[bigIdx].text, style, sc.upper || s.stackBigCaps);
    ctx.font = `900 ${bigPx}px ${f.soft}`;
    let bp = bigPx;
    const maxW = W * (1 - (side >= 0 ? s.sideW / 100 : 0)) - x0 - W * 0.02;
    const tw = ctx.measureText(text).width * sq;
    if (tw > maxW) {
      bp *= maxW / tw;
      ctx.font = `900 ${bp}px ${f.soft}`;
    }
    const age = t - words[bigIdx].start;
    const p = dhanEnter(age, s.entryMs);
    const e = easeOutQuad(p);
    const by = y - lh + px * 0.25 + bp * cpe + U * 0.02;
    const rise = (1 - e) * bp * (s.entryDist / 45);
    smeared(ctx, (1 - e) * bp * 0.5 * mb, 'y', Math.min(1, 0.4 + p), (_dx, dy) => {
      ctx.save();
      ctx.translate(x0, by + rise + dy);
      ctx.scale(sq, 1);
      ctx.fillText(text, 0, 0);
      ctx.restore();
    });
  }
  glowOff(f);
  // side panel of the other colour sliding in from the right with the turned word
  if (side >= 0 && sc.word >= side) {
    const age = t - words[side].start;
    const p = dhanEnter(age, s.sideInMs);
    const e = easeOutCubic(p);
    const pw = W * (s.sideW / 100);
    let left = W - pw * e;
    // the wipe: the panel sweeps left over the whole frame at the end of the screen
    let wp = 0;
    if (sc.wipe && s.wipeMs > 0) {
      wp = Math.max(0, Math.min(1, 1 - (sc.end - t) / (s.wipeMs / 1000)));
      left = left - (left + pw * 0.2) * smoothstep(wp);
    }
    ctx.fillStyle = fg;
    ctx.fillRect(left, 0, W - left + 2, f.H);
    // horizontal streaks of the old picture smeared into the moving edge (slide in and wipe)
    const streak = (1 - e) * 0.9 + (wp > 0 && wp < 1 ? 1 : 0);
    if (streak > 0.02) {
      const n = 16;
      for (let i = 0; i < n; i++) {
        const yy = dhanHash(s.seed, i, 41) * f.H;
        const hh = f.H * (0.01 + dhanHash(s.seed, i, 47) * 0.028);
        const len = W * (0.06 + dhanHash(s.seed, i, 43) * 0.28) * streak;
        const g = ctx.createLinearGradient(left, 0, left + len, 0);
        g.addColorStop(0, bg);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.globalAlpha = 0.8;
        ctx.fillRect(left - 1, yy, len + 1, hh);
        ctx.globalAlpha = 1;
      }
    }
    if (wp <= 0) {
      ctx.save();
      ctx.translate(left + pw / 2, f.H / 2);
      ctx.rotate(Math.PI / 2);
      ctx.fillStyle = bg;
      const word = show(words[side].text, style, sc.upper);
      let sp = U * 0.26 * (s.stackSize / 100);
      ctx.font = `${sw(f, 700)} ${sp}px ${f.sans}`;
      const tw = ctx.measureText(word).width;
      if (tw > f.H * 0.9) sp *= (f.H * 0.9) / tw;
      if (sp * 0.75 > pw * 0.95) sp = (pw * 0.95) / 0.75;
      ctx.font = `${sw(f, 700)} ${sp}px ${f.sans}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      smeared(ctx, (1 - e) * pw * 0.8, 'y', 0.4 + 0.6 * p, (_dx, dy) => ctx.fillText(word, dy, 0));
      ctx.restore();
    }
  }
}

// ---- scatter + bold ------------------------------------------------------------------------------------

function drawScatter(f: Frame, sc: DhanScreen, fg: string) {
  const { ctx, W, U, s, t, style } = f;
  const px = U * 0.091 * (s.scatterSize / 100) * (s.lineSize / 100) * f.sansFace.scale;
  ctx.font = lineFont(f, s.lineWeight, px);
  setTracking(ctx, s.tracking + f.sansFace.track, px);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'center';
  ctx.fillStyle = fg;
  const text = show(sc.words[sc.word].text, style, sc.upper);
  // scattered words land at once (a frame of soft blur)
  const e = dhanEnter(t - sc.start, s.wordInMs * 0.35);
  const x = W * (sc.x ?? 0.5);
  const y = Y(f, sc.y ?? 0.5) + px * 0.26;
  glowOn(f, fg);
  smeared(ctx, (1 - e) * px * 0.3 * (s.wordInBlur / 100), 'r', 0.75 + 0.25 * e, (dx, dy) => ctx.fillText(text, x + dx, y + dy));
  glowOff(f);
  setTracking(ctx, 0, px);
}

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
  const fr = Math.floor(t * 30);
  const pat = ctx.createPattern(tiles[fr % tiles.length] as CanvasImageSource, 'repeat');
  if (!pat) return;
  const k = Math.max(1, Math.min(W, H) / 720) * 1.2;
  ctx.save();
  ctx.globalCompositeOperation = 'overlay';
  ctx.globalAlpha = 0.12 * (amount / 100);
  ctx.translate(-dhanHash(fr, 1, 3) * GRAIN * k, -dhanHash(fr, 2, 5) * GRAIN * k);
  ctx.scale(k, k);
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, W / k + GRAIN * 2, H / k + GRAIN * 2);
  ctx.restore();
}

function starPath(ctx: C, cx: number, cy: number, R: number) {
  const r = R * 0.382;
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? R : r;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function drawWatermark(f: Frame, color: string) {
  const { ctx, W, H, U, s } = f;
  const text = s.wmText.trim();
  if (!text || s.wmOpacity <= 0) return;
  const px = U * 0.034 * (s.wmSize / 100);
  ctx.save();
  ctx.font = `${sw(f, 600)} ${px}px ${f.sans}`;
  ctx.fillStyle = color;
  ctx.globalAlpha = s.wmOpacity / 100;
  const m = U * 0.035;
  const right = s.wmCorner === 'tr' || s.wmCorner === 'br';
  const bottom = s.wmCorner === 'bl' || s.wmCorner === 'br';
  ctx.textAlign = right ? 'right' : 'left';
  ctx.textBaseline = bottom ? 'alphabetic' : 'top';
  ctx.fillText(text, right ? W - m : m, bottom ? H - m : m);
  ctx.restore();
}

// ---- frame ---------------------------------------------------------------------------------------------

export function renderDhanFrame(i: DhanFrameInput): void {
  const s0 = dhanSettings(i.style);
  // Taller than 16:9 (9:16, 1:1, 4:3): like the reference, the 16:9 picture sits centred between black
  // bars (drawn on its own 16:9 canvas so nothing, not even the side panel, spills into the bars)
  const band = Math.round(i.width * 0.5625);
  if (s0.framing === 'letterbox' && i.height > band + 2) {
    const pic = scratchCanvas('dhan-letterbox', i.width, band);
    if (pic) {
      renderDhanFrame({ ...i, ctx: pic.ctx as CanvasRenderingContext2D, height: band });
      const { ctx } = i;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      ctx.filter = 'none';
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, i.width, i.height);
      ctx.drawImage(pic.canvas as CanvasImageSource, 0, Math.round((i.height - band) / 2));
      ctx.restore();
      return;
    }
  }
  renderDhanPicture(i, s0);
}

function renderDhanPicture(i: DhanFrameInput, s: DhanSettings): void {
  const { ctx, width: W, height: H, style } = i;
  const t = i.timeSec;
  const col = dhanColors(s);
  const dur = i.durationSec ?? 0;
  const plan = planFor(Array.isArray(i.lyrics) ? i.lyrics : [], s, dur);
  const U = Math.min(H, W * 0.5625);
  const has = (fam: string) => familyDrawn(ctx as unknown as C, fam);
  const flare = dhanFace(DHAN_FLARE_FONTS, s.flareFont, has);
  const soft = dhanFace(DHAN_SOFT_FONTS, s.softFont, has);
  const sans = dhanFace(DHAN_SANS_FONTS, s.sansFont, has);
  const f: Frame = {
    ctx: ctx as unknown as C,
    W,
    H,
    U,
    t,
    s,
    style,
    flare: flare.stack,
    soft: soft.stack,
    sans: sans.stack,
    flareSq: flare.squeeze * (s.condense / 100),
    sansFace: sans,
  };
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

  let giantText = '';
  let giantStep: ReturnType<typeof dhanLetterPlay> | null = null;
  if (sc && sc.kind === 'giant') {
    const gc = giantColours(f, sc, fg, bg);
    bg = gc.bg;
    fg = gc.fg;
    giantText = gc.text;
    giantStep = gc.step;
  }
  // CAPS flash: the strong word lands giant for a frame, colours swapped
  const flashing = !!(sc && sc.flash && t - sc.start < s.flashFrames / 30);
  if (flashing) [bg, fg] = [fg, bg];

  // background (with an optional soft cut from the previous screen's colour)
  const prev = idx > 0 ? plan.screens[idx - 1] : null;
  if (sc && prev && s.cutMs > 0 && t - sc.start < s.cutMs / 1000 && prev.bright !== sc.bright) {
    ctx.fillStyle = prev.bright ? col.a : col.b;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = (t - sc.start) / (s.cutMs / 1000);
  }
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 1;

  // intro: a star of the first colour grows from the centre over the intro colour
  const inIntro = s.intro && t < plan.first && t < s.introMs / 1000;
  if (inIntro) {
    const R = dhanStarRadius(t, s) * U;
    const cx = W / 2;
    const cy = Y(f, 0.495);
    const covered = R * 0.382 > Math.hypot(W / 2, H / 2) * 1.02;
    if (!covered) {
      ctx.fillStyle = s.introBg;
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = s.startBright ? col.a : col.b;
      starPath(f.ctx, cx, cy, R);
      ctx.fill();
    }
  }

  // tone breathing: a slow, smooth swell of the background (never a flash)
  if (s.breathe > 0) {
    const bth = Math.sin(t * 1.7) * 0.6 + Math.sin(t * 4.3 + 1.3) * 0.4;
    ctx.globalAlpha = 0.045 * (s.breathe / 100) * Math.abs(bth);
    ctx.fillStyle = bth > 0 ? '#ffffff' : '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  if (sc && sc.kind !== 'blank' && !inIntro) {
    // slow push in over the line (eased, capped), so held screens keep moving
    const lineStart = sc.kind === 'giant' || sc.kind === 'scatter' ? sc.start : sc.words[0]?.start ?? sc.start;
    const span = Math.max(0.5, Math.min(4, sc.end - lineStart));
    const p = Math.max(0, Math.min(1, (t - lineStart) / span));
    const z = 1 + 0.03 * (s.push / 100) * (1 - Math.pow(1 - p, 2));
    ctx.translate(W / 2, H / 2);
    ctx.scale(z, z);
    ctx.translate(-W / 2, -H / 2);

    if (flashing) {
      const text = show(sc.words[sc.word].text, style, true);
      drawGiant(f, { ...sc, kind: 'giant', hero: false, entry: 'cut' }, fg, text, null, true);
    } else if (sc.kind === 'small') {
      drawLine(f, sc, fg, { px: smallPx(f, sc), weight: sc.upper ? s.capsWeight : s.lineWeight, cy: Y(f, s.lineY / 100) });
    } else if (sc.kind === 'bold') {
      drawLine(f, sc, fg, { px: U * 0.35 * (s.boldSize / 100) * f.sansFace.scale, weight: 700, cy: Y(f, s.lineY / 100) });
    } else if (sc.kind === 'band') drawBand(f, sc, fg, bg);
    else if (sc.kind === 'scatter') drawScatter(f, sc, fg);
    else if (sc.kind === 'giant') drawGiant(f, sc, fg, giantText, giantStep);
    else if (sc.kind === 'pair') drawPair(f, sc.words, sc.word, fg, false);
    else if (sc.kind === 'stack') drawStack(f, sc, fg, bg);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  drawWatermark(f, fg);

  if (s.vignette > 0) {
    const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.hypot(W, H) / 2);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(0,0,0,${0.6 * (s.vignette / 100)})`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  drawGrain(ctx, W, H, t, s.grain);

  // per-frame flicker: the reference's picture dips up to ~10 % darker on alternate frames
  if (s.flicker > 0) {
    const fr = Math.floor(t * 30);
    const r = dhanHash(fr, 7, 11);
    const a = (s.flicker / 100) * (fr % 2 ? 0.35 + 0.65 * r : 0.15 * r);
    ctx.globalAlpha = a;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }

  // the song ends on a fade to black
  if (s.fadeOut && dur > 1 && s.fadeMs > 0) {
    const end = dur - s.fadeGapMs / 1000;
    const a = Math.max(0, Math.min(1, (t - (end - s.fadeMs / 1000)) / (s.fadeMs / 1000)));
    if (a > 0) {
      ctx.globalAlpha = a;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, W, H);
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
}

export { dhanLetters };
