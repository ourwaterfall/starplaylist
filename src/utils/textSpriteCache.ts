/**
 * Cached text sprites for the sir.erok v1 and rain lyrics v1 renderers: a word or a line is drawn into
 * its own small canvas ONCE (at a pixel size bucket), then every frame only copies it with drawImage
 * (scaled, squeezed, faded). No per-frame text layout, no per-frame shadow blur: the Android preview
 * stays smooth while words zoom and stretch.
 *
 * A sprite is keyed by font, size bucket, colour, glow and text. Sizes are rounded UP to a bucket
 * (8 % steps), so a word that zooms reuses one sprite and is drawn downscaled (always sharp). The cache
 * holds at most MAX sprites (least recently used dropped first).
 */
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { canvasFontReady } from './fonts';

export interface TextSprite {
  canvas: ScratchCanvas;
  /** Sprite size in px. */
  w: number;
  h: number;
  /** Where the text's origin (left end of the alphabetic baseline) sits inside the sprite. */
  ox: number;
  oy: number;
  /** Font px the sprite was drawn at (scale the sprite by wantedPx / px). */
  px: number;
  /** Advance width of the text at `px` (letter spacing included). */
  adv: number;
  /** Cap height at `px` (measured on "H"). */
  cap: number;
}

export interface SpriteSpec {
  text: string;
  /** CSS font family list. */
  family: string;
  weight: number;
  /** Wanted font px; the sprite is drawn at the bucket at or above it. */
  px: number;
  color: string;
  /** Letter spacing, em. */
  tracking?: number;
  /** Glow (drawn once into the sprite): blur radius in em and colour. */
  glow?: { em: number; color: string; strength?: number };
  /** 'italic' etc. */
  fontStyle?: string;
  /**
   * Size the sprite to the text's ink (measured bounds + a small margin) instead of a full line box.
   * Giant caps then cost ~40 % of the pixels to draw and to copy every frame.
   */
  tight?: boolean;
  /** Faux bold: an outline of this many em on each side of every stroke, in the text colour (rain lyrics v1 big words). */
  bold?: number;
  /** A stroke of this many em on each side of the glyph outline, in the text colour (rain v1 outline / 3D words). */
  outline?: number;
  /** Draw the filled glyphs too (default true). False = outline only. */
  fill?: boolean;
  /** Distressed print: 0..1 of the glyph ink eaten away by deterministic specks and scratches. */
  distress?: number;
  /** Speck / scratch size, % (100 = reference). */
  distressScale?: number;
  /** Seed for the distress pattern (per word / effect). */
  distressSeed?: number;
  /**
   * A sprite that changes every frame (sir.erok v1's opening letter spacing): drawn into one reused
   * canvas per slot name instead of the cache, so it never pushes the cached sprites out. The returned
   * sprite is only valid until the next call with the same slot: draw it right away.
   */
  transient?: string;
}

/** Per-letter styles (typography edit) keep a sprite per glyph and size step, so the count is generous; MAX_PX bounds memory. */
const MAX = 800;
/** Pixel budget of all cached sprites (~10 M px, ~40 MB): big words are big, phones are small. */
const MAX_PX = 10_000_000;
const cache = new Map<string, TextSprite | null>();
let cachedPx = 0;
const BUCKET = 1.08;

/** The px bucket at or above `px` (8 % steps from 4 px), capped so a sprite stays small. */
export function spriteBucket(px: number): number {
  const p = Math.max(4, Math.min(1400, px));
  const k = Math.ceil(Math.log(p / 4) / Math.log(BUCKET) - 1e-9);
  return Math.round(4 * Math.pow(BUCKET, k) * 100) / 100;
}

export function fontString(weight: number, px: number, family: string, fontStyle = ''): string {
  return `${fontStyle ? fontStyle + ' ' : ''}${weight} ${px.toFixed(2)}px ${family}`;
}

type LCtx = ScratchCtx & { letterSpacing?: string };

let measureCv: ScratchCanvas | null = null;
function mctx(): LCtx | null {
  if (!measureCv) measureCv = newCanvas(8, 8);
  return measureCv ? (measureCv.getContext('2d') as LCtx | null) : null;
}

const metric = new Map<string, number>();
/** Advance width of `text` at `px` (letter spacing included), cached once the face is loaded. */
export function measureAdvance(text: string, family: string, weight: number, px: number, tracking = 0, fontStyle = ''): number {
  const font = fontString(weight, 100, family, fontStyle);
  const k = font + '\u0000' + tracking + '\u0000' + text;
  let w = metric.get(k);
  if (w === undefined) {
    const c = mctx();
    if (!c) return text.length * 0.55 * px;
    c.font = font;
    if ('letterSpacing' in c) c.letterSpacing = `${tracking * 100}px`;
    w = c.measureText(text).width;
    if ('letterSpacing' in c) c.letterSpacing = '0px';
    else w += tracking * 100 * Math.max(0, Array.from(text).length - 1);
    if (canvasFontReady(font)) {
      if (metric.size > 8000) metric.clear();
      metric.set(k, w);
    }
  }
  return (w * px) / 100;
}

