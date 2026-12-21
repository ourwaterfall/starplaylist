/**
 * vibey lyrics v1 renderer: draws one frame from the plan in vibeyStyle.ts.
 *
 * Layers, back to front:
 *  1. backdrop: deep base, slow aura lights, drifting light leaks, bokeh in three depths (parallax),
 *     optionally run through the app's Fractal Warp (the `warp` hook the frame router passes in);
 *  2. type: each on-screen line (outgoing + incoming overlap), its repeat echo, word reveals, the sung
 *     word lighting up, hero words with tracking breath, depth echoes and a prism split; all under a
 *     gentle camera (drift, zoom breathing, small rotation, a push on each new line);
 *  3. bloom (two downsampled copies of the type layer added back), film grain, vignette, intro / outro.
 * No ctx.filter anywhere (Safari has none): blur is drawn as ring smears and downsampling.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { newCanvas, scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { canvasFontReady } from './fonts';
import {
  buildVibeyPlan,
  mixHex,
  rgba,
  vibeyActive,
  vibeyColors,
  vibeyCurrentLine,
  vibeyEase,
  vibeyHash,
  vibeyLinesAt,
  vibeyRevealRaw,
  vibeyRows,
  vibeySettings,
  type VibeyColors,
  type VibeyFont,
  type VibeyLine,
  type VibeyPlan,
  type VibeySettings,
} from './vibeyStyle';

export interface VibeyFrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec?: number;
  exporting?: boolean;
  /**
   * Fractal Warp hook from the frame router: draws `source` warped onto `target` at w x h (the backdrop is
   * warped at its own small size). Returns false when it could not (then the source is used as is).
   * Absent when the warp is off.
   */
  warp?: (target: CanvasRenderingContext2D, source: ScratchCanvas, w: number, h: number) => boolean;
}

export const VIBEY_SANS_STACK = '"Vibey Sans", "Outfit", "Helvetica Neue", Arial, sans-serif';
export const VIBEY_SERIF_STACK = '"Vibey Serif", "Instrument Serif", "Playfair Display", Georgia, serif';

function fontStack(f: VibeyFont, style: LyricStyleConfig): string {
  switch (f) {
    case 'instrument':
      return VIBEY_SERIF_STACK;
    case 'playfair':
      return '"Playfair Display", "Bodoni Moda", Georgia, serif';
    case 'onest':
      return '"Onest", "Helvetica Neue", Arial, sans-serif';
    case 'narrow':
      return '"Arial Narrow", "Liberation Sans Narrow", Arial, sans-serif';
    case 'allison':
      return '"Allison", "Brush Script MT", cursive';
    case 'custom':
      return style.customFontFamily ? `"${style.customFontFamily}", ${VIBEY_SANS_STACK}` : VIBEY_SANS_STACK;
    case 'outfit':
    default:
      return VIBEY_SANS_STACK;
  }
}

function fontWeight(f: VibeyFont, w: number): number {
  if (f === 'outfit' || f === 'custom') return w;
  if (f === 'playfair' || f === 'onest') return Math.max(400, w + 100);
  if (f === 'narrow') return w >= 600 ? 700 : 400;
  return 400;
}

/** Display size multiplier per face (script / serif faces read smaller at the same px). */
function faceBoost(f: VibeyFont): number {
  if (f === 'allison') return 1.55;
  if (f === 'instrument') return 1.12;
  if (f === 'narrow') return 1.08;
  return 1;
}

// ---- plan / layout caches ----------------------------------------------------------------------------------

let lastPlan: { key: string; plan: VibeyPlan } | null = null;
function planFor(lines: LyricLine[], s: VibeySettings, dur: number): VibeyPlan {
  let key = `${s.seed}|${s.heroOn}|${s.heroChance}|${s.heroHold}|${s.outOn}|${s.outMs}|${s.holdSec}|${s.revealLead}|${dur}|${lines.length}`;
  for (const l of lines) {
    key += `|${l?.start}:${l?.end}:${l?.text}`;
    if (Array.isArray(l?.words)) for (const w of l.words) key += `,${w.start},${w.end}`;
  }
  if (lastPlan?.key === key) return lastPlan.plan;
  const plan = buildVibeyPlan(lines, s, dur);
  lastPlan = { key, plan };
  return plan;
}

interface Placed {
  k: number;
  text: string;
  font: string;
  px: number;
  /** Centre x / middle y. */
  cx: number;
  cy: number;
  w: number;
  hero: boolean;
  /** Extra spacing per letter (px). */
  track: number;
}

interface LineLayout {
  words: Placed[];
  /** Block centre (camera kick / echo origin). */
  cx: number;
  cy: number;
  px: number;
}

const layoutCache = new Map<string, LineLayout>();
let layoutKey = '';

function shown(text: string, style: LyricStyleConfig, s: VibeySettings, upper: boolean): string {
  let t = text;
  if (upper || s.textCase === 'upper') t = t.toUpperCase();
  else if (s.textCase === 'lower') t = t.toLowerCase();
  else if (s.textCase === 'title') t = applyTextCase(t, 'title' as never);
  return shouldBlurLyricWord(t, style.blurProfanity !== false) ? maskCurseWord(t) : t;
}

function measureTracked(ctx: ScratchCtx, text: string, track: number): number {
  return ctx.measureText(text).width + track * Math.max(0, [...text].length - 1);
}

