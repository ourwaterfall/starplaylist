/**
 * Word effects for ourplaylist v2 (Style tab > Effects): Word Extend, Word Pop and Liquid Drops.
 *
 * - Word Extend: on a long-held word ("love") the word stays put, once, solid; echo copies of it (or
 *   of its last letter: "loveeee") trail out to the left at 50 % opacity and keep gliding out, fading
 *   toward the tail, for as long as the word is sung, then ease away. A word echo.
 * - Word Pop: on a big word a quick scale pop (up, a small settle, rest) and a burst from the text:
 *   streaks and / or dots fly out on an ease-out and a shockwave ring expands and fades.
 * - Liquid Drops: drips ooze out of the letter bottoms (real stems, found from the word's own ink),
 *   pinch off and fall as stretched drops while the stub springs back (liquidDrip.ts).
 *
 * All three are OFF by default, so existing looks do not change; their settings live in the style's
 * own nested field (ourplaylist2), so old saves load unchanged and the save adds no Firestore keys.
 *
 * Each effect is a pure function of the lyric clock (preview = export) with continuous eased motion,
 * no stepped ticks. Cost per frame: the word is rendered ONCE into a cached sprite, the echoes are
 * 1:1 copies of it, the burst is one stroked path and one ring, the drips a few path fills.
 */
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { clamp01, dripAt, dripColumnsOf, pathDrip, pathDrop, type DripColumn } from './liquidDrip';

type Ctx = CanvasRenderingContext2D | ScratchCtx;

export type WordFxTrigger = 'long' | 'big' | 'all';
export const WORD_FX_TRIGGERS: readonly WordFxTrigger[] = ['long', 'big', 'all'];
export type WordExtendMode = 'echo' | 'letters';
export type WordExtendDir = 'left' | 'right' | 'both';
export type WordFxColorMode = 'text' | 'custom';
export type WordPopShape = 'streaks' | 'dots' | 'both';

export interface WordFxSettings {
  /** Word Extend: echo copies of a held word trail out and glide away. */
  wxOn: boolean;
  /** 'echo' = copies of the whole word, 'letters' = copies of its last letter ("loveeee"). */
  wxMode: WordExtendMode;
  /** Opacity of the copies, % (the reference look: 50). */
  wxOpacity: number;
  wxDirection: WordExtendDir;
  /** How many copies. */
  wxCount: number;
  /** Gap between copies, % of the cap height. */
  wxSpacing: number;
  /** How fast the copies glide out, % (0 = they stay put once out). */
  wxSpeed: number;
  /** How quickly the copies fade toward the tail, % (0 = all the same). */
  wxFalloff: number;
  wxTrigger: WordFxTrigger;
  /** 'long' trigger: a word held at least this long, s. */
  wxMinSec: number;
  /** Time the trail takes to stretch out, s. */
  wxRise: number;
  /** Word Pop: scale pop + burst on big words. */
  wpOn: boolean;
  wpTrigger: WordFxTrigger;
  /** Scale pop, % (100 = +18 %). */
  wpStrength: number;
  /** Streaks / dots in the burst. */
  wpCount: number;
  /** Burst reach, % of the word's cap height x 1.6. */
  wpSize: number;
  /** Burst length, s. */
  wpDuration: number;
  wpShape: WordPopShape;
  /** The expanding ring. */
  wpRing: boolean;
  wpColorMode: WordFxColorMode;
  wpColor: string;
  /** Liquid Drops: drips from the letter bottoms. */
  ldOn: boolean;
  ldTrigger: WordFxTrigger;
  /** How many letters drip, %. */
  ldAmount: number;
  /** Drip length before it falls, % (100 = 1.3 x cap height). */
  ldLength: number;
  /** Drip speed, %. */
  ldSpeed: number;
  /** Viscosity / gooeyness, %: thicker necks, bigger bulbs. */
  ldGoo: number;
  /** Drip width, % of the letter stem. */
  ldSize: number;
  /** Drops let go and fall (off: they hang and stretch). */
  ldFall: boolean;
  ldColorMode: WordFxColorMode;
  ldColor: string;
}

