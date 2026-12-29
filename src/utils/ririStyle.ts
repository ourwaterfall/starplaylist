/**
 * "riri v1" lyric style: pure timing / layout logic (no DOM, no randomness), so the live preview
 * and the export always produce the same frame for the same time. Drawing lives in
 * ririPlayer.ts (the CD player / disc bitmaps) and ririRenderer.ts (per-frame compositing).
 *
 * All positions are in a 1920x1080 DESIGN space measured on the reference clips at the moment the
 * camera is at rest (scale 1, no tilt). The renderer maps design space to the real frame.
 *
 * Measured on the references (see the PR description for the method):
 *  - pure black frame; a Discman-style clear CD player right of centre (shell 630x625 px at 1080p,
 *    i.e. 58% of the frame height), disc centre (1333, 537), disc radius 292 px
 *  - disc spins CLOCKWISE at 26.7 deg/s = 4.45 rpm (clip 1; 35.3 deg/s = 5.9 rpm in clip 3)
 *  - lyrics: Arial Narrow Regular, em 160 px, line pitch 178 px, left edge x = 242, 1-3 rows
 *    vertically centred on the player (single row baseline y = 622)
 *  - vertical watermark, bold italic, ~84 px em, centred at (1695, 527), reading top to bottom
 *  - the whole composition moves as one group (see data/ririCamera.ts)
 *  - intro: a glowing ring grows from a dot at the frame centre and fills the frame (0-0.38 s), white
 *    flash, then a horizontal white scan bar sweeps over the player while it fades in (0.40-0.50 s);
 *    the outro is the same played backwards
 *  - instrumental gaps: "." ".." "..." stepping every ~1.07 s in the lyric font
 */
import { syllableSteps } from './syllableTiming';
import type { LyricLine, LyricStyleConfig, RiriOrnament, RiriPlayerStyle, RiriSettings } from '../types/studio';
import { wordFadeAlpha } from './wordFade';
import {
  RIRI_CAM_DX,
  RIRI_CAM_DY,
  RIRI_CAM_FPS,
  RIRI_CAM_PERIOD_SEC,
  RIRI_CAM_ROT_DEG,
  RIRI_CAM_SCALE,
  RIRI_CAM_T0,
} from '../data/ririCamera';

// ---- Design-space layout (1920x1080, camera at rest) -----------------------------------------

export const RIRI_DESIGN_W = 1920;
export const RIRI_DESIGN_H = 1080;
/** Camera pivot: the point the measured camera offsets refer to. */
export const RIRI_PIVOT = { x: 1315, y: 549 };
/** Player shell box (hinge rail included). */
export const RIRI_SHELL = { x: 1003, y: 230, w: 630, h: 625 };
/**
 * Disc centre and radius, measured on the reference rest frame in design space: the disc's round
 * window fills the shell, so its visible radius is the one clipped by the shell window (the bare
 * rim reaches ~310 px at the top and bottom).
 */
export const RIRI_DISC = { cx: 1334.3, cy: 538, r: 306 };
/** Lyric block: left edge, em size, row pitch, baseline of a single row, max row width. */
export const RIRI_TEXT = { left: 242, em: 160, pitch: 178, baseline1: 622, maxRowW: 660, maxRows: 3 };
/** Vertical watermark: centre of the text column, em at the default size (28). */
export const RIRI_WM = { cx: 1695, cy: 527, em: 84, defaultSize: 28 };
/** Default lyric size setting that maps to the measured 160 px em. */
export const RIRI_DEFAULT_TEXT_SIZE = 70;

// ---- CD players ---------------------------------------------------------------------------------

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Player picker order. 'classic' is the clear moulded Discman of the reference clips (the default). */
export const RIRI_PLAYERS: ReadonlyArray<{ id: RiriPlayerStyle; label: string; hint: string }> = [
  { id: 'classic', label: 'Reference', hint: 'The clear moulded Discman from the reference clips (default)' },
  { id: 'discman', label: 'Discman', hint: 'Brushed silver portable player, clear lid, chrome spindle' },
  { id: 'crystal', label: 'Crystal', hint: 'See-through clear plastic player, circuit board inside' },
  { id: 'jewel', label: 'CD case', hint: 'Clear jewel case, smoky tray, rosette hub' },
  { id: 'deck', label: 'Hi-fi deck', hint: 'Black brushed-metal top loader, chrome puck' },
];
export const RIRI_PLAYER_IDS: readonly RiriPlayerStyle[] = RIRI_PLAYERS.map((p) => p.id);

/** Saved settings from the removed CD case designs open on the nearest realistic player. */
const LEGACY_PLAYER: Record<string, RiriPlayerStyle> = {
  'chrome-mech': 'deck',
  hud: 'deck',
  midnight: 'deck',
  minidisc: 'crystal',
  ember: 'jewel',
  gothic: 'jewel',
  sticker: 'jewel',
  holo: 'jewel',
  sakura: 'jewel',
  glitter: 'jewel',
};

/**
 * The photo-real players: each is one photographic layer (body, keyed to transparency, with a baked
 * soft contact shadow) measured in its own pixels: size, `pad` (shadow margin), the spindle centre
 * (cx, cy), the disc radius that fits its well (r) and, for players whose clamp sits on top of the
 * disc, the clamp's radius and crop box. `designH` is the body height in design px; every body is
 * centred on RIRI_PLAYER_CENTRE so the camera pivot, the lyric zone and the watermark work unchanged.
 */
export const RIRI_REAL_PLAYERS = {
  discman: { w: 689, h: 719, pad: 40, cx: 343.7, cy: 345.5, r: 278, hub: 58, hubBox: [268, 270, 152, 152], designH: 672, glass: 'lid', led: [582, 658] },
  crystal: { w: 688, h: 722, pad: 40, cx: 340, cy: 347.5, r: 258, hub: 0, hubBox: null, designH: 672, glass: 'lid', led: null },
  jewel: { w: 893, h: 792, pad: 40, cx: 474.4, cy: 394, r: 356, hub: 0, hubBox: null, designH: 612, glass: 'case', led: null },
  deck: { w: 708, h: 720, pad: 40, cx: 353.75, cy: 360.75, r: 226, hub: 64, hubBox: [272, 279, 164, 164], designH: 660, glass: 'none', led: null },
} as const;
export type RiriRealPlayer = keyof typeof RIRI_REAL_PLAYERS;
export const RIRI_PLAYER_CENTRE = { x: 1322, y: 540 };