function layoutLine(ctx: ScratchCtx, line: VibeyLine, W: number, H: number, u: number, s: VibeySettings, style: LyricStyleConfig): LineLayout {
  const upper = s.repeat === 'caps' && line.repeat % 2 === 1;
  const lineFace = s.font;
  const heroFace = s.heroFont;
  const basePx = u * 0.082 * (s.textSize / 100) * faceBoost(lineFace);
  const single = line.words.length === 1;
  let heroPx = basePx * (s.heroScale / 100) * (single ? 1.3 : 1) * (faceBoost(heroFace) / faceBoost(lineFace));
  const lineFont = (px: number) => `${fontWeight(lineFace, s.weight)} ${px}px ${fontStack(lineFace, style)}`;
  const heroFont = (px: number) => `${s.heroItalic ? 'italic ' : ''}${fontWeight(heroFace, s.weight)} ${px}px ${fontStack(heroFace, style)}`;
  const maxW = (W * Math.min(96, s.maxWidth + (H > W ? 10 : 0))) / 100;
  const texts = line.words.map((w) => shown(w.text, style, s, upper));
  const isHero = (k: number) => k === line.hero;

  let px = basePx;
  const trackOf = (k: number, p: number) => (isHero(k) ? 0.01 : s.tracking / 1000) * p;
  const measureAll = () =>
    texts.map((t, k) => {
      const p = isHero(k) ? heroPx : px;
      ctx.font = isHero(k) ? heroFont(p) : lineFont(p);
      return measureTracked(ctx, t, trackOf(k, p));
    });
  let widths = measureAll();
  // the hero row (or a one-word line) must fit; 'single' layout shrinks the whole line to one row
  if (line.hero >= 0 && widths[line.hero] > maxW) {
    heroPx *= maxW / widths[line.hero];
    widths = measureAll();
  }
  ctx.font = lineFont(px);
  let space = ctx.measureText(' ').width * 1.05;
  if (s.layout === 'single') {
    const total = widths.reduce((a, b) => a + b, 0) + space * (widths.length - 1);
    if (total > maxW) {
      const f = maxW / total;
      px *= f;
      heroPx *= f;
      space *= f;
      widths = measureAll();
    }
  }
  const rows = vibeyRows(widths, line.hero, s.heroOwnRow, maxW, space, s.layout);
  const ls = s.lineSpacing / 100;
  const rowH = rows.map((r) => (r.some((it) => it.hero) ? heroPx * (heroFace === 'allison' ? 0.8 : 1.02) : px) * ls);
  const total = rowH.reduce((a, b) => a + b, 0);
  const cx = W / 2 + (s.posX / 100) * W;
  const cy = H / 2 + (s.posY / 100) * H;
  const rowW = rows.map((r) => r.reduce((a, it, i) => a + widths[it.word] + (i ? space : 0), 0));
  const blockW = Math.max(...rowW);
  let y = cy - total / 2;
  const out: Placed[] = [];
  rows.forEach((r, ri) => {
    const mid = y + rowH[ri] / 2;
    y += rowH[ri];
    let x: number;
    if (s.align === 'left') x = cx - blockW / 2;
    else if (s.align === 'right') x = cx + blockW / 2 - rowW[ri];
    else x = cx - rowW[ri] / 2;
    if (s.layout === 'cascade' && rows.length > 1) x += (ri - (rows.length - 1) / 2) * px * 1.4 * (s.align === 'right' ? -1 : 1);
    r.forEach((it, i) => {
      if (i) x += space;
      const k = it.word;
      const p = it.hero ? heroPx : px;
      out.push({ k, text: texts[k], font: it.hero ? heroFont(p) : lineFont(p), px: p, cx: x + widths[k] / 2, cy: mid, w: widths[k], hero: it.hero, track: trackOf(k, p) });
      x += widths[k];
    });
  });
  return { words: out, cx, cy, px };
}

function layoutFor(ctx: ScratchCtx, line: VibeyLine, W: number, H: number, u: number, s: VibeySettings, style: LyricStyleConfig): LineLayout {
  const key = `${W}x${H}|${s.font}|${s.weight}|${s.textCase}|${s.textSize}|${s.tracking}|${s.lineSpacing}|${s.align}|${s.layout}|${s.maxWidth}|${s.posX}|${s.posY}|${s.heroFont}|${s.heroItalic}|${s.heroScale}|${s.heroOwnRow}|${s.repeat}|${style.customFontFamily ?? ''}|${style.blurProfanity !== false}`;
  if (key !== layoutKey || layoutCache.size > 400) {
    layoutCache.clear();
    layoutKey = key;
  }
  const lk = `${line.index}|${line.start}|${line.hero}|${line.words.map((w) => w.text).join(' ')}`;
  let l = layoutCache.get(lk);
  if (!l) {
    l = layoutLine(ctx, line, W, H, u, s, style);
    // keep it only once its faces have loaded (widths measured on the fallback would space the words
    // wrong for the rest of the session)
    if (l.words.every((w) => canvasFontReady(w.font))) layoutCache.set(lk, l);
  }
  return l;
}

// ---- drawing helpers -----------------------------------------------------------------------------------------

/**
 * Draws tracked text centred on (cx, cy). `count` (the 'type' reveal) lays the whole word out but draws
 * only its first letters, the last one partly faded in, so the word never shifts while it types.
 */
function fillTracked(ctx: ScratchCtx, text: string, cx: number, cy: number, track: number, count = Infinity) {
  if (Math.abs(track) < 0.05 && count === Infinity) {
    ctx.textAlign = 'center';
    ctx.fillText(text, cx, cy);
    return;
  }
  const chars = [...text];
  const ws = chars.map((c) => ctx.measureText(c).width);
  const total = ws.reduce((a, b) => a + b, 0) + track * (chars.length - 1);
  let x = cx - total / 2;
  ctx.textAlign = 'left';
  const base = ctx.globalAlpha;
  for (let i = 0; i < chars.length; i++) {
    if (i >= count) break;
    const frac = Math.min(1, count - i);
    if (frac < 1) ctx.globalAlpha = base * frac;
    ctx.fillText(chars[i], x, cy);
    x += ws[i] + track;
  }
  ctx.globalAlpha = base;
}

/**
 * Whether ctx.filter really blurs here (Chrome / Firefox / node canvas do; older Safari accepts the
 * property and ignores it). Tested once by blurring a dot and looking next to it.
 */
let filterOk: boolean | null = null;
function canvasBlurWorks(): boolean {
  if (filterOk !== null) return filterOk;
  filterOk = false;
  try {
    const c = newCanvas(16, 16);
    const g = c?.getContext('2d') as ScratchCtx | null | undefined;
    if (g && 'filter' in g) {
      g.filter = 'blur(3px)';
      g.fillStyle = '#fff';
      g.fillRect(7, 7, 2, 2);
      g.filter = 'none';
      filterOk = g.getImageData(3, 8, 1, 1).data[3] > 0;
    }
  } catch {
    filterOk = false;
  }
  return filterOk;
}

/**
 * Soft blur: a real canvas blur where it works, else the draw repeated on rings around the centre
 * (Safari). Directional (x / y) blur is a motion smear in both cases.
 */
