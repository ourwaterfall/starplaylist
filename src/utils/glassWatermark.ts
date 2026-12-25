/**
 * Glass TikTok watermark, shared by Primo v1 / v2, primo v1 CD, kenn v1, rincvz v1, natlusmd v1,
 * evxlyrics v1, thunderclouds v1 / v2, ourplaylist v2 and riri v1 / v2 / v3.
 *
 * Measured on the reference (1000033482.mp4, 960 x 720, 30 fps; see work/wm/spec.md):
 *  - a glass ring (thin white rim, dark tinted disc, a specular arc top-left) with the white TikTok
 *    note inside, then the handle "@xxririxx" in Arial Narrow, white, an embossed dark shadow
 *    down-right on everything;
 *  - it sits "near the text": tucked into the gap between two lyric rows, left-aligned with the
 *    upper row (below / above the block when there is no gap), never on the lyrics;
 *  - a light sweep (a soft diagonal band leaning like "/") runs left to right across the ring, the
 *    note and the handle in ~0.62 s, ~0.27 s after a lyric line comes in.
 *
 * Everything is a function of the frame time and the lyric rectangles the style drew (lyricInk.ts),
 * so the live preview and the export draw the same pixels. The ring, note and handle are rendered
 * once into a cached sprite (with their mask); a frame costs one blit, plus a small gradient fill and
 * two blits while the sweep runs.
 */
import type { LyricAnimationStyle, LyricLine, LyricStyleConfig } from '../types/studio';
import { colorLuminance, type InkRect } from './lyricInk';
import { canvasFontReady } from './fonts';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { fillTiktokNote } from './tiktokLogo';

// ---- settings ----------------------------------------------------------------------------------

export type GlassWmPlace = 'auto' | 'below' | 'above';

export interface GlassWmSettings {
  /** Saved-settings version (not a setting). */
  v: number;
  /** Show the glass watermark. */
  on: boolean;
  /** The handle drawn after the TikTok note (blank = GLASS_WM_DEFAULT_USER). */
  user: string;
  /** auto = between two lyric rows when there is room, else under / over the block. */
  place: GlassWmPlace;
  /** % of the reference size (100 = the reference's handle height). */
  size: number;
  /** % opacity of the whole watermark. */
  opacity: number;
  /** The light sweep across the ring, note and handle. */
  sweep: boolean;
  /** % of the reference sweep speed (100 = 0.62 s across). */
  sweepSpeed: number;
}

export const GLASS_WM_VERSION = 1;
/** The handle in the reference video. */
export const GLASS_WM_DEFAULT_USER = '@xxririxx';

export const GLASS_WM_DEFAULTS: GlassWmSettings = {
  v: GLASS_WM_VERSION,
  on: true,
  user: '',
  place: 'auto',
  size: 100,
  opacity: 100,
  sweep: true,
  sweepSpeed: 100,
};

export const GLASS_WM_RANGES = {
  size: [40, 250],
  opacity: [10, 100],
  sweepSpeed: [25, 300],
} as const;

/** The styles that draw the glass watermark (the user's list; other styles never draw it). */
export const GLASS_WM_STYLES: readonly LyricAnimationStyle[] = [
  'editorial', // Primo v1
  'kinetic-flip', // Primo v2
  'primo-v1', // primo v1 CD
  'kenn-v1',
  'rincvz-v1',
  'natlusmd-v1',
  'evxlyrics-v1',
  'thunderclouds-v1',
  'thunderclouds-v2',
  'ourplaylist-v2',
  'riri-v1',
  'riri-v2',
  'riri-v3',
];

export function hasGlassWatermark(id: LyricAnimationStyle | string | undefined | null): boolean {
  return !!id && (GLASS_WM_STYLES as readonly string[]).includes(id);
}

function num(v: unknown, d: number, lo: number, hi: number): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
}

/** A clean handle: trimmed, one line, at most 32 characters, '@' in front. Blank stays blank. */
export function cleanGlassUser(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const s = raw.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 32);
  if (!s) return '';
  return s.startsWith('@') ? s : `@${s}`;
}

