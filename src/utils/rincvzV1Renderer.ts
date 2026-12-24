/**
 * rincvz v1 renderer: two flat colours cutting on every reveal, a small bold line typing in syllable
 * by syllable ("No~", "Nobo~", "Nobody"), a giant see-through ghost of a sung word behind it, giant
 * ultra-condensed words one at a time, and giant outlined words filling in part by part. Distressed
 * letters, a slight wobble on the giant words, hair scratches and a one-frame break-up before some
 * cuts. Rules, timings and measurements live in rincvzV1Style.ts (pure, tested).
 *
 * Everything is a function of the lyric clock (no state carried between frames), so the preview and
 * the export draw the same frame for the same time. Cost per frame: one background fill, a few
 * fillText calls into one or two layers, a few hundred tiny holes / specks, ~100 strip copies for the
 * wobble.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { canvasFontReady } from './fonts';
import { scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { syllableTimingKey } from './syllableTiming';
import { withResolvedWatermark } from './watermarkCreator';
import { noteTikTokAnchor } from './tiktokWatermark';
import {
  RINC_GEOM,
  planRincvz,
  rincBgLight,
  rincBigFace,
  rincBigFit,
  rincColors,
  rincFillScale,
  rincGhostWord,
  rincGlitchAt,
  rincHash,
  rincPartText,
  rincRevealAt,
  rincSegAt,
  rincSegDoneAt,
  rincSmallFace,
  rincStepRange,
  rincUnit,
  rincWrap,
  rincvzV1Settings,
  type RincFace,
  type RincPlan,
  type RincReveal,
  type RincSeg,
  type RincvzV1Settings,
} from './rincvzV1Style';

export interface RincvzV1FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric clock (timing offset applied). */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
  /** The song's beats (s), for the cuts while a line holds; null = a steady grid. */
  beats?: readonly number[] | null;
}

type Ctx = (CanvasRenderingContext2D | ScratchCtx) & { letterSpacing?: string };

// ---- caches ----------------------------------------------------------------------------------------

let settingsCache: { src: unknown; s: RincvzV1Settings } | null = null;
function settingsFor(style: LyricStyleConfig): RincvzV1Settings {
  if (settingsCache && settingsCache.src === style.rincvzV1 && style.rincvzV1) return settingsCache.s;
  const s = rincvzV1Settings(style);
  settingsCache = { src: style.rincvzV1, s };
  return s;
}

let planCache: { lyrics: LyricLine[]; beats: readonly number[] | null; key: string; plan: RincPlan } | null = null;
function planFor(lyrics: LyricLine[], s: RincvzV1Settings, durationSec: number, beats: readonly number[] | null): RincPlan {
  const key = [s.only, s.wLine, s.wGhost, s.wBig, s.wFill, s.maxWords, s.flip, s.holdFlips, s.wmEverySec, s.seed, Math.round(durationSec * 10), syllableTimingKey()].join('|');
  if (planCache && planCache.lyrics === lyrics && planCache.beats === beats && planCache.key === key) return planCache.plan;
  const plan = planRincvz(lyrics, s, durationSec, beats);
  planCache = { lyrics, beats, key, plan };
  return plan;
}

const REF = 100;
const metricCache = new Map<string, number>();
function measure(ctx: Ctx, font: string, text: string, spacing = 0): number {
  const k = font + '\u0000' + spacing.toFixed(3) + '\u0000' + text;
  let w = metricCache.get(k);
  if (w === undefined) {
    ctx.font = font;
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
    w = ctx.measureText(text).width;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    if (canvasFontReady(font)) {
      if (metricCache.size > 6000) metricCache.clear();
      metricCache.set(k, w);
    }
  }
  return w;
}
/** Cap height of a face as a fraction of its em (measured on "H"). */
function capRatio(ctx: Ctx, f: RincFace): number {
  const font = fontStr(f.weight, REF, f.family);
  const k = 'cap\u0000' + font;
  let r = metricCache.get(k);
  if (r === undefined) {
    ctx.font = font;
    const m = ctx.measureText('H');
    r = m.actualBoundingBoxAscent > 1 ? m.actualBoundingBoxAscent / REF : f.cap;
    if (canvasFontReady(font)) metricCache.set(k, r);
  }
  return r;
}