export interface RiriPlayerGeometry {
  /** Body (no shadow) in design px: the art extent used for the lyric zone. */
  body: Box;
  /** Where the body bitmap (shadow margin included) is drawn. */
  image: Box;
  /** Disc centre + radius (design px). */
  disc: { cx: number; cy: number; r: number };
  /** Clamp / puck bitmap box (design px), if the player has one on top of the disc. */
  hub: Box | null;
  /** Design px per source pixel. */
  s: number;
}

/** Geometry of a player in design px (camera at rest). */
export function ririPlayerGeometry(player: RiriPlayerStyle): RiriPlayerGeometry {
  if (player === 'classic' || !(player in RIRI_REAL_PLAYERS)) {
    return {
      body: { x: 1001, y: 230, w: 639, h: 621 },
      image: { x: 950, y: 200, w: 720, h: 690 },
      disc: { ...RIRI_DISC },
      hub: null,
      s: 1,
    };
  }
  const p = RIRI_REAL_PLAYERS[player as RiriRealPlayer];
  const s = p.designH / p.h;
  const body = { x: RIRI_PLAYER_CENTRE.x - (p.w * s) / 2, y: RIRI_PLAYER_CENTRE.y - (p.h * s) / 2, w: p.w * s, h: p.h * s };
  return {
    body,
    image: { x: body.x - p.pad * s, y: body.y - p.pad * s, w: (p.w + 2 * p.pad) * s, h: (p.h + 2 * p.pad) * s },
    disc: { cx: body.x + p.cx * s, cy: body.y + p.cy * s, r: p.r * s },
    hub: p.hubBox ? { x: body.x + p.hubBox[0] * s, y: body.y + p.hubBox[1] * s, w: p.hubBox[2] * s, h: p.hubBox[3] * s } : null,
    s,
  };
}

const CLASSIC_CENTRE = { x: 1319, y: 542.5 };
/**
 * The ornaments were drawn around the classic player (639 x 621). A taller player gets them scaled
 * up about its own centre so the rules clear its hinge / edges: returns the centre and the scale.
 */
export function ririOrnamentFit(player: RiriPlayerStyle): { cx: number; cy: number; s: number } {
  if (player === 'classic' || !(player in RIRI_REAL_PLAYERS)) return { cx: CLASSIC_CENTRE.x, cy: CLASSIC_CENTRE.y, s: 1 };
  const b = ririPlayerGeometry(player).body;
  return { cx: b.x + b.w / 2, cy: b.y + b.h / 2, s: Math.max(1, (b.h + 56) / 655) };
}
export const RIRI_CLASSIC_CENTRE = CLASSIC_CENTRE;

/** Ornament extents (design px, around the classic player). */
const ORNAMENT_BOUNDS: Record<Exclude<RiriOrnament, 'none'>, Box> = {
  ornate: { x: 990, y: 170, w: 640, h: 800 },
  sleigh: { x: 985, y: 70, w: 670, h: 160 },
  crown: { x: 1530, y: 120, w: 175, h: 165 },
};

