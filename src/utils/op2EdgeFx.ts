/**
 * ourplaylist v2 "Star border" and "Electric" effects: settings, defaults, sanitizers and the pure
 * timing helpers both effects share (2026-12-27).
 *
 * Star border is a port of the React StarBorder component (a comet of light running round a border,
 * with a trail, bloom, sparkle dust, themes and lap / brighten / reveal hover modes); Electric is a
 * port of ElectricLogo (WebGL electric strands, arcs and ripples hugging a shape, from its distance
 * field). Both trace the outline of the elements picked in "Apply to": the lyric text, the watermark,
 * the bottom symbol and the corner symbols. The source components react to the mouse; here every
 * interaction is a function of the song time (new line / every word step / every N seconds), so the
 * preview and the export draw the same frames.
 *
 * Settings live in `style.ourplaylist2.starBorder` / `style.ourplaylist2.electric` / `.fire` (saved per style).
 * Fire (Wensity SVG Fire, rebuilt from its description) shares the tracing and the colour modes.
 */

export type EdgeFxTarget = 'text' | 'watermark' | 'symbol' | 'corners';
export const EDGE_FX_TARGETS: readonly EdgeFxTarget[] = ['text', 'watermark', 'symbol', 'corners'];
export const EDGE_FX_TARGET_LABELS: Record<EdgeFxTarget, string> = {
  text: 'Text',
  watermark: 'Watermark',
  symbol: 'Bottom symbol',
  corners: 'Corner symbols',
};

/** What makes the effect "react" (the source's hover / click): each new line, each word step, or a timer. */
export type EdgeFxTrigger = 'line' | 'step' | 'interval';

/**
 * Effect colours (2026-12-27, replaces the old Theme Auto / Dark / Light and the colour-source pickers):
 *  - match: the style's own two colours, the screen's text colour now, so the effect flips exactly when
 *    the screen inverts (same frame; light glow on the dark screens, the dark colour on the light ones);
 *  - custom: the own colour pickers, as they are, never inverted;
 *  - customInvert: the own colours, swapped to their RGB inverse on the inverted screens.
 * Whether light is added on top or dark ink painted over follows from the colour itself: an effect
 * colour darker than the screen paints over, a lighter one adds light (the source's light / dark theme).
 */
export type EdgeFxColors = 'match' | 'custom' | 'customInvert';
export const EDGE_FX_COLORS: readonly EdgeFxColors[] = ['match', 'custom', 'customInvert'];
export const EDGE_FX_COLOR_LABELS: Record<EdgeFxColors, string> = {
  match: 'Match invert colours',
  custom: 'Custom colours',
  customInvert: 'Custom, inverted with screen',
};

// ---- Star border ---------------------------------------------------------------------------------

export type StarBorderOutline = 'shape' | 'box';
export type StarBorderAnim = 'lap' | 'brighten' | 'reveal' | 'none';

export interface StarBorderSettings {
  on: boolean;
  /**
   * "Speed-ups & bursts" (2026-12-27, the user: "make sure I can turn off the random speed up
   * things"): off (the default) = the star only cruises at its steady speed: no fast lap, no
   * brighten / reveal, no pulse sparks or ring flash on the triggers. On = the trigger settings below.
   */
  bursts: boolean;
  /** Which elements get the border (multi-select). */
  targets: EdgeFxTarget[];
  /** Around each element's own shape (glyphs / symbol outline) or around its box. */
  outline: StarBorderOutline;
  /**
   * Distance between the element's outline and the border, px at 360 px frame width (2026-12-27, was
   * "Gap", 6): 0 = the line hugs the glyph / symbol edge. Default 0.5 (about 1.5 px on a 1080 px export).
   */
  distance: number;
  /** Box corner radius (source `radius`, 12), px at 360 px. */
  radius: number;
  /** Colour mode: match the screen's (inverting) colours, own colours, or own colours inverting with the screen. */
  colors: EdgeFxColors;
  /** Own star colour (custom modes). */
  color: string;
  /** Trail colour (custom modes): the star's colour (source default) or an own one. */
  trailOwn: boolean;
  trailColor: string;
  /** Seconds per lap (source `duration`, 4). */
  duration: number;
  /** Line thickness, px at 360 (source 1). */
  thickness: number;
  /** Trail length, share of a lap (source 0.3). */
  trailLength: number;
  /** Stars running round each outline (source 1, 1 - 6). */
  stars: number;
  /** Bloom (source `glow`, 0.6). */
  glow: number;
  /** Sparkle head (cross + core) and dust (source false). */
  sparkle: boolean;
  direction: 'clockwise' | 'counterclockwise';
  /** Source `hover`: what happens on each trigger (lap = an extra fast lap). */
  anim: StarBorderAnim;
  /** When it triggers (source: pointer enter / focus). */
  trigger: EdgeFxTrigger;
  /** Interval trigger: seconds between triggers. */
  every: number;
  /** How long a trigger counts as "hovered" (brighten / reveal), seconds. */
  engageSec: number;
  /** Source `clickPulse`: two sparks shoot both ways round the border, with a ring flash. */
  pulse: boolean;
  /** The faint static border under the light (the button's border, source track colour). */
  track: boolean;
  /** Track opacity, % (source 10 % dark / 12 % light). */
  trackOpacity: number;
  /** Source reduced motion: the star stays still and glows both ways. */
  still: boolean;
}