export const WORD_FX_DEFAULTS: WordFxSettings = {
  wxOn: false,
  wxMode: 'echo',
  wxOpacity: 50,
  wxDirection: 'left',
  wxCount: 6,
  wxSpacing: 55,
  wxSpeed: 100,
  wxFalloff: 60,
  wxTrigger: 'long',
  wxMinSec: 0.55,
  wxRise: 0.45,
  wpOn: false,
  wpTrigger: 'big',
  wpStrength: 100,
  wpCount: 14,
  wpSize: 100,
  wpDuration: 0.6,
  wpShape: 'streaks',
  wpRing: true,
  wpColorMode: 'text',
  wpColor: '#FFFFFF',
  ldOn: false,
  ldTrigger: 'all',
  ldAmount: 50,
  ldLength: 100,
  ldSpeed: 100,
  ldGoo: 60,
  ldSize: 100,
  ldFall: true,
  ldColorMode: 'text',
  ldColor: '#FFFFFF',
};

/** Slider ranges (the panel and the normaliser share them). */
export const WORD_FX_RANGES = {
  wxOpacity: [5, 100],
  wxCount: [1, 16],
  wxSpacing: [5, 150],
  wxSpeed: [0, 300],
  wxFalloff: [0, 100],
  wxMinSec: [0.1, 3],
  wxRise: [0.05, 2],
  wpStrength: [0, 200],
  wpCount: [4, 40],
  wpSize: [20, 300],
  wpDuration: [0.2, 2],
  ldAmount: [5, 100],
  ldLength: [20, 300],
  ldSpeed: [20, 300],
  ldGoo: [0, 100],
  ldSize: [30, 200],
} as const satisfies Partial<Record<keyof WordFxSettings, readonly [number, number]>>;

const HEX = /^#[0-9a-fA-F]{6}$/;
const pickOf = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);

/** The word-effect keys of a saved settings object, filled in and clamped (missing = default, off). */
export function wordFxFrom(r: Record<string, unknown>): WordFxSettings {
  const D = WORD_FX_DEFAULTS;
  const out = { ...D } as WordFxSettings;
  const o = out as unknown as Record<string, unknown>;
  for (const [k, [lo, hi]] of Object.entries(WORD_FX_RANGES) as Array<[keyof WordFxSettings, readonly [number, number]]>) {
    const v = r[k];
    o[k] = typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : D[k];
  }
  out.wxCount = Math.round(out.wxCount);
  out.wpCount = Math.round(out.wpCount);
  for (const k of ['wxOn', 'wpOn', 'wpRing', 'ldOn', 'ldFall'] as const) out[k] = typeof r[k] === 'boolean' ? (r[k] as boolean) : D[k];
  out.wxMode = pickOf(r.wxMode, ['echo', 'letters'] as const, D.wxMode);
  out.wxDirection = pickOf(r.wxDirection, ['left', 'right', 'both'] as const, D.wxDirection);
  out.wxTrigger = pickOf(r.wxTrigger, WORD_FX_TRIGGERS, D.wxTrigger);
  out.wpTrigger = pickOf(r.wpTrigger, WORD_FX_TRIGGERS, D.wpTrigger);
  out.ldTrigger = pickOf(r.ldTrigger, WORD_FX_TRIGGERS, D.ldTrigger);
  out.wpShape = pickOf(r.wpShape, ['streaks', 'dots', 'both'] as const, D.wpShape);
  out.wpColorMode = pickOf(r.wpColorMode, ['text', 'custom'] as const, D.wpColorMode);
  out.ldColorMode = pickOf(r.ldColorMode, ['text', 'custom'] as const, D.ldColorMode);
  out.wpColor = typeof r.wpColor === 'string' && HEX.test(r.wpColor) ? r.wpColor.toUpperCase() : D.wpColor;
  out.ldColor = typeof r.ldColor === 'string' && HEX.test(r.ldColor) ? r.ldColor.toUpperCase() : D.ldColor;
  return out;
}