function unionBox(a: Box, b: Box): Box {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Everything the group draws around the disc (player or case + ornament), design px at rest. */
export function ririArtBounds(s: Pick<RiriSettings, 'player' | 'ornament'>): Box {
  const base = ririPlayerGeometry(s.player).body;
  if (!s.ornament || s.ornament === 'none') return { ...base };
  const o = ORNAMENT_BOUNDS[s.ornament];
  const f = ririOrnamentFit(s.player);
  const ob = { x: f.cx + (o.x - CLASSIC_CENTRE.x) * f.s, y: f.cy + (o.y - CLASSIC_CENTRE.y) * f.s, w: o.w * f.s, h: o.h * f.s };
  return unionBox(base, ob);
}

/** Clear space kept between the lyrics and the CD art (design px). */
export const RIRI_TEXT_GAP = 72;

/**
 * The box the lyric block must stay inside (design px, before the portrait text offset): left of
 * the art in landscape, under it when the layout is stacked. The watermark column beside the player
 * on the lyric side is kept clear too.
 */
export function ririTextZone(
  s: Pick<RiriSettings, 'player' | 'ornament' | 'wmPlace' | 'wmSide' | 'wmOrient'>,
  portrait: boolean,
  wmBeside = false
): Box {
  const b = ririArtBounds(s);
  if (!portrait) {
    let right = b.x - RIRI_TEXT_GAP;
    if (wmBeside && s.wmPlace !== 'lyrics' && s.wmSide === 'left' && s.wmOrient === 'vertical') right -= 110;
    const left = RIRI_TEXT.left;
    return { x: left, y: 70, w: Math.max(240, right - left), h: RIRI_DESIGN_H - 140 };
  }
  // stacked: the design region is x 940..1780 and y 150..1554 (see ririLayout)
  let top = b.y + b.h + RIRI_TEXT_GAP;
  if (wmBeside && s.wmPlace !== 'lyrics' && s.wmSide === 'below') top += 70;
  const left = RIRI_TEXT.left + RIRI_PORTRAIT_TEXT_DX;
  return { x: left, y: top, w: 1780 - 40 - left, h: Math.max(200, 1554 - 30 - top) };
}

/** Portrait (stacked) offset of the lyric block in design px. */
export const RIRI_PORTRAIT_TEXT_DX = 788;
export const RIRI_PORTRAIT_TEXT_DY = 727;

export interface RiriBlockFit {
  /** Em scale (<= 1) so the block fits the zone. */
  scale: number;
  /** Vertical shift (design px) that keeps the block inside the zone. */
  dy: number;
}

/**
 * Fits a lyric block into the zone: `widest` is the widest row at the full em, `rows` the row count.
 * The block is centred on `baseline1` (rows at `pitch`, cap height ~0.74 em, descenders ~0.24 em);
 * it shrinks until it fits the zone's width and height, then shifts to stay inside it.
 */
export function ririFitBlock(zone: Box, widest: number, rows: number, em: number, pitch: number, baseline1: number): RiriBlockFit {
  const asc = 0.76 * em;
  const desc = 0.26 * em;
  const hAt = (k: number) => (Math.max(1, rows) - 1) * pitch * k + (asc + desc) * k;
  let scale = 1;
  if (widest > zone.w) scale = Math.min(scale, zone.w / widest);
  if (hAt(1) > zone.h) scale = Math.min(scale, zone.h / hAt(1));
  scale = Math.max(0.12, scale);
  const half = ((Math.max(1, rows) - 1) * pitch * scale) / 2;
  const top = baseline1 - half - asc * scale;
  const bottom = baseline1 + half + desc * scale;
  let dy = 0;
  if (top < zone.y) dy = zone.y - top;
  else if (bottom > zone.y + zone.h) dy = zone.y + zone.h - bottom;
  return { scale, dy };
}

// ---- Settings ----------------------------------------------------------------------------------

export const RIRI_MEASURED_RPM = 4.45;

/** Settings version of the measured per-frame camera (no smoothing, motion glow on by default). */
export const RIRI_CAM_VERSION = 2;
/** Default Glow slider: reproduces the reference's flashes. */
export const RIRI_GLOW_DEFAULT = 50;

export const RIRI_DEFAULTS: RiriSettings = {
  camV: RIRI_CAM_VERSION,
  player: 'classic',
  tint: 'purple',
  tintColor: '#B07CC6',
  spinRpm: RIRI_MEASURED_RPM,
  spinDirection: 'cw',
  ornament: 'ornate',
  cameraMotion: 100,
  intro: true,
  cameraSpeed: 100,
  cameraGlow: RIRI_GLOW_DEFAULT,
  textGlow: 60,
  motionBlur: 0,
  beatPulse: 0,
  beatBpm: 112,
  wmPlace: 'player',
  wmSide: 'right',
  wmOrient: 'vertical',
  wmEvery: 2,
  wmStart: 0,
  wmAnim: 'type',
  reveal: 'fade',
  cdImageId: '',
};

/** Every riri setting key (all nested in the style's single `riri` field). */
export const RIRI_SETTING_KEYS = Object.keys(RIRI_DEFAULTS) as Array<keyof RiriSettings>;

const clampNum = (v: unknown, lo: number, hi: number, d: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : d;
  return Math.max(lo, Math.min(hi, n));
};

/** The style's riri settings with every field filled in and clamped. */
export function ririSettings(style: Pick<LyricStyleConfig, 'riri'> | null | undefined): RiriSettings {
  const r = (style?.riri ?? {}) as Partial<RiriSettings>;
  const pick = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (allowed.includes(v as T) ? (v as T) : d);
  const D = RIRI_DEFAULTS;
  const legacy = r.camV !== RIRI_CAM_VERSION;
  return {
    camV: RIRI_CAM_VERSION,
    player: pick(LEGACY_PLAYER[String(r.player)] ?? r.player, RIRI_PLAYER_IDS, D.player),
    tint: pick(r.tint, ['none', 'purple', 'mono-red', 'gold', 'custom'] as const, D.tint),
    tintColor: typeof r.tintColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.tintColor) ? r.tintColor : D.tintColor,
    spinRpm: clampNum(r.spinRpm, 0, 40, D.spinRpm),
    spinDirection: pick(r.spinDirection, ['cw', 'ccw'] as const, D.spinDirection),
    ornament: pick(r.ornament, ['ornate', 'sleigh', 'crown', 'none'] as const, D.ornament),
    cameraMotion: clampNum(r.cameraMotion, 0, 200, D.cameraMotion),
    intro: r.intro !== false,
    cameraSpeed: clampNum(r.cameraSpeed, 25, 200, D.cameraSpeed),
    // settings saved before the measured-glow camera (they still carry cameraSmooth, now gone) had
    // glow off by default: read their untouched 0 as the new default
    cameraGlow: clampNum(legacy && (r.cameraGlow ?? 0) === 0 ? D.cameraGlow : r.cameraGlow, 0, 100, D.cameraGlow),
    textGlow: clampNum(r.textGlow, 0, 100, D.textGlow),
    motionBlur: clampNum(r.motionBlur, 0, 100, D.motionBlur),
    beatPulse: clampNum(r.beatPulse, 0, 100, D.beatPulse),
    beatBpm: clampNum(r.beatBpm, 60, 200, D.beatBpm),
    wmPlace: pick(r.wmPlace, ['player', 'lyrics', 'both'] as const, D.wmPlace),
    wmSide: pick(r.wmSide, ['right', 'left', 'above', 'below'] as const, D.wmSide),
    wmOrient: pick(r.wmOrient, ['vertical', 'horizontal'] as const, D.wmOrient),
    wmEvery: Math.round(clampNum(r.wmEvery, 1, 6, D.wmEvery)),
    wmStart: Math.round(clampNum(r.wmStart, 0, 5, D.wmStart)),
    wmAnim: pick(r.wmAnim, ['type', 'fade'] as const, D.wmAnim),
    reveal: pick(r.reveal, ['fade', 'type'] as const, D.reveal),
    cdImageId: typeof r.cdImageId === 'string' ? r.cdImageId.slice(0, 80) : '',
  };
}

/** Disc angle in radians at time t (positive = clockwise on screen). */
export function ririDiscAngle(t: number, s: Pick<RiriSettings, 'spinRpm' | 'spinDirection'>): number {
  const dir = s.spinDirection === 'ccw' ? -1 : 1;
  return dir * ((s.spinRpm * 2 * Math.PI) / 60) * t;
}

// ---- Camera ------------------------------------------------------------------------------------

export interface RiriCamera {
  scale: number;
  /** Clockwise tilt, radians. */
  rot: number;
  /** Pivot offset in design px. */
  dx: number;
  dy: number;
}