function soft(ctx: ScratchCtx, amt: number, alpha: number, axis: 'r' | 'x' | 'y', draw: (dx: number, dy: number) => void, k = 1) {
  if (alpha <= 0.003) return;
  if (amt < 0.6) {
    ctx.globalAlpha = alpha;
    draw(0, 0);
    return;
  }
  if (canvasBlurWorks()) {
    const prev = ctx.filter;
    if (axis === 'r') {
      // the blur radius is in canvas pixels (the transform does not scale it): divide by the layer scale
      ctx.filter = `blur(${((amt * 0.55) / k).toFixed(2)}px)`;
      ctx.globalAlpha = alpha;
      draw(0, 0);
    } else {
      // motion: a few softly blurred copies along the axis
      ctx.filter = `blur(${((amt * 0.22) / k).toFixed(2)}px)`;
      const n = 5;
      for (let i = 0; i < n; i++) {
        const f = i / (n - 1) - 0.5;
        ctx.globalAlpha = Math.min(1, (alpha * 1.8) / n);
        draw(axis === 'x' ? f * amt * 1.6 : 0, axis === 'y' ? f * amt * 1.6 : 0);
      }
    }
    ctx.filter = prev || 'none';
    return;
  }
  const n = Math.min(18, 8 + Math.round(amt / 3));
  const a = Math.min(1, (alpha * 2.2) / n);
  for (let i = 0; i < n; i++) {
    ctx.globalAlpha = a;
    if (axis === 'r') {
      // spread samples over a disc (golden angle), denser near the centre
      const rr = Math.sqrt((i + 0.5) / n) * amt * 0.6;
      const ang = i * 2.39996;
      draw(Math.cos(ang) * rr, Math.sin(ang) * rr);
    } else {
      const f = i / (n - 1) - 0.5;
      draw(axis === 'x' ? f * amt * 1.6 : 0, axis === 'y' ? f * amt * 1.6 : 0);
    }
  }
}

interface Cam {
  x: number;
  y: number;
  rot: number;
  zoom: number;
}

function cameraAt(t: number, s: VibeySettings, u: number, kickAge: number): Cam {
  if (!s.cameraOn) return { x: 0, y: 0, rot: 0, zoom: 1 };
  const sp = 0.25 + (s.camSpeed / 100) * 1.1;
  const d = (s.camDrift / 100) * u * 0.035;
  const x = d * (Math.sin(t * 0.31 * sp) * 0.7 + Math.sin(t * 0.73 * sp + 1.7) * 0.3);
  const y = d * 0.7 * (Math.cos(t * 0.27 * sp + 0.4) * 0.7 + Math.sin(t * 0.61 * sp + 2.3) * 0.3);
  const rot = (s.camRotate / 100) * 0.012 * Math.sin(t * 0.21 * sp + 0.9);
  let zoom = 1 + (s.camZoom / 100) * 0.03 * (0.5 + 0.5 * Math.sin(t * 0.19 * sp - 1.2));
  if (kickAge >= 0 && s.lineKick > 0) {
    const k = (1 - Math.exp(-kickAge * 5)) * Math.exp(-kickAge * 0.7);
    zoom += (s.lineKick / 100) * 0.035 * k;
  }
  return { x, y, rot, zoom };
}

// ---- backdrop -----------------------------------------------------------------------------------------------