export const STAR_BORDER_DEFAULTS: StarBorderSettings = {
  on: false,
  bursts: false,
  targets: ['text'],
  outline: 'shape',
  distance: 0.5,
  radius: 12,
  colors: 'match',
  color: '#ffffff',
  trailOwn: false,
  trailColor: '#ffffff',
  duration: 4,
  thickness: 1,
  trailLength: 0.3,
  stars: 1,
  glow: 0.6,
  sparkle: false,
  direction: 'clockwise',
  anim: 'lap',
  trigger: 'line',
  every: 4,
  engageSec: 1,
  pulse: true,
  track: true,
  trackOpacity: 10,
  still: false,
};

export const STAR_BORDER_RANGES = {
  distance: [0, 40],
  radius: [0, 60],
  duration: [0.3, 20],
  thickness: [0.5, 8],
  trailLength: [0, 1],
  stars: [1, 6],
  glow: [0, 1],
  every: [0.5, 20],
  engageSec: [0.2, 4],
  trackOpacity: [0, 100],
} as const;

// ---- Electric ------------------------------------------------------------------------------------

export type ElectricReact = 'change' | 'roam' | 'off';
export type ElectricQuality = 'low' | 'medium' | 'high';

export interface ElectricSettings {
  on: boolean;
  /** "Speed-ups & bursts": off (the default) = no hot spots, ripples, surges or arc bursts on triggers (React is ignored); the steady strands and ambient arcs stay. */
  bursts: boolean;
  targets: EdgeFxTarget[];
  /** Colour mode (as Star border): match the screen's inverting colours (core + glow = the text colour), or own colours. */
  colors: EdgeFxColors;
  /** Own core colour (source '#ecc7ff'), custom modes. */
  color: string;
  /** Own glow colour (source '#ad6dff'), custom modes. */
  glowColor: string;
  /** Source defaults: intensity 1, glow 1, thickness 1.5, strands 4, bend 0.6, crackle 1.5, arcs 1, flicker 0.6, fill 0, speed 2.5. */
  intensity: number;
  glow: number;
  thickness: number;
  strands: number;
  bend: number;
  crackle: number;
  arcs: number;
  flicker: number;
  fill: number;
  speed: number;
  /** Size of the wander / bend (the source's unit is 1 % of the logo; here 1 % of the element), %. */
  arcScale: number;
  /** Source `interactive`: hot spot + ripple on each trigger, a hot spot roaming round the outline, or nothing. */
  react: ElectricReact;
  reactOn: EdgeFxTrigger;
  every: number;
  /** Ripple rings on each trigger (the source's click pulse). */
  pulses: boolean;
  /** Source cursorIntensity 0.75 / cursorRadius 100 (px at 360). */
  cursorIntensity: number;
  cursorRadius: number;
  /** When the text changes (a new word), the old shape melts into the new one over this long (source morph; 0 = snap, the default here: lyric words change every ~0.3 s, so a morph would never settle). */
  morphSec: number;
  /** The strands grow in when an element appears, seconds (source 1.4). */
  growSec: number;
  /** Render resolution in the editor preview (the export always renders sharp). */
  quality: ElectricQuality;
  /**
   * Thin the strands and the crackle on small elements (the source sizes them for a logo ~ 120 px and
   * bigger; a watermark or a small symbol would drown in them). Off = the source's px sizes everywhere.
   */
  fitSmall: boolean;
  /**
   * Distance (2026-12-27, the user: "too far from the text ... make it as close as possible and
   * smooth"): how far out from the outline the strands may wander, px at 360 px frame width. 0 = the
   * strands hug the glyph / symbol edge; the source's full wander comes back as it grows (see
   * `electricHug`). Default 0.5.
   */
  distance: number;
}

export const ELECTRIC_DEFAULTS: ElectricSettings = {
  on: false,
  bursts: false,
  targets: ['text'],
  colors: 'match',
  color: '#ecc7ff',
  glowColor: '#ad6dff',
  intensity: 1,
  glow: 1,
  thickness: 1.5,
  strands: 4,
  bend: 0.6,
  crackle: 1.5,
  arcs: 1,
  flicker: 0.6,
  fill: 0,
  speed: 2.5,
  arcScale: 100,
  react: 'change',
  reactOn: 'line',
  every: 4,
  pulses: true,
  cursorIntensity: 0.75,
  cursorRadius: 100,
  morphSec: 0,
  growSec: 1.4,
  quality: 'medium',
  fitSmall: true,
  distance: 0.5,
};

export const ELECTRIC_RANGES = {
  intensity: [0, 3],
  glow: [0, 3],
  thickness: [0.3, 6],
  strands: [1, 6],
  bend: [0, 3],
  crackle: [0, 5],
  arcs: [0, 4],
  flicker: [0, 1],
  fill: [0, 1],
  speed: [0, 8],
  arcScale: [25, 300],
  every: [0.5, 20],
  cursorIntensity: [0, 2],
  cursorRadius: [10, 400],
  morphSec: [0, 1.6],
  growSec: [0, 4],
  distance: [0, 30],
} as const;

// ---- Fire ----------------------------------------------------------------------------------------