/** Where the measured camera curve starts (first tracked frame after the reference's intro). */
export const RIRI_CAM_START_SEC = RIRI_CAM_T0;
/** Last measured sample; after it the curve repeats with its 5.65 s period. */
export const RIRI_CAM_END_SEC = RIRI_CAM_T0 + (RIRI_CAM_SCALE.length - 1) / RIRI_CAM_FPS;

/**
 * Reference time for media time t: the curve plays from RIRI_CAM_START_SEC at `speed`, holds its
 * first frame before that, and after the last measured frame steps back whole periods.
 */
export function ririCamCurveTime(t: number, speed = 1): number {
  let tau = RIRI_CAM_START_SEC + Math.max(0, t - RIRI_CAM_START_SEC) * speed;
  if (tau > RIRI_CAM_END_SEC) tau -= RIRI_CAM_PERIOD_SEC * Math.ceil((tau - RIRI_CAM_END_SEC) / RIRI_CAM_PERIOD_SEC);
  return tau;
}

/** The measured per-frame table at reference time tau: the frame itself, linear between frames. */
export function sampleRiriCurve(table: readonly number[], tau: number): number {
  const f = Math.max(0, Math.min(table.length - 1, (tau - RIRI_CAM_START_SEC) * RIRI_CAM_FPS));
  const i0 = Math.min(table.length - 2, Math.floor(f));
  const u = f - i0;
  return table[i0] + (table[i0 + 1] - table[i0]) * u;
}

/** Camera controls (all default to the measured reference curve). */
export interface RiriCameraControls {
  /** 0..2 amplitude of zoom / tilt / drift (1 = measured). */
  intensity: number;
  /** 0.25..2 tempo of the curve (1 = measured, 5.65 s period). */
  speed: number;
  /** 0..1 beat zoom pulse strength, and its tempo. */
  pulse: number;
  bpm: number;
}

export const RIRI_CAM_DEFAULTS: RiriCameraControls = { intensity: 1, speed: 1, pulse: 0, bpm: 112 };

/** Camera controls from the style's settings. */
export function ririCameraControls(s: Pick<RiriSettings, 'cameraMotion' | 'cameraSpeed' | 'beatPulse' | 'beatBpm'>): RiriCameraControls {
  return {
    intensity: s.cameraMotion / 100,
    speed: s.cameraSpeed / 100,
    pulse: s.beatPulse / 100,
    bpm: s.beatBpm,
  };
}

/** Peak extra zoom of one beat pulse at 100 %. */
export const RIRI_PULSE_SCALE = 0.035;

/**
 * The group camera at time t. With the default controls this is exactly the measured per-frame curve
 * (a plain number is read as the intensity, for older callers). `intensity` scales every term toward
 * rest (scale 1, level, no drift); `speed` plays the curve faster or slower; `pulse` adds a short
 * zoom-in on each beat that eases back out.
 */
export function computeRiriCamera(t: number, controls: number | Partial<RiriCameraControls> = 1): RiriCamera {
  const c: RiriCameraControls =
    typeof controls === 'number' ? { ...RIRI_CAM_DEFAULTS, intensity: controls } : { ...RIRI_CAM_DEFAULTS, ...controls };
  const k = Math.max(0, Math.min(2, c.intensity));
  const speed = Math.max(0.25, Math.min(2, c.speed));
  const tau = ririCamCurveTime(t, speed);
  let scale = 1 + (sampleRiriCurve(RIRI_CAM_SCALE, tau) - 1) * k;
  if (c.pulse > 0.001) scale *= 1 + RIRI_PULSE_SCALE * Math.max(0, Math.min(1, c.pulse)) * beatEnvelope(t, c.bpm);
  return {
    scale,
    // (+ 0 turns -0 into 0 at intensity 0)
    rot: ((sampleRiriCurve(RIRI_CAM_ROT_DEG, tau) * Math.PI) / 180) * k + 0,
    dx: sampleRiriCurve(RIRI_CAM_DX, tau) * k + 0,
    dy: sampleRiriCurve(RIRI_CAM_DY, tau) * k + 0,
  };
}

/** 0..1 beat envelope: a fast attack (40 ms) on each beat, exponential release. */
export function beatEnvelope(t: number, bpm: number): number {
  const beat = 60 / Math.max(30, bpm);
  const u = (Math.max(0, t - RIRI_CAM_START_SEC) % beat) / beat;
  const atk = 0.04 / beat;
  if (u < atk) {
    const a = u / atk;
    return a * a * (3 - 2 * a);
  }
  return Math.exp(-((u - atk) * beat) / 0.12);
}

/** Radius (design px) around the pivot at which camera motion is measured: the player's edge. */
export const RIRI_MOTION_RADIUS = 300;

/**
 * Speed of the group at the player's edge, design px per second: drift + zoom + tilt, from a central
 * difference of the camera (pure, so the preview and the export blur the same).
 */
export function ririCameraVelocity(t: number, controls: number | Partial<RiriCameraControls> = 1, h = 0.01): number {
  const a = computeRiriCamera(Math.max(0, t - h), controls);
  const b = computeRiriCamera(t + h, controls);
  const dt = t - h < 0 ? t + h : 2 * h;
  const drift = Math.hypot(b.dx - a.dx, b.dy - a.dy);
  const zoom = Math.abs(b.scale - a.scale) * RIRI_MOTION_RADIUS;
  const tilt = Math.abs(b.rot - a.rot) * RIRI_MOTION_RADIUS;
  return (drift + zoom + tilt) / Math.max(1e-6, dt);
}

/** Shutter (seconds of camera motion smeared into one frame) at motion blur 100 %. */
export const RIRI_BLUR_SHUTTER_SEC = 0.15;
/** Design px of smear per extra sample. */
export const RIRI_BLUR_PX_PER_SAMPLE = 5;
export const RIRI_BLUR_MAX_SAMPLES = 6;

export interface RiriMotionBlur {
  /** Seconds of camera motion covered by the smear (0 = sharp). */
  shutter: number;
  /** Length of the smear at the player's edge, design px (proportional to velocity). */
  spanPx: number;
  /** Extra draws of the group at earlier camera positions (0 = none). */
  samples: number;
}