/**
 * The style's glass watermark settings with every field present and in range. Safe on anything a
 * save can hold (missing, older versions, wrong types): unknown keys are dropped, bad values fall
 * back to the defaults. Styles without the watermark are reported off.
 */
export function glassWmSettings(style: Pick<LyricStyleConfig, 'animationStyle' | 'glassWm'> | null | undefined): GlassWmSettings {
  const raw = (style && typeof style.glassWm === 'object' && style.glassWm) || {};
  const r = raw as Record<string, unknown>;
  const d = GLASS_WM_DEFAULTS;
  const place: GlassWmPlace = r.place === 'below' || r.place === 'above' || r.place === 'auto' ? r.place : d.place;
  return {
    v: GLASS_WM_VERSION,
    on: hasGlassWatermark(style?.animationStyle) && (typeof r.on === 'boolean' ? r.on : d.on),
    user: cleanGlassUser(r.user),
    place,
    size: Math.round(num(r.size, d.size, ...GLASS_WM_RANGES.size)),
    opacity: Math.round(num(r.opacity, d.opacity, ...GLASS_WM_RANGES.opacity)),
    sweep: typeof r.sweep === 'boolean' ? r.sweep : d.sweep,
    sweepSpeed: Math.round(num(r.sweepSpeed, d.sweepSpeed, ...GLASS_WM_RANGES.sweepSpeed)),
  };
}

/** What a save holds for the glass watermark: the resolved settings (always versioned and in range). */
export function migrateGlassWm(raw: unknown): GlassWmSettings {
  const s = glassWmSettings({ animationStyle: 'riri-v3', glassWm: raw as Partial<GlassWmSettings> });
  return s;
}

/** The handle drawn: the user's, else the reference's. */
export function glassWmText(s: Pick<GlassWmSettings, 'user'>): string {
  return cleanGlassUser(s.user) || GLASS_WM_DEFAULT_USER;
}

// ---- font --------------------------------------------------------------------------------------

/**
 * Arial Narrow where the device has it, else the bundled Liberation Sans Narrow (metric-compatible,
 * GPLv2 + font exception); "Glass Watermark Narrow" is an @font-face (index.css) that tries the
 * installed Arial Narrow first. Only the watermark uses it.
 */
export const GLASS_WM_FONT_STACK = '"Glass Watermark Narrow", "Arial Narrow", "ArialNarrow", "Liberation Sans Narrow", "Arial", sans-serif';

/** Canvas font strings to preload (preview / export) when the style shows the watermark. */
export function glassWatermarkFontLoads(style: Pick<LyricStyleConfig, 'animationStyle' | 'glassWm'> | null | undefined): string[] {
  if (!glassWmSettings(style).on) return [];
  return ['400 48px "Glass Watermark Narrow"', '400 48px "Liberation Sans Narrow"'];
}

// ---- geometry (in units of em, the handle's font size) -----------------------------------------

/**
 * Reference geometry at 960 x 720 (em = 25 px = 0.0347 of the frame's short side): ring outer
 * diameter 32 px, rim ~1.4 px, handle starts 6 px after the ring, x-height centred on the ring,
 * "@xxririxx" ~87 px wide (a little tracking over Arial Narrow).
 */
export const GLASS_WM_GEOM = {
  /** em as a fraction of the frame's short side at size 100. */
  emOfShort: 25 / 720,
  ringD: 1.28,
  rim: 0.058,
  gap: 0.24,
  /** Note ink height / ring diameter. */
  noteH: 0.58,
  /** Note width squeeze (the reference's note is narrower than the stock glyph). */
  noteSx: 0.9,
  /** Note centre offset (x, y) in ring diameters (the loop sits a little left / low). */
  noteDx: 0,
  noteDy: 0,
  /** Letter spacing in em (measured width 3.48 em for the reference handle). */
  track: 0.044,
  /** Baseline below the ring centre (em; measured 6.5 px at em 25: the x-height sits on the ring's middle). */
  baseDy: 0.26,
  /** Arial Narrow x-height (em). */
  xh: 0.519,
  shadow: { dx: 0.08, dy: 0.1, blur: 0.07 },
  /** Margin kept around lyrics (em). */
  clear: 0.22,
} as const;