/**
 * Fire (2026-12-27): Wensity UI's "SVG Fire" (a Pro component: its source is paywalled, so this is
 * built from its published description and props, not ported line by line): the element's upward
 * facing edges become fuel, curl noise carries the heat up while uneven cooling tears it into flames,
 * coloured on a three-stop ramp (cool tip -> body -> hot core), with embers, glow and a heat shimmer
 * over the artwork. Here the "artwork" is each picked element's traced shape instead of an SVG src.
 */
export type FireQuality = ElectricQuality;

export interface FireSettings {
  on: boolean;
  targets: EdgeFxTarget[];
  /**
   * Colour mode: Custom colours (the default: the source's flame stops), Custom inverted with the
   * screen, or Match invert colours (a flame ramp from the screen's background to its text colour).
   */
  colors: EdgeFxColors;
  /** Source `colors`: flame stops from the cool tip through the body to the hot core. */
  tip: string;
  body: string;
  core: string;
  /** Source props: intensity 0.92 (0 = untouched), rise 0.5, distortion 0.72, speed 1, paused false. */
  intensity: number;
  /** How tall the flames rise: the source's fraction of its frame; here of twice the element's height. */
  rise: number;
  distortion: number;
  speed: number;
  paused: boolean;
  /** Distance from the outline the fuel sits at, px at 360 (as Star border / Electric; 0 = the edge). */
  distance: number;
  /** Embers drifting up (0 = none, 1 = the default amount). */
  embers: number;
  /** Soft glow round the flames and the burning edges. */
  glow: number;
  /** Heat shimmer over the element itself (the source's distortion over the artwork). */
  shimmer: boolean;
  /** Fuel from side / downward edges too (0 = upward-facing edges only). */
  sides: number;
  /** Render resolution in the editor preview (the export always renders sharp). */
  quality: FireQuality;
}

export const FIRE_DEFAULTS: FireSettings = {
  on: false,
  targets: ['text'],
  colors: 'custom',
  tip: '#d8340f',
  body: '#ff7a1c',
  core: '#ffe7a8',
  intensity: 0.92,
  rise: 0.5,
  distortion: 0.72,
  speed: 1,
  paused: false,
  distance: 0.5,
  embers: 1,
  glow: 1,
  shimmer: true,
  sides: 0.08,
  quality: 'medium',
};

export const FIRE_RANGES = {
  intensity: [0, 1],
  rise: [0.05, 1.5],
  distortion: [0, 1],
  speed: [0, 4],
  distance: [0, 30],
  embers: [0, 3],
  glow: [0, 2],
  sides: [0, 1],
} as const;


// ---- React Bits effects (2026-12-27): Electric border, Fluid glass, Lightning, Metallic paint -------------

/**
 * Four ports of React Bits components (https://reactbits.dev, MIT + Commons Clause; the pasted sources
 * are kept in src/components/reactbits/), each applied to the picked elements like the effects above:
 * the element's traced shape (edgeShape.ts) stands in for the source's DOM box / image, and the
 * source's pointer / click reactions become song-time triggers that only run with that effect's
 * "Speed-ups & bursts" on (off by default: steady motion only). Settings are saved per style under
 * `style.ourplaylist2.electricBorder` / `.fluidGlass` / `.lightning` / `.metallic`.
 */
export type EdgeFxQuality = ElectricQuality;

/** Electric border (ElectricBorder.jsx): electric strands along a border, with arcs and surges racing round it. */
export interface ElectricBorderSettings {
  on: boolean;
  /** Surges (the source's click: a surge racing both ways at SURGE_SPEED), hot spot (hover) and arc bursts on triggers; off by default. */
  bursts: boolean;
  targets: EdgeFxTarget[];
  /** Round the element's own shape (default) or round its box (the source's rounded rectangle). */
  outline: StarBorderOutline;
  /** Source `offset`, px at 360 (0 = on the edge; Distance like the other effects). */
  distance: number;
  /** Source `borderRadius` 24 (box outline). */
  radius: number;
  colors: EdgeFxColors;
  /** Source `color` '#7df9ff' (the core is it lifted 55 % towards white, as in the source). */
  color: string;
  /** Source `glowColor` (defaults to `color`). */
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
  /** Source `intro`: the border draws itself in from the top when an element appears (0.9 s). */
  intro: boolean;
  /** Source `cursorRadius` 90 (hot spot size on a trigger), px at 360. */
  cursorRadius: number;
  trigger: EdgeFxTrigger;
  every: number;
  quality: EdgeFxQuality;
}

export const ELECTRIC_BORDER_DEFAULTS: ElectricBorderSettings = {
  on: false,
  bursts: false,
  targets: ['text'],
  outline: 'shape',
  distance: 0.5,
  radius: 24,
  colors: 'custom',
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
  intro: true,
  cursorRadius: 90,
  trigger: 'line',
  every: 4,
  quality: 'medium',
};

export const ELECTRIC_BORDER_RANGES = {
  distance: [0, 30],
  radius: [0, 60],
  speed: [0, 4],
  chaos: [0, 2],
  spread: [0, 2],
  thickness: [0.25, 6],
  strands: [1, 6],
  glow: [0, 3],
  intensity: [0, 3],
  arcs: [0, 4],
  flicker: [0, 1],
  cursorRadius: [10, 300],
  every: [0.5, 20],
} as const;