/**
 * Motion blur for the frame at t: the group is redrawn `samples` times at the camera positions of the
 * last `shutter` seconds and averaged, which smears along the real motion (directional for drifts,
 * radial for zooms, arcs for tilts). The smear length is velocity x shutter, so it is zero at rest and
 * grows in proportion to how fast the camera moves.
 */
export function ririMotionBlur(t: number, amount: number, controls: number | Partial<RiriCameraControls> = 1): RiriMotionBlur {
  const a = Math.max(0, Math.min(1, amount));
  if (a <= 0) return { shutter: 0, spanPx: 0, samples: 0 };
  const shutter = a * RIRI_BLUR_SHUTTER_SEC;
  const spanPx = ririCameraVelocity(t, controls) * shutter;
  const samples = spanPx < 1.2 ? 0 : Math.min(RIRI_BLUR_MAX_SAMPLES, Math.ceil(spanPx / RIRI_BLUR_PX_PER_SAMPLE));
  return { shutter, spanPx, samples };
}

// ---- Camera glow -------------------------------------------------------------------------------
// Measured on the reference: the player brightens on every camera move and drops back on each hold
// (mean luminance of the shell, stabilised: ~47 at rest -> ~90 on the fastest moves). Best fit
// against the camera: 47.5 + 42.5 * sqrt(min(1, speed / 220 px/s)), held and released over ~0.08 s.

/** Camera speed (design px/s at the player's edge) at which the glow is full. */
export const RIRI_GLOW_FULL_VEL = 220;
/** Release time constant of the glow after a move (s). */
export const RIRI_GLOW_RELEASE_SEC = 0.08;
/** Look-back window of the glow's peak hold (s), in steps of one reference frame. */
export const RIRI_GLOW_STEP_SEC = 0.02;
export const RIRI_GLOW_TAPS = 12;
/** The Glow slider value that reproduces the reference (100 = twice as strong). */
export const RIRI_GLOW_REF_SETTING = 50;

/**
 * 0..1 motion glow envelope at t: rises at once with the camera's speed (sqrt response, full at
 * RIRI_GLOW_FULL_VEL) and decays exponentially once the camera stops. A pure function of t: it is a
 * peak hold over the camera speed of the last few frames, so preview and export agree.
 */
export function ririGlowEnvelope(t: number, controls: number | Partial<RiriCameraControls> = 1): number {
  let e = 0;
  for (let j = 0; j < RIRI_GLOW_TAPS; j++) {
    const tj = t - j * RIRI_GLOW_STEP_SEC;
    if (tj < 0) break;
    const decay = Math.exp(-(j * RIRI_GLOW_STEP_SEC) / RIRI_GLOW_RELEASE_SEC);
    if (decay <= e) break;
    const v = Math.sqrt(Math.min(1, ririCameraVelocity(tj, controls) / RIRI_GLOW_FULL_VEL));
    e = Math.max(e, v * decay);
  }
  return e;
}

/** Glow strength for the frame: the slider (0-100, 50 = reference) times the motion envelope; 0..2. */
export function ririGlowAmount(glowSetting: number, envelope: number): number {
  const g = Math.max(0, Math.min(100, glowSetting)) / RIRI_GLOW_REF_SETTING;
  return g * Math.max(0, Math.min(1, envelope));
}

// ---- Watermark placement -----------------------------------------------------------------------

/** On-the-lyrics watermark: is it shown on phrase `lineIndex` ("every N lines" from `start`)? */
export function ririWatermarkOnLine(lineIndex: number, every: number, start = 0): boolean {
  const n = Math.max(1, Math.min(6, Math.round(every)));
  const s = Math.max(0, Math.round(start));
  if (lineIndex < s) return false;
  return (lineIndex - s) % n === 0;
}

export interface RiriWmAnchor {
  /** Design-space anchor point, rotation (radians), alignment along the text, longest length. */
  x: number;
  y: number;
  rot: number;
  align: 'left' | 'center' | 'right';
  maxLen: number;
  /** Text size relative to the reference watermark (smaller above / below, where room is short). */
  emK: number;
}

/**
 * Where the beside-the-player watermark sits. Right + vertical is the reference (reads top to bottom
 * at (1695, 527)). Left + vertical sits in the gap between the lyrics and the player, reading bottom
 * to top. Above / below always read horizontally (there is no room for a vertical column there).
 */
export function ririPlayerWatermarkAnchor(side: RiriSettings['wmSide'], orient: RiriSettings['wmOrient'], art?: Box): RiriWmAnchor {
  const vertical = orient === 'vertical';
  // wider case designs push the side columns out so the watermark never sits on the case
  const leftX = art ? Math.min(946, art.x - 50) : 946;
  const rightX = art ? Math.max(RIRI_WM.cx, art.x + art.w + 52) : RIRI_WM.cx;
  switch (side) {
    case 'left':
      return vertical
        ? { x: leftX, y: 543, rot: -Math.PI / 2, align: 'center', maxLen: 560, emK: 1 }
        : { x: leftX + 29, y: 236, rot: 0, align: 'right', maxLen: 420, emK: 1 };
    case 'above':
      return { x: 1320, y: 92, rot: 0, align: 'center', maxLen: 640, emK: 0.75 };
    case 'below':
      return { x: 1320, y: 1022, rot: 0, align: 'center', maxLen: 640, emK: 0.75 };
    default:
      return vertical
        ? { x: rightX, y: RIRI_WM.cy, rot: Math.PI / 2, align: 'center', maxLen: 600, emK: 1 }
        : { x: rightX - 33, y: RIRI_WM.cy, rot: 0, align: 'left', maxLen: 1898 - (rightX - 33), emK: 1 };
  }
}

