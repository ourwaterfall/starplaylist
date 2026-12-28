/**
 * ourplaylist v2 "Electric border" and "Lightning" effects (2026-12-27): settings, defaults and
 * sanitizers. Both trace the elements picked in "Apply to" (the lyric text, the watermark, the bottom
 * symbol, the corner symbols) like Star border / Electric / Fire (op2EdgeFx.ts), share their Colour
 * mode and Distance, and are saved per style in `style.ourplaylist2.electricBorder` / `.lightning`.
 *
 *  - Electric border is a port of the React ElectricBorder component (a WebGL2 shader: electric
 *    strands running along a rounded border, with arcs, a hover hot spot and click surges). Its
 *    border is the element's own outline (or a rounded box, the source's shape).
 *  - Lightning is a port of the React Lightning component (a WebGL2 shader: fbm-warped bolts with
 *    branches and flicker, pointer heat and click strikes). Here the bolts run along each element's
 *    outline, and a strike comes down onto the outline from outside it.
 *
 * The source components react to the mouse; here every reaction is an optional, off-by-default
 * trigger on the song time (new line / every word / timer), so the preview and the export match.
 */
import { EDGE_FX_COLORS, EDGE_FX_TARGETS, type EdgeFxColors, type EdgeFxTarget, type EdgeFxTrigger } from './op2EdgeFx';

export type BoltQuality = 'low' | 'medium' | 'high';

// ---- Electric border -------------------------------------------------------------------------------

export interface ElectricBorderSettings {
  on: boolean;
  targets: EdgeFxTarget[];
  /** Along each element's own shape (glyphs / symbol outline) or round a rounded box (the source's border). */
  outline: 'shape' | 'box';
  /** Colour mode (as Star border): match the screen's inverting colours, own colours, or own colours inverting with the screen. */
  colors: EdgeFxColors;
  /** Source `color` '#7df9ff' (the core is this colour lifted 55 % toward white, as in the source). */
  color: string;
  /** Source `glowColor` (default: the same as `color`). */
  glowOwn: boolean;
  glowColor: string;
  /** Source props: speed 1, chaos 0.5, spread 0.6, thickness 1.5, strands 3, glow 0.6, intensity 0.8, arcs 1, flicker 0.5. */
  speed: number;
  chaos: number;
  spread: number;
  thickness: number;
  strands: number;
  glow: number;
  intensity: number;
  arcs: number;
  flicker: number;
  /** Source `borderRadius` 24 (box outline), px at 360 px. */
  radius: number;
  /**
   * Distance (the source's `offset`), px at 360 px frame width: 0 = the strands hug the outline. The
   * source's strands wander up to ~20 px off their border; the wander is scaled to stay within about
   * the distance (see `electricBorderHug`), so the default 0.5 keeps them on the edge.
   */
  distance: number;
  /** Source `intro`: the strands run in from the top when an element appears (0.9 s). */
  intro: boolean;
  /** Hot spot on each trigger (the source's hover heat, `interactive`); off by default. */
  hotSpot: boolean;
  /** Source cursorRadius 90, px at 360. */
  cursorRadius: number;
  /** Surges on each trigger (the source's click: a pulse runs both ways round the border, with an arc); off by default. */
  surges: boolean;
  trigger: EdgeFxTrigger;
  every: number;
  /** Render resolution in the editor preview (the export always renders sharp). */
  quality: BoltQuality;
}

export const ELECTRIC_BORDER_DEFAULTS: ElectricBorderSettings = {
  on: false,
  targets: ['text'],
  outline: 'shape',
  colors: 'match',
  color: '#7df9ff',
  glowOwn: false,
  glowColor: '#7df9ff',
  speed: 1,
  chaos: 0.5,
  spread: 0.6,
  thickness: 1.5,
  strands: 3,
  glow: 0.6,
  intensity: 0.8,
  arcs: 1,
  flicker: 0.5,
  radius: 24,
  distance: 0.5,
  intro: true,
  hotSpot: false,
  cursorRadius: 90,
  surges: false,
  trigger: 'line',
  every: 4,
  quality: 'medium',
};

export const ELECTRIC_BORDER_RANGES = {
  speed: [0, 5],
  chaos: [0, 2],
  spread: [0, 2],
  thickness: [0.25, 6],
  strands: [1, 6],
  glow: [0, 3],
  intensity: [0, 3],
  arcs: [0, 4],
  flicker: [0, 1],
  radius: [0, 60],
  distance: [0, 40],
  cursorRadius: [10, 300],
  every: [0.5, 20],
} as const;