/** Fluid glass (FluidGlass.jsx): a ray-marched refractive glass body over the frame. */
export type FluidGlassShape = 'element' | 'lens' | 'blob' | 'cube' | 'pill' | 'torus' | 'prism' | 'diamond';
export const FLUID_GLASS_SHAPES: readonly FluidGlassShape[] = ['element', 'lens', 'blob', 'cube', 'pill', 'torus', 'prism', 'diamond'];
export const FLUID_GLASS_SHAPE_LABELS: Record<FluidGlassShape, string> = {
  element: 'Its own shape',
  lens: 'Lens',
  blob: 'Blob',
  cube: 'Cube',
  pill: 'Pill',
  torus: 'Torus',
  prism: 'Prism',
  diamond: 'Diamond',
};

export interface FluidGlassSettings {
  on: boolean;
  /** Morph to the next shape on each trigger, with the wobble (the source's morphOnClick); off by default. */
  bursts: boolean;
  targets: EdgeFxTarget[];
  /** 'element' = glass in the element's own shape (the letters / symbol become glass); else the source's glass body sitting on the element. */
  shape: FluidGlassShape;
  /** Source `size` (260 px): here the glass body's size as % of the element (source shapes). */
  size: number;
  /** Glass thickness of the element-shaped glass, px at 360. */
  depth: number;
  /** Source props: refraction 1, dispersion 0.35, reflection 1, frost 0, color '#ffffff', tint 0, shadow 0.5, elevation 0.4, wobble 0.5, spin 0.3, idle true, intro true. */
  refraction: number;
  dispersion: number;
  reflection: number;
  frost: number;
  colors: EdgeFxColors;
  color: string;
  tint: number;
  shadow: number;
  elevation: number;
  wobble: number;
  spin: number;
  idle: boolean;
  intro: boolean;
  trigger: EdgeFxTrigger;
  every: number;
  quality: EdgeFxQuality;
}

export const FLUID_GLASS_DEFAULTS: FluidGlassSettings = {
  on: false,
  bursts: false,
  targets: ['text'],
  shape: 'element',
  size: 120,
  depth: 10,
  refraction: 1,
  dispersion: 0.35,
  reflection: 1,
  frost: 0,
  colors: 'custom',
  color: '#ffffff',
  tint: 0,
  shadow: 0.5,
  elevation: 0.4,
  wobble: 0.5,
  spin: 0.3,
  idle: true,
  intro: true,
  trigger: 'line',
  every: 4,
  quality: 'medium',
};

export const FLUID_GLASS_RANGES = {
  size: [30, 300],
  depth: [1, 30],
  refraction: [0, 2],
  dispersion: [0, 1],
  reflection: [0, 2],
  frost: [0, 1],
  tint: [0, 1],
  shadow: [0, 1],
  elevation: [0, 3],
  wobble: [0, 1],
  spin: [-3, 3],
  every: [0.5, 20],
} as const;

/** Lightning (Lightning.jsx): fbm-warped bolts with branches and flicker; here striking out from the element's outline. */
export type LightningAim = 'out' | 'up';
export interface LightningSettings {
  on: boolean;
  /** Strikes (the source's clickStrike: a leader races in, then the flash) and the hot spot (mouse) on triggers; off by default. */
  bursts: boolean;
  targets: EdgeFxTarget[];
  colors: EdgeFxColors;
  /** Source `color` '#4d6bff'. */
  color: string;
  /** Source props: bolts 1 (here per element), spread 0.6, branches 0.5, angle 0, size 1, thickness 1, glow 1, intensity 1, speed 1, flicker 0.6, opacity 1, paused false. */
  bolts: number;
  spread: number;
  branches: number;
  /** Bolts leave the outline along its outward normal, or all point up; `angle` turns them (source angle, degrees). */
  aim: LightningAim;
  angle: number;
  size: number;
  thickness: number;
  glow: number;
  intensity: number;
  speed: number;
  flicker: number;
  opacity: number;
  paused: boolean;
  /** How far the bolts reach out from the element, as a share of its size. */
  reach: number;
  distance: number;
  /** Source mouseStrength 1: how hard the hot spot leans the bolts on a trigger. */
  strength: number;
  trigger: EdgeFxTrigger;
  every: number;
  quality: EdgeFxQuality;
}

export const LIGHTNING_DEFAULTS: LightningSettings = {
  on: false,
  bursts: false,
  targets: ['text'],
  colors: 'custom',
  color: '#4d6bff',
  bolts: 1,
  spread: 0.6,
  branches: 0.5,
  aim: 'out',
  angle: 0,
  size: 1,
  thickness: 1,
  glow: 1,
  intensity: 1,
  speed: 1,
  flicker: 0.6,
  opacity: 1,
  paused: false,
  reach: 1.2,
  distance: 0.5,
  strength: 1,
  trigger: 'line',
  every: 4,
  quality: 'medium',
};

export const LIGHTNING_RANGES = {
  bolts: [1, 4],
  spread: [0, 1],
  branches: [0, 1],
  angle: [-180, 180],
  size: [0.2, 3],
  thickness: [0, 4],
  glow: [0.1, 3],
  intensity: [0, 3],
  speed: [0, 4],
  flicker: [0, 1],
  opacity: [0, 1],
  reach: [0.1, 3],
  distance: [0, 30],
  strength: [0, 2],
  every: [0.5, 20],
} as const;