/** On-the-lyrics watermark: 0..1 reveal `age` s after the phrase's last word (typed or faded). */
export const RIRI_LYRIC_WM_DELAY = 0.12;
export const RIRI_LYRIC_WM_IN = 0.45;
export function lyricWatermarkReveal(age: number): number {
  if (age < RIRI_LYRIC_WM_DELAY) return 0;
  const k = Math.min(1, (age - RIRI_LYRIC_WM_DELAY) / RIRI_LYRIC_WM_IN);
  return 1 - Math.pow(1 - k, 2);
}

// ---- Intro / outro -----------------------------------------------------------------------------

/** Ring radius (px at 1080p) every 20 ms from t = 0, measured frame by frame (clip 1, 50 fps). */
const RING_R = [13, 14, 15, 16, 20, 24, 29, 34, 42, 52, 62, 75, 88, 105, 125, 152, 188, 261, 422, 641];
export const RIRI_INTRO_RING_END = 0.38;
export const RIRI_INTRO_FLASH_END = 0.42;
export const RIRI_INTRO_END = 0.52;

export interface RiriIntroState {
  /** 0..1 how much of the normal frame (player, lyrics) is visible. */
  content: number;
  /** Ring peak radius as a fraction of the frame height (0 = no ring). */
  ringR: number;
  /** 0..1 full-frame white flash. */
  white: number;
  /** Horizontal scan bar: 0..1 strength, height as a fraction of the frame height. */
  bar: number;
  barH: number;
  /** 0..1 white glow creeping in from the frame edges right after the flash. */
  edgeGlow: number;
}

const NO_INTRO: RiriIntroState = { content: 1, ringR: 0, white: 0, bar: 0, barH: 0, edgeGlow: 0 };

/** Intro state at time `u` seconds after the start (or before the end, for the outro). */
export function introAt(u: number): RiriIntroState {
  if (u >= RIRI_INTRO_END || u < 0) return NO_INTRO;
  if (u < RIRI_INTRO_RING_END) {
    const f = u / 0.02;
    const i = Math.min(RING_R.length - 2, Math.floor(f));
    const k = f - i;
    // interpolate in log space: the ring grows exponentially
    const r = Math.exp(Math.log(RING_R[i]) * (1 - k) + Math.log(RING_R[i + 1]) * k);
    return { content: 0, ringR: r / 1080, white: 0, bar: 0, barH: 0, edgeGlow: 0 };
  }
  if (u < RIRI_INTRO_FLASH_END) {
    const k = (u - RIRI_INTRO_RING_END) / (RIRI_INTRO_FLASH_END - RIRI_INTRO_RING_END);
    return { content: 0, ringR: (641 + 600 * k) / 1080, white: 0.55 + 0.45 * k, bar: 0, barH: 0, edgeGlow: 0 };
  }
  // 0.42 .. 0.52: scan bar sweeps over the fading-in player, white glow leaves the frame edges
  const k = (u - RIRI_INTRO_FLASH_END) / (RIRI_INTRO_END - RIRI_INTRO_FLASH_END);
  const ease = 1 - Math.pow(1 - k, 2);
  return {
    content: Math.min(1, 0.25 + 0.75 * ease),
    ringR: 0,
    white: Math.max(0, 0.35 * (1 - k * 3)),
    bar: Math.max(0, 1 - k),
    barH: 0.32 - 0.26 * ease,
    edgeGlow: Math.max(0, 1 - ease),
  };
}

/** Intro at the start, the same played backwards at the end (when enabled). */
export function computeRiriIntro(t: number, durationSec: number | undefined, enabled: boolean): RiriIntroState {
  if (!enabled) return NO_INTRO;
  if (t < RIRI_INTRO_END) return introAt(Math.max(0, t));
  if (durationSec && durationSec > 2 * RIRI_INTRO_END + 0.2 && t > durationSec - RIRI_INTRO_END) {
    return introAt(Math.max(0, durationSec - t));
  }
  return NO_INTRO;
}

// ---- Lyrics: units, rows, phrases --------------------------------------------------------------

/** A revealed piece of text: a whole word or, for a long word, one syllable chunk of it. */
export interface RiriUnit {
  /** Index of the word in the phrase. */
  word: number;
  /** Text of the unit (chunks of one word concatenate to the word). */
  text: string;
  start: number;
}

export interface RiriWord {
  text: string;
  start: number;
  end: number;
  /** When the voice ends the word (display hold aside): chunk steps follow it. */
  sungEnd?: number;
  /** Full word to lay out with while a word finisher shows part of it. */
  layout?: string;
}

/** Word reveal: lands from the right with a short horizontal smear and a grey-to-white fade. */
export const RIRI_WORD_IN_SEC = 0.1;
/** Horizontal smear length at the first frame of a word, in em. */
export const RIRI_WORD_SMEAR_EM = 0.32;
/** Fresh text is a little brighter / bolder (soft bloom) and relaxes over this long. */
export const RIRI_BLOOM_SEC = 0.36;
/** Block re-centring when a row is added, and phrase swaps: fast vertical move with motion smear. */
export const RIRI_SHIFT_SEC = 0.08;
/** Phrase swap: the old block smears and fades while the new one drops in. */
export const RIRI_SWAP_SEC = 0.09;
/** A phrase stays this long after its last word when the next phrase is not right behind it. */
export const RIRI_HOLD_SEC = 0.7;
/** Gaps at least this long show the "." ".." "..." dots. */
export const RIRI_DOTS_MIN_GAP = 1.2;
/** Dot step (measured 1.05-1.15 s; two beats at 112 bpm). */
export const RIRI_DOTS_STEP_SEC = 1.07;

export function ririWords(line: LyricLine): RiriWord[] {
  const safeStart = Number.isFinite(line?.start) ? line.start : 0;
  const safeEnd = Number.isFinite(line?.end) && line.end > safeStart ? line.end : safeStart + 0.5;
  const ws = (Array.isArray(line?.words) ? line.words : []).filter(
    (w) =>
      w &&
      String(w.text || '').trim().length > 0 &&
      Number.isFinite(w.start) &&
      Number.isFinite(w.end)
  );
  if (ws.length > 0) {
    return ws.map((w) => ({
      text: String(w.text).trim(),
      start: w.start,
      end: Math.max(w.start, w.end),
      sungEnd: Math.max(w.start, Number.isFinite(w.sungEnd) ? (w.sungEnd as number) : w.end),
      ...(w.layoutText ? { layout: String(w.layoutText).trim() } : {}),
    }));
  }
  const parts = String(line?.text || '').split(/\s+/).filter(Boolean);
  const span = Math.max(0.05, safeEnd - safeStart) / Math.max(1, parts.length);
  return parts.map((text, i) => ({
    text,
    start: safeStart + i * span,
    end: safeStart + (i + 1) * span,
  }));
}