/** `bleed` (frame px) paints the backdrop past the frame edges too, for the warp to pull in. */
function drawBackdrop(c: ScratchCtx, W: number, H: number, u: number, t: number, s: VibeySettings, col: VibeyColors, cam: Cam, bleed = 0) {
  c.save();
  c.globalCompositeOperation = 'source-over';
  c.globalAlpha = 1;
  const g = c.createLinearGradient(0, 0, 0, H);
  if (col.light) {
    g.addColorStop(0, mixHex(col.base, '#FFFFFF', 0.35));
    g.addColorStop(1, mixHex(col.base, col.aura2, 0.18));
  } else {
    g.addColorStop(0, mixHex(col.base, col.aura2, 0.12));
    g.addColorStop(1, mixHex(col.base, '#000000', 0.45));
  }
  c.fillStyle = g;
  c.fillRect(-bleed, -bleed, W + bleed * 2, H + bleed * 2);

  const par = s.parallax / 100;
  const glowOp = col.light ? 'source-over' : 'screen';

  // aura lights: big soft orbs on slow lissajous paths
  if (s.auraOn && s.auraIntensity > 0) {
    const sp = 0.05 + (s.auraSpeed / 100) * 0.35;
    const size = u * (0.5 + (s.auraSize / 100) * 0.75);
    const orbs: Array<[string, number]> = [
      [col.aura, 1],
      [col.aura2, 0.95],
      [col.aura, 0.7],
      [col.accent, 0.5],
    ];
    c.globalCompositeOperation = glowOp;
    orbs.forEach(([hex, a], i) => {
      const ph = vibeyHash(s.seed, i, 21) * Math.PI * 2;
      const fx = 0.6 + i * 0.23;
      const fy = 0.5 + i * 0.17;
      const ox = W * (0.5 + 0.36 * Math.sin(t * sp * fx + ph)) - cam.x * par * 0.6;
      const oy = H * (0.5 + 0.32 * Math.cos(t * sp * fy + ph * 1.3)) - cam.y * par * 0.6;
      const r = size * (0.75 + 0.25 * Math.sin(t * sp * 1.3 + ph)) * (i === 3 ? 0.6 : 1);
      const alpha = (s.auraIntensity / 100) * a * (col.light ? 0.6 : 0.78);
      const rg = c.createRadialGradient(ox, oy, 0, ox, oy, r);
      rg.addColorStop(0, rgba(hex, alpha));
      rg.addColorStop(0.45, rgba(hex, alpha * 0.45));
      rg.addColorStop(1, rgba(hex, 0));
      c.fillStyle = rg;
      c.fillRect(-bleed, -bleed, W + bleed * 2, H + bleed * 2);
    });
  }

  // light leaks: warm streaks that drift through every so often
  if (s.leakOn && s.leakIntensity > 0) {
    const period = 16 - (s.leakSpeed / 100) * 10;
    const warm = mixHex(col.accent, '#FFB36B', 0.45);
    c.globalCompositeOperation = col.light ? 'soft-light' : 'screen';
    for (let i = 0; i < 2; i++) {
      const phase = (t / period + i * 0.5 + vibeyHash(s.seed, i, 31)) % 1;
      const env = Math.pow(Math.sin(phase * Math.PI), 2);
      if (env < 0.01) continue;
      const lx = W * (-0.25 + phase * 1.5);
      const ly = H * (i ? 0.85 : 0.15) + Math.sin(t * 0.3 + i) * H * 0.06;
      const a = (s.leakIntensity / 100) * env * (col.light ? 0.5 : 0.55);
      c.save();
      c.translate(lx, ly);
      c.rotate(i ? -0.5 : 0.35);
      c.scale(2.6, 0.55);
      const r = u * 0.55;
      const rg = c.createRadialGradient(0, 0, 0, 0, 0, r);
      rg.addColorStop(0, rgba('#FFF4E0', a * 0.9));
      rg.addColorStop(0.25, rgba(warm, a * 0.7));
      rg.addColorStop(1, rgba(warm, 0));
      c.fillStyle = rg;
      c.fillRect(-r, -r, r * 2, r * 2);
      c.restore();
    }
  }

  // bokeh: soft discs in three depths, rising slowly, the near ones bigger and faster (parallax)
  if (s.bokehOn && s.bokehCount > 0 && s.bokehAlpha > 0) {
    c.globalCompositeOperation = col.light ? 'source-over' : 'lighter';
    const cols = [col.accent, col.aura, col.text];
    for (let i = 0; i < s.bokehCount; i++) {
      const depth = 0.35 + 0.65 * vibeyHash(s.seed, i, 41);
      const r = u * (0.006 + (s.bokehSize / 100) * 0.05 * depth * depth) * (0.6 + 0.8 * vibeyHash(s.seed, i, 42));
      const vy = (0.004 + (s.bokehSpeed / 100) * 0.03) * depth;
      const y0 = vibeyHash(s.seed, i, 43);
      const yy = (((y0 - t * vy) % 1.2) + 1.2) % 1.2 - 0.1;
      const xx = vibeyHash(s.seed, i, 44) + Math.sin(t * 0.4 * depth + i) * 0.02;
      const x = xx * W - cam.x * par * depth * 1.6;
      const y = yy * H - cam.y * par * depth * 1.6;
      const tw = 0.55 + 0.45 * Math.sin(t * (0.6 + depth) + i * 2.1);
      const a = (s.bokehAlpha / 100) * tw * (col.light ? 0.35 : 0.22) * (1.1 - depth * 0.5);
      if (a < 0.004) continue;
      const hex = cols[i % cols.length];
      const rg = c.createRadialGradient(x, y, 0, x, y, r);
      rg.addColorStop(0, rgba(hex, a * 0.7));
      rg.addColorStop(0.72, rgba(hex, a * 0.55));
      rg.addColorStop(0.9, rgba(hex, a));
      rg.addColorStop(1, rgba(hex, 0));
      c.fillStyle = rg;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    }
  }
  c.restore();
}

// ---- type -----------------------------------------------------------------------------------------------------

interface WordFx {
  alpha: number;
  dx: number;
  dy: number;
  scale: number;
  blur: number;
  axis: 'r' | 'x' | 'y';
  act: number;
  /** 'type' reveal: letters shown (fractional). */
  letters: number;
  heroAge: number;
}

function lineOut(line: VibeyLine, k: number, n: number, t: number, s: VibeySettings): number {
  const outSec = s.outOn ? s.outMs / 1000 : 0.12;
  if (t <= line.outStart) return 0;
  const st = s.outOn ? s.outStagger / 100 : 0;
  const span = outSec * (1 - 0.6 * st);
  const off = n > 1 ? (k / (n - 1)) * outSec * 0.6 * st : 0;
  const raw = (t - line.outStart - off) / Math.max(0.01, span);
  return vibeyEase(s.outOn ? s.outEase : 'linear', raw);
}