/** Cap height / em of a face (measured on "H"). */
export function capOf(family: string, weight: number, fallback = 0.7, fontStyle = ''): number {
  const font = fontString(weight, 100, family, fontStyle);
  const k = 'cap\u0000' + font;
  let r = metric.get(k);
  if (r === undefined) {
    const c = mctx();
    if (!c) return fallback;
    c.font = font;
    const m = c.measureText('H');
    r = m.actualBoundingBoxAscent > 1 ? m.actualBoundingBoxAscent / 100 : fallback;
    if (canvasFontReady(font)) metric.set(k, r);
  }
  return r;
}

/** Ink bounds of `text` in `font` (left of / right of the origin, above / below the baseline), px. */
function inkBounds(text: string, font: string, spacingPx: number): { left: number; right: number; ascent: number; descent: number } | null {
  const c = mctx();
  if (!c) return null;
  c.font = font;
  const hasLS = 'letterSpacing' in c;
  if (hasLS) c.letterSpacing = `${spacingPx}px`;
  const m = c.measureText(text);
  if (hasLS) c.letterSpacing = '0px';
  const asc = m.actualBoundingBoxAscent;
  const desc = m.actualBoundingBoxDescent;
  if (!Number.isFinite(asc) || !Number.isFinite(desc) || asc + desc <= 0) return null;
  const extra = hasLS ? 0 : spacingPx * Math.max(0, Array.from(text).length - 1);
  return { left: Math.max(0, m.actualBoundingBoxLeft || 0), right: Math.max(0, (m.actualBoundingBoxRight || 0) + extra), ascent: Math.max(0, asc), descent: Math.max(0, desc) };
}

const transientSlots = new Map<string, ScratchCanvas>();
/** The reused canvas of a transient slot, at least w x h (grown in 64 px steps, so it is rarely resized). */
function transientCanvas(slot: string, w: number, h: number): ScratchCanvas | null {
  let cv = transientSlots.get(slot) ?? null;
  const gw = Math.ceil(w / 64) * 64;
  const gh = Math.ceil(h / 64) * 64;
  if (!cv || cv.width < w || cv.height < h || cv.width > gw * 2 || cv.height > gh * 2) {
    cv = newCanvas(gw, gh);
    if (!cv) return null;
    transientSlots.set(slot, cv);
  }
  return cv;
}