function fontStr(weight: number, px: number, family: string): string {
  return `${weight} ${px.toFixed(3)}px ${family}`;
}

function clean(text: string, style: LyricStyleConfig): string {
  return shouldBlurLyricWord(text, style.blurProfanity !== false) ? maskCurseWord(text) : text;
}

// ---- layers ---------------------------------------------------------------------------------------------

interface Layer {
  canvas: ScratchCanvas | null;
  ctx: Ctx;
}
/** A transparent full-frame layer (falls back to the frame itself when no canvas can be made). */
function layer(key: string, main: Ctx, W: number, H: number): Layer {
  const sc = scratchCanvas(key, W, H);
  if (!sc) return { canvas: null, ctx: main };
  const c = sc.ctx as Ctx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.clearRect(0, 0, W, H);
  return { canvas: sc.canvas, ctx: c };
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Pin holes punched through the letters (and a few scuffs), static per word with some boiling. */
function punchHoles(c: Ctx, box: Box, unit: number, amount: number, seed: number, key: number, t: number) {
  if (amount <= 0) return;
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  if (w <= 0 || h <= 0) return;
  const area = (w * h) / (unit * unit);
  const n = Math.min(600, Math.round(area * 170 * (amount / 100)));
  const boil = Math.floor(t * 8);
  const px = unit / 720;
  c.save();
  c.globalCompositeOperation = 'destination-out';
  c.fillStyle = '#000';
  for (let i = 0; i < n; i++) {
    const live = i % 3 === 0; // a third of them change 8 times a second
    const a = live ? boil * 131 + i : i;
    const x = box.x0 + rincHash(seed, key * 977 + a, 1) * w;
    const y = box.y0 + rincHash(seed, key * 977 + a, 2) * h;
    const r = (0.5 + 1.6 * Math.pow(rincHash(seed, key * 977 + a, 3), 2.2)) * px;
    const long = rincHash(seed, key * 977 + a, 4);
    c.beginPath();
    if (long > 0.82) c.ellipse(x, y, r * 0.6, r * (2 + 4 * (long - 0.82) * 5), 0.15, 0, Math.PI * 2);
    else c.arc(x, y, r, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

/** Specks of dust around the words (mostly along and under the baseline), boiling at 12 fps. */
function dust(c: Ctx, box: Box, unit: number, amount: number, ink: string, seed: number, key: number, t: number) {
  if (amount <= 0) return;
  const w = box.x1 - box.x0;
  const h = box.y1 - box.y0;
  const n = Math.min(90, Math.round((6 + (w / unit) * 22) * (amount / 100)));
  const boil = Math.floor(t * 12);
  const px = unit / 720;
  c.save();
  c.fillStyle = ink;
  for (let i = 0; i < n; i++) {
    const a = boil * 61 + i;
    const under = rincHash(seed, key * 313 + a, 5) < 0.6;
    const x = box.x0 - 0.04 * w + rincHash(seed, key * 313 + a, 6) * w * 1.08;
    const y = under ? box.y1 + (0.02 + rincHash(seed, key * 313 + a, 7) * 0.14) * h : box.y0 - 0.05 * h + rincHash(seed, key * 313 + a, 8) * h * 1.1;
    const r = (0.4 + 1.1 * Math.pow(rincHash(seed, key * 313 + a, 9), 2)) * px;
    c.globalAlpha = 0.45 + 0.5 * rincHash(seed, key * 313 + a, 10);
    c.fillRect(x - r, y - r * 0.6, r * 2, r * 1.2);
  }
  c.restore();
}

/** Copies a layer onto the frame: plain, with a horizontal wobble (giant words), or broken into slices (glitch). */
function composite(main: Ctx, L: Layer, W: number, H: number, box: Box | null, opts: { alpha?: number; wobble?: number; wobbleSeed?: number; t: number; glitch: number; seed: number; shadow?: { color: string; dx: number; dy: number; blur: number } }) {
  if (!L.canvas) return; // drawn straight onto the frame already
  const img = L.canvas as unknown as CanvasImageSource;
  main.save();
  main.globalAlpha = opts.alpha ?? 1;
  if (opts.shadow) {
    main.shadowColor = opts.shadow.color;
    main.shadowOffsetX = opts.shadow.dx;
    main.shadowOffsetY = opts.shadow.dy;
    main.shadowBlur = opts.shadow.blur;
  }
  const b = box ?? { x0: 0, y0: 0, x1: W, y1: H };
  const pad = 0.04 * H;
  const y0 = Math.max(0, Math.floor(b.y0 - pad));
  const y1 = Math.min(H, Math.ceil(b.y1 + pad));
  const x0 = Math.max(0, Math.floor(b.x0 - pad));
  const x1 = Math.min(W, Math.ceil(b.x1 + pad));
  if (opts.glitch >= 0) {
    // break-up: vertical slices dropped, nudged up / down or kept
    let x = x0;
    let i = 0;
    while (x < x1) {
      const sw = Math.max(2, (0.006 + 0.028 * rincHash(opts.seed, opts.glitch * 41 + i, 11)) * W);
      const r = rincHash(opts.seed, opts.glitch * 41 + i, 12);
      const ww = Math.min(sw, x1 - x);
      if (r >= 0.38) {
        const dy = r < 0.6 ? (rincHash(opts.seed, opts.glitch * 41 + i, 13) - 0.5) * 0.05 * H : 0;
        main.drawImage(img, x, y0, ww, y1 - y0, x, y0 + dy, ww, y1 - y0);
      }
      x += ww;
      i++;
    }
  } else if ((opts.wobble ?? 0) > 0) {
    const amp = 0.0022 * H * (opts.wobble ?? 0) / 100;
    const lam = Math.max(8, 0.9 * (b.y1 - b.y0));
    const ph = rincHash(opts.seed, opts.wobbleSeed ?? 0, 14) * Math.PI * 2 + opts.t * 0.9;
    const sh = Math.max(2, Math.round(H / 240));
    for (let y = y0; y < y1; y += sh) {
      const hh = Math.min(sh, y1 - y);
      const dx = amp * Math.sin((2 * Math.PI * y) / lam + ph) + 0.3 * amp * Math.sin((2 * Math.PI * y) / (lam * 0.45) + ph * 1.7);
      main.drawImage(img, x0, y, x1 - x0, hh, x0 + dx, y, x1 - x0, hh);
    }
  } else {
    main.drawImage(img, x0, y0, x1 - x0, y1 - y0, x0, y0, x1 - x0, y1 - y0);
  }
  main.restore();
}

// ---- text pieces -----------------------------------------------------------------------------------------

interface Frame {
  W: number;
  H: number;
  unit: number;
  cy: number;
  t: number;
  s: RincvzV1Settings;
  style: LyricStyleConfig;
  ink: string;
  bg: string;
  glitch: number;
}

/** Giant word metrics: em, cap, squeeze for the whole word `full`. */
function bigMetrics(c: Ctx, f: Frame, full: string) {
  const face = rincBigFace(f.s.bigFont);
  const capR = capRatio(c, face);
  const natW = measure(c, fontStr(face.weight, REF, face.family), full) / (REF * capR); // width at cap 1, no squeeze
  const fit = rincBigFit(natW, f.W, f.H, f.s, face.k);
  const em = fit.cap / capR;
  return { face, em, cap: fit.cap, sx: fit.sx, font: fontStr(face.weight, em, face.family), base: f.cy + 0.003 * f.H + fit.cap / 2 };
}

/**
 * The giant "~" (the faces' own tilde sits high and small): a wave band centred on the cap height,
 * 0.22 cap wide, 0.06 cap thick (reference "EVERY~").
 */
const TILDE = { gap: 0.035, w: 0.22, amp: 0.035, th: 0.062 };
function drawGiantTilde(c: Ctx, x: number, midY: number, cap: number, ink: string) {
  const w = TILDE.w * cap;
  const a = TILDE.amp * cap;
  c.save();
  c.strokeStyle = ink;
  c.lineWidth = TILDE.th * cap;
  c.lineCap = 'butt';
  c.lineJoin = 'round';
  c.beginPath();
  const n = 24;
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const px = x + u * w;
    const py = midY - a * Math.sin(2 * Math.PI * u) + a * 0.15;
    if (i === 0) c.moveTo(px, py);
    else c.lineTo(px, py);
  }
  c.stroke();
  c.restore();
}

/** Draws a giant word (or part, "~" drawn apart) centred at W/2 into `c`; returns its box. */
function drawGiant(c: Ctx, f: Frame, full: string, shown: string): Box {
  const m = bigMetrics(c, f, full);
  const tilde = shown.endsWith('~') && shown.length > 1;
  const body = tilde ? shown.slice(0, -1) : shown;
  const bw = measure(c, m.font, body) * m.sx;
  const w = bw + (tilde ? (TILDE.gap + TILDE.w) * m.cap : 0);
  const x0 = f.W / 2 - w / 2;
  c.save();
  c.font = m.font;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.fillStyle = f.ink;
  c.translate(x0, m.base);
  c.scale(m.sx, 1);
  c.fillText(body, 0, 0);
  c.restore();
  if (tilde) drawGiantTilde(c, x0 + bw + TILDE.gap * m.cap, m.base - m.cap / 2, m.cap, f.ink);
  return { x0, y0: m.base - m.cap, x1: x0 + w, y1: m.base };
}

/** Small line layout: rows of word indexes (wrapped on the full words), font, cap. */
function smallMetrics(c: Ctx, f: Frame, words: string[]) {
  const face = rincSmallFace(f.s.smallFont);
  const capR = capRatio(c, face);
  const cap = RINC_GEOM.smallCap * f.unit * (f.s.smallSize / 100);
  const em = cap / capR;
  const font = fontStr(face.weight, em, face.family);
  const track = face.k * em;
  const space = measure(c, font, ' ', track);
  const widths = words.map((w) => measure(c, font, w, track));
  const rows = rincWrap(widths, space, f.W * 0.9);
  const pitch = cap * 1.75;
  const top = f.cy + cap / 2 - ((rows.length - 1) * pitch) / 2; // first baseline
  return { font, track, cap, rows, pitch, top, space };
}

/** First row of the last small line laid out (TikTok watermark anchor, frame px). */
let smallAnchor = { x: 0, y: 0, cap: 0 };

/** The small line as revealed so far; returns its box and the last row's right edge / baseline. */
function drawSmallLine(c: Ctx, f: Frame, seg: RincSeg, rv: RincReveal, tilde: boolean): { box: Box; right: number; base: number } | null {
  const texts = seg.words.map((w) => {
    const raw = clean(w.text, f.style);
    return f.s.lineCase === 'lower' ? raw.toLowerCase() : raw;
  });
  const m = smallMetrics(c, f, texts);
  // TikTok watermark anchor: the finished first row's left edge and baseline
  if (m.rows.length) smallAnchor = { x: f.W / 2 - measure(c, m.font, m.rows[0].map((i) => texts[i]).join(' '), m.track) / 2, y: m.top, cap: m.cap };
  let box: Box | null = null;
  let right = f.W / 2;
  let base = m.top;
  c.save();
  c.font = m.font;
  if ('letterSpacing' in c) c.letterSpacing = `${m.track}px`;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.fillStyle = f.ink;
  m.rows.forEach((r, ri) => {
    const parts = r.filter((i) => rv.chars[i] > 0).map((i) => rincPartText(texts[i], rv.chars[i], tilde && !rv.done[i]));
    if (!parts.length) return;
    const str = parts.join(' ');
    const w = measure(c, m.font, str, m.track);
    const y = m.top + ri * m.pitch;
    const x = f.W / 2 - w / 2;
    c.font = m.font;
    if ('letterSpacing' in c) c.letterSpacing = `${m.track}px`;
    c.fillText(str, x, y);
    right = x + w;
    base = y;
    const b = { x0: x, y0: y - m.cap * 1.05, x1: x + w, y1: y + m.cap * 0.3 };
    box = box ? { x0: Math.min(box.x0, b.x0), y0: Math.min(box.y0, b.y0), x1: Math.max(box.x1, b.x1), y1: Math.max(box.y1, b.y1) } : b;
  });
  if ('letterSpacing' in c) c.letterSpacing = '0px';
  c.restore();
  return box ? { box, right, base } : null;
}

/** The fill-in word: outlined whole, the part being sung solid (landing big and snapping down). */
function drawFill(c: Ctx, f: Frame, seg: RincSeg, rv: RincReveal): Box | null {
  if (rv.word < 0) return null;
  const w = seg.words[rv.word];
  const full = clean(w.text, f.style).toUpperCase();
  const m = bigMetrics(c, f, full);
  const fullW = measure(c, m.font, full) * m.sx;
  const x0 = f.W / 2 - fullW / 2;
  const lw = Math.max(0.8, RINC_GEOM.outline * f.unit * (f.s.outlineWidth / 100));
  c.save();
  c.font = m.font;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  // outline of the whole word
  c.save();
  c.translate(x0, m.base);
  c.scale(m.sx, 1);
  c.strokeStyle = f.ink;
  c.lineWidth = lw / Math.sqrt(m.sx);
  c.lineJoin = 'miter';
  c.strokeText(full, 0, 0);
  c.restore();
  // the part sung now
  const [from, to] = rincStepRange(w, Math.max(0, rv.step));
  const chars = Array.from(full);
  const pre = chars.slice(0, from).join('');
  const part = chars.slice(from, to).join('');
  if (part) {
    const px0 = x0 + measure(c, m.font, pre) * m.sx;
    const pw = measure(c, m.font, part) * m.sx;
    const pcx = px0 + pw / 2;
    const pcy = m.base - m.cap / 2;
    const dt = f.t - rv.stepT;
    const k = rincFillScale(dt, f.s.fillFrom / 100, f.s.fillSec);
    const drawPart = (scale: number, alpha: number) => {
      c.save();
      c.globalAlpha = alpha;
      c.translate(pcx, pcy);
      c.scale(scale, scale);
      c.translate(-pcx, -pcy);
      c.translate(px0, m.base);
      c.scale(m.sx, 1);
      c.fillStyle = f.ink;
      c.fillText(part, 0, 0);
      c.restore();
    };
    if (k > 1.001) drawPart(1 + (k - 1) * 0.45, 0.45); // the double image of the snap
    drawPart(k, 1);
  }
  c.restore();
  return { x0, y0: m.base - m.cap, x1: x0 + fullW, y1: m.base };
}

// ---- scratches & watermark -------------------------------------------------------------------------------

/** Thin hair scratches drifting over the frame, drawn as a difference so they read on both colours. */
function drawScratches(c: Ctx, W: number, H: number, t: number, s: RincvzV1Settings, light: string) {
  if (s.scratch <= 0) return;
  const amount = s.scratch / 100;
  const n = Math.ceil(amount * 3);
  const frame = Math.floor(t * 24);
  c.save();
  c.globalCompositeOperation = 'difference';
  c.strokeStyle = light;
  c.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const life = 0.3 + 0.7 * rincHash(s.seed, i, 21);
    const slot = Math.floor((t + rincHash(s.seed, i, 22) * 3) / life);
    // fewer hairs at low amounts (each one shows in a share of its slots)
    const share = Math.min(1, amount * 3 - i) * 0.62;
    if (rincHash(s.seed, i * 7919 + slot, 23) > share) continue;
    const h = (k: number) => rincHash(s.seed, i * 7919 + slot, k);
    const jx = (rincHash(s.seed, frame, 30 + i) - 0.5) * 0.003 * W;
    const x = (0.05 + 0.9 * h(24)) * W + jx;
    const y0 = (-0.05 + 0.7 * h(25)) * H;
    const len = (0.12 + 0.38 * h(26)) * H;
    const bend = (h(27) - 0.5) * 0.06 * W;
    const tilt = (h(28) - 0.5) * 0.05 * W;
    c.globalAlpha = 0.45 + 0.45 * h(29);
    c.lineWidth = Math.max(0.8, (0.0011 + 0.0012 * h(31)) * H);
    if ('setLineDash' in c && h(32) < 0.4) c.setLineDash([len * 0.08, len * 0.03]);
    c.beginPath();
    c.moveTo(x, y0);
    c.quadraticCurveTo(x + bend, y0 + len / 2, x + tilt, y0 + len);
    c.stroke();
    if ('setLineDash' in c) c.setLineDash([]);
  }
  c.restore();
}

function drawWatermarkAt(c: Ctx, f: Frame, txt: string, x: number, base: number, align: CanvasTextAlign) {
  const face = rincSmallFace(f.s.smallFont);
  const px = RINC_GEOM.wmEm * f.unit * (f.s.wmSize / 100);
  c.save();
  c.font = fontStr(Math.min(700, face.weight), px, face.family);
  if ('letterSpacing' in c) c.letterSpacing = `${-0.02 * px}px`;
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  c.fillStyle = f.ink;
  c.fillText(txt, x, base);
  if ('letterSpacing' in c) c.letterSpacing = '0px';
  c.restore();
}

// ---- frame ------------------------------------------------------------------------------------------------

export function renderRincvzV1Frame(o: RincvzV1FrameInput) {
  const main = o.ctx as Ctx;
  const W = o.width;
  const H = o.height;
  const t = o.timeSec;
  const style = o.style;
  const s = settingsFor(style);
  const col = rincColors(s);
  const plan = planFor(Array.isArray(o.lyrics) ? o.lyrics : [], s, o.durationSec, o.beats ?? null);
  const light = rincBgLight(plan, s, t);
  const bg = light ? col.light : col.dark;
  const ink = light ? col.dark : col.light;
  main.save();
  main.setTransform(1, 0, 0, 1, 0, 0);
  main.globalAlpha = 1;
  main.globalCompositeOperation = 'source-over';
  main.fillStyle = bg;
  main.fillRect(0, 0, W, H);

  const unit = rincUnit(W, H);
  const f: Frame = { W, H, unit, cy: (s.textY / 100) * H, t, s, style, ink, bg, glitch: rincGlitchAt(plan, s, t) };
  const si = rincSegAt(plan, t);
  let wmUnder: { right: number; base: number } | null = null;
  if (si >= 0) {
    const seg = plan.segs[si];
    const rv = rincRevealAt(seg, t);
    // TikTok watermark: under the first row of whatever this screen shows (frame px)
    const tikAnchor = (a: { x: number; y: number; cap: number }, b?: { x0: number; y0: number; x1: number; y1: number }) => noteTikTokAnchor(null, { ...a, screen: seg.index, start: seg.start, end: seg.until, ...(b ? { box: { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 } } : {}) });
    if (rv.word >= 0) {
      const key = si * 64 + rv.word;
      if (seg.effect === 'big') {
        const w = seg.words[rv.word];
        const full = clean(w.text, style).toUpperCase();
        const L = layer('rinc-giant', main, W, H);
        const box = drawGiant(L.ctx, f, full, rincPartText(full, rv.chars[rv.word], s.tilde && !rv.done[rv.word]));
        tikAnchor({ x: box.x0, y: box.y1, cap: box.y1 - box.y0 }, box);
        if (L.canvas) punchHoles(L.ctx, box, unit, s.distress, s.seed, key, t);
        composite(main, L, W, H, box, { wobble: s.wobble, wobbleSeed: key, t, glitch: f.glitch, seed: s.seed });
        dust(main, box, unit, s.distress, ink, s.seed, key, t);
      } else if (seg.effect === 'fill') {
        const L = layer('rinc-giant', main, W, H);
        const box = drawFill(L.ctx, f, seg, rv);
        if (box) {
          tikAnchor({ x: box.x0, y: box.y1, cap: box.y1 - box.y0 }, box);
          if (L.canvas) punchHoles(L.ctx, box, unit, s.distress * 0.6, s.seed, key, t);
          composite(main, L, W, H, { ...box, x0: box.x0 - 0.3 * (box.x1 - box.x0), x1: box.x1 + 0.3 * (box.x1 - box.x0), y0: box.y0 - 0.3 * (box.y1 - box.y0), y1: box.y1 + 0.3 * (box.y1 - box.y0) }, { wobble: s.wobble, wobbleSeed: key, t, glitch: f.glitch, seed: s.seed });
          dust(main, box, unit, s.distress * 0.7, ink, s.seed, key, t);
        }
      } else {
        // line / ghost: the giant ghost behind, then the small line
        const gi = rincGhostWord(seg, rv, t);
        if (gi >= 0) {
          const G = layer('rinc-giant', main, W, H);
          const full = clean(seg.words[gi].text, style).toUpperCase();
          if (G.canvas) {
            const gbox = drawGiant(G.ctx, f, full, full);
            punchHoles(G.ctx, gbox, unit, s.distress, s.seed, si * 64 + gi + 4000, t);
            composite(main, G, W, H, gbox, { alpha: s.ghostOpacity / 100, wobble: s.wobble, wobbleSeed: key, t, glitch: f.glitch, seed: s.seed });
          } else {
            main.save();
            main.globalAlpha = s.ghostOpacity / 100;
            drawGiant(main, f, full, full);
            main.restore();
          }
        }
        const L = layer('rinc-small', main, W, H);
        const r = drawSmallLine(L.ctx, f, seg, rv, s.tilde && seg.effect === 'line');
        if (r) {
          tikAnchor(smallAnchor, r.box);
          if (L.canvas) punchHoles(L.ctx, r.box, unit, s.distress * 0.5, s.seed, key, t);
          const shadow = gi >= 0 ? { color: bg, dx: 0.0028 * H, dy: 0.0042 * H, blur: 0.004 * H } : undefined;
          composite(main, L, W, H, r.box, { t, glitch: f.glitch, seed: s.seed, shadow });
          dust(main, r.box, unit, s.distress * 0.5, ink, s.seed, key, t);
          if (seg.wm && t >= rincSegDoneAt(seg) + 0.13) wmUnder = { right: r.right, base: r.base };
        }
      }
    }
  }
  drawScratches(main, W, H, t, s, col.light);
  if (s.wmShow) {
    const txt = withResolvedWatermark(s, style).wmText.trim();
    if (txt) {
      if (s.wmPlace === 'bottom') drawWatermarkAt(main, f, txt, W * 0.97, H * 0.95, 'right');
      else if (wmUnder) drawWatermarkAt(main, f, txt, wmUnder.right, wmUnder.base + RINC_GEOM.wmDrop * unit * Math.max(1, s.smallSize / 100), 'right');
    }
  }
  main.restore();
}
