/**
 * Text shadow: one reusable setting for any style's lyrics and watermark.
 *
 * Settings are stored per style (e.g. `style.ourplaylist.textShadow`), validated by
 * `sanitizeTextShadow`, and turned into pixels for one frame size by `resolveTextShadow`.
 *
 * Drawing is built for budget phones:
 * - big lyric text: `ShadowSpriteCache` paints the glyphs once into a small offscreen sprite (at
 *   reduced resolution when blurred, since a blur hides the detail anyway), blurs it once, cuts the
 *   glyphs themselves out of it, and keeps it until the text changes (new word, new line, new size).
 *   Each frame then costs one drawImage, never a per-frame big blur.
 * - the watermark uses the same sprites (tiny, rebuilt only while it moves or types).
 *
 * The shadow is always drawn UNDER the text with a normal blend and never under the glyphs
 * themselves (knocked out), so a style's difference / invert text still inverts against the
 * picture exactly as before. Preview and export run the same code.
 */

export type TextShadowPreset = 'none' | 'soft' | 'strong' | 'glow' | 'hard' | 'long' | 'custom';
export type TextShadowKind = 'drop' | 'long';

export interface TextShadowSettings {
  /** The Easy-mode pick; 'custom' once a value is changed in Full settings. */
  preset: TextShadowPreset;
  kind: TextShadowKind;
  color: string;
  /** 0-100 %. */
  opacity: number;
  /** Softness, px at 720p (CSS blur radius). */
  blur: number;
  /** Direction in degrees: 0 = right, 90 = down. */
  angle: number;
  /** Offset (drop) or length (long shadow), px at 720p. */
  distance: number;
  /** Grows the shadow like a stroke, px at 720p. */
  spread: number;
  /** Shadow on the lyrics. */
  lyrics: boolean;
  /** Shadow on the watermark (off = the watermark keeps the style's usual look). */
  watermark: boolean;
}

type Look = Pick<TextShadowSettings, 'kind' | 'color' | 'opacity' | 'blur' | 'angle' | 'distance' | 'spread'>;

export const TEXT_SHADOW_PRESETS: Record<Exclude<TextShadowPreset, 'custom'>, Look> = {
  none: { kind: 'drop', color: '#000000', opacity: 0, blur: 8, angle: 90, distance: 3, spread: 0 },
  soft: { kind: 'drop', color: '#000000', opacity: 55, blur: 10, angle: 90, distance: 3, spread: 0 },
  strong: { kind: 'drop', color: '#000000', opacity: 85, blur: 6, angle: 90, distance: 5, spread: 2 },
  glow: { kind: 'drop', color: '#FFFFFF', opacity: 70, blur: 14, angle: 90, distance: 0, spread: 1 },
  hard: { kind: 'drop', color: '#000000', opacity: 100, blur: 0, angle: 45, distance: 5, spread: 0 },
  long: { kind: 'long', color: '#000000', opacity: 60, blur: 0, angle: 45, distance: 22, spread: 0 },
};

export const TEXT_SHADOW_PRESET_LIST: Array<[Exclude<TextShadowPreset, 'custom'>, string]> = [
  ['none', 'None'],
  ['soft', 'Soft'],
  ['strong', 'Strong'],
  ['glow', 'Glow'],
  ['hard', 'Hard drop'],
  ['long', 'Long shadow'],
];

export const TEXT_SHADOW_DEFAULTS: TextShadowSettings = { preset: 'none', ...TEXT_SHADOW_PRESETS.none, lyrics: true, watermark: false };

const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toUpperCase() : d);

/** A saved shadow block with every field validated; missing / broken = None (no change to the look). */
export function sanitizeTextShadow(raw: unknown): TextShadowSettings {
  if (!raw || typeof raw !== 'object') return { ...TEXT_SHADOW_DEFAULTS };
  const r = raw as Record<string, unknown>;
  const presets = ['none', 'soft', 'strong', 'glow', 'hard', 'long', 'custom'] as const;
  const preset = presets.includes(r.preset as TextShadowPreset) ? (r.preset as TextShadowPreset) : 'none';
  const base: Look = preset === 'custom' ? TEXT_SHADOW_PRESETS.soft : TEXT_SHADOW_PRESETS[preset];
  return {
    preset,
    kind: r.kind === 'long' || r.kind === 'drop' ? r.kind : base.kind,
    color: hex(r.color, base.color),
    opacity: num(r.opacity, 0, 100, base.opacity),
    blur: num(r.blur, 0, 40, base.blur),
    angle: num(r.angle, 0, 360, base.angle),
    distance: num(r.distance, 0, 60, base.distance),
    spread: num(r.spread, 0, 12, base.spread),
    lyrics: typeof r.lyrics === 'boolean' ? r.lyrics : TEXT_SHADOW_DEFAULTS.lyrics,
    watermark: typeof r.watermark === 'boolean' ? r.watermark : TEXT_SHADOW_DEFAULTS.watermark,
  };
}