/** The sprite for a spec (made on first use). Null when no canvas can be made. */
export function textSprite(spec: SpriteSpec): TextSprite | null {
  const px = spec.transient ? Math.max(4, Math.min(1400, spec.px)) : spriteBucket(spec.px);
  const tr = spec.tracking ?? 0;
  const g = spec.glow;
  const key = [
    spec.family, spec.weight, spec.fontStyle ?? '', px, spec.color, tr,
    g ? `${g.em}|${g.color}|${g.strength ?? 1}` : '',
    spec.tight ? 'T' : '', spec.bold ? `b${spec.bold}` : '',
    spec.outline ? `o${spec.outline}` : '', spec.fill === false ? 'O' : '',
    spec.distress ? `d${spec.distress}|${spec.distressScale ?? 100}|${spec.distressSeed ?? 0}` : '',
    spec.text,
  ].join('\u0001');
  const hit = spec.transient ? undefined : cache.get(key);
  if (hit !== undefined) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const font = fontString(spec.weight, px, spec.family, spec.fontStyle);
  const adv = measureAdvance(spec.text, spec.family, spec.weight, px, tr, spec.fontStyle);
  const cap = capOf(spec.family, spec.weight, 0.7, spec.fontStyle) * px;
  const boldPx = Math.max(0, spec.bold ?? 0) * px;
  const outlinePx = Math.max(0, spec.outline ?? 0) * px;
  const glowPad = (g ? g.em * px * 2.2 : 0) + boldPx + outlinePx;
  const pad = Math.ceil(px * 0.25 + glowPad);
  let w = Math.ceil(adv + pad * 2 + px * 0.2);
  let h = Math.ceil(px * 1.35 + pad * 2);
  let ox = pad;
  let oy = pad + px * 1.0;
  if (spec.tight) {
    const b = inkBounds(spec.text, font, tr * px);
    if (b) {
      // ink box + margin (antialiasing, a glow), the origin placed inside it
      const m = Math.ceil(2 + px * 0.03 + glowPad);
      ox = Math.ceil(b.left + m);
      oy = Math.ceil(b.ascent + m);
      w = Math.ceil(ox + Math.max(adv, b.right) + m);
      h = Math.ceil(oy + b.descent + m);
    }
  }
  const cv = spec.transient ? transientCanvas(spec.transient, w, h) : newCanvas(w, h);
  if (!cv) return null;
  const c = cv.getContext('2d') as LCtx | null;
  if (!c) return null;
  if (spec.transient) {
    // the whole reused canvas is the sprite (its spare edge is transparent padding)
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.shadowBlur = 0;
    c.clearRect(0, 0, cv.width, cv.height);
    w = cv.width;
    h = cv.height;
  }
  c.font = font;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  const hasLS: boolean = typeof (c as { letterSpacing?: unknown }).letterSpacing === 'string';
  if (hasLS) (c as LCtx).letterSpacing = `${tr * px}px`;
  const draw = () => {
    if (hasLS || !tr) c.fillText(spec.text, ox, oy);
    else {
      let x = ox;
      for (const ch of Array.from(spec.text)) {
        c.fillText(ch, x, oy);
        x += c.measureText(ch).width + tr * px;
      }
    }
  };
  if (g && spec.fill !== false) {
    c.save();
    c.shadowColor = g.color;
    c.shadowBlur = g.em * px;
    c.fillStyle = spec.color;
    const n = Math.max(1, Math.round(g.strength ?? 1));
    for (let i = 0; i < n; i++) draw();
    c.restore();
  }
  if (spec.fill !== false) {
    c.fillStyle = spec.color;
    draw();
  }
  if (boldPx > 0) {
    c.strokeStyle = spec.color;
    c.lineWidth = boldPx * 2;
    c.lineJoin = 'miter';
    c.miterLimit = 3;
    if (hasLS || !tr) c.strokeText(spec.text, ox, oy);
    else {
      let x = ox;
      for (const ch of Array.from(spec.text)) {
        c.strokeText(ch, x, oy);
        x += c.measureText(ch).width + tr * px;
      }
    }
  }
  if (outlinePx > 0) {
    c.strokeStyle = spec.color;
    c.lineWidth = outlinePx * 2;
    c.lineJoin = 'round';
    c.miterLimit = 2;
    if (hasLS || !tr) c.strokeText(spec.text, ox, oy);
    else {
      let x = ox;
      for (const ch of Array.from(spec.text)) {
        c.strokeText(ch, x, oy);
        x += c.measureText(ch).width + tr * px;
      }
    }
  }
  const distress = Math.max(0, Math.min(1, spec.distress ?? 0));
  if (distress > 0) {
    // erode the drawn ink with deterministic specks + a few long scratches (destination-out keeps
    // the glyph edges crisp; cached once, so this costs nothing per frame)
    const dscale = Math.max(0.2, (spec.distressScale ?? 100) / 100);
    const seed = (spec.distressSeed ?? 1) * 9973 + spec.text.length * 131 + Math.round(px * 17);
    const area = (w * h) / Math.max(1, px * px);
    const specks = Math.round(distress * 150 * Math.max(1, area) / (dscale * dscale));
    const scratch = Math.round(distress * 9);
    c.save();
    c.globalCompositeOperation = 'destination-out';
    c.fillStyle = '#000';
    for (let i = 0; i < specks; i++) {
      const x = hash3(seed, i * 3 + 1, 11) * w;
      const y = hash3(seed, i * 3 + 2, 12) * h;
      const r = px * (0.005 + 0.016 * hash3(seed, i * 3 + 3, 13)) / dscale;
      c.beginPath();
      c.ellipse(x, y, r * (0.7 + hash3(seed, i, 14) * 0.9), r, hash3(seed, i, 15) * Math.PI, 0, Math.PI * 2);
      c.fill();
    }
    c.strokeStyle = '#000';
    for (let i = 0; i < scratch; i++) {
      const x = hash3(seed, i, 21) * w;
      const y = hash3(seed, i, 22) * h;
      const len = px * (0.06 + 0.32 * hash3(seed, i, 23)) / dscale;
      const ang = -0.5 + hash3(seed, i, 24) * 1.0;
      c.lineWidth = Math.max(0.5, px * (0.0025 + 0.004 * hash3(seed, i, 25)) / dscale);
      c.beginPath();
      c.moveTo(x, y);
      c.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
      c.stroke();
    }
    c.restore();
  }
  const sp: TextSprite = { canvas: cv, w, h, ox, oy, px, adv, cap };
  // only keep sprites drawn with the real face (a fallback face is redrawn once the font loads)
  if (!spec.transient && canvasFontReady(font)) {
    cache.set(key, sp);
    cachedPx += w * h;
    while (cache.size > 1 && (cache.size > MAX || cachedPx > MAX_PX)) {
      const first = cache.keys().next().value as string;
      const old = cache.get(first);
      if (old) cachedPx -= old.w * old.h;
      cache.delete(first);
    }
  }
  return sp;
}

/** Clears every sprite (tests). */
export function clearTextSprites(): void {
  cache.clear();
  cachedPx = 0;
  metric.clear();
}

/** 0..1, deterministic for (seed, a, b). */
export function hash3(seed: number, a: number, b = 0): number {
  let h = (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(a | 0, 0x85ebca6b) ^ Math.imul(b | 0, 0xc2b2ae35)) >>> 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Stable small integer for a string (line keys in hashes). */
export function strHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const easeOutCubic = (u: number) => 1 - Math.pow(1 - clamp01(u), 3);
export const easeInOut = (u: number) => {
  const x = clamp01(u);
  return x * x * (3 - 2 * x);
};