/**
 * Electric border "Distance" (CSS px): the source's strands wander off the border by about
 * (spread x 22 + chaos x 4.5) x 1.35 px. `hug` scales that wander so it stays within about the distance
 * (+ 1.5 px of crackle, so the strands still crackle at 0), `level` puts the strands' centre line half the distance out from the outline.
 * A big distance gives back the source's full wander (hug 1).
 */
export function electricBorderHug(distance: number, spread: number, chaos: number): { hug: number; level: number } {
  const d = Math.max(0, distance);
  const wander = (Math.max(0, spread) * 22 + Math.max(0, chaos) * 4.5) * 1.35;
  const hug = wander > 1e-6 ? Math.min(1, (d + 1.5) / wander) : 1;
  return { hug, level: d * 0.5 };
}

// ---- Lightning ---------------------------------------------------------------------------------------

export interface LightningSettings {
  on: boolean;
  targets: EdgeFxTarget[];
  colors: EdgeFxColors;
  /** Source `color` '#4d6bff' (custom modes). */
  color: string;
  /** Source props: bolts 1, spread 0.6, branches 0.5, xOffset 0, angle 0, size 1, thickness 1, glow 1, intensity 1, speed 1, flicker 0.6. */
  bolts: number;
  spread: number;
  branches: number;
  /** Moves the bolts out (+) or in (-) from the outline, in bolt-scale units (source `xOffset`, across the canvas). */
  xOffset: number;
  /** Turns the pattern round the outline, degrees of a lap (source `angle`, the bolts' tilt). */
  angle: number;
  size: number;
  thickness: number;
  glow: number;
  intensity: number;
  speed: number;
  flicker: number;
  /** Source `fade`: fades the light out with distance from the outline (the source fades toward the canvas edges). */
  fade: number;
  opacity: number;
  paused: boolean;
  /** Source `intro`: the bolts sweep in round the outline when an element appears (0.42 s). */
  intro: boolean;
  /** Bolt scale, % (the source's unit is half the canvas height; here an eighth of the element's size). */
  scale: number;
  /** Distance from the outline, px at 360 (0 = on the edge); the bolts' big swings are kept within about it. */
  distance: number;
  /** Hot spot on each trigger (the source's pointer heat, `mouseInteraction`); off by default. */
  hotSpot: boolean;
  /** Source `mouseStrength` 1. */
  hotStrength: number;
  /** Strikes on each trigger (the source's `clickStrike`): a bolt comes down onto the outline; off by default. */
  strikes: boolean;
  trigger: EdgeFxTrigger;
  every: number;
  quality: BoltQuality;
}

export const LIGHTNING_DEFAULTS: LightningSettings = {
  on: false,
  targets: ['text'],
  colors: 'match',
  color: '#4d6bff',
  bolts: 1,
  spread: 0.6,
  branches: 0.5,
  xOffset: 0,
  angle: 0,
  size: 1,
  thickness: 1,
  glow: 1,
  intensity: 1,
  speed: 1,
  flicker: 0.6,
  fade: 0,
  opacity: 1,
  paused: false,
  intro: true,
  scale: 100,
  distance: 0.5,
  hotSpot: false,
  hotStrength: 1,
  strikes: false,
  trigger: 'line',
  every: 4,
  quality: 'medium',
};

export const LIGHTNING_RANGES = {
  bolts: [1, 4],
  spread: [0, 2],
  branches: [0, 1],
  xOffset: [-2, 2],
  angle: [-180, 180],
  size: [0.05, 4],
  thickness: [0, 6],
  glow: [0.01, 3],
  intensity: [0, 3],
  speed: [0, 5],
  flicker: [0, 1],
  fade: [0, 1],
  opacity: [0, 1],
  scale: [25, 400],
  distance: [0, 40],
  hotStrength: [0, 3],
  every: [0.5, 20],
} as const;

/**
 * Lightning geometry for one piece (CSS px): `unit` = px per source uv unit (an eighth of the
 * element's working size x scale, 6 - 80 px), `hug` scales the bolt's three big swings (the warp's
 * first octaves) so they stay within about the distance, `level` = the centre line's distance out
 * from the outline. The fine jag (the higher octaves) and the branches keep the source's shape.
 */