/** Easy mode: pick a preset (keeps the lyrics / watermark switches). */
export function applyTextShadowPreset(s: TextShadowSettings, preset: Exclude<TextShadowPreset, 'custom'>): TextShadowSettings {
  return { ...s, ...TEXT_SHADOW_PRESETS[preset], preset };
}

/** Full settings: change one value; the pick becomes 'custom' (None turns into a visible Soft start). */
export function editTextShadow(s: TextShadowSettings, patch: Partial<Look>): TextShadowSettings {
  const start = s.preset === 'none' && patch.opacity === undefined ? { ...s, ...TEXT_SHADOW_PRESETS.soft } : s;
  return { ...start, ...patch, preset: 'custom' };
}

export function textShadowVisible(s: TextShadowSettings): boolean {
  return s.preset !== 'none' && s.opacity > 0;
}

/** A shadow in pixels for one frame size. */
export interface ResolvedTextShadow {
  color: string;
  /** 0-1. */
  alpha: number;
  blurPx: number;
  spreadPx: number;
  /** Offsets the glyph mask is stamped at (one for a drop shadow, a run for a long shadow). */
  offsets: Array<{ x: number; y: number }>;
  /** Cache key part (rounded). */
  key: string;
}

/** Pixels for a frame `height` px tall (values are px at 720p); null when nothing would show. */
export function resolveTextShadow(s: TextShadowSettings, height: number): ResolvedTextShadow | null {
  if (!textShadowVisible(s)) return null;
  const k = Math.max(0.1, height / 720);
  const a = (s.angle * Math.PI) / 180;
  const dist = s.distance * k;
  const ux = Math.cos(a);
  const uy = Math.sin(a);
  const offsets: Array<{ x: number; y: number }> = [];
  if (s.kind === 'long' && dist > 0.5) {
    // one stamp per ~1.5 px of length (capped), so the run reads solid without many draws
    const steps = Math.max(2, Math.min(48, Math.ceil(dist / 1.5)));
    for (let i = 1; i <= steps; i++) offsets.push({ x: (ux * dist * i) / steps, y: (uy * dist * i) / steps });
  } else offsets.push({ x: ux * dist, y: uy * dist });
  const r: Omit<ResolvedTextShadow, 'key'> = {
    color: s.color,
    alpha: s.opacity / 100,
    blurPx: s.blur * k,
    spreadPx: s.spread * k,
    offsets,
  };
  return { ...r, key: [s.kind, s.color, s.opacity, r.blurPx.toFixed(1), r.spreadPx.toFixed(1), dist.toFixed(1), s.angle].join(',') };
}

// ---- drawing -----------------------------------------------------------------------------------

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

function makeCanvas(w: number, h: number): AnyCanvas | null {
  try {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      return c;
    }
  } catch {
    // no canvas here (tests)
  }
  return null;
}

let filterOk: boolean | null = null;
function canFilter(c: Ctx2D): boolean {
  if (filterOk !== null) return filterOk;
  try {
    c.filter = 'blur(2px)';
    filterOk = c.filter === 'blur(2px)';
    c.filter = 'none';
  } catch {
    filterOk = false;
  }
  return filterOk;
}

/** Sprite resolution for a blur: blurred shadows are built smaller (a blur hides the detail). */
export function shadowSpriteQuality(blurPx: number): number {
  if (blurPx >= 16) return 0.35;
  if (blurPx >= 6) return 0.5;
  return 1;
}

/** Extra room a shadow needs around the glyph box. */
export function shadowPad(r: ResolvedTextShadow): { left: number; right: number; top: number; bottom: number } {
  const g = r.blurPx * 2 + r.spreadPx + 2;
  let minX = 0;
  let maxX = 0;
  let minY = 0;
  let maxY = 0;
  for (const o of r.offsets) {
    minX = Math.min(minX, o.x);
    maxX = Math.max(maxX, o.x);
    minY = Math.min(minY, o.y);
    maxY = Math.max(maxY, o.y);
  }
  return { left: g - minX, right: g + maxX, top: g - minY, bottom: g + maxY };
}