/** Metallic paint (MetallicPaint.jsx): flowing liquid-metal stripes over a shape's depth (its Poisson dome). */
export interface MetallicSettings {
  on: boolean;
  /** The source's mouse tilt, as a tilt swing on each trigger; off by default. */
  bursts: boolean;
  targets: EdgeFxTarget[];
  colors: EdgeFxColors;
  /** Source `color` '#ffffff' (the tint). */
  color: string;
  /** Source props: density 2, softness 0.1, dispersion 0.3, distortion 0.07, edgeBend 0.6, angle 70, speed 1, scale 0.6 (here the pattern scale), rotation 0, mouseTilt 0.5, lightMode, intro true, paused false. */
  density: number;
  softness: number;
  dispersion: number;
  distortion: number;
  edgeBend: number;
  angle: number;
  speed: number;
  scale: number;
  rotation: number;
  tilt: number;
  /** Source lightMode: the light (silver on white) look; Auto picks it on the light screens. */
  light: 'auto' | 'on' | 'off';
  intro: boolean;
  paused: boolean;
  /** How much of the element turns to metal (1 = all of it). */
  amount: number;
  trigger: EdgeFxTrigger;
  every: number;
  quality: EdgeFxQuality;
}

export const METALLIC_DEFAULTS: MetallicSettings = {
  on: false,
  bursts: false,
  targets: ['text'],
  colors: 'custom',
  color: '#ffffff',
  density: 2,
  softness: 0.1,
  dispersion: 0.3,
  distortion: 0.07,
  edgeBend: 0.6,
  angle: 70,
  speed: 1,
  scale: 0.6,
  rotation: 0,
  tilt: 0.5,
  light: 'auto',
  intro: true,
  paused: false,
  amount: 1,
  trigger: 'line',
  every: 4,
  quality: 'medium',
};

export const METALLIC_RANGES = {
  density: [0.5, 12],
  softness: [0, 1],
  dispersion: [-1, 1],
  distortion: [0, 1],
  edgeBend: [0, 1],
  angle: [-180, 180],
  speed: [0, 4],
  scale: [0.05, 3],
  rotation: [-180, 180],
  tilt: [0, 1.5],
  amount: [0, 1],
  every: [0.5, 20],
} as const;

// ---- sanitizers ----------------------------------------------------------------------------------

const num = (v: unknown, r: readonly [number, number], d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(r[1], Math.max(r[0], v)) : d);
const bool = (v: unknown, d: boolean) => (typeof v === 'boolean' ? v : d);
const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d);
const hex = (v: unknown, d: string) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? v.toLowerCase() : d);
function targets(v: unknown, d: EdgeFxTarget[]): EdgeFxTarget[] {
  if (!Array.isArray(v)) return [...d];
  return EDGE_FX_TARGETS.filter((t) => v.includes(t));
}
const TRIGGERS: readonly EdgeFxTrigger[] = ['line', 'step', 'interval'];
/** The colour mode, or (settings saved before it existed) the old colour source: an own colour stays own. */
function colorsOf(r: Record<string, unknown>, d: EdgeFxColors): EdgeFxColors {
  if (r.colors !== undefined) return pick(r.colors, EDGE_FX_COLORS, d);
  return r.colorMode === 'custom' ? 'custom' : d;
}

export function sanitizeStarBorder(raw: unknown): StarBorderSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const D = STAR_BORDER_DEFAULTS;
  const R = STAR_BORDER_RANGES;
  const anim = pick(r.anim, ['lap', 'brighten', 'reveal', 'none'] as const, D.anim);
  const trigger = pick(r.trigger, TRIGGERS, D.trigger);
  return {
    on: bool(r.on, D.on),
    // saved before the toggle existed: off, unless a trigger look other than the old default (fast lap on each new line) was picked
    bursts: typeof r.bursts === 'boolean' ? r.bursts : anim === 'brighten' || anim === 'reveal' || (anim !== 'none' && trigger !== 'line'),
    targets: targets(r.targets, D.targets),
    outline: pick(r.outline, ['shape', 'box'] as const, D.outline),
    // 'gap' (saved before 2026-12-27, default 6 px) is dropped: the user asked for the border close by default
    distance: num(r.distance, R.distance, D.distance),
    radius: num(r.radius, R.radius, D.radius),
    colors: colorsOf(r, D.colors),
    color: hex(r.color, D.color),
    trailOwn: bool(r.trailOwn, D.trailOwn),
    trailColor: hex(r.trailColor, D.trailColor),
    duration: num(r.duration, R.duration, D.duration),
    thickness: num(r.thickness, R.thickness, D.thickness),
    trailLength: num(r.trailLength, R.trailLength, D.trailLength),
    stars: Math.round(num(r.stars, R.stars, D.stars)),
    glow: num(r.glow, R.glow, D.glow),
    sparkle: bool(r.sparkle, D.sparkle),
    direction: pick(r.direction, ['clockwise', 'counterclockwise'] as const, D.direction),
    anim,
    trigger,
    every: num(r.every, R.every, D.every),
    engageSec: num(r.engageSec, R.engageSec, D.engageSec),
    pulse: bool(r.pulse, D.pulse),
    track: bool(r.track, D.track),
    trackOpacity: num(r.trackOpacity, R.trackOpacity, D.trackOpacity),
    still: bool(r.still, D.still),
  };
}