export function anyWordFx(s: Pick<WordFxSettings, 'wxOn' | 'wpOn' | 'ldOn'>): boolean {
  return s.wxOn || s.wpOn || s.ldOn;
}

// ---- the word the renderer hands in --------------------------------------------------------------

export interface FxWord {
  /** Stable per word occurrence (line + word index): seeds the burst and the drips. */
  id: string;
  /** Identity of the drawn word (text, font, squeeze, colour): the sprite cache key. */
  spriteKey: string;
  /** The word's ink box in frame px. */
  box: { x0: number; x1: number; top: number; bottom: number };
  baseline: number;
  cap: number;
  color: string;
  /** When the word is sung (start) and when the voice ends it. */
  start: number;
  end: number;
  big: boolean;
  /** Paints the word at its place on screen, shifted by (ox, oy). */
  paint: (target: Ctx, ox: number, oy: number) => void;
  /** Its last letter's x range in frame px ('letters' mode). */
  lastLetter?: { x0: number; x1: number };
}

export function wordFxApplies(trigger: WordFxTrigger, w: Pick<FxWord, 'big' | 'start' | 'end'>, minSec: number): boolean {
  if (trigger === 'all') return true;
  if (trigger === 'big') return w.big;
  return w.end - w.start >= minSec - 1e-6;
}

// ---- cached word sprites ---------------------------------------------------------------------------

interface WordSprite {
  canvas: ScratchCanvas;
  /** Sprite origin relative to the word box's (x0, top). */
  ox: number;
  oy: number;
  w: number;
  h: number;
  pad: number;
}
const sprites = new Map<string, WordSprite | null>();

function wordSprite(word: FxWord): WordSprite | null {
  const bw = word.box.x1 - word.box.x0;
  const bh = word.box.bottom - word.box.top;
  const key = `${word.spriteKey}|${bw.toFixed(1)}x${bh.toFixed(1)}`;
  const hit = sprites.get(key);
  if (hit !== undefined) {
    sprites.delete(key);
    sprites.set(key, hit);
    return hit;
  }
  const pad = Math.ceil(word.cap * 0.25 + 2);
  const w = Math.max(1, Math.ceil(bw + pad * 2));
  const h = Math.max(1, Math.ceil(bh + pad * 2));
  let sp: WordSprite | null = null;
  if (w * h <= 6_000_000) {
    const cv = newCanvas(w, h);
    const c = cv?.getContext('2d') as ScratchCtx | null;
    if (cv && c) {
      c.save();
      word.paint(c, -(word.box.x0 - pad), -(word.box.top - pad));
      c.restore();
      c.setTransform(1, 0, 0, 1, 0, 0);
      sp = { canvas: cv, ox: -pad, oy: -pad, w, h, pad };
    }
  }
  sprites.set(key, sp);
  if (sprites.size > 24) sprites.delete(sprites.keys().next().value as string);
  return sp;
}

/** Drops the cached word sprites (fonts loaded, tests). */
export function clearWordFxCache(): void {
  sprites.clear();
}

// ---- hashing -------------------------------------------------------------------------------------

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rand(seed: number, i: number): number {
  let x = (seed ^ Math.imul(i + 1, 0x9e3779b1)) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b) >>> 0;
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35) >>> 0;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}
const easeOutCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);
const easeOutQuart = (x: number) => 1 - Math.pow(1 - clamp01(x), 4);
const smooth = (x: number) => {
  const u = clamp01(x);
  return u * u * (3 - 2 * u);
};

// ---- Word Extend ---------------------------------------------------------------------------------