function wordFx(line: VibeyLine, p: Placed, t: number, s: VibeySettings): WordFx | null {
  const w = line.words[p.k];
  const n = line.words.length;
  const hero = p.hero;
  const ms = hero ? s.heroMs : s.revealMs;
  const raw = vibeyRevealRaw(w.start, t, { revealOn: s.revealOn, revealMs: ms, revealLead: s.revealLead });
  const fx: WordFx = { alpha: 1, dx: 0, dy: 0, scale: 1, blur: 0, axis: 'r', act: 0, letters: Infinity, heroAge: t - w.start };
  const px = p.px;
  const blurMax = px * 0.32 * (s.revealBlur / 100);
  if (raw <= 0) {
    // ghosts: the rest of a line that has started (never a line still waiting, so lines never pile up)
    const t0 = line.start - s.revealLead / 1000;
    if (s.upcoming !== 'ghost' || s.upcomingAlpha <= 0 || t < t0) return null;
    const lineIn = vibeyEase('smooth', (t - t0) / 0.35);
    fx.alpha = (s.upcomingAlpha / 100) * lineIn;
    fx.blur = px * 0.06;
  } else {
    const e = vibeyEase(hero ? s.heroEase : s.revealEase, raw);
    const inv = 1 - e;
    fx.alpha = Math.min(1, raw * 1.6) * (0.25 + 0.75 * e);
    if (hero && s.revealOn) {
      if (s.heroIn === 'bloom') {
        fx.scale = 1 + inv * 0.55;
        fx.blur = inv * px * 0.28 * Math.max(0.3, s.revealBlur / 100);
      } else if (s.heroIn === 'expand') {
        fx.scale = 1 + inv * 0.12;
        fx.blur = inv * blurMax * 0.6;
      } else if (s.heroIn === 'rise') {
        fx.dy = inv * px * 0.6;
        fx.blur = inv * blurMax;
        fx.axis = 'y';
      } else {
        const d = vibeyEase('back', raw);
        fx.dy = -(1 - d) * px * 0.9;
        fx.blur = inv * blurMax * 0.7;
        fx.axis = 'y';
      }
    } else if (s.revealOn) {
      const dist = s.revealDist / 100;
      const sc = s.revealScale / 100;
      switch (s.reveal) {
        case 'rise':
          fx.dy = inv * px * 0.9 * dist;
          fx.scale = 1 + inv * sc * 0.25;
          fx.blur = inv * blurMax;
          break;
        case 'bloom':
          fx.scale = 1 + inv * (0.2 + sc * 0.6);
          fx.blur = inv * blurMax * 1.3;
          break;
        case 'blur':
          fx.blur = inv * blurMax * 1.4;
          fx.scale = 1 + inv * sc * 0.08;
          break;
        case 'slide':
          fx.dx = inv * px * 1.8 * dist;
          fx.blur = inv * blurMax;
          fx.axis = 'x';
          break;
        case 'type': {
          const L = [...p.text].length;
          const span = Math.max(0.12, Math.min(w.end - w.start, ms / 1000));
          fx.letters = Math.max(0, ((t - (w.start - s.revealLead / 1000)) / span) * L);
          fx.alpha = 1;
          break;
        }
        case 'fade':
        default:
          break;
      }
    }
    if (s.activeOn) fx.act = vibeyActive(w, t, s.activeDecayMs);
    // words already sung relax a little, the one being sung is full
    if (t > w.end) fx.alpha *= s.sungAlpha / 100 + (1 - s.sungAlpha / 100) * fx.act;
  }

  const o = lineOut(line, p.k, n, t, s);
  if (o > 0) {
    const dist = s.outDist / 100;
    const ob = px * 0.4 * (s.outBlur / 100) * o;
    if (!s.outOn) fx.alpha *= 1 - o;
    else
      switch (s.out) {
        case 'float':
          fx.dy -= o * px * 1.1 * dist;
          fx.blur = Math.max(fx.blur, ob);
          fx.alpha *= 1 - o;
          break;
        case 'dissolve': {
          const jitter = vibeyHash(line.index, p.k, 51);
          const oo = Math.min(1, o * (1.2 + jitter * 0.8));
          fx.blur = Math.max(fx.blur, ob * 1.4);
          fx.scale *= 1 + oo * 0.06;
          fx.alpha *= 1 - oo;
          break;
        }
        case 'sweep':
          fx.dx -= o * px * 3.2 * dist;
          fx.blur = Math.max(fx.blur, ob);
          fx.axis = 'x';
          fx.alpha *= 1 - o;
          break;
        case 'zoom':
          fx.scale *= 1 + o * 0.45 * (0.4 + dist);
          fx.blur = Math.max(fx.blur, ob);
          fx.alpha *= 1 - o;
          break;
        case 'fade':
        default:
          fx.alpha *= 1 - o;
          break;
      }
  }
  if (fx.alpha <= 0.003) return null;
  return fx;
}

function heroFill(ctx: ScratchCtx, p: Placed, col: VibeyColors, s: VibeySettings, cy: number): string | CanvasGradient {
  if (s.heroColor === 'text') return col.text;
  if (s.heroColor === 'accent') return col.accent;
  const g = ctx.createLinearGradient(0, cy - p.px * 0.45, 0, cy + p.px * 0.4);
  g.addColorStop(0, mixHex(col.text, col.accent, 0.25));
  g.addColorStop(1, col.accent);
  return g;
}

/**
 * The type layers. `T` is full resolution (crisp words); `soft` is half resolution for anything blurred
 * (reveals, exits, echoes: blurring at half size is 4x cheaper and looks the same); `glow` and `shade`
 * are quarter resolution and only feed the bloom / soft shadow passes. All share one camera transform in
 * full-resolution units, so a word lands in the same place on each.
 */
interface Layers {
  T: ScratchCtx;
  soft: ScratchCtx;
  softK: number;
  glow: ScratchCtx | null;
  shade: ScratchCtx | null;
  /** Set when anything was drawn on the soft layer (else it is not composited). */
  used: { soft: boolean };
}

function drawWord(L: Layers, line: VibeyLine, p: Placed, fx: WordFx, t: number, s: VibeySettings, col: VibeyColors, mul: number, ghost: boolean) {
  const count = fx.letters;
  if (count <= 0) return;
  const lift = fx.act * (s.activeLift / 100) * p.px * 0.12;
  const scale = fx.scale * (1 + fx.act * (s.activeScale / 100) * 0.07);
  const cx = p.cx + fx.dx;
  const cy = p.cy + fx.dy - lift;
  const alpha = fx.alpha * mul;
  const txt = p.text;
  let track = p.track;
  const isHero = p.hero && !ghost;
  if (isHero) {
    // tracking: 'expand' opens from tight, then every hero slowly breathes wider while held
    const w = line.words[p.k];
    const held = Math.max(0.4, w.end - w.start + 1.2);
    const breath = vibeyEase('sine', Math.max(0, fx.heroAge) / held);
    track += (s.heroTrack / 100) * p.px * 0.05 * breath;
    if (s.heroIn === 'expand' && s.revealOn) {
      const e = vibeyEase(s.heroEase, vibeyRevealRaw(w.start, t, { revealOn: true, revealMs: s.heroMs, revealLead: s.revealLead }));
      track += (1 - e) * p.px * 0.22 * Math.max(0.3, s.heroTrack / 100);
    }
  }
  const at = (c: ScratchCtx, fn: () => void) => {
    c.save();
    c.translate(cx, cy);
    if (Math.abs(scale - 1) > 0.001) c.scale(scale, scale);
    c.font = p.font;
    c.textBaseline = 'middle';
    fn();
    c.restore();
  };
  const fill = (c: ScratchCtx) =>
    isHero ? heroFill(c, p, col, s, 0) : fx.act > 0 && s.activeTint > 0 ? mixHex(col.text, col.accent, fx.act * (s.activeTint / 100)) : col.text;

  if (isHero) {
    // depth echoes: soft copies ripple outward and fade, on a slow loop
    if (s.heroEcho > 0 && fx.heroAge > 0) {
      const e = s.heroEcho / 100;
      const c = L.soft;
      L.used.soft = true;
      at(c, () => {
        for (let j = 0; j < 3; j++) {
          const ph = (((fx.heroAge * 0.55 + j / 3) % 1) + 1) % 1;
          const es = 1 + ph * 0.32 * (0.4 + e);
          c.save();
          c.scale(es, es);
          c.fillStyle = col.accent;
          const ea = alpha * e * 0.34 * Math.pow(1 - ph, 1.6) * Math.min(1, fx.heroAge * 3);
          soft(c, p.px * (0.04 + ph * 0.2), ea, 'r', (dx, dy) => fillTracked(c, txt, dx, dy, track), L.softK);
          c.restore();
        }
      });
    }
    // prism split: faint red / cyan copies either side
    if (s.heroChroma > 0 && !col.light && fx.blur < p.px * 0.12) {
      const c = L.T;
      at(c, () => {
        const off = p.px * 0.022 * (s.heroChroma / 100) * (1 + 0.6 * Math.sin(t * 1.3));
        c.globalCompositeOperation = 'lighter';
        c.globalAlpha = alpha * 0.3 * (s.heroChroma / 100);
        c.fillStyle = '#FF2A6D';
        fillTracked(c, txt, -off, 0, track, count);
        c.fillStyle = '#2AE8FF';
        fillTracked(c, txt, off, 0, track, count);
      });
    }
  }

  if (fx.blur >= 0.6) {
    const c = L.soft;
    L.used.soft = true;
    at(c, () => {
      c.fillStyle = fill(c);
      soft(c, fx.blur, alpha, fx.axis, (dx, dy) => fillTracked(c, txt, dx, dy, track, count), L.softK);
    });
  } else {
    const c = L.T;
    at(c, () => {
      c.fillStyle = fill(c);
      c.globalAlpha = alpha;
      fillTracked(c, txt, 0, 0, track, count);
    });
  }

  // glow (the hero, the sung word) and the soft legibility shadow feed the low-resolution passes
  const glow = isHero ? (s.heroGlow / 100) * 0.65 : fx.act * (s.activeGlow / 100) * 0.6;
  const g = L.glow;
  if (g && glow > 0.01 && !ghost) {
    at(g, () => {
      g.fillStyle = col.light ? col.accent : mixHex(col.accent, '#FFFFFF', 0.2);
      g.globalAlpha = Math.min(1, alpha * glow);
      fillTracked(g, txt, 0, 0, track, count);
    });
  }
  const sh = L.shade;
  if (sh && s.textShadow > 0 && !ghost) {
    at(sh, () => {
      sh.fillStyle = col.light ? '#FFFFFF' : col.base;
      sh.globalAlpha = Math.min(1, alpha * (s.textShadow / 100));
      fillTracked(sh, txt, 0, p.px * 0.05, track, count);
    });
  }
}