export function sanitizeElectric(raw: unknown): ElectricSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const D = ELECTRIC_DEFAULTS;
  const R = ELECTRIC_RANGES;
  const react = pick(r.react, ['change', 'roam', 'off'] as const, D.react);
  const reactOn = pick(r.reactOn, TRIGGERS, D.reactOn);
  return {
    on: bool(r.on, D.on),
    // saved before the toggle existed: off, unless Roaming or a trigger other than the old default (each new line) was picked
    bursts: typeof r.bursts === 'boolean' ? r.bursts : react === 'roam' || (react === 'change' && reactOn !== 'line'),
    targets: targets(r.targets, D.targets),
    colors: colorsOf(r, D.colors),
    color: hex(r.color, D.color),
    glowColor: hex(r.glowColor, D.glowColor),
    intensity: num(r.intensity, R.intensity, D.intensity),
    glow: num(r.glow, R.glow, D.glow),
    thickness: num(r.thickness, R.thickness, D.thickness),
    strands: Math.round(num(r.strands, R.strands, D.strands)),
    bend: num(r.bend, R.bend, D.bend),
    crackle: num(r.crackle, R.crackle, D.crackle),
    arcs: num(r.arcs, R.arcs, D.arcs),
    flicker: num(r.flicker, R.flicker, D.flicker),
    fill: num(r.fill, R.fill, D.fill),
    speed: num(r.speed, R.speed, D.speed),
    arcScale: num(r.arcScale, R.arcScale, D.arcScale),
    react,
    reactOn,
    every: num(r.every, R.every, D.every),
    pulses: bool(r.pulses, D.pulses),
    cursorIntensity: num(r.cursorIntensity, R.cursorIntensity, D.cursorIntensity),
    cursorRadius: num(r.cursorRadius, R.cursorRadius, D.cursorRadius),
    morphSec: num(r.morphSec, R.morphSec, D.morphSec),
    growSec: num(r.growSec, R.growSec, D.growSec),
    quality: pick(r.quality, ['low', 'medium', 'high'] as const, D.quality),
    fitSmall: bool(r.fitSmall, D.fitSmall),
    distance: num(r.distance, R.distance, D.distance),
  };
}

export function sanitizeFire(raw: unknown): FireSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const D = FIRE_DEFAULTS;
  const R = FIRE_RANGES;
  return {
    on: bool(r.on, D.on),
    targets: targets(r.targets, D.targets),
    colors: pick(r.colors, EDGE_FX_COLORS, D.colors),
    tip: hex(r.tip, D.tip),
    body: hex(r.body, D.body),
    core: hex(r.core, D.core),
    intensity: num(r.intensity, R.intensity, D.intensity),
    rise: num(r.rise, R.rise, D.rise),
    distortion: num(r.distortion, R.distortion, D.distortion),
    speed: num(r.speed, R.speed, D.speed),
    paused: bool(r.paused, D.paused),
    distance: num(r.distance, R.distance, D.distance),
    embers: num(r.embers, R.embers, D.embers),
    glow: num(r.glow, R.glow, D.glow),
    shimmer: bool(r.shimmer, D.shimmer),
    sides: num(r.sides, R.sides, D.sides),
    quality: pick(r.quality, ['low', 'medium', 'high'] as const, D.quality),
  };
}