export function glassWmEm(W: number, H: number, size: number): number {
  return Math.min(W, H) * GLASS_WM_GEOM.emOfShort * (size / 100);
}

// ---- sweep timing ------------------------------------------------------------------------------

export const GLASS_WM_SWEEP = {
  /** Seconds after a lyric line comes in. */
  delay: 0.27,
  /** Seconds across the watermark at speed 100. */
  dur: 0.62,
  /** A line that stays up sweeps again every this many seconds. */
  every: 3.2,
  /** Band half-width (em) and lean (radians from vertical, top ahead: "/"). */
  half: 0.42,
  lean: 0.36,
} as const;

/** Start of the lyric line on screen at t (the latest start <= t), or 0. */
export function lineAnchor(lines: readonly LyricLine[] | null | undefined, t: number): number {
  let a = 0;
  if (!Array.isArray(lines)) return a;
  for (const l of lines) {
    const s = l && typeof l.start === 'number' ? l.start : NaN;
    if (Number.isFinite(s) && s <= t && s > a) a = s;
  }
  return a;
}

/**
 * Sweep progress at time t: 0..1 while the band crosses (eased), null when it is not running.
 * Deterministic: depends only on t, the line anchor and the speed.
 */
export function sweepProgress(t: number, anchor: number, speedPct: number): number | null {
  const dur = GLASS_WM_SWEEP.dur / Math.max(0.25, speedPct / 100);
  const every = Math.max(GLASS_WM_SWEEP.every, dur + 0.4);
  const local = t - anchor - GLASS_WM_SWEEP.delay;
  if (local < 0) return null;
  const ph = local % every;
  if (ph > dur) return null;
  const x = ph / dur;
  // nearly steady speed across (measured ~156 px/s at 720p), softened a little at both ends
  return 0.8 * x + 0.2 * (0.5 - 0.5 * Math.cos(Math.PI * x));
}

// ---- placement ---------------------------------------------------------------------------------