const VOWEL = /[aeiouyAEIOUY]/;

/**
 * Splits a long word the way the reference types it ("mtha" + "fckas", "dino" + "saur",
 * "be-" + "beez"): at hyphens, and words of 8+ letters after a vowel group, chunks of 3+ letters.
 */
export function splitChunks(word: string): string[] {
  if (word.includes('-') && word.length > 2) {
    const parts = word.split(/(?<=-)/).filter(Boolean);
    if (parts.length > 1) return parts;
  }
  const letters = word.replace(/[^A-Za-z]/g, '');
  if (letters.length < 8) return [word];
  const chunks: string[] = [];
  let cur = '';
  const chars = Array.from(word);
  for (let i = 0; i < chars.length; i++) {
    cur += chars[i];
    const next = chars[i + 1];
    const remaining = chars.length - i - 1;
    if (cur.length >= 3 && VOWEL.test(chars[i]) && next && !VOWEL.test(next) && remaining >= 3 && chunks.length < 2) {
      chunks.push(cur);
      cur = '';
    }
  }
  if (cur) chunks.push(cur);
  return chunks.length > 1 ? chunks : [word];
}

/**
 * Reveal units of a phrase: one per word, or one per chunk for long words, timed by the shared
 * syllable timing (syllableTiming.ts) inside the word's sung span (before 2026-12-23: evenly over
 * ~45 % of the word, at least 0.12 s, which could run past a short word into the next one).
 */
export function buildRiriUnits(words: RiriWord[]): RiriUnit[] {
  const out: RiriUnit[] = [];
  words.forEach((w, wi) => {
    const chunks = splitChunks(w.text);
    if (chunks.length === 1) {
      out.push({ word: wi, text: w.text, start: w.start });
      return;
    }
    const cum: string[] = [];
    chunks.reduce((acc, c) => {
      cum.push(acc + c);
      return acc + c;
    }, '');
    const st = syllableSteps(cum, w.start, w.sungEnd ?? w.end);
    // a dropped chunk rides in with the next one shown (units of a word still concatenate to it)
    let from = 0;
    st.idx.forEach((ci, k) => {
      out.push({ word: wi, text: chunks.slice(from, ci + 1).join(''), start: st.times[k] });
      from = ci + 1;
    });
  });
  return out;
}

/**
 * Splits the phrase into at most `maxRows` rows, using as few rows as fit `maxW` and then the most
 * balanced split (smallest widest row): "can't tell / me nothing", "I beez in / the trap,".
 * Returns word indices per row. Words wider than maxW get their own row (the renderer shrinks them).
 */
export function layoutRiriRows(widths: number[], spaceW: number, maxW: number, maxRows = RIRI_TEXT.maxRows): number[][] {
  const n = widths.length;
  if (n === 0) return [];
  const rowW = (a: number, b: number) => {
    let w = 0;
    for (let i = a; i < b; i++) w += widths[i] + (i > a ? spaceW : 0);
    return w;
  };
  let best: { rows: number[][]; worst: number; over: number } | null = null;
  const consider = (cuts: number[]) => {
    const bounds = [0, ...cuts, n];
    const rows: number[][] = [];
    let worst = 0;
    let over = 0;
    for (let r = 0; r < bounds.length - 1; r++) {
      const w = rowW(bounds[r], bounds[r + 1]);
      worst = Math.max(worst, w);
      over += Math.max(0, w - maxW);
      rows.push(Array.from({ length: bounds[r + 1] - bounds[r] }, (_, k) => bounds[r] + k));
    }
    if (!best || over < best.over - 0.5 || (Math.abs(over - best.over) <= 0.5 && worst < best.worst - 0.5)) {
      best = { rows, worst, over };
    }
  };
  for (let rows = 1; rows <= Math.min(maxRows, n); rows++) {
    best = null;
    const rec = (start: number, left: number, cuts: number[]) => {
      if (left === 1) {
        consider(cuts);
        return;
      }
      for (let c = start + 1; c <= n - left + 1; c++) rec(c, left - 1, [...cuts, c]);
    };
    rec(0, rows, []);
    const b = best as { rows: number[][]; worst: number; over: number } | null;
    if (b && b.over <= 0.5) return b.rows;
    if (rows === Math.min(maxRows, n) && b) return b.rows;
  }
  return [Array.from({ length: n }, (_, i) => i)];
}

/** Baseline of row `i` of a block of `n` rows (design px), rows centred on the single-row baseline. */
export function rowBaseline(i: number, n: number, pitch = RIRI_TEXT.pitch, baseline1 = RIRI_TEXT.baseline1): number {
  return baseline1 + (i - (n - 1) / 2) * pitch;
}

export interface RiriPhraseWindow {
  /** Index of the lyric line shown as the main block (-1 none). */
  lineIndex: number;
  /** Previous phrase still smearing out during a swap (-1 none) and its exit progress 0..1. */
  prevIndex: number;
  prevExit: number;
  /** Instrumental dots: count 0..3 (0 = none). */
  dots: number;
  /** 0..1 fade of the block when it leaves on its own (no next phrase right behind). */
  fadeOut: number;
}