const QUALITIES = ['low', 'medium', 'high'] as const;
const rec = (raw: unknown) => (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;

export function sanitizeElectricBorder(raw: unknown): ElectricBorderSettings {
  const r = rec(raw);
  const D = ELECTRIC_BORDER_DEFAULTS;
  const R = ELECTRIC_BORDER_RANGES;
  return {
    on: bool(r.on, D.on),
    bursts: bool(r.bursts, D.bursts),
    targets: targets(r.targets, D.targets),
    outline: pick(r.outline, ['shape', 'box'] as const, D.outline),
    distance: num(r.distance, R.distance, D.distance),
    radius: num(r.radius, R.radius, D.radius),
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
    intro: bool(r.intro, D.intro),
    cursorRadius: num(r.cursorRadius, R.cursorRadius, D.cursorRadius),
    trigger: pick(r.trigger, TRIGGERS, D.trigger),
    every: num(r.every, R.every, D.every),
    quality: pick(r.quality, QUALITIES, D.quality),
  };
}

export function sanitizeFluidGlass(raw: unknown): FluidGlassSettings {
  const r = rec(raw);
  const D = FLUID_GLASS_DEFAULTS;
  const R = FLUID_GLASS_RANGES;
  return {
    on: bool(r.on, D.on),
    bursts: bool(r.bursts, D.bursts),
    targets: targets(r.targets, D.targets),
    shape: pick(r.shape, FLUID_GLASS_SHAPES, D.shape),
    size: num(r.size, R.size, D.size),
    depth: num(r.depth, R.depth, D.depth),
    refraction: num(r.refraction, R.refraction, D.refraction),
    dispersion: num(r.dispersion, R.dispersion, D.dispersion),
    reflection: num(r.reflection, R.reflection, D.reflection),
    frost: num(r.frost, R.frost, D.frost),
    colors: pick(r.colors, EDGE_FX_COLORS, D.colors),
    color: hex(r.color, D.color),
    tint: num(r.tint, R.tint, D.tint),
    shadow: num(r.shadow, R.shadow, D.shadow),
    elevation: num(r.elevation, R.elevation, D.elevation),
    wobble: num(r.wobble, R.wobble, D.wobble),
    spin: num(r.spin, R.spin, D.spin),
    idle: bool(r.idle, D.idle),
    intro: bool(r.intro, D.intro),
    trigger: pick(r.trigger, TRIGGERS, D.trigger),
    every: num(r.every, R.every, D.every),
    quality: pick(r.quality, QUALITIES, D.quality),
  };
}

export function sanitizeLightning(raw: unknown): LightningSettings {
  const r = rec(raw);
  const D = LIGHTNING_DEFAULTS;
  const R = LIGHTNING_RANGES;
  return {
    on: bool(r.on, D.on),
    bursts: bool(r.bursts, D.bursts),
    targets: targets(r.targets, D.targets),
    colors: pick(r.colors, EDGE_FX_COLORS, D.colors),
    color: hex(r.color, D.color),
    bolts: Math.round(num(r.bolts, R.bolts, D.bolts)),
    spread: num(r.spread, R.spread, D.spread),
    branches: num(r.branches, R.branches, D.branches),
    aim: pick(r.aim, ['out', 'up'] as const, D.aim),
    angle: num(r.angle, R.angle, D.angle),
    size: num(r.size, R.size, D.size),
    thickness: num(r.thickness, R.thickness, D.thickness),
    glow: num(r.glow, R.glow, D.glow),
    intensity: num(r.intensity, R.intensity, D.intensity),
    speed: num(r.speed, R.speed, D.speed),
    flicker: num(r.flicker, R.flicker, D.flicker),
    opacity: num(r.opacity, R.opacity, D.opacity),
    paused: bool(r.paused, D.paused),
    reach: num(r.reach, R.reach, D.reach),
    distance: num(r.distance, R.distance, D.distance),
    strength: num(r.strength, R.strength, D.strength),
    trigger: pick(r.trigger, TRIGGERS, D.trigger),
    every: num(r.every, R.every, D.every),
    quality: pick(r.quality, QUALITIES, D.quality),
  };
}

export function sanitizeMetallic(raw: unknown): MetallicSettings {
  const r = rec(raw);
  const D = METALLIC_DEFAULTS;
  const R = METALLIC_RANGES;
  return {
    on: bool(r.on, D.on),
    bursts: bool(r.bursts, D.bursts),
    targets: targets(r.targets, D.targets),
    colors: pick(r.colors, EDGE_FX_COLORS, D.colors),
    color: hex(r.color, D.color),
    density: num(r.density, R.density, D.density),
    softness: num(r.softness, R.softness, D.softness),
    dispersion: num(r.dispersion, R.dispersion, D.dispersion),
    distortion: num(r.distortion, R.distortion, D.distortion),
    edgeBend: num(r.edgeBend, R.edgeBend, D.edgeBend),
    angle: num(r.angle, R.angle, D.angle),
    speed: num(r.speed, R.speed, D.speed),
    scale: num(r.scale, R.scale, D.scale),
    rotation: num(r.rotation, R.rotation, D.rotation),
    tilt: num(r.tilt, R.tilt, D.tilt),
    light: pick(r.light, ['auto', 'on', 'off'] as const, D.light),
    intro: bool(r.intro, D.intro),
    paused: bool(r.paused, D.paused),
    amount: num(r.amount, R.amount, D.amount),
    trigger: pick(r.trigger, TRIGGERS, D.trigger),
    every: num(r.every, R.every, D.every),
    quality: pick(r.quality, QUALITIES, D.quality),
  };
}

/** How many triggers have fired at or before `t` (whole song): Fluid glass's shape cycle. */
export function edgeFxTriggerCount(plan: EdgeFxPlanLike | null, mode: EdgeFxTrigger, every: number, t: number): number {
  if (t < 0) return 0;
  if (mode === 'interval') return Math.floor(t / Math.max(0.5, every) + 1e-9) + 1;
  if (!plan) return 0;
  const list = mode === 'step' ? plan.mirrors ?? [] : plan.lines.map((l) => l.start);
  let a = 0;
  let b = list.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (list[m] <= t) a = m + 1;
    else b = m;
  }
  return a;
}

/** The start of the line on screen at `t` (the last line start at or before it; 0 before the first). */
export function edgeFxLineStart(plan: EdgeFxPlanLike | null, t: number): number {
  if (!plan || !plan.lines.length) return 0;
  let a = 0;
  let b = plan.lines.length;
  while (a < b) {
    const m = (a + b) >> 1;
    if (plan.lines[m].start <= t) a = m + 1;
    else b = m;
  }
  return a > 0 ? plan.lines[a - 1].start : 0;
}

// ---- shared timing helpers (pure) ------------------------------------------------------------------

/** Minimal view of the style's plan the triggers read. */
export interface EdgeFxPlanLike {
  /** `big` = a big-word screen (the Moving line's Apply to reads it; missing = a normal screen). */
  lines: ReadonlyArray<{ start: number; big?: boolean }>;
  mirrors?: readonly number[];
}

/**
 * Trigger times at or before `t` (sorted, at most `max`, newest last), looking back at most `window` s.
 * line = each line / big screen start, step = each word / syllable reveal step, interval = every N s
 * from 0.
 */
