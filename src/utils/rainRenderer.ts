/**
 * rainlyrics v1 renderer (timing and choices come from rainStyle.ts, pure). Flat two-colour frames
 * that swap on every word; small rounded lines building word by word (some inside a growing circle),
 * giant heavy caps one word per screen (sliced glitches, syllable fill, stretched held letters in a
 * scrolling band, long words scrolling past), "♪♪♪" and a turning ring of words in gaps, a soft
 * glow and a vignette.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { newCanvas, scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import {
  buildRainPlan,
  clamp01,
  easeOutCubic,
  rainCircleR,
  rainColors,
  rainFillIndex,
  rainGlitch,
  rainHash,
  rainIdleLight,
  rainLineText,
  rainScreenAt,
  rainSettings,
  rainStretchCount,
  rainSyllables,
  rainWrap,
  type RainPlan,
  type RainScreen,
  type RainSettings,
} from './rainStyle';

export interface RainFrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec?: number;
  exporting?: boolean;
}

export const RAIN_SMALL_STACK = '"Rain Poppins", "Rubik", "Onest", "Cadence Arial", Arial, sans-serif';
export const RAIN_BIG_STACK = '"Anton", "League Gothic", Impact, "Arial Narrow", sans-serif';
export const RAIN_GLITCH_STACK = '"Berkshire Swash", Georgia, serif';
/** Small line px at 720p (100 %), giant word cap height share of the frame. */
const SMALL_PX = 68 / 720;
const BIG_CAP = 0.36;
/** Anton's cap height per em. */
const ANTON_CAP = 0.735;

let lastPlan: { key: string; plan: RainPlan } | null = null;

function planFor(lines: LyricLine[], s: RainSettings, dur: number): RainPlan {
  let key = `${s.seed}|${s.startLight}|${s.bigMaxWords}|${s.circles}|${s.outline}|${s.stretch}|${s.notes}|${s.ring}|${s.wmChance}|${s.wmText}|${dur}|${lines.length}`;
  for (const l of lines) key += `|${l?.start}:${l?.end}:${l?.text}:${l?.words?.length ?? 0}`;
  if (lastPlan?.key === key) return lastPlan.plan;
  const plan = buildRainPlan(lines, s, dur);
  lastPlan = { key, plan };
  return plan;
}