export function lightningGeom(distance: number, sizeCss: number, scale: number): { unit: number; hug: number; level: number } {
  const unit = Math.min(80, Math.max(6, sizeCss * 0.12)) * (Math.max(25, scale) / 100);
  const d = Math.max(0, distance);
  return { unit, hug: Math.min(1, (d + 1.5) / unit), level: d * 0.5 };
}

// ---- sanitizers ----------------------------------------------------------------------------------------

const num = (v: unknown, r: readonly [number, number], d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(r[1], Math.max(r[0], v)) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : d);
const targets = (v: unknown, d: EdgeFxTarget[]): EdgeFxTarget[] => (Array.isArray(v) ? EDGE_FX_TARGETS.filter((t) => v.includes(t)) : [...d]);
const TRIGGERS: readonly EdgeFxTrigger[] = ['line', 'step', 'interval'];
const QUALITIES: readonly BoltQuality[] = ['low', 'medium', 'high'];

export function sanitizeElectricBorder(raw: unknown): ElectricBorderSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const D = ELECTRIC_BORDER_DEFAULTS;
  const R = ELECTRIC_BORDER_RANGES;
  return {
    on: bool(r.on, D.on),
    targets: targets(r.targets, D.targets),
    outline: pick(r.outline, ['shape', 'box'] as const, D.outline),
    colors: pick(r.colors, EDGE_FX_COLORS, D.colors),
    color: hex(r.color, D.color),
    glowOwn: bool(r.glowOwn, D.glowOwn),
    glowColor: hex(r.glowColor, D.glowColor),
    speed: num(r.speed, R.speed, D.speed),
    chaos: num(r.chaos, R.chaos, D.chaos),
    spread: num(r.spread, R.spread, D.spread),
    thickness: num(r.thickness, R.thickness, D.thickness),
    strands: Math.round(num(r.strands, R.strands, D.strands)),
    glow: num(r.glow, R.glow, D.glow),
    intensity: num(r.intensity, R.intensity, D.intensity),
    arcs: num(r.arcs, R.arcs, D.arcs),
    flicker: num(r.flicker, R.flicker, D.flicker),
    radius: num(r.radius, R.radius, D.radius),
    distance: num(r.distance, R.distance, D.distance),
    intro: bool(r.intro, D.intro),
    hotSpot: bool(r.hotSpot, D.hotSpot),
    cursorRadius: num(r.cursorRadius, R.cursorRadius, D.cursorRadius),
    surges: bool(r.surges, D.surges),
    trigger: pick(r.trigger, TRIGGERS, D.trigger),
    every: num(r.every, R.every, D.every),
    quality: pick(r.quality, QUALITIES, D.quality),
  };
}

export function sanitizeLightning(raw: unknown): LightningSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const D = LIGHTNING_DEFAULTS;
  const R = LIGHTNING_RANGES;
  return {
    on: bool(r.on, D.on),
    targets: targets(r.targets, D.targets),
    colors: pick(r.colors, EDGE_FX_COLORS, D.colors),
    color: hex(r.color, D.color),
    bolts: Math.round(num(r.bolts, R.bolts, D.bolts)),
    spread: num(r.spread, R.spread, D.spread),
    branches: num(r.branches, R.branches, D.branches),
    xOffset: num(r.xOffset, R.xOffset, D.xOffset),
    angle: num(r.angle, R.angle, D.angle),
    size: num(r.size, R.size, D.size),
    thickness: num(r.thickness, R.thickness, D.thickness),
    glow: num(r.glow, R.glow, D.glow),
    intensity: num(r.intensity, R.intensity, D.intensity),
    speed: num(r.speed, R.speed, D.speed),
    flicker: num(r.flicker, R.flicker, D.flicker),
    fade: num(r.fade, R.fade, D.fade),
    opacity: num(r.opacity, R.opacity, D.opacity),
    paused: bool(r.paused, D.paused),
    intro: bool(r.intro, D.intro),
    scale: num(r.scale, R.scale, D.scale),
    distance: num(r.distance, R.distance, D.distance),
    hotSpot: bool(r.hotSpot, D.hotSpot),
    hotStrength: num(r.hotStrength, R.hotStrength, D.hotStrength),
    strikes: bool(r.strikes, D.strikes),
    trigger: pick(r.trigger, TRIGGERS, D.trigger),
    every: num(r.every, R.every, D.every),
    quality: pick(r.quality, QUALITIES, D.quality),
  };
}