function drawLine(L: Layers, line: VibeyLine, LL: LineLayout, t: number, s: VibeySettings, col: VibeyColors) {
  for (const p of LL.words) {
    const fx = wordFx(line, p, t, s);
    if (fx) drawWord(L, line, p, fx, t, s, col, 1, false);
  }
}

/** An earlier copy of a repeated line floats behind: bigger, soft, faint, drifting. */
function drawEcho(L: Layers, line: VibeyLine, LL: LineLayout, t: number, s: VibeySettings, col: VibeyColors) {
  if (s.repeatEcho <= 0) return;
  const inA = vibeyEase('smooth', (t - (line.start - 0.3)) / 0.8);
  const outA = 1 - lineOut(line, 0, 1, t, s);
  const a = (s.repeatEcho / 100) * 0.45 * inA * outA;
  if (a < 0.004) return;
  const age = t - line.start;
  const c = L.soft;
  L.used.soft = true;
  c.save();
  c.translate(LL.cx, LL.cy);
  const z = 1.6 + 0.06 * Math.min(3, Math.max(0, age));
  c.scale(z, z);
  c.translate(-LL.cx + Math.sin(age * 0.5) * LL.px * 0.4, -LL.cy - LL.px * 0.1);
  const echoCol = { ...col, text: mixHex(col.text, col.accent, 0.5) };
  for (const p of LL.words) {
    if (p.hero) continue;
    const fx: WordFx = { alpha: 1, dx: 0, dy: 0, scale: 1, blur: LL.px * 0.4, axis: 'r', act: 0, letters: Infinity, heroAge: 0 };
    drawWord({ ...L, glow: null, shade: null }, line, { ...p, hero: false }, fx, t, s, echoCol, a, true);
  }
  c.restore();
}

// ---- post -------------------------------------------------------------------------------------------------------

const GRAIN = 160;
let grainTiles: ScratchCanvas[] | null = null;
function grainSet(): ScratchCanvas[] | null {
  if (grainTiles) return grainTiles;
  const out: ScratchCanvas[] = [];
  for (let k = 0; k < 4; k++) {
    const c = newCanvas(GRAIN, GRAIN);
    const g = c?.getContext('2d') as ScratchCtx | null | undefined;
    if (!c || !g) return null;
    const img = g.createImageData(GRAIN, GRAIN);
    for (let i = 0; i < GRAIN * GRAIN; i++) {
      // soft gaussian-ish grain (sum of three uniforms)
      const v = (vibeyHash(k + 1, i, 61) + vibeyHash(k + 1, i, 62) + vibeyHash(k + 1, i, 63)) / 3;
      const n = Math.round(128 + (v - 0.5) * 2 * 160);
      img.data[i * 4] = n;
      img.data[i * 4 + 1] = n;
      img.data[i * 4 + 2] = n;
      img.data[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    out.push(c);
  }
  grainTiles = out;
  return out;
}

function drawGrain(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, s: VibeySettings, light: boolean) {
  if (!s.grainOn || s.grain <= 0) return;
  const tiles = grainSet();
  if (!tiles) return;
  const f = Math.floor(t * 24);
  const pat = ctx.createPattern(tiles[f % tiles.length] as CanvasImageSource, 'repeat');
  if (!pat) return;
  const k = Math.max(1, Math.min(W, H) / 720) * s.grainSize;
  ctx.save();
  ctx.globalCompositeOperation = light ? 'soft-light' : 'overlay';
  ctx.globalAlpha = 0.16 * (s.grain / 100);
  ctx.translate(-vibeyHash(f, 1, 3) * GRAIN * k, -vibeyHash(f, 2, 5) * GRAIN * k);
  ctx.scale(k, k);
  ctx.fillStyle = pat;
  ctx.fillRect(0, 0, W / k + GRAIN * 2, H / k + GRAIN * 2);
  ctx.restore();
}

function drawVignette(ctx: ScratchCtx, W: number, H: number, s: VibeySettings, col: VibeyColors, bleed = 0) {
  if (!s.vignetteOn || s.vignette <= 0) return;
  const r = Math.hypot(W, H) / 2;
  const inner = r * (0.15 + 0.5 * (1 - s.vignetteSoft / 100));
  const g = ctx.createRadialGradient(W / 2, H / 2, inner, W / 2, H / 2, r);
  const edge = col.light ? mixHex(col.base, col.text, 0.35) : '#000000';
  const a = (s.vignette / 100) * (col.light ? 0.35 : 0.75);
  g.addColorStop(0, rgba(edge, 0));
  g.addColorStop(0.6, rgba(edge, a * 0.45));
  g.addColorStop(1, rgba(edge, a));
  ctx.save();
  ctx.globalCompositeOperation = col.light ? 'multiply' : 'source-over';
  ctx.fillStyle = g;
  ctx.fillRect(-bleed, -bleed, W + bleed * 2, H + bleed * 2);
  ctx.restore();
}

/** A pooled canvas of w x h, cleared, identity transform. */
function layer(key: string, w: number, h: number): { canvas: ScratchCanvas; ctx: ScratchCtx } | null {
  const d = scratchCanvas(key, Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)));
  if (!d) return null;
  d.ctx.setTransform(1, 0, 0, 1, 0, 0);
  d.ctx.globalAlpha = 1;
  d.ctx.globalCompositeOperation = 'source-over';
  d.ctx.clearRect(0, 0, d.canvas.width, d.canvas.height);
  d.ctx.imageSmoothingEnabled = true;
  return d;
}