export interface ShadowSprite {
  canvas: AnyCanvas;
  /** Frame position and size the sprite covers. */
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Glyph painter: draws the text in FRAME coordinates on `c`, in any colour (the sprite recolours it).
 * Relative painters draw in the transform the builder set; `absolute` painters set their own
 * transforms and add `ox` / `oy` to every frame position instead (the sprite is then built at full
 * resolution).
 */
export type GlyphPainter = (c: Ctx2D, ox: number, oy: number) => void;

/** Builds a shadow sprite for glyphs inside `box` (frame px). Pure canvas work; null without canvas. */
export function buildShadowSprite(
  box: { left: number; top: number; right: number; bottom: number },
  r: ResolvedTextShadow,
  paint: GlyphPainter,
  opts: { absolute?: boolean } = {}
): ShadowSprite | null {
  const pad = shadowPad(r);
  const x = Math.floor(box.left - pad.left);
  const y = Math.floor(box.top - pad.top);
  const w = Math.ceil(box.right + pad.right) - x;
  const h = Math.ceil(box.bottom + pad.bottom) - y;
  if (!(w > 0 && h > 0)) return null;
  let q = opts.absolute ? 1 : shadowSpriteQuality(r.blurPx);
  // never a huge sprite (4K exports): cap the longer side
  if (!opts.absolute) q = Math.min(q, 2048 / Math.max(w, h));
  else if (Math.max(w, h) > 4096) return null;
  const sw = Math.max(1, Math.ceil(w * q));
  const sh = Math.max(1, Math.ceil(h * q));
  const mask = makeCanvas(sw, sh);
  const out = makeCanvas(sw, sh);
  if (!mask || !out) return null;
  const m = mask.getContext('2d') as Ctx2D | null;
  const o = out.getContext('2d') as Ctx2D | null;
  if (!m || !o) return null;
  const glyphs = (c: Ctx2D) => {
    c.save();
    if (opts.absolute) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      paint(c, -x, -y);
    } else {
      c.setTransform(q, 0, 0, q, -x * q, -y * q);
      paint(c, 0, 0);
    }
    c.restore();
  };
  // 1. glyph mask, recoloured to the shadow colour (keeps the glyphs' own alpha)
  glyphs(m);
  m.setTransform(1, 0, 0, 1, 0, 0);
  m.globalAlpha = 1;
  m.globalCompositeOperation = 'source-in';
  m.fillStyle = r.color;
  m.fillRect(0, 0, sw, sh);
  m.globalCompositeOperation = 'source-over';
  // spread: grow the mask like a stroke by stamping it around a circle (built once per sprite)
  let src: AnyCanvas = mask;
  const spread = r.spreadPx * q;
  if (spread > 0.3) {
    const grown = makeCanvas(sw, sh);
    const gc = grown?.getContext('2d') as Ctx2D | null | undefined;
    if (grown && gc) {
      const rings = spread > 3 ? [spread / 2, spread] : [spread];
      gc.drawImage(mask as CanvasImageSource, 0, 0);
      for (const rad of rings) {
        const n = rad > 3 ? 16 : 8;
        for (let k = 0; k < n; k++) gc.drawImage(mask as CanvasImageSource, Math.cos((k / n) * Math.PI * 2) * rad, Math.sin((k / n) * Math.PI * 2) * rad);
      }
      src = grown;
    }
  }
  // 2. stamp it at every offset, blurred once
  const blur = r.blurPx * q;
  o.setTransform(1, 0, 0, 1, 0, 0);
  const useFilter = blur > 0.3 && canFilter(o);
  if (useFilter) o.filter = `blur(${blur.toFixed(2)}px)`;
  const OFF = 40000;
  if (blur > 0.3 && !useFilter) {
    // no ctx.filter (old Safari): the canvas shadow of an off-canvas copy is the blur
    o.shadowColor = r.color;
    o.shadowBlur = blur * 2;
    o.shadowOffsetY = 0;
  }
  for (const off of r.offsets) {
    if (blur > 0.3 && !useFilter) {
      o.shadowOffsetX = OFF;
      o.drawImage(src as CanvasImageSource, off.x * q - OFF, off.y * q);
    } else o.drawImage(src as CanvasImageSource, off.x * q, off.y * q);
  }
  if (useFilter) o.filter = 'none';
  o.shadowColor = 'rgba(0,0,0,0)';
  o.shadowBlur = 0;
  o.shadowOffsetX = 0;
  // 3. never under the glyphs: a difference / invert text keeps inverting the picture, not the shadow
  o.globalCompositeOperation = 'destination-out';
  o.drawImage(mask as CanvasImageSource, 0, 0);
  o.globalCompositeOperation = 'source-over';
  return { canvas: out, x, y, w, h };
}

/** Draws a sprite in the caller's frame coordinates (the transform the glyph box was measured in). */
export function drawShadowSprite(ctx: CanvasRenderingContext2D, sp: ShadowSprite, alpha: number): void {
  if (alpha <= 0.003) return;
  ctx.save();
  ctx.filter = 'none';
  ctx.shadowColor = 'rgba(0,0,0,0)';
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(sp.canvas as CanvasImageSource, sp.x, sp.y, sp.w, sp.h);
  ctx.restore();
}

/** Keeps the last few sprites by key (a line's states repeat frame after frame). */
export class ShadowSpriteCache {
  private map = new Map<string, ShadowSprite | null>();
  builds = 0;
  constructor(private max = 6) {}
  get(key: string, build: () => ShadowSprite | null): ShadowSprite | null {
    if (this.map.has(key)) {
      const hit = this.map.get(key) ?? null;
      this.map.delete(key);
      this.map.set(key, hit);
      return hit;
    }
    const sp = build();
    this.builds++;
    this.map.set(key, sp);
    while (this.map.size > this.max) {
      const first = this.map.keys().next().value as string;
      this.map.delete(first);
    }
    return sp;
  }
  clear(): void {
    this.map.clear();
  }
}