function caseWord(text: string, style: LyricStyleConfig): string {
  const cased = applyTextCase(text, style.textCase ?? 'none');
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

// ---- pieces -----------------------------------------------------------------------------------------

/** Horizontal slices of a layer shifted sideways (the reference's sliced glitch). */
function sliced(ctx: ScratchCtx, src: CanvasImageSource, W: number, H: number, y0: number, y1: number, amt: number, seed: number) {
  const n = 7;
  const h = (y1 - y0) / n;
  ctx.drawImage(src, 0, 0, W, Math.max(0, y0), 0, 0, W, Math.max(0, y0));
  for (let i = 0; i < n; i++) {
    const r = rainHash(seed, i, 31);
    const dx = (r < 0.5 ? 0 : (r - 0.75) * 2) * W * 0.018 * amt;
    const yy = y0 + i * h;
    ctx.drawImage(src, 0, yy, W, h + 0.5, dx, yy, W, h + 0.5);
  }
  ctx.drawImage(src, 0, y1, W, H - y1, 0, y1, W, H - y1);
}

function drawNotes(c: ScratchCtx, cx: number, cy: number, size: number, color: string) {
  c.save();
  c.fillStyle = color;
  c.strokeStyle = color;
  c.lineWidth = size * 0.09;
  const gap = size * 0.62;
  for (let i = -1; i <= 1; i++) {
    const x = cx + i * gap;
    const y = cy + size * 0.28;
    c.beginPath();
    c.ellipse(x, y, size * 0.17, size * 0.12, -0.45, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.moveTo(x + size * 0.15, y - size * 0.02);
    c.lineTo(x + size * 0.15, y - size * 0.62);
    c.quadraticCurveTo(x + size * 0.32, y - size * 0.45, x + size * 0.38, y - size * 0.3);
    c.stroke();
  }
  c.restore();
}

function drawSmallLine(c: ScratchCtx, W: number, H: number, u: number, sc: RainScreen, t: number, s: RainSettings, style: LyricStyleConfig, color: string, glitch: number) {
  const px = u * SMALL_PX * (s.textSize / 100);
  const raw = rainLineText(sc, t, s.tilde);
  const text = raw
    .split(' ')
    .map((w) => caseWord(w, style))
    .join(' ');
  const font = glitch > 0 ? `400 ${px * 1.04}px ${RAIN_GLITCH_STACK}` : `600 ${px}px ${RAIN_SMALL_STACK}`;
  c.font = font;
  const rows = rainWrap(text, W * 0.78, (x) => c.measureText(x).width);
  const lh = px * 1.18;
  const y0 = H / 2 - ((rows.length - 1) * lh) / 2;
  c.fillStyle = color;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  rows.forEach((row, i) => c.fillText(row, W / 2, y0 + i * lh));
}

interface BigGeom {
  px: number;
  x: number;
  baseline: number;
  width: number;
  cap: number;
}

function drawBigWord(c: ScratchCtx, W: number, H: number, sc: RainScreen, t: number, s: RainSettings, style: LyricStyleConfig, color: string, bandColor: string): BigGeom {
  const w = sc.words[sc.word];
  const base = caseWord(w.text, { ...style, textCase: 'upper' });
  const a = t - sc.start;
  let text = base;
  if (sc.stretch) {
    const last = base.replace(/[^A-Z]+$/, '').slice(-1);
    text = base + last.repeat(rainStretchCount(w, t));
  }
  let px = (H * BIG_CAP * (s.bigSize / 100)) / ANTON_CAP;
  c.font = `400 ${px}px ${RAIN_BIG_STACK}`;
  const wordW = c.measureText(base).width;
  // fit short words to the frame; long words keep their size and scroll past instead
  const maxW = W * 0.8;
  const long = wordW > W * 1.05;
  if (!long && wordW > maxW) {
    px *= maxW / wordW;
    c.font = `400 ${px}px ${RAIN_BIG_STACK}`;
  }
  const cap = px * ANTON_CAP;
  const fullW = c.measureText(text).width;
  let x: number;
  if (sc.stretch) {
    // the word comes in from the right, then its end stays pinned while the held letter piles up
    const enter = easeOutCubic(a / 0.35);
    const pinned = W * 0.94 - fullW;
    x = Math.min(W * 0.06 + (1 - enter) * W * 0.6, Math.max(pinned, W / 2 - fullW / 2));
    if (fullW > W * 0.88) x = pinned;
  } else if (long) {
    const p = clamp01(a / Math.max(0.6, sc.end - sc.start));
    x = W * 0.08 + (W * 0.92 - fullW - W * 0.08) * easeOutCubic(p * 1.05);
  } else x = W / 2 - fullW / 2;
  const baseline = H / 2 + cap / 2;

  if (sc.stretch) {
    // the band of the other colour, very slightly turned
    c.save();
    c.translate(W / 2, H / 2);
    c.rotate(-0.012);
    c.fillStyle = bandColor;
    c.fillRect(-W, -cap * 0.78, W * 2, cap * 1.56);
    c.restore();
  }

  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.fillStyle = color;
  c.strokeStyle = color;
  c.lineJoin = 'round';
  const fillIdx = sc.outline ? rainFillIndex(w, t, rainSyllables(base).length) : -1;
  if (fillIdx < 0) c.fillText(text, x, baseline);
  else {
    const syl = rainSyllables(base);
    let xx = x;
    c.lineWidth = Math.max(1, px * 0.012);
    syl.forEach((part, i) => {
      if (i === fillIdx) c.fillText(part, xx, baseline);
      else c.strokeText(part, xx, baseline);
      xx += c.measureText(part).width;
    });
  }
  return { px, x, baseline, width: fullW, cap };
}

function drawHandle(c: ScratchCtx, text: string, x: number, y: number, px: number, color: string, align: CanvasTextAlign) {
  c.font = `400 ${px}px ${RAIN_SMALL_STACK}`;
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  c.fillText(text, x, y);
}

function drawRing(c: ScratchCtx, W: number, H: number, u: number, sc: RainScreen, t: number, s: RainSettings, color: string) {
  const a = t - sc.start;
  const dur = Math.max(0.5, sc.end - sc.start);
  const inK = easeOutCubic(a / 0.5);
  const out = clamp01((sc.end - t) / 0.4);
  const handlePx = u * 0.026;
  c.save();
  c.globalAlpha *= Math.min(inK, out);
  drawHandle(c, s.wmText.trim(), W / 2, H / 2 + handlePx * 0.35, handlePx, color, 'center');
  // the ring: zooms in from big, turning slowly, then fades
  const R = u * (0.16 + 0.22 * (1 - inK));
  const word = (sc.ringWord || '#1').slice(0, 12);
  const n = 8;
  c.font = `400 ${u * 0.034}px ${RAIN_BIG_STACK}`;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const rot = a * 0.6 + (a / dur) * 0.4;
  c.globalAlpha *= 0.55 * clamp01(1 - (a - dur * 0.6) / (dur * 0.4));
  for (let i = 0; i < n; i++) {
    const ang = rot + (i / n) * Math.PI * 2;
    c.save();
    c.translate(W / 2 + Math.cos(ang) * R, H / 2 + Math.sin(ang) * R);
    c.rotate(ang + Math.PI / 2);
    c.fillText(word, 0, 0);
    c.restore();
  }
  c.restore();
}

function drawVignette(ctx: CanvasRenderingContext2D, W: number, H: number, amount: number) {
  if (amount <= 0) return;
  const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.62);
  const k = 0.55 * (amount / 100);
  for (let i = 0; i <= 8; i++) {
    const x = i / 8;
    g.addColorStop(x, `rgba(10,0,20,${(k * x * x * (3 - 2 * x)).toFixed(4)})`);
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

// ---- film: the reference's soft, living texture (fine grain at 30 fps, a whisper of exposure drift) ----

const GRAIN_TILE = 256;
let grainTiles: ScratchCanvas[] | null = null;

function grain(): ScratchCanvas[] | null {
  if (grainTiles) return grainTiles;
  const out: ScratchCanvas[] = [];
  for (let k = 0; k < 4; k++) {
    const cv = newCanvas(GRAIN_TILE, GRAIN_TILE);
    const g = cv?.getContext('2d') as ScratchCtx | null;
    if (!cv || !g) return null;
    const img = g.createImageData(GRAIN_TILE, GRAIN_TILE);
    let x = (k + 1) * 2654435761;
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

function drawFilm(ctx: CanvasRenderingContext2D, W: number, H: number, t: number, s: RainSettings) {
  if (s.film <= 0) return;
  const amt = s.film / 100;
  const f = Math.floor(t * 30);
  // exposure drift: tiny, smooth, never a flash
  const drift = Math.sin(t * 2.1) * 0.5 + Math.sin(t * 5.3 + 1) * 0.3;
  ctx.globalAlpha = 0.018 * amt * Math.abs(drift);
  ctx.fillStyle = drift > 0 ? '#fff4e6' : '#12001a';
  ctx.fillRect(0, 0, W, H);
  const tiles = grain();
  if (tiles) {
    const tile = tiles[f % tiles.length];
    const pat = ctx.createPattern(tile as CanvasImageSource, 'repeat');
    if (pat) {
      const ox = rainHash(f, 1, 71) * GRAIN_TILE;
      const oy = rainHash(f, 2, 73) * GRAIN_TILE;
      const sc = Math.max(1, Math.min(W, H) / 720) * 1.25;
      ctx.save();
      ctx.globalCompositeOperation = 'overlay';
      ctx.globalAlpha = 0.11 * amt;
      ctx.translate(-ox * sc, -oy * sc);
      ctx.scale(sc, sc);
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, (W + GRAIN_TILE * 2 * sc) / sc, (H + GRAIN_TILE * 2 * sc) / sc);
      ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
}

// ---- frame ------------------------------------------------------------------------------------------

export function renderRainFrame(i: RainFrameInput): void {
  const { ctx, width: W, height: H, style } = i;
  const t = i.timeSec;
  const s = rainSettings(style);
  const col = rainColors(s);
  const plan = planFor(Array.isArray(i.lyrics) ? i.lyrics : [], s, i.durationSec ?? 0);
  const u = Math.min(H, W * 0.5625);
  const idx = rainScreenAt(plan, t);
  const sc = idx >= 0 ? plan.screens[idx] : null;
  const light = sc ? sc.light : rainIdleLight(plan, s, t);
  const bgOf = (l: boolean) => (l ? col.light : col.dark);
  const fgOf = (l: boolean) => (l ? col.dark : col.light);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';

  // circle screens sit on the previous screen's colour; the circle is this screen's colour
  const circleOn = Boolean(sc && sc.kind === 'line' && sc.circle);
  const circleR = circleOn && sc ? rainCircleR(t - (sc.circleStart ?? sc.start)) * Math.hypot(W, H) * 0.5 : 0;
  ctx.fillStyle = bgOf(circleOn ? !light : light);
  ctx.fillRect(0, 0, W, H);
  if (circleOn) {
    ctx.fillStyle = bgOf(light);
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, circleR, 0, Math.PI * 2);
    ctx.fill();
  }

  if (sc) {
    const layer = scratchCanvas('rain-layer', W, H);
    const c: ScratchCtx = layer ? layer.ctx : ctx;
    if (layer) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.filter = 'none';
      c.clearRect(0, 0, W, H);
    }
    const fg = fgOf(light);
    const g = rainGlitch(sc, t, s);
    let band: { y0: number; y1: number } = { y0: H * 0.35, y1: H * 0.65 };
    if (sc.kind === 'line') {
      if (circleOn) {
        // text outside the circle takes the outside colour's contrast, inside the circle's
        drawSmallLine(c, W, H, u, sc, t, s, style, fgOf(!light), g);
        c.save();
        c.beginPath();
        c.arc(W / 2, H / 2, circleR, 0, Math.PI * 2);
        c.clip();
        c.clearRect(0, 0, W, H);
        drawSmallLine(c, W, H, u, sc, t, s, style, fg, g);
        c.restore();
      } else drawSmallLine(c, W, H, u, sc, t, s, style, fg, g);
      band = { y0: H * 0.42, y1: H * 0.58 };
    } else if (sc.kind === 'big') {
      const geo = drawBigWord(c, W, H, sc, t, s, style, sc.stretch ? bgOf(light) : fg, fg);
      band = { y0: geo.baseline - geo.cap * 1.05, y1: geo.baseline + geo.cap * 0.1 };
      if (sc.wm && s.wmText.trim() && !sc.stretch) {
        const hp = u * 0.024;
        if (sc.wm === 1) drawHandle(c, s.wmText.trim(), geo.x + geo.px * 0.02, geo.baseline - geo.cap - hp * 0.8, hp, fg, 'left');
        else drawHandle(c, s.wmText.trim(), geo.x + geo.width, geo.baseline + hp * 1.9, hp, fg, 'right');
      }
    } else if (sc.kind === 'notes') {
      const a = Math.min(clamp01((t - sc.start) / 0.12), clamp01((sc.end - t) / 0.12));
      c.globalAlpha = a;
      drawNotes(c, W / 2, H / 2, u * 0.03 * (s.textSize / 100), fg);
      c.globalAlpha = 1;
    } else if (sc.kind === 'ring') drawRing(c, W, H, u, sc, t, s, fg);

    if (layer) {
      // soft glow under the sharp layer
      if (s.glow > 0) {
        const q = 4;
        const small = scratchCanvas('rain-glow', Math.ceil(W / q), Math.ceil(H / q));
        if (small) {
          const e = small.ctx;
          e.setTransform(1, 0, 0, 1, 0, 0);
          e.clearRect(0, 0, small.canvas.width, small.canvas.height);
          e.filter = `blur(${((6 * u) / 720 / q).toFixed(2)}px)`;
          e.drawImage(layer.canvas, 0, 0, W, H, 0, 0, small.canvas.width, small.canvas.height);
          e.filter = 'none';
          ctx.globalAlpha = 0.6 * (s.glow / 100);
          ctx.drawImage(small.canvas, 0, 0, W, H);
          ctx.globalAlpha = 1;
        }
      }
      if (g > 0) sliced(ctx as unknown as ScratchCtx, layer.canvas as CanvasImageSource, W, H, band.y0, band.y1, g, s.seed + idx * 13 + Math.floor(t * 30));
      else ctx.drawImage(layer.canvas, 0, 0);
    }
  }
  drawVignette(ctx, W, H, s.vignette);
  drawFilm(ctx, W, H, t, s);
  ctx.restore();
}