function paint(dst: ScratchCtx | CanvasRenderingContext2D, src: ScratchCanvas, w: number, h: number, alpha = 1, op: GlobalCompositeOperation = 'source-over') {
  if (alpha <= 0.003) return;
  dst.save();
  dst.setTransform(1, 0, 0, 1, 0, 0);
  dst.globalAlpha = Math.min(1, alpha);
  dst.globalCompositeOperation = op;
  dst.imageSmoothingEnabled = true;
  dst.drawImage(src as CanvasImageSource, 0, 0, w, h);
  dst.restore();
}

function drawIntroOutro(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, dur: number, s: VibeySettings, col: VibeyColors) {
  if (s.intro !== 'none' && t < s.introSec) {
    const e = vibeyEase('smooth', t / s.introSec);
    ctx.save();
    ctx.globalAlpha = 1 - e;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (s.intro === 'bloom') {
      // the lights swell up through the black, overshooting a touch
      ctx.globalCompositeOperation = col.light ? 'screen' : 'lighter';
      ctx.globalAlpha = Math.sin(e * Math.PI) * 0.35;
      const g = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.hypot(W, H) / 2);
      g.addColorStop(0, rgba(col.accent, 0.9));
      g.addColorStop(1, rgba(col.aura, 0));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    ctx.restore();
  }
  if (s.outro !== 'none' && dur > s.outroSec + 1) {
    const a = vibeyEase('smooth', (t - (dur - s.outroSec)) / s.outroSec);
    if (a > 0) {
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = s.outro === 'white' ? '#FFFFFF' : '#000000';
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }
  }
}

// ---- frame -----------------------------------------------------------------------------------------------------

/** Backdrop resolution divisor: the aura, leaks, bokeh and vignette are all soft, so a third is plenty. */
const BG_K = 3;
/** Margin (fraction of the small backdrop's long side) painted past each edge for the backdrop warp. */
const WARP_BLEED = 0.08;

function withCamera(c: ScratchCtx, k: number, W: number, H: number, cam: Cam) {
  c.setTransform(1 / k, 0, 0, 1 / k, 0, 0);
  c.translate(W / 2 + cam.x, H / 2 + cam.y);
  if (cam.rot) c.rotate(cam.rot);
  c.scale(cam.zoom, cam.zoom);
  c.translate(-W / 2, -H / 2);
}