/** Which phrase is on screen at time t (pure). */
export function findRiriPhrase(lines: LyricLine[], t: number, introEnd = RIRI_INTRO_END - 0.07): RiriPhraseWindow {
  const out: RiriPhraseWindow = { lineIndex: -1, prevIndex: -1, prevExit: 0, dots: 0, fadeOut: 0 };
  if (!Array.isArray(lines) || lines.length === 0 || !Number.isFinite(t)) return out;

  const safeLineEnd = (l: LyricLine) => {
    const base = Number.isFinite(l?.end) ? l.end : Number.isFinite(l?.start) ? l.start + 0.5 : 0.5;
    const ends = ririWords(l).map((w) => w.end).filter(Number.isFinite);
    return ends.length > 0 ? Math.max(base, ...ends) : base;
  };

  const starts = lines.map((l) => {
    const base = Number.isFinite(l?.start) ? l.start : Infinity;
    const ws = ririWords(l).map((w) => w.start).filter(Number.isFinite);
    if (ws.length > 0 && Number.isFinite(base)) return Math.min(base, ...ws);
    if (ws.length > 0) return Math.min(...ws);
    return base;
  });

  let cur = -1;
  let curStart = -Infinity;
  let nextStart = Infinity;
  let prevIdx = -1;
  let prevStart = -Infinity;
  for (let i = 0; i < lines.length; i++) {
    const s = starts[i];
    if (!Number.isFinite(s)) continue;
    if (s <= t) {
      if (s >= curStart) {
        prevIdx = cur;
        prevStart = curStart;
        curStart = s;
        cur = i;
      } else if (s >= prevStart) {
        prevStart = s;
        prevIdx = i;
      }
    } else if (s < nextStart) {
      nextStart = s;
    }
  }

  if (cur >= 0) {
    const l = lines[cur];
    const lastEnd = safeLineEnd(l);
    const holdUntil = Math.min(nextStart, lastEnd + RIRI_HOLD_SEC);
    if (t < holdUntil) {
      out.lineIndex = cur;
    } else if (t < holdUntil + RIRI_SWAP_SEC && nextStart > holdUntil + 0.001) {
      // leaving on its own (a gap follows)
      out.lineIndex = cur;
      out.fadeOut = (t - holdUntil) / RIRI_SWAP_SEC;
    }
    // swap smear: previous phrase overlapping the start of this one
    if (out.lineIndex === cur && prevIdx >= 0 && t - curStart < RIRI_SWAP_SEC) {
      const pEnd = safeLineEnd(lines[prevIdx]);
      if (pEnd + RIRI_HOLD_SEC >= curStart - 0.001) {
        out.prevIndex = prevIdx;
        out.prevExit = (t - curStart) / RIRI_SWAP_SEC;
      }
    }
  }
  if (out.lineIndex < 0) {
    // instrumental gap: dots when it is long enough
    const prevEnd = cur >= 0 ? safeLineEnd(lines[cur]) + RIRI_HOLD_SEC + RIRI_SWAP_SEC : introEnd;
    const gapStart = Math.max(prevEnd, introEnd);
    if (t >= gapStart && nextStart - gapStart >= RIRI_DOTS_MIN_GAP) {
      const k = Math.floor((t - gapStart) / RIRI_DOTS_STEP_SEC);
      out.dots = k <= 0 ? 0 : ((k - 1) % 3) + 1;
    }
  }
  return out;
}

export interface RiriUnitState {
  /** 0..1 opacity (grey to white on black). */
  alpha: number;
  /** Horizontal offset in em (lands from the right). */
  offsetEm: number;
  /** 0..1 horizontal smear strength. */
  smear: number;
  /** 0..1 bloom strength. */
  bloom: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Reveal of one unit `age` seconds after its start (null = not yet shown). */
export function unitReveal(age: number, reveal: 'fade' | 'type' = 'fade'): RiriUnitState | null {
  if (age < 0) return null;
  // "Word type": the word is simply there, at full ink, the moment it is sung
  if (reveal === 'type') return { alpha: 1, offsetEm: 0, smear: 0, bloom: 0 };
  const k = clamp01(age / RIRI_WORD_IN_SEC);
  const ease = 1 - Math.pow(1 - k, 3);
  return {
    // eased fade-in from nothing (wordFade.ts) instead of landing at 15 %
    alpha: wordFadeAlpha(age),
    offsetEm: 0.12 * (1 - ease),
    smear: 1 - ease,
    bloom: Math.max(0, 1 - age / RIRI_BLOOM_SEC),
  };
}

/** Eased 0..1 progress of the vertical block move that starts at `t0`. */
export function shiftProgress(t: number, t0: number): number {
  const k = clamp01((t - t0) / RIRI_SHIFT_SEC);
  return 1 - Math.pow(1 - k, 2);
}

// ---- Frame layout ------------------------------------------------------------------------------

export interface RiriLayout {
  /** Frame px per design px. */
  s: number;
  /** Frame position of design (0, 0). */
  ox: number;
  oy: number;
  /** Extra design offset of the lyric block (portrait stacks it under the player). */
  textDX: number;
  textDY: number;
  portrait: boolean;
}

/**
 * Maps the measured 16:9 design onto any frame. 16:9 is the reference exactly. Other ratios pick the
 * larger of: the landscape layout fitted to the frame, or a stacked layout (player + ornaments on
 * top, lyrics underneath) for tall / square frames.
 */
export function ririLayout(width: number, height: number): RiriLayout {
  const aspect = width / Math.max(1, height);
  const sLand = Math.min(height / RIRI_DESIGN_H, width / (aspect >= 1.7 ? RIRI_DESIGN_W : 1600));
  // stacked: player box 960..1760 x 150..960 (810 tall), 60 gap, 3 lyric rows (~540)
  const sPort = Math.min(width / 840, height / 1450);
  if (aspect >= 1.7 || sLand >= sPort) {
    const ox = aspect >= 1.7 ? (width - RIRI_DESIGN_W * sLand) / 2 : width / 2 - 980 * sLand;
    return { s: sLand, ox, oy: (height - RIRI_DESIGN_H * sLand) / 2, textDX: 0, textDY: 0, portrait: false };
  }
  const top = (height - 1404 * sPort) / 2;
  return { s: sPort, ox: width / 2 - 1360 * sPort, oy: top - 150 * sPort, textDX: RIRI_PORTRAIT_TEXT_DX, textDY: RIRI_PORTRAIT_TEXT_DY, portrait: true };
}