/** How far out the trail is (0..1) and how strong (0..1) at t: grows over wxRise, eases away after the word ends. */
export function wordExtendEnvelope(s: Pick<WordFxSettings, 'wxRise'>, start: number, end: number, t: number): { reach: number; alpha: number } {
  if (t < start) return { reach: 0, alpha: 0 };
  const reach = easeOutCubic((t - start) / Math.max(0.05, s.wxRise));
  const fadeIn = smooth((t - start) / Math.max(0.05, s.wxRise * 0.6));
  const fadeOut = 1 - smooth((t - end) / 0.35);
  return { reach, alpha: Math.max(0, fadeIn * fadeOut) };
}

/**
 * The copies' positions (fractions of the trail, 0 = at the word, 1 = its tail) and their opacity
 * factors at t. With speed > 0 they flow out continuously (a copy that reaches the tail has faded to
 * nothing and comes back in under the word, so the loop never shows).
 */
export function wordExtendCopies(s: Pick<WordFxSettings, 'wxCount' | 'wxSpeed' | 'wxFalloff'>, start: number, t: number): Array<{ f: number; a: number }> {
  const n = Math.max(1, Math.round(s.wxCount));
  const flow = (s.wxSpeed / 100) * 0.55 * Math.max(0, t - start);
  const out: Array<{ f: number; a: number }> = [];
  const p = 0.4 + (s.wxFalloff / 100) * 2.6;
  for (let i = 0; i < n; i++) {
    const base = (i + 1) / n;
    const f = s.wxSpeed > 0 ? ((base + flow) % 1) || 1e-6 : base;
    // fades in as it leaves the word, out toward the tail
    const a = s.wxSpeed > 0 ? smooth(f / 0.14) * Math.pow(1 - f, p) : Math.pow(1 - i / n, p);
    out.push({ f, a });
  }
  return out;
}

function drawExtend(ctx: CanvasRenderingContext2D, word: FxWord, s: WordFxSettings, t: number): void {
  if (!wordFxApplies(s.wxTrigger, word, s.wxMinSec)) return;
  const env = wordExtendEnvelope(s, word.start, word.end, t);
  if (env.alpha <= 0.004) return;
  const sp = wordSprite(word);
  if (!sp) return;
  const gap = word.cap * (s.wxSpacing / 100);
  const n = Math.max(1, Math.round(s.wxCount));
  const len = gap * n * env.reach;
  const copies = wordExtendCopies(s, word.start, t);
  const dirs = s.wxDirection === 'both' ? [-1, 1] : [s.wxDirection === 'left' ? -1 : 1];
  const baseA = ctx.globalAlpha * (s.wxOpacity / 100) * env.alpha;
  // letters mode: copies of the last letter only, starting at the word's edge
  let sx = 0;
  let sw = sp.w;
  let lead = 0;
  if (s.wxMode === 'letters' && word.lastLetter) {
    sx = Math.max(0, Math.floor(word.lastLetter.x0 - word.box.x0 + sp.pad));
    sw = Math.max(1, Math.min(sp.w - sx, Math.ceil(word.lastLetter.x1 - word.lastLetter.x0)));
  }
  const X = word.box.x0 - sp.pad;
  const Y = word.box.top - sp.pad;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (const d of dirs) {
    if (s.wxMode === 'letters' && word.lastLetter) lead = d < 0 ? word.box.x0 - (X + sx) - sw : word.box.x1 - (X + sx);
    for (const c of copies) {
      const a = baseA * c.a;
      if (a <= 0.004) continue;
      const dx = d * len * c.f + lead;
      ctx.globalAlpha = a;
      if (sx === 0 && sw === sp.w) ctx.drawImage(sp.canvas as CanvasImageSource, X + dx, Y);
      else ctx.drawImage(sp.canvas as CanvasImageSource, sx, 0, sw, sp.h, X + sx + dx, Y, sw, sp.h);
    }
  }
  ctx.restore();
}

// ---- Word Pop ------------------------------------------------------------------------------------