export interface GlassWmBox {
  /** Left edge of the ring and the vertical centre of the watermark (frame px). */
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Row {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Lyric rectangles grouped into rows (rects sharing most of their height), top to bottom. */
export function groupRows(rects: readonly InkRect[]): Row[] {
  const sorted = rects.filter((r) => r.x1 > r.x0 && r.y1 > r.y0).slice().sort((a, b) => (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
  const rows: Row[] = [];
  for (const r of sorted) {
    const last = rows[rows.length - 1];
    if (last) {
      const ov = Math.min(last.y1, r.y1) - Math.max(last.y0, r.y0);
      const minH = Math.min(last.y1 - last.y0, r.y1 - r.y0);
      if (ov > minH * 0.45) {
        last.x0 = Math.min(last.x0, r.x0);
        last.x1 = Math.max(last.x1, r.x1);
        last.y0 = Math.min(last.y0, r.y0);
        last.y1 = Math.max(last.y1, r.y1);
        continue;
      }
    }
    rows.push({ ...r });
  }
  return rows;
}

function overlapArea(a: Row, b: Row): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * Where the watermark goes: "near the text" and never on it. `rects` are the lyric rectangles of
 * this frame (frame px). Returns null when no lyric is on screen.
 */
export function placeGlassWatermark(i: { W: number; H: number; w: number; h: number; em: number; rects: readonly InkRect[]; place: GlassWmPlace }): GlassWmBox | null {
  const { W, H, w, h, em } = i;
  const rows = groupRows(i.rects);
  if (!rows.length) return null;
  const pad = Math.min(W, H) * 0.03;
  const m = em * GLASS_WM_GEOM.clear;
  const block: Row = {
    x0: Math.min(...rows.map((r) => r.x0)),
    y0: Math.min(...rows.map((r) => r.y0)),
    x1: Math.max(...rows.map((r) => r.x1)),
    y1: Math.max(...rows.map((r) => r.y1)),
  };
  const first = rows[0];
  const last = rows[rows.length - 1];
  const cands: Array<{ x: number; y: number }> = [];
  const gap = () => {
    for (let k = 0; k + 1 < rows.length; k++) {
      const a = rows[k];
      const b = rows[k + 1];
      if (b.y0 - a.y1 >= h + m) cands.push({ x: a.x0 + em * 0.12, y: (a.y1 + b.y0) / 2 });
    }
  };
  const below = () => {
    cands.push({ x: last.x0, y: block.y1 + m + h / 2 });
    cands.push({ x: (block.x0 + block.x1) / 2 - w / 2, y: block.y1 + m + h / 2 });
  };
  const above = () => {
    cands.push({ x: first.x0, y: block.y0 - m - h / 2 });
    cands.push({ x: (block.x0 + block.x1) / 2 - w / 2, y: block.y0 - m - h / 2 });
  };
  if (i.place === 'above') {
    above();
    below();
    gap();
  } else if (i.place === 'below') {
    below();
    above();
    gap();
  } else {
    gap();
    below();
    above();
  }
  // beside the block, then the frame's corners (a frame full of lyrics, e.g. a giant word)
  const midY = (block.y0 + block.y1) / 2;
  cands.push({ x: block.x1 + m * 2, y: midY }, { x: block.x0 - m * 2 - w, y: midY });
  cands.push({ x: pad, y: H - pad - h / 2 }, { x: W - pad - w, y: H - pad - h / 2 }, { x: pad, y: pad + h / 2 }, { x: W - pad - w, y: pad + h / 2 });

  const inflated = rows.map((r) => ({ x0: r.x0 - m, y0: r.y0 - m * 0.6, x1: r.x1 + m, y1: r.y1 + m * 0.6 }));
  let best: GlassWmBox | null = null;
  let bestCost = Infinity;
  for (let k = 0; k < cands.length; k++) {
    const c = cands[k];
    const x = Math.max(pad, Math.min(W - pad - w, c.x));
    const y = Math.max(pad + h / 2, Math.min(H - pad - h / 2, c.y));
    const box: Row = { x0: x, y0: y - h / 2, x1: x + w, y1: y + h / 2 };
    const hit = inflated.reduce((a, r) => a + overlapArea(box, r), 0);
    if (hit <= 0) return { x, y, w, h };
    // fallback: the least covered spot (earlier candidates win ties)
    const cost = hit + k * 1e-3;
    if (cost < bestCost) {
      bestCost = cost;
      best = { x, y, w, h };
    }
  }
  return best;
}

// ---- tones -------------------------------------------------------------------------------------

/**
 * 'light' is the reference (white glass on a mid / dark background). 'ink' is its mirror for light
 * backgrounds (a cream, mint or white frame), where white would vanish: the same glass in deep navy.
 */
export type GlassTone = 'light' | 'ink';

interface TonePaint {
  text: string;
  rim: [string, string, string];
  inner: string;
  disc: [string, string, string];
  shadow: string;
}

const TONES: Record<GlassTone, TonePaint> = {
  light: {
    text: '#F3F6FF',
    rim: ['rgba(255, 255, 255, 0.78)', 'rgba(240, 242, 255, 0.55)', 'rgba(222, 224, 255, 0.42)'],
    inner: 'rgba(12, 12, 50, 0.16)',
    disc: ['rgba(255, 255, 255, 0.04)', 'rgba(18, 18, 60, 0.05)', 'rgba(10, 10, 46, 0.12)'],
    shadow: 'rgba(6, 8, 38, 0.86)',
  },
  ink: {
    text: '#17173A',
    rim: ['rgba(23, 23, 58, 0.85)', 'rgba(23, 23, 58, 0.7)', 'rgba(23, 23, 58, 0.55)'],
    inner: 'rgba(255, 255, 255, 0.22)',
    disc: ['rgba(255, 255, 255, 0.22)', 'rgba(23, 23, 58, 0.04)', 'rgba(23, 23, 58, 0.1)'],
    shadow: 'rgba(23, 23, 58, 0.28)',
  },
};

/** Which tone reads on this background (unknown backgrounds are treated as dark, like the reference). */
export function glassToneFor(bg: string | null | undefined): GlassTone {
  const l = colorLuminance(bg);
  return l !== null && l > 0.42 ? 'ink' : 'light';
}

// ---- sprite ------------------------------------------------------------------------------------

interface Sprite {
  /** The finished watermark (shadows, glass, note, handle). */
  base: ScratchCanvas;
  /** White silhouette of the rim, note and handle: where the sweep shines. */
  mask: ScratchCanvas;
  /** The mask softened: the sweep's faint bloom. */
  bloom: ScratchCanvas | null;
  /** Sprite px per frame px. */
  k: number;
  /** Sprite origin (frame px) relative to the ring's left edge / the vertical centre. */
  ox: number;
  oy: number;
  /** Size in frame px of the watermark's layout box (ring + gap + handle). */
  w: number;
  h: number;
  /** The text's left edge relative to the ring's left edge (frame px). */
  textX: number;
}

const SPRITES = new Map<string, Sprite>();
const measureCache = new Map<string, number>();
let fontKicked = false;

function kickFont(): void {
  if (fontKicked || typeof document === 'undefined') return;
  fontKicked = true;
  const f = (document as Document & { fonts?: FontFaceSet }).fonts;
  try {
    f?.load('400 48px "Glass Watermark Narrow"').catch(() => undefined);
  } catch {
    /* ignore */
  }
}

function setTrack(c: ScratchCtx, px: number): boolean {
  const cc = c as unknown as { letterSpacing?: string };
  if (typeof cc.letterSpacing !== 'string') return false;
  cc.letterSpacing = `${Math.round(px * 100) / 100}px`;
  return true;
}

/** Width of the handle (frame px) at font size em, with the watermark's tracking. */
export function glassTextWidth(ctx: ScratchCtx, text: string, em: number): number {
  const font = `400 ${em.toFixed(2)}px ${GLASS_WM_FONT_STACK}`;
  const ready = canvasFontReady(font);
  const key = `${font}|${text}|${ready}`;
  const hit = measureCache.get(key);
  if (hit !== undefined) return hit;
  ctx.save();
  ctx.font = font;
  setTrack(ctx, 0);
  const w = ctx.measureText(text).width + Math.max(0, Array.from(text).length - 1) * GLASS_WM_GEOM.track * em;
  ctx.restore();
  if (measureCache.size > 200) measureCache.clear();
  if (ready) measureCache.set(key, w);
  return w;
}

function drawHandle(c: ScratchCtx, text: string, x: number, base: number, em: number): void {
  const trackPx = GLASS_WM_GEOM.track * em;
  if (setTrack(c, trackPx)) {
    c.fillText(text, x, base);
    setTrack(c, 0);
    return;
  }
  // no letterSpacing support: place the characters one by one
  let px = x;
  for (const ch of Array.from(text)) {
    c.fillText(ch, px, base);
    px += c.measureText(ch).width + trackPx;
  }
}

/** Builds the watermark sprite for this handle, size and device scale. */
function buildSprite(text: string, em: number, k: number, ready: boolean, tone: GlassTone): Sprite | null {
  const G = GLASS_WM_GEOM;
  const P = TONES[tone];
  const probe = newCanvas(4, 4);
  const pc = probe?.getContext('2d') as ScratchCtx | null;
  if (!pc) return null;
  const tw = glassTextWidth(pc, text, em);
  const D = G.ringD * em;
  const textX = D + G.gap * em;
  const w = textX + tw;
  const h = D;
  const margin = Math.ceil(em * 0.45);
  const ox = margin;
  const oy = h / 2 + margin;
  const cw = Math.ceil((w + margin * 2) * k);
  const ch = Math.ceil((h + margin * 2) * k);
  const base = newCanvas(cw, ch);
  const mask = newCanvas(cw, ch);
  if (!base || !mask) return null;
  const b = base.getContext('2d') as ScratchCtx | null;
  const m = mask.getContext('2d') as ScratchCtx | null;
  if (!b || !m) return null;
  const font = `400 ${em.toFixed(2)}px ${GLASS_WM_FONT_STACK}`;
  const R = D / 2;
  const cx = ox + R;
  const cy = oy;
  const rim = Math.max(0.6, G.rim * em);
  const textBase = cy + G.baseDy * em;
  const noteH = D * G.noteH;
  const ncx = cx + D * G.noteDx;
  const ncy = cy + D * G.noteDy;

  // ---- the silhouette (rim, note, handle): shadows and sweep mask --------------------------------
  const silhouette = (c: ScratchCtx, color: string) => {
    c.fillStyle = color;
    c.strokeStyle = color;
    c.lineWidth = rim;
    c.beginPath();
    c.arc(cx, cy, R - rim / 2, 0, Math.PI * 2);
    c.stroke();
    fillTiktokNote(c, ncx, ncy, noteH, G.noteSx);
    c.font = font;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    drawHandle(c, text, ox + textX, textBase, em);
  };

  m.setTransform(k, 0, 0, k, 0, 0);
  silhouette(m, '#FFFFFF');

  b.setTransform(k, 0, 0, k, 0, 0);
  // 1) the glass disc: a faint see-through tint, a touch deeper toward the bottom-right
  const disc = b.createRadialGradient(cx - R * 0.35, cy - R * 0.4, R * 0.1, cx, cy, R);
  disc.addColorStop(0, P.disc[0]);
  disc.addColorStop(0.6, P.disc[1]);
  disc.addColorStop(1, P.disc[2]);
  b.fillStyle = disc;
  b.beginPath();
  b.arc(cx, cy, R - rim * 0.6, 0, Math.PI * 2);
  b.fill();
  // 2) embossed shadow of the rim, note and handle (down-right, soft, dark navy)
  b.save();
  b.shadowColor = P.shadow;
  b.shadowOffsetX = G.shadow.dx * em * k;
  b.shadowOffsetY = G.shadow.dy * em * k;
  b.shadowBlur = G.shadow.blur * em * k;
  // shadow only: the shape is drawn far off-canvas and its shadow lands here
  const off = 10000;
  b.shadowOffsetX += off * k;
  b.translate(-off, 0);
  silhouette(b, '#000000');
  b.restore();
  // 3) the rim: a thin light line, brighter top-left (where the light comes from), softer bottom-right
  const rg = b.createLinearGradient(cx - R, cy - R, cx + R, cy + R);
  rg.addColorStop(0, P.rim[0]);
  rg.addColorStop(0.5, P.rim[1]);
  rg.addColorStop(1, P.rim[2]);
  b.strokeStyle = rg;
  b.lineWidth = rim;
  b.beginPath();
  b.arc(cx, cy, R - rim / 2, 0, Math.PI * 2);
  b.stroke();
  // 4) glass detail: the rim's inner edge catches a faint dark line (the ring is a lens)
  b.save();
  b.lineWidth = rim * 1.6;
  b.strokeStyle = P.inner;
  b.beginPath();
  b.arc(cx, cy, R - rim * 1.9, 0, Math.PI * 2);
  b.stroke();
  b.restore();
  // 5) the note and the handle
  b.fillStyle = P.text;
  fillTiktokNote(b, ncx, ncy, noteH, G.noteSx);
  b.font = font;
  b.textAlign = 'left';
  b.textBaseline = 'alphabetic';
  drawHandle(b, text, ox + textX, textBase, em);

  // the sweep's bloom: the mask, softened once
  let bloom: ScratchCanvas | null = null;
  const bl = newCanvas(cw, ch);
  const bc = bl?.getContext('2d') as ScratchCtx | null;
  if (bl && bc && 'filter' in bc) {
    bc.filter = `blur(${Math.max(0.8, em * 0.2 * k).toFixed(2)}px)`;
    bc.drawImage(mask as CanvasImageSource, 0, 0);
    bc.drawImage(mask as CanvasImageSource, 0, 0);
    bc.filter = 'none';
    bloom = bl;
  }
  void ready;
  return { base, mask, bloom, k, ox, oy, w, h, textX };
}

function spriteFor(text: string, em: number, k: number, tone: GlassTone): Sprite | null {
  kickFont();
  const font = `400 ${em.toFixed(2)}px ${GLASS_WM_FONT_STACK}`;
  const ready = canvasFontReady(font);
  const key = `${text}|${em.toFixed(2)}|${k.toFixed(3)}|${ready ? 1 : 0}|${tone}`;
  const hit = SPRITES.get(key);
  if (hit) return hit;
  const sp = buildSprite(text, em, k, ready, tone);
  if (!sp) return null;
  if (SPRITES.size > 12) SPRITES.delete(SPRITES.keys().next().value as string);
  SPRITES.set(key, sp);
  return sp;
}

/** Layout size (frame px) of the watermark for this handle and em. */
export function glassWmSize(text: string, em: number): { w: number; h: number } {
  const probe = newCanvas(4, 4);
  const pc = probe?.getContext('2d') as ScratchCtx | null;
  const tw = pc ? glassTextWidth(pc, text, em) : text.length * em * 0.42;
  const D = GLASS_WM_GEOM.ringD * em;
  return { w: D + GLASS_WM_GEOM.gap * em + tw, h: D };
}

// ---- frame -------------------------------------------------------------------------------------

let sweepLayer: ScratchCanvas | null = null;

function sweepCanvas(w: number, h: number): ScratchCanvas | null {
  if (!sweepLayer || sweepLayer.width < w || sweepLayer.height < h) {
    sweepLayer = newCanvas(Math.max(w, sweepLayer?.width ?? 0), Math.max(h, sweepLayer?.height ?? 0));
  }
  return sweepLayer;
}

export interface GlassWmFrame {
  ctx: CanvasRenderingContext2D;
  /** Frame size (the renderLyricFrame width / height). */
  W: number;
  H: number;
  /** Lyric time (s). */
  t: number;
  style: LyricStyleConfig;
  lyrics: readonly LyricLine[];
  /** Lyric rectangles of this frame (frame px). */
  rects: readonly InkRect[];
  /** The flat background colour the style painted (picks the tone), when known. */
  bg?: string | null;
}

/** Where the watermark would be drawn this frame (frame px), or null. Exported for tests. */
export function glassWmPlacement(f: Omit<GlassWmFrame, 'ctx' | 't' | 'lyrics' | 'bg'>): (GlassWmBox & { em: number; text: string }) | null {
  const s = glassWmSettings(f.style);
  if (!s.on) return null;
  const em = glassWmEm(f.W, f.H, s.size);
  const text = glassWmText(s);
  const { w, h } = glassWmSize(text, em);
  const box = placeGlassWatermark({ W: f.W, H: f.H, w, h, em, rects: f.rects, place: s.place });
  return box ? { ...box, em, text } : null;
}

let lastFrame: { rects: readonly InkRect[]; box: GlassWmBox | null; sweep: number | null } = { rects: [], box: null, sweep: null };

/** The last frame's lyric rectangles, watermark box and sweep progress (tests / harness). */
export function glassWmLastFrame(): { rects: readonly InkRect[]; box: GlassWmBox | null; sweep: number | null } {
  return lastFrame;
}

/** Draws the glass watermark onto the finished frame. Returns its box (frame px) or null. */
export function drawGlassWatermark(f: GlassWmFrame): GlassWmBox | null {
  const s = glassWmSettings(f.style);
  lastFrame = { rects: f.rects, box: null, sweep: null };
  if (!s.on) return null;
  const p = glassWmPlacement(f);
  if (!p) return null;
  lastFrame = { rects: f.rects, box: { x: p.x, y: p.y, w: p.w, h: p.h }, sweep: null };
  const { ctx, W, H } = f;
  const kx = (ctx.canvas?.width || W) / W;
  const ky = (ctx.canvas?.height || H) / H;
  const k = Math.max(0.25, (kx + ky) / 2);
  const sp = spriteFor(p.text, p.em, k, glassToneFor(f.bg));
  if (!sp) return null;
  // whole device pixels: crisp edges, no shimmer as the lyric block drifts
  const dx = Math.round((p.x - sp.ox) * k);
  const dy = Math.round((p.y - sp.oy) * k);
  const alpha = s.opacity / 100;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.shadowColor = 'transparent';
  ctx.globalAlpha = alpha;
  ctx.drawImage(sp.base as CanvasImageSource, dx, dy);

  const prog = s.sweep ? sweepProgress(f.t, lineAnchor(f.lyrics, f.t), s.sweepSpeed) : null;
  lastFrame.sweep = prog;
  if (prog !== null) {
    const bw = sp.base.width;
    const bh = sp.base.height;
    const L = sweepCanvas(bw, bh);
    const lc = L?.getContext('2d') as ScratchCtx | null;
    if (L && lc) {
      const em = p.em * k;
      const half = GLASS_WM_SWEEP.half * em;
      const lean = Math.tan(GLASS_WM_SWEEP.lean);
      // the band's centre line crosses the sprite's mid-height at bx, from before the ring to past the handle
      const x0 = sp.ox * k - half * 0.5;
      const x1 = (sp.ox + sp.w) * k + half * 0.5;
      const bx = x0 + (x1 - x0) * prog;
      const midY = sp.oy * k;
      lc.save();
      lc.setTransform(1, 0, 0, 1, 0, 0);
      lc.globalCompositeOperation = 'source-over';
      lc.globalAlpha = 1;
      lc.clearRect(0, 0, L.width, L.height);
      // a soft band leaning like "/": gradient across the band, skewed so its top is ahead
      lc.setTransform(1, 0, -lean, 1, lean * midY, 0);
      const g = lc.createLinearGradient(bx - half, 0, bx + half, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.35, 'rgba(255,255,255,0.55)');
      g.addColorStop(0.5, 'rgba(255,255,255,1)');
      g.addColorStop(0.65, 'rgba(255,255,255,0.55)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      lc.fillStyle = g;
      lc.fillRect(bx - half * 1.2 - bh, 0, half * 2.4 + bh * 2, bh);
      lc.setTransform(1, 0, 0, 1, 0, 0);
      // the glint is strongest low on the letters (reference): fade the band toward the top
      const fadeTop = () => {
        const v = lc.createLinearGradient(0, midY - sp.h * k * 0.5, 0, midY + sp.h * k * 0.5);
        v.addColorStop(0, 'rgba(0,0,0,0.45)');
        v.addColorStop(0.6, 'rgba(0,0,0,0.9)');
        v.addColorStop(1, 'rgba(0,0,0,1)');
        lc.globalCompositeOperation = 'destination-in';
        lc.fillStyle = v;
        lc.fillRect(0, 0, bw, bh);
        lc.globalCompositeOperation = 'source-over';
      };
      fadeTop();
      // the bloom first (soft halo), then the band on the shapes themselves
      if (sp.bloom) {
        lc.globalCompositeOperation = 'destination-in';
        lc.drawImage(sp.bloom as CanvasImageSource, 0, 0);
        ctx.globalAlpha = alpha;
        ctx.drawImage(L as CanvasImageSource, 0, 0, bw, bh, dx, dy, bw, bh);
        // band again for the sharp pass
        lc.globalCompositeOperation = 'source-over';
        lc.clearRect(0, 0, L.width, L.height);
        lc.setTransform(1, 0, -lean, 1, lean * midY, 0);
        lc.fillStyle = g;
        lc.fillRect(bx - half * 1.2 - bh, 0, half * 2.4 + bh * 2, bh);
        lc.setTransform(1, 0, 0, 1, 0, 0);
        fadeTop();
      }
      lc.globalCompositeOperation = 'destination-in';
      lc.drawImage(sp.mask as CanvasImageSource, 0, 0);
      lc.restore();
      ctx.globalAlpha = alpha;
      ctx.drawImage(L as CanvasImageSource, 0, 0, bw, bh, dx, dy, bw, bh);
    }
  }
  ctx.restore();
  return { x: p.x, y: p.y, w: p.w, h: p.h };
}

/** Drops cached sprites (tests, font changes). */
export function resetGlassWmCache(): void {
  SPRITES.clear();
  measureCache.clear();
  sweepLayer = null;
}