export function renderVibeyFrame(i: VibeyFrameInput): void {
  const { ctx, width: W, height: H, style } = i;
  const t = i.timeSec;
  const s = vibeySettings(style);
  const col = vibeyColors(s);
  const dur = i.durationSec ?? 0;
  const plan = planFor(Array.isArray(i.lyrics) ? i.lyrics : [], s, dur);
  // type unit: the frame height in landscape, most of the width in square / portrait frames
  const u = Math.min(H, W * 0.8);
  const cur = vibeyCurrentLine(plan, t);
  const cam = cameraAt(t, s, u, cur >= 0 ? t - plan.lines[cur].start : -1);
  const lead = s.revealLead / 1000;
  const on = vibeyLinesAt(plan, t, lead);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';

  const bw = Math.ceil(W / BG_K);
  const bh = Math.ceil(H / BG_K);
  const bg = layer('vibey-bg', bw, bh);
  const T = layer('vibey-text', W, H);
  const soft2 = layer('vibey-soft', W / 2, H / 2);

  if (!bg || !T || !soft2) {
    // no offscreen canvases here: draw it all straight onto the frame (no bloom / glow passes)
    const c = ctx as unknown as ScratchCtx;
    drawBackdrop(c, W, H, u, t, s, col, cam);
    drawVignette(c, W, H, s, col);
    c.save();
    withCamera(c, 1, W, H, cam);
    const L: Layers = { T: c, soft: c, softK: 1, glow: null, shade: null, used: { soft: false } };
    for (const li of on) {
      const line = plan.lines[li];
      const LL = layoutFor(c, line, W, H, u, s, style);
      if (line.repeat > 0 && s.repeat === 'echo') drawEcho(L, line, LL, t, s, col);
      drawLine(L, line, LL, t, s, s.repeat === 'accent' && line.repeat > 0 ? { ...col, text: mixHex(col.text, col.accent, 0.75) } : col);
    }
    c.restore();
    drawGrain(ctx, W, H, t, s, col.light);
    if (i.exporting) drawIntroOutro(ctx, W, H, t, dur, s, col);
    ctx.restore();
    return;
  }

  // 1. backdrop at a third of the size (soft by nature), vignette baked in
  const plainBackdrop = () => {
    bg.ctx.setTransform(1 / BG_K, 0, 0, 1 / BG_K, 0, 0);
    drawBackdrop(bg.ctx, W, H, u, t, s, col, cam);
    drawVignette(bg.ctx, W, H, s, col);
  };
  let back = bg;
  if (!(i.warp && s.warpTarget === 'backdrop')) plainBackdrop();
  else {
    // The warp pulls pixels in from past the edges (it mirrors at the border), which drew thin light
    // seams down the sides, most visible in portrait. Warp a copy painted with a bleed margin of real
    // backdrop instead, then keep its centre.
    const mb = Math.ceil(Math.max(bw, bh) * WARP_BLEED);
    const big = layer('vibey-bg-bleed', bw + mb * 2, bh + mb * 2);
    const bigOut = big ? layer('vibey-bg-bleed-warp', bw + mb * 2, bh + mb * 2) : null;
    const bw2 = layer('vibey-bg-warp', bw, bh);
    if (big && bigOut && bw2) {
      big.ctx.setTransform(1 / BG_K, 0, 0, 1 / BG_K, mb, mb);
      drawBackdrop(big.ctx, W, H, u, t, s, col, cam, mb * BG_K);
      drawVignette(big.ctx, W, H, s, col, mb * BG_K);
      if (i.warp(bigOut.ctx as CanvasRenderingContext2D, big.canvas, bw + mb * 2, bh + mb * 2)) {
        bw2.ctx.drawImage(bigOut.canvas as CanvasImageSource, mb, mb, bw, bh, 0, 0, bw, bh);
        back = bw2;
      }
    }
    if (back === bg) plainBackdrop();
  }

  // 2. type layers under the camera
  const glowOn = (s.heroOn && s.heroGlow > 0) || (s.activeOn && s.activeGlow > 0);
  const glow = glowOn ? layer('vibey-glow', W / 4, H / 4) : null;
  const shade = s.textShadow > 0 ? layer('vibey-shade', W / 4, H / 4) : null;
  withCamera(T.ctx, 1, W, H, cam);
  withCamera(soft2.ctx, 2, W, H, cam);
  if (glow) withCamera(glow.ctx, 4, W, H, cam);
  if (shade) withCamera(shade.ctx, 4, W, H, cam);
  const L: Layers = { T: T.ctx, soft: soft2.ctx, softK: 2, glow: glow?.ctx ?? null, shade: shade?.ctx ?? null, used: { soft: false } };
  for (const li of on) {
    const line = plan.lines[li];
    const LL = layoutFor(T.ctx, line, W, H, u, s, style);
    if (line.repeat > 0 && s.repeat === 'echo') drawEcho(L, line, LL, t, s, col);
  }
  for (const li of on) {
    const line = plan.lines[li];
    const LL = layoutFor(T.ctx, line, W, H, u, s, style);
    drawLine(L, line, LL, t, s, s.repeat === 'accent' && line.repeat > 0 ? { ...col, text: mixHex(col.text, col.accent, 0.75) } : col);
  }
  const anySoft = L.used.soft;

  // 3. soft shadow, bloom and glow go into the small backdrop before it is scaled up (cheap and soft)
  if (shade) {
    const sh = layer('vibey-shade2', W / 16, H / 16);
    if (sh) {
      paint(sh.ctx, shade.canvas, sh.canvas.width, sh.canvas.height);
      paint(back.ctx, sh.canvas, bw, bh, col.light ? 0.7 : 0.85);
    }
  }
  const bloomAmt = s.bloomOn ? s.bloom / 100 : 0;
  if (bloomAmt > 0 || glow) {
    const d1 = 3 + Math.round((s.bloomRadius / 100) * 5);
    const b1 = layer('vibey-bloom1', W / d1, H / d1);
    if (b1) {
      const w1 = b1.canvas.width;
      const h1 = b1.canvas.height;
      if (bloomAmt > 0) {
        paint(b1.ctx, T.canvas, w1, h1, bloomAmt);
        if (anySoft) paint(b1.ctx, soft2.canvas, w1, h1, bloomAmt);
      }
      if (glow) paint(b1.ctx, glow.canvas, w1, h1, 1, 'lighter');
      // three widths of the same light, each a further halving, added together for a smooth falloff
      const bm = layer('vibey-bloom-mid', w1 / 2, h1 / 2);
      if (bm) paint(bm.ctx, b1.canvas, bm.canvas.width, bm.canvas.height);
      const b2 = bm ? layer('vibey-bloom2', w1 / 5, h1 / 5) : null;
      if (b2 && bm) paint(b2.ctx, bm.canvas, b2.canvas.width, b2.canvas.height);
      const op: GlobalCompositeOperation = col.light ? 'multiply' : 'lighter';
      const k = col.light ? 0.3 : 1;
      paint(back.ctx, b1.canvas, bw, bh, 0.1 * k, op);
      if (bm) paint(back.ctx, bm.canvas, bw, bh, 0.38 * k, op);
      if (b2) paint(back.ctx, b2.canvas, bw, bh, 0.9 * k, op);
    }
  }

  // 4. compose: backdrop up to full size, then the soft words, then the crisp words
  const warpAll = i.warp && s.warpTarget === 'all' ? layer('vibey-all', W, H) : null;
  const frame = warpAll ? warpAll.ctx : (ctx as unknown as ScratchCtx);
  // the base colour first, then the backdrop with its edge half-pixel cropped (no light seam at the borders)
  frame.save();
  frame.setTransform(1, 0, 0, 1, 0, 0);
  frame.globalAlpha = 1;
  frame.globalCompositeOperation = 'source-over';
  frame.fillStyle = col.base;
  frame.fillRect(0, 0, W, H);
  frame.imageSmoothingEnabled = true;
  frame.imageSmoothingQuality = 'high';
  frame.drawImage(back.canvas as CanvasImageSource, 0.5, 0.5, back.canvas.width - 1, back.canvas.height - 1, 0, 0, W, H);
  frame.restore();
  if (anySoft) paint(frame, soft2.canvas, W, H);
  paint(frame, T.canvas, W, H);
  if (warpAll && i.warp) {
    if (!i.warp(ctx, warpAll.canvas, W, H)) paint(ctx, warpAll.canvas, W, H);
  }

  // 5. grain and the export-only intro / outro
  drawGrain(ctx, W, H, t, s, col.light);
  if (i.exporting) drawIntroOutro(ctx, W, H, t, dur, s, col);
  ctx.restore();
}