/** The pop scale at t (1 at rest): up on an ease, a small settle below 1, back to rest; continuous. */
export function wordPopScale(s: Pick<WordFxSettings, 'wpOn' | 'wpStrength' | 'wpDuration' | 'wpTrigger'>, w: Pick<FxWord, 'big' | 'start' | 'end'>, t: number): number {
  if (!s.wpOn || !wordFxApplies(s.wpTrigger, w, 0.55)) return 1;
  const T = Math.max(0.12, s.wpDuration * 0.7);
  const p = (t - w.start) / T;
  if (p <= 0 || p >= 1) return 1;
  const amp = 0.18 * (s.wpStrength / 100);
  // a damped sine that starts and ends at exactly 1 with zero slope at the end
  return 1 + amp * Math.sin(Math.PI * 1.6 * p) * Math.exp(-3.2 * p) * (1 - p) * 1.9;
}

function drawPop(ctx: CanvasRenderingContext2D, word: FxWord, s: WordFxSettings, t: number): void {
  if (!wordFxApplies(s.wpTrigger, word, 0.55)) return;
  const dur = Math.max(0.1, s.wpDuration);
  const p = (t - word.start) / dur;
  if (p <= 0 || p >= 1) return;
  const color = s.wpColorMode === 'custom' ? s.wpColor : word.color;
  const seed = hashStr(word.id);
  const cx = (word.box.x0 + word.box.x1) / 2;
  const cy = (word.box.top + word.box.bottom) / 2;
  const hw = Math.max(word.cap * 0.5, (word.box.x1 - word.box.x0) / 2);
  const hh = Math.max(word.cap * 0.5, (word.box.bottom - word.box.top) / 2);
  const reach = word.cap * 1.6 * (s.wpSize / 100);
  const e = easeOutQuart(p);
  const fade = Math.pow(1 - p, 1.4);
  const n = Math.max(1, Math.round(s.wpCount));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  const base = ctx.globalAlpha;
  if (s.wpShape !== 'dots') {
    ctx.globalAlpha = base * fade;
    ctx.lineWidth = Math.max(1, word.cap * 0.06 * (1 - p * 0.7));
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const ang = ((i + 0.5 * rand(seed, i)) / n) * Math.PI * 2;
      const len = reach * (0.55 + 0.45 * rand(seed, i + 101));
      const ux = Math.cos(ang);
      const uy = Math.sin(ang);
      // start on the word's ellipse edge
      const r0x = hw * 1.04;
      const r0y = hh * 1.04;
      const head = len * e;
      const tail = len * Math.max(0, e - 0.42 * (1 - p));
      ctx.moveTo(cx + ux * (r0x + tail), cy + uy * (r0y + tail));
      ctx.lineTo(cx + ux * (r0x + head), cy + uy * (r0y + head));
    }
    ctx.stroke();
  }
  if (s.wpShape !== 'streaks') {
    ctx.globalAlpha = base * fade;
    ctx.beginPath();
    const m = s.wpShape === 'both' ? Math.ceil(n * 0.75) : n;
    for (let i = 0; i < m; i++) {
      const ang = ((i + 0.5 + 0.8 * rand(seed, i + 300)) / m) * Math.PI * 2;
      const len = reach * (0.7 + 0.6 * rand(seed, i + 401)) * e;
      const r = Math.max(0.8, word.cap * 0.06 * (0.6 + 0.8 * rand(seed, i + 501)) * (1 - p * 0.8));
      const x = cx + Math.cos(ang) * (hw * 1.04 + len);
      const y = cy + Math.sin(ang) * (hh * 1.04 + len);
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  if (s.wpRing) {
    const rp = easeOutCubic(p * 1.15);
    const ra = Math.pow(1 - clamp01(p * 1.15), 2) * 0.85;
    if (ra > 0.01) {
      ctx.globalAlpha = base * ra;
      ctx.lineWidth = Math.max(1, word.cap * 0.07 * (1 - rp * 0.8));
      ctx.beginPath();
      ctx.ellipse(cx, cy, hw * 1.05 + reach * 0.85 * rp, hh * 1.05 + reach * 0.85 * rp, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ---- Liquid Drops --------------------------------------------------------------------------------

/** The drips of one word: which baseline column, its period and phase (pure, seeded by the word id). */
export function wordDrips(word: Pick<FxWord, 'id'>, cols: readonly DripColumn[], s: Pick<WordFxSettings, 'ldAmount' | 'ldSpeed'>): Array<{ col: DripColumn; period: number; delay: number }> {
  if (!cols.length) return [];
  const seed = hashStr(word.id);
  const want = Math.max(1, Math.round(cols.length * (s.ldAmount / 100)));
  const order = cols.map((c, i) => ({ c, k: rand(seed, i + 7) })).sort((a, b) => a.k - b.k).slice(0, want);
  const sp = Math.max(0.2, s.ldSpeed / 100);
  return order.map((o, i) => ({ col: o.c, period: (1.5 + 0.9 * rand(seed, i + 31)) / sp, delay: (0.08 + 0.9 * rand(seed, i + 61)) / sp }));
}

function drawDrops(ctx: CanvasRenderingContext2D, word: FxWord, s: WordFxSettings, t: number, H: number): void {
  if (!wordFxApplies(s.ldTrigger, word, 0.55)) return;
  if (t < word.start) return;
  const sp = wordSprite(word);
  if (!sp) return;
  const baseRow = word.baseline - (word.box.top - sp.pad);
  const cols = dripColumnsOf(`${word.spriteKey}|${(word.box.x1 - word.box.x0).toFixed(0)}`, sp.canvas as never, sp.w, sp.h, baseRow, word.cap, sp.pad, sp.w - sp.pad);
  const drips = wordDrips(word, cols, s);
  if (!drips.length) return;
  const color = s.ldColorMode === 'custom' ? s.ldColor : word.color;
  const bw = word.box.x1 - word.box.x0;
  const goo = s.ldGoo / 100;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = color;
  ctx.beginPath();
  let any = false;
  for (const d of drips) {
    const local = t - word.start - d.delay;
    if (local <= 0) continue;
    // drips repeat while the word is up; with "fall" off they hang at full length
    const u = s.ldFall ? (local / d.period) % 1 : Math.min(0.6, local / d.period);
    const width = Math.max(1.5, d.col.width * word.cap * (s.ldSize / 100) * 0.85);
    const shape = { maxLen: word.cap * 1.3 * (s.ldLength / 100) * (0.75 + 0.5 * rand(hashStr(word.id), Math.round(d.col.at * 1000))), width, goo, gravity: word.cap * 14, period: d.period };
    const st = dripAt(u, shape);
    const x = word.box.x0 + d.col.at * bw;
    const y = word.baseline + d.col.below * word.cap - Math.max(0.5, word.cap * 0.01);
    if (st.root > 0.3) {
      pathDrip(ctx, x, y, st);
      any = true;
    }
    if (st.drop && y + st.drop.y - st.drop.ry < H) {
      ctx.moveTo(x + st.drop.rx, y + st.drop.y);
      pathDrop(ctx, x, y + st.drop.y, st.drop.rx, st.drop.ry);
      any = true;
    }
  }
  if (any) ctx.fill();
  ctx.restore();
}

// ---- entry points ----------------------------------------------------------------------------------

/** Effects that sit behind the word (the Word Extend copies). Call before drawing the word. */
export function drawWordFxBehind(ctx: CanvasRenderingContext2D, word: FxWord, s: WordFxSettings, t: number): void {
  if (s.wxOn) drawExtend(ctx, word, s, t);
}

/** Effects over / attached to the word (drips, burst). Call after drawing the word. */
export function drawWordFxFront(ctx: CanvasRenderingContext2D, word: FxWord, s: WordFxSettings, t: number, H: number): void {
  if (s.ldOn) drawDrops(ctx, word, s, t, H);
  if (s.wpOn) drawPop(ctx, word, s, t);
}