export function edgeFxTriggers(plan: EdgeFxPlanLike | null, mode: EdgeFxTrigger, every: number, t: number, window = 4, max = 8): number[] {
  const lo = t - window;
  const out: number[] = [];
  if (mode === 'interval') {
    const n = Math.max(0.5, every);
    const k1 = Math.floor(t / n + 1e-9);
    for (let k = Math.max(0, Math.ceil(lo / n)); k <= k1; k++) out.push(k * n);
  } else if (plan) {
    const list = mode === 'step' ? plan.mirrors ?? [] : plan.lines.map((l) => l.start);
    // sorted lists: binary search for the last time <= t
    let a = 0;
    let b = list.length;
    while (a < b) {
      const m = (a + b) >> 1;
      if (list[m] <= t) a = m + 1;
      else b = m;
    }
    for (let i = a - 1; i >= 0 && list[i] >= lo; i--) out.push(list[i]);
    out.reverse();
  }
  return out.length > max ? out.slice(out.length - max) : out;
}

/** Relative luminance of a #rrggbb / rgb() colour (0 dark .. 1 light); 0 when it can't be read. */
export function edgeFxLuma(c: string): number {
  const rgb = parseColor(c);
  if (!rgb) return 0;
  const lin = (v: number) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]);
}

/** #rgb / #rrggbb / rgb(a)() -> [r, g, b] 0-255, or null. */
export function parseColor(c: string): [number, number, number] | null {
  if (typeof c !== 'string') return null;
  const s = c.trim();
  if (s.startsWith('#')) {
    let h = s.slice(1);
    if (h.length === 3) h = h.replace(/./g, (x) => x + x);
    const n = parseInt(h.slice(0, 6), 16);
    return Number.isNaN(n) ? null : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = s.match(/[\d.]+/g);
  if (m && m.length >= 3) return [Number(m[0]), Number(m[1]), Number(m[2])];
  return null;
}

/** The screen an effect is drawn on: its text and background colours now, and whether it is inverted. */
export interface EdgeFxScreen {
  ink: string;
  bg: string;
  /** An odd number of colour swaps so far (reveal steps / beats, a swap-mode strobe flash included). */
  inverted: boolean;
}

/** #rrggbb -> its RGB inverse (#000000 <-> #ffffff); anything unreadable is returned as it is. */
export function edgeFxInvertHex(c: string): string {
  const rgb = parseColor(c);
  if (!rgb) return c;
  return '#' + rgb.map((v) => (255 - Math.max(0, Math.min(255, Math.round(v)))).toString(16).padStart(2, '0')).join('');
}

/** One effect colour on a screen: the text colour (match), the own colour, or its inverse when the screen is inverted. */
export function edgeFxColor(mode: EdgeFxColors, own: string, scr: EdgeFxScreen): string {
  if (mode === 'match') return scr.ink;
  return mode === 'customInvert' && scr.inverted ? edgeFxInvertHex(own) : own;
}

/** Dark ink painted over (the source's light theme) when the effect colour is darker than the screen; else light added on top. */
export function edgeFxIsLight(color: string, bg: string): boolean {
  return edgeFxLuma(color) < edgeFxLuma(bg);
}

/** A small, stable hash -> [0, 1). */
export function hash01(...v: number[]): number {
  let h = 2166136261 >>> 0;
  for (const x of v) {
    const n = Math.floor(x * 1000) | 0;
    h ^= n & 0xffff;
    h = Math.imul(h, 16777619) >>> 0;
    h ^= n >>> 16;
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 13;
  h = Math.imul(h, 0x5bd1e995) >>> 0;
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** A seeded generator (mulberry32) for the arcs / dust picks. */
export function rng(seed: number): () => number {
  let a = (Math.floor(seed * 4294967296) ^ 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Electric size factor for an element of `sizeCss` (its working size, CSS px): 1 from 120 px up. */
export const electricFit = (fitSmall: boolean, sizeCss: number) => (fitSmall ? Math.min(1, Math.max(0.3, sizeCss / 120)) : 1);

/** The frame's "CSS px": the source components are sized in CSS px; a 360 px wide frame is 1:1. */
export const edgeFxPx = (W: number, H: number) => Math.max(0.25, Math.min(W, H) / 360);

/**
 * Electric "Distance" for one piece (all CSS px): the source's strands wander off the outline by about
 * `bend x 9 x unit + crackle x 2` (that wander, not a coarse grid or padding, is what put them far from
 * the text). `hug` scales the wander (bend, ripple and crinkle amplitudes, and the arcs' span / bow) so
 * it stays within about the distance (+ 0.4 px), and `level` moves the strands' centre line out from
 * the outline by half the distance plus a third of the strand width, so at 0 the strand's inner side
 * touches the glyph edge. A big distance gives back the source's full wander (hug 1), its band pushed out by half the distance.
 */
export function electricHug(distance: number, bend: number, crackle: number, unit: number, thickness: number): { hug: number; level: number } {
  const d = Math.max(0, distance);
  const wander = Math.max(0, bend) * 9 * Math.max(0, unit) + Math.max(0, crackle) * 2;
  const hug = wander > 1e-6 ? Math.min(1, (d + 0.4) / wander) : 1;
  return { hug, level: d * 0.5 + Math.max(0, thickness) * 0.35 * (1 - hug) };
}
