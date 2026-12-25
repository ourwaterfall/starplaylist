/**
 * typography v2: black space with white bokeh and drifting dust, a soft teal-grey spotlight and a deep
 * vignette. Elegant white serif (Old Standard TT) with a tight glyph glow. Every lyric line is a small
 * 3D "shot" with its own camera; five shot types cycle line by line, exactly in the order of the
 * reference clip:
 *
 *   1. star     the line's first words fly past the camera (dolly through), the last two land stacked
 *               in CAPS inside a big outlined, extruded, spinning star.
 *   2. road     the first words sit small over a little star, tumble away; the next-to-last word turns
 *               yellow, stands up, then falls flat onto the ground and becomes a 3D road the camera
 *               flies along, the last word standing at its far end in red.
 *   3. paragraph  the words assemble letter by letter into two (or three) tilted rows, mixed sizes and
 *               italics that keep restyling, one accent word in red, the camera dollying out as the
 *               paragraph grows.
 *   4. caps     a small word over a star, the next word flies through the camera huge and blurred, then
 *               the last two words in widely tracked CAPS that tighten as the camera rushes in.
 *   5. title    two CAPS words stacked and offset (a name), the rest of the line in small italics under
 *               them, the head turning italic as the tail fills in.
 *
 * Lines separated by a pause fade to black (the whole scene, bokeh included); lines that follow each
 * other directly hand over with a camera whip (the old line slides out left, the new one in from the
 * right). Letters scatter / assemble with per-letter 3D offsets, rotation, scale and blur.
 *
 * Reference: files/uploads/1000033636-8af5a3f3c08d.mp4 (1280x720, 30 fps, 29.6 s).
 * Font: Old Standard TT (regular / italic / bold, bundled for this style).
 *
 * MODULE CONTRACT (docs/TYPOGRAPHY.md): this file is the WHOLE style. The shared wiring
 * (typographyRenderer.ts, presets, Style tab, export) only reads `TYPOGRAPHY_V2` at the bottom.
 * drawTypographyV2 is a pure function of the frame (no state between frames), so preview = export.
 */
import type { LyricLine, LyricStyleConfig } from '../../types/studio';
import { scratchCanvas } from '../scratchCanvas';
import {
  type Camera,
  type CameraMatrices,
  type Mat4,
  type TextQuad,
  type TypoCombo,
  type TypoFont,
  type TypoSpec,
  type TypographyFrame,
  type TypographyStyleModule,
  type Vec3,
  bloom,
  cameraMatrices,
  clamp,
  clamp01,
  deg,
  ease,
  fillBackground,
  hash01,
  layoutLetters,
  lerp,
  lineIndexAt,
  m4,
  measureEm,
  mixHex,
  noise1,
  normaliseSettings,
  progress,
  project,
  renderScene,
  smoothstep,
} from './shared';

export const TYPOGRAPHY_V2_VERSION = 2;

export type TypographyV2Layout = 'cycle' | 'star' | 'road' | 'paragraph' | 'caps' | 'title';
const LAYOUTS: readonly TypographyV2Layout[] = ['cycle', 'star', 'road', 'paragraph', 'caps', 'title'];

export interface TypographyV2Settings {
  /** Settings version (internal). */
  v: number;
  /** Colour combo id (TYPOGRAPHY_V2_COMBOS). */
  combo: string;
  /** Overall motion / effect intensity, 0-200 %. */
  intensity: number;
  /** Seed for every random choice (internal). */
  seed: number;
  /** Glyph glow around the words and stars, 0-100 %. */
  glow: number;
  /** Thickness of the 3D stars and the road, 0-100 %. */
  extrude: number;
  /** Camera moves (dolly, whip, roll, drift), 0-100 %. */
  camera: number;
  /** Outlined spinning stars, 0-100 % (0 = none). */
  stars: number;
  /** Bokeh discs and dust, 0-100 %. */
  bokeh: number;
  /** Depth-of-field blur on near / far words and particles, 0-100 %. */
  dof: number;
  /** How far letters scatter when they assemble, 0-100 %. */
  scatter: number;
  /** Mixed sizes and italics (and their restyling), 0-100 %. */
  variety: number;
  /** Accent-coloured words (red word, yellow road), 0-100 % colour strength. */
  accents: number;
  /** Background spotlight + vignette, 0-100 %. */
  spotlight: number;
  /** Which shot each line gets: 'cycle' (like the reference) or one shot for every line. */
  layout: TypographyV2Layout;
  /** Long pauses between lines: 'fade' to black (like the reference) or 'hold' the line until the next. */
  pauses: 'fade' | 'hold';
}

export const TYPOGRAPHY_V2_COMBOS: TypoCombo[] = [
  { id: 'night', label: 'Night', bg: '#030404', text: '#F4F7F7', accent: '#F01414' },
  { id: 'gold', label: 'Gold', bg: '#040302', text: '#FFF6E6', accent: '#FFC21A' },
  { id: 'ice', label: 'Ice', bg: '#020406', text: '#EEF8FF', accent: '#35C8FF' },
  { id: 'rose', label: 'Rose', bg: '#070305', text: '#FFF0F3', accent: '#FF4D7A' },
];

/** Second accent (the road) and the spotlight tint, per combo. */
const COMBO_EXTRA: Record<string, { road: string; spot: string; star: string }> = {
  night: { road: '#F5E61E', spot: '#24302F', star: '#F4F7F7' },
  gold: { road: '#FF8A1E', spot: '#2E2618', star: '#FFE9B8' },
  ice: { road: '#7DF0FF', spot: '#16283A', star: '#DDF3FF' },
  rose: { road: '#FFD1DC', spot: '#2E1A22', star: '#FFE0E8' },
  custom: { road: '#F5E61E', spot: '#24302F', star: '#F4F7F7' },
};

export const TYPOGRAPHY_V2_DEFAULTS: TypographyV2Settings = {
  v: TYPOGRAPHY_V2_VERSION,
  combo: 'night',
  intensity: 100,
  seed: 15840,
  glow: 65,
  extrude: 55,
  camera: 70,
  stars: 100,
  bokeh: 70,
  dof: 60,
  scatter: 70,
  variety: 60,
  accents: 100,
  spotlight: 70,
  layout: 'cycle',
  pauses: 'fade',
};

const SPEC: TypoSpec<TypographyV2Settings> = {
  intensity: [0, 200],
  seed: [0, 2147483647],
  glow: [0, 100],
  extrude: [0, 100],
  camera: [0, 100],
  stars: [0, 100],
  bokeh: [0, 100],
  dof: [0, 100],
  scatter: [0, 100],
  variety: [0, 100],
  accents: [0, 100],
  spotlight: [0, 100],
  layout: LAYOUTS,
  pauses: ['fade', 'hold'],
};

/** Normalised settings of a style (every key present and in range). */
export function typographyV2Settings(style: Pick<LyricStyleConfig, 'typographyV2'> | null | undefined): TypographyV2Settings {
  return normaliseSettings(style?.typographyV2, TYPOGRAPHY_V2_DEFAULTS, SPEC, TYPOGRAPHY_V2_COMBOS);
}

/** The lyric face (registered in src/index.css and scripts/style-frames/render.ts). */
export const TYPOGRAPHY_V2_FONT: TypoFont = { family: 'Typo Old Standard', weight: 400 };
const FONT_REG = TYPOGRAPHY_V2_FONT;
const FONT_ITAL: TypoFont = { family: 'Typo Old Standard', weight: 400, italic: true };
export const TYPOGRAPHY_V2_FONT_LOADS: readonly string[] = ['400 64px "Typo Old Standard"', 'italic 400 64px "Typo Old Standard"', '700 64px "Typo Old Standard"'];

// =================================================================================================
// Frame context
// =================================================================================================

const FOV = 40;
const TAN = Math.tan(deg(FOV / 2));

interface Pal {
  text: string;
  accent: string;
  road: string;
  star: string;
  spot: string;
  bg: string;
}

interface Ctx {
  t: number;
  W: number;
  H: number;
  aspect: number;
  s: TypographyV2Settings;
  seed: number;
  /** Intensity 0..2. */
  k: number;
  /** Camera 0..1 (times intensity for big moves). */
  cam: number;
  scatter: number;
  variety: number;
  pal: Pal;
}

/** A word placed for the frame (one per lyric word). */
interface LW {
  text: string;
  start: number;
  end: number;
}

/** An outlined, extruded star in 3D. */
interface Star3D {
  model: Mat4;
  r: number;
  depth: number;
  alpha: number;
  /** Line width as a fraction of r. */
  line: number;
  color: string;
}

interface Shot {
  quads: TextQuad[];
  stars: Star3D[];
  cam: Camera;
  /** Focus distance (camera to the subject) for depth of field. */
  focus: number;
}

type ShotKind = Exclude<TypographyV2Layout, 'cycle'>;
const CYCLE: readonly ShotKind[] = ['star', 'road', 'paragraph', 'caps', 'title'];

/** Smallest / largest word counts each shot handles well. */
const FITS: Record<ShotKind, [number, number]> = {
  star: [1, 6],
  road: [2, 6],
  paragraph: [2, 40],
  caps: [3, 7],
  title: [3, 14],
};

/** The shot a line gets (pure of the line index, word count and seed). */
export function typographyV2ShotFor(li: number, wordCount: number, layout: TypographyV2Layout, seed: number): ShotKind {
  if (layout !== 'cycle') {
    const [lo, hi] = FITS[layout];
    if (wordCount >= lo && wordCount <= hi) return layout;
  }
  const offset = Math.abs(Math.round(seed)) % CYCLE.length;
  for (let i = 0; i < CYCLE.length; i++) {
    const kind = CYCLE[(li + offset + i) % CYCLE.length];
    const [lo, hi] = FITS[kind];
    if (wordCount >= lo && wordCount <= hi) return kind;
  }
  return 'paragraph';
}

// =================================================================================================
// Small helpers
// =================================================================================================

const h01 = (c: Ctx, a: number, b = 0, d = 0) => hash01(c.seed, a, b, d);
const sgn = (v: number) => (v < 0.5 ? -1 : 1);

/** Visible width at distance d for the frame's aspect. */
function visW(c: Ctx, d: number): number {
  return 2 * d * TAN * c.aspect;
}

function camAt(pos: Vec3, target: Vec3, roll = 0, fov = FOV): Camera {
  return { pos, target, roll, fov, near: 0.1, far: 220 };
}

function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

function upperKeep(text: string): string {
  return text.toUpperCase();
}

/** Width of a word in world units (font, em size, extra tracking in em between letters). */
function wordWidth(text: string, font: TypoFont, size: number, tracking = 0): number {
  const n = Array.from(text).length;
  return (measureEm(text, font) + tracking * Math.max(0, n - 1)) * size;
}

// =================================================================================================
// Words and letters
// =================================================================================================

type Enter = 'assemble' | 'fade' | 'none';

interface WordSpec {
  text: string;
  font: TypoFont;
  /** World em size. */
  size: number;
  /** Parent placement (block); the word sits at `pos` / `rot` inside it. */
  parent?: Mat4;
  pos: Vec3;
  rot?: Vec3;
  color: string;
  alpha?: number;
  /** When the entrance starts. */
  start: number;
  enter?: Enter;
  /** Extra letter spacing (em). */
  tracking?: number;
  /** Random key for the letter offsets. */
  key: number;
  blur?: number;
  glowColor?: string;
  extrude?: TextQuad['extrude'];
  /** Alignment of the word box at pos ('center' default, 'left' = pos is the left edge). */
  align?: 'center' | 'left';
  /** Per-letter exit (scatter away) progress 0..1. */
  exit?: number;
  layer?: number;
}

/** Duration of a word's letter entrance (s). */
function enterDur(n: number, enter: Enter = 'assemble'): { stag: number; dur: number } {
  if (enter === 'fade') return { stag: clamp(0.12 / Math.max(1, n), 0.01, 0.03), dur: 0.5 };
  const stag = clamp(0.32 / Math.max(1, n), 0.025, 0.06);
  return { stag, dur: 0.42 };
}

/** Quads that skip depth of field and the near / far fades (the road: one huge quad under the camera). */
const NO_DOF = new WeakSet<TextQuad>();

/** Push a word as per-letter quads while it moves letter by letter, else as one quad. */
function pushWord(out: TextQuad[], c: Ctx, w: WordSpec): void {
  const t = c.t;
  const a0 = w.alpha ?? 1;
  if (a0 <= 0.003 || t < w.start - 1e-6) return;
  const chars = Array.from(w.text);
  const n = chars.length;
  const tracking = w.tracking ?? 0;
  const enter = w.enter ?? 'assemble';
  const { stag, dur } = enterDur(n, enter);
  const settled = t >= w.start + stag * n + dur;
  const exit = clamp01(w.exit ?? 0);
  const width = wordWidth(w.text, w.font, w.size, tracking);
  const shift = w.align === 'left' ? width / 2 : 0;
  const wordM = m4.mul(w.parent ?? m4.identity(), m4.trs([w.pos[0] + shift, w.pos[1], w.pos[2]], w.rot ?? [0, 0, 0]));
  const glow = w.glowColor ? { color: w.glowColor, size: 0.5, alpha: 0 } : undefined;
  const base = { font: w.font, size: w.size, color: w.color, blur: w.blur ?? 0, extrude: w.extrude, glow, layer: w.layer };
  if ((settled || enter === 'none') && Math.abs(tracking) < 1e-3 && exit <= 0) {
    out.push({ ...base, text: w.text, model: wordM, alpha: a0, align: 'center' });
    return;
  }
  const letters = layoutLetters(w.text, w.font);
  const total = (letters.length ? letters[letters.length - 1].x + letters[letters.length - 1].width : 0) + tracking * Math.max(0, n - 1);
  const sc = c.scatter * c.k;
  letters.forEach((l, i) => {
    if (!l.char.trim()) return;
    const xEm = l.x + i * tracking + l.width / 2 - total / 2;
    const p = enter === 'none' ? 1 : clamp01((t - (w.start + i * stag)) / dur);
    if (p <= 0) return;
    const hk = (j: number) => hash01(c.seed, w.key, i, j);
    let dx = 0;
    let dy = 0;
    let dz = 0;
    let rx = 0;
    let ry = 0;
    let rz = 0;
    let scl = 1;
    let alpha = a0;
    let blur = w.blur ?? 0;
    let color = w.color;
    if (enter === 'assemble') {
      const e = 1 - ease.outCubic(p);
      dx = (hk(1) - 0.5) * 0.9 * sc * e;
      dy = (hk(2) - 0.5) * 1.8 * sc * e;
      dz = (hk(3) * 2.6 - 0.6) * sc * e;
      rx = (hk(4) - 0.5) * deg(140) * sc * e;
      ry = (hk(5) - 0.5) * deg(120) * sc * e;
      rz = (hk(6) - 0.5) * deg(70) * sc * e;
      scl = lerp(1, lerp(0.35, 1.9, hk(7)), Math.min(1, sc) * e);
      alpha *= clamp01(p * 2.2);
      blur = Math.max(blur, e * 0.85);
    } else if (enter === 'fade') {
      const e = 1 - ease.outQuad(p);
      dz = -0.6 * e * Math.min(1, sc + 0.3);
      dx = 0.25 * e * Math.min(1, sc + 0.3);
      alpha *= lerp(0.08, 1, ease.outQuad(p));
      color = mixHex(w.color, '#5d6466', e * 0.85);
      blur = Math.max(blur, e * 0.5);
    }
    if (exit > 0) {
      const e = ease.inCubic(exit);
      dx += (hk(11) - 0.5) * 3.2 * e * Math.max(0.3, sc);
      dy += (hk(12) - 0.3) * 2.4 * e * Math.max(0.3, sc);
      dz += (hk(13) * 5 + 1) * e;
      rx += (hk(14) - 0.5) * deg(260) * e;
      ry += (hk(15) - 0.5) * deg(260) * e;
      rz += (hk(16) - 0.5) * deg(120) * e;
      alpha *= 1 - smoothstep(0.45, 1, exit);
      blur = Math.max(blur, e);
    }
    const lm = m4.mul(wordM, m4.trs([xEm * w.size + dx * w.size, dy * w.size, dz * w.size], [rx, ry, rz], scl));
    out.push({ ...base, text: l.char, model: lm, alpha, blur, color, align: 'center' });
  });
}

/** A whole-word crossfade between two faces / sizes (italic restyling). */
function pushMorphWord(out: TextQuad[], c: Ctx, w: WordSpec, alt: { font: TypoFont; size: number } | null, morph: number): void {
  if (!alt || morph <= 0) {
    pushWord(out, c, w);
    return;
  }
  if (morph >= 1) {
    pushWord(out, c, { ...w, font: alt.font, size: alt.size });
    return;
  }
  const size = lerp(w.size, alt.size, morph);
  pushWord(out, c, { ...w, size, alpha: (w.alpha ?? 1) * (1 - morph) });
  pushWord(out, c, { ...w, font: alt.font, size, alpha: (w.alpha ?? 1) * morph });
}

// =================================================================================================
// Stars
// =================================================================================================

function starModel(pos: Vec3, rot: Vec3, scale = 1): Mat4 {
  return m4.trs(pos, rot, scale);
}

function drawStars(ctx: CanvasRenderingContext2D, cm: CameraMatrices, stars: readonly Star3D[], c: Ctx): void {
  if (!stars.length) return;
  const g = c.s.glow / 100;
  const depthMul = c.s.extrude / 100;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.lineJoin = 'miter';
  ctx.miterLimit = 6;
  for (const st of stars) {
    if (st.alpha <= 0.003) continue;
    const pts = 10;
    const front: { x: number; y: number; ppu: number; ok: boolean }[] = [];
    const back: { x: number; y: number; ok: boolean }[] = [];
    const dz = st.depth * depthMul * st.r;
    for (let i = 0; i < pts; i++) {
      const rr = i % 2 === 0 ? st.r : st.r * 0.42;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const x = Math.cos(a) * rr;
      const y = -Math.sin(a) * rr;
      const f = m4.apply(st.model, [x, y, dz / 2]);
      const b = m4.apply(st.model, [x, y, -dz / 2]);
      const pf = project(cm, [f[0], f[1], f[2]]);
      const pb = project(cm, [b[0], b[1], b[2]]);
      front.push({ x: pf.x, y: pf.y, ppu: pf.pxPerUnit, ok: pf.visible });
      back.push({ x: pb.x, y: pb.y, ok: pb.visible });
    }
    if (front.some((p) => !p.ok) || back.some((p) => !p.ok)) continue;
    const ppu = front.reduce((s, p) => s + p.ppu, 0) / pts;
    const lw = Math.max(0.8, st.line * st.r * ppu);
    const path = (P: { x: number; y: number }[]) => {
      ctx.beginPath();
      P.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
    };
    const side = mixHex(st.color, '#1a1f20', 0.55);
    if (dz > 1e-4) {
      // side walls (a ribbon between the back and front outlines)
      ctx.globalAlpha = clamp01(st.alpha * 0.85);
      ctx.fillStyle = side;
      for (let i = 0; i < pts; i++) {
        const j = (i + 1) % pts;
        ctx.beginPath();
        ctx.moveTo(front[i].x, front[i].y);
        ctx.lineTo(front[j].x, front[j].y);
        ctx.lineTo(back[j].x, back[j].y);
        ctx.lineTo(back[i].x, back[i].y);
        ctx.closePath();
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      path(back);
      ctx.strokeStyle = side;
      ctx.globalAlpha = clamp01(st.alpha * 0.9);
      ctx.lineWidth = lw * 0.8;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
    path(front);
    ctx.lineJoin = 'miter';
    glowLine(ctx, st.color, lw, g, st.alpha);
  }
  ctx.restore();
}

/** Crisp stroke with a soft neon halo (no shadowBlur). */
function glowLine(ctx: CanvasRenderingContext2D, color: string, width: number, glow: number, alpha: number): void {
  if (glow > 0) {
    ctx.strokeStyle = color;
    for (const [mul, a] of [
      [4.5, 0.07],
      [2.6, 0.14],
    ] as const) {
      ctx.globalAlpha = clamp01(a * glow * alpha);
      ctx.lineWidth = width * mul;
      ctx.stroke();
    }
  }
  ctx.globalAlpha = clamp01(alpha);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

// =================================================================================================
// Shots
// =================================================================================================

interface ShotIn {
  c: Ctx;
  line: LyricLine;
  li: number;
  words: LW[];
  /** When this line's shot ends (fade or handover). */
  end: number;
}

/** Global camera drift (noise), scaled by the camera setting. */
function drift(c: Ctx, li: number): { off: Vec3; roll: number } {
  const a = c.cam * Math.min(1.5, c.k);
  const t = c.t;
  return {
    off: [noise1(c.seed + li * 13, t * 0.35) * 0.45 * a, noise1(c.seed + 7 + li * 13, t * 0.3) * 0.3 * a, 0],
    roll: noise1(c.seed + 19 + li * 13, t * 0.25) * deg(3) * a,
  };
}

function withDrift(cam: Camera, c: Ctx, li: number): Camera {
  const d = drift(c, li);
  return { ...cam, pos: [cam.pos[0] + d.off[0], cam.pos[1] + d.off[1], cam.pos[2]], target: [cam.target[0] + d.off[0] * 0.4, cam.target[1] + d.off[1] * 0.4, cam.target[2]], roll: (cam.roll ?? 0) + d.roll };
}

// ---- 1. star: dolly through the first words, the last two stacked inside a spinning star ----------

function shotStar(si: ShotIn): Shot {
  const { c, words, li } = si;
  const t = c.t;
  const n = words.length;
  const nStack = n >= 3 ? 2 : n;
  const nPre = n - nStack;
  const k = c.k;
  const camA = c.cam;
  const stackStart = words[nPre].start;
  const lineStart = words[0].start;
  const quads: TextQuad[] = [];
  const stars: Star3D[] = [];
  // stack layout (CAPS rows inside the star)
  const rows = words.slice(nPre).map((w) => upperKeep(w.text));
  const maxEm = Math.max(...rows.map((r) => measureEm(r, FONT_REG)), 1);
  const em = Math.min(1.6, 5.0 / maxEm);
  const rowGap = em * 1.02;
  const y0 = ((rows.length - 1) * rowGap) / 2 + em * 0.12;
  const dEnd = 10.2;
  const dStart = dEnd + Math.min(16, 6.5 * nPre) * clamp(camA * k + 0.25, 0.3, 1.6);
  const travelEase = (x: number) => ease.outCubic(x) * 0.65 + x * 0.35;
  const travel = travelEase(progress(t, lineStart - 0.05, Math.max(0.4, stackStart + 0.3 - lineStart)));
  const push = progress(t, stackStart, Math.max(0.5, si.end - stackStart)) * 1.6 * camA * k;
  const camZ = (tt: number) => {
    const tr = travelEase(progress(tt, lineStart - 0.05, Math.max(0.4, stackStart + 0.3 - lineStart)));
    return lerp(dStart, dEnd, tr);
  };
  const cz = lerp(dStart, dEnd, travel) - push;
  // pre words: each appears ~7.5 units in front of the camera, off to one side, and is passed by
  let followX = 0;
  let followY = 0;
  for (let i = 0; i < nPre; i++) {
    const w = words[i];
    const side = i % 2 === 0 ? -1 : 1;
    const zi = camZ(w.start + 0.1) - 8.5;
    const x = side * (0.3 + 0.35 * h01(c, li, i, 1)) * (1 + 0.15 * i);
    const y = (i % 2 === 0 ? 0.45 : 0.55) + (h01(c, li, i, 2) - 0.5) * 0.3;
    const text = i === 0 ? upperKeep(w.text) : w.text;
    const size = i === 0 ? 0.95 : 0.75;
    const rz = side * -deg(8 + 14 * h01(c, li, i, 3)) * Math.min(1.5, k);
    const ry = side * -deg(14 + 16 * h01(c, li, i, 4)) * Math.min(1.5, k);
    const vis = 1 - smoothstep(0.0, 0.25, t - (words[nPre].start + 0.55));
    pushWord(quads, c, { text, font: FONT_REG, size, pos: [x, y, zi], rot: [0, ry, rz], color: c.pal.text, start: w.start, key: li * 100 + i, alpha: vis });
    const wgt = clamp01(progress(t, w.start, 0.5)) * (1 - clamp01(progress(t, words[i + 1].start, 0.5)));
    followX += x * 0.35 * wgt;
    followY += y * 0.25 * wgt;
  }
  // the stack block, slowly turning in 3D
  const sp = progress(t, stackStart, Math.max(0.6, si.end - stackStart));
  const block = m4.trs([0, 0, 0], [deg(4) * Math.sin(t * 0.7) * k, lerp(-deg(22), deg(14), ease.inOutSine(sp)) * Math.min(1.5, k), lerp(deg(-6), deg(3), sp) * k]);
  rows.forEach((r, ri) => {
    const w = words[nPre + ri];
    const xOff = ri % 2 === 1 ? em * 0.28 : -em * 0.05;
    pushWord(quads, c, { text: r, font: FONT_REG, size: em, parent: block, pos: [xOff, y0 - ri * rowGap, 0.15], color: c.pal.text, start: w.start, key: li * 100 + 50 + ri });
  });
  // the big star around the stack (visible from the start, far away)
  if (c.s.stars > 0) {
    const stackW = Math.max(...rows.map((r) => wordWidth(r, FONT_REG, em)));
    const r = Math.max(2.0, stackW * 0.54) * lerp(0.6, 1, c.s.stars / 100);
    const spin = t * 0.32 * Math.min(1.6, k + 0.2) + h01(c, li, 9) * 6;
    const sm = m4.mul(
      block,
      starModel([em * 0.05, -em * 0.25, -0.25], [deg(14) * Math.sin(t * 0.6 + 1) * k, deg(28) * Math.sin(t * 0.8) * k, spin], lerp(0.5, 1, travel)),
    );
    stars.push({ model: sm, r, depth: 0.07, alpha: clamp01(progress(t, lineStart - 0.2, 0.4)), line: 0.017, color: c.pal.star });
    // a few far stars drifting in the background
    for (let i = 0; i < 2; i++) {
      const sx = (i ? 1 : -1) * (6 + 2 * h01(c, li, 20 + i));
      stars.push({ model: starModel([sx, 2.4 - 4.5 * h01(c, li, 22 + i), -6 - 4 * h01(c, li, 24 + i)], [t * 0.4, t * 0.5 + i, t * 0.3]), r: 0.9, depth: 0.35, alpha: 0.22, line: 0.04, color: c.pal.star });
    }
  }
  const roll = lerp(deg(-10), deg(4), travel) * camA * k + Math.sin(t * 0.5) * deg(3) * camA;
  const cam = camAt([followX, followY + 0.1, cz], [followX * 0.6, followY * 0.6, 0], roll);
  return { quads, stars, cam: withDrift(cam, c, li), focus: cz };
}

// ---- 2. road: the next-to-last word falls flat and becomes a road to the last word ---------------

function shotRoad(si: ShotIn): Shot {
  const { c, words, li } = si;
  const t = c.t;
  const n = words.length;
  const k = c.k;
  const camA = c.cam;
  const ri = n - 2;
  const ei = n - 1;
  const tR = words[ri].start;
  const tE = words[ei].start;
  const quads: TextQuad[] = [];
  const stars: Star3D[] = [];
  const acc = c.s.accents / 100;
  const roadColor = mixHex(c.pal.text, c.pal.road, acc);
  const endColor = mixHex(c.pal.text, c.pal.accent, acc);
  // the road word is huge (it becomes the ground); the camera starts far back to see it upright
  const roadText = upperKeep(words[ri].text);
  const roadEm = 5.0;
  const L = wordWidth(roadText, FONT_REG, roadEm);
  const camFar = 30;
  // --- pre words: a small row over a little star near the camera, tumbling away when the road word comes
  const preExit = progress(t, tR - 0.12, 0.5);
  const preZ = camFar - 11;
  if (ri > 0 && preExit < 1) {
    const texts = words.slice(0, ri).map((w) => w.text);
    const size = 1.15;
    const gap = 0.28 * size;
    const widths = texts.map((x) => wordWidth(x, FONT_REG, size));
    const total = widths.reduce((a, b) => a + b, 0) + gap * (texts.length - 1);
    let x = -total / 2;
    const blockM = m4.trs([0, 0.7, preZ], [0, deg(-10) * k + preExit * deg(40), deg(-3)]);
    texts.forEach((tx, i) => {
      const cx = x + widths[i] / 2;
      x += widths[i] + gap;
      pushWord(quads, c, { text: tx, font: FONT_REG, size, parent: blockM, pos: [cx, (h01(c, li, i) - 0.5) * 0.25, 0], color: c.pal.text, start: words[i].start, key: li * 100 + i, exit: preExit });
    });
    if (c.s.stars > 0) {
      const e = ease.inCubic(preExit);
      stars.push({
        model: starModel([-0.35 + e * 1.5, -0.9 + e * 0.8, preZ + e * 3], [e * 4 + deg(12) * Math.sin(t * 1.1), e * 3 + t * 0.6, t * 0.45]),
        r: 0.8 * lerp(0.6, 1, c.s.stars / 100),
        depth: 0.3,
        alpha: clamp01(progress(t, words[0].start - 0.15, 0.3)) * (1 - smoothstep(0.5, 1, preExit)),
        line: 0.045,
        color: c.pal.star,
      });
    }
  }
  // --- the road word: upright, then falling flat (reading towards the camera)
  const tB0 = tR + 0.5;
  const tB1 = Math.max(tE - 0.05, tB0 + 0.6);
  const pB = ease.inOutCubic(progress(t, tB0, tB1 - tB0));
  const up = ease.outCubic(progress(t, tR, 0.6));
  const rotY = lerp(lerp(deg(28), deg(6), up) * Math.min(1.5, k), -Math.PI / 2, pB);
  const rotX = lerp(0, -Math.PI / 2, pB);
  const rotZ = lerp(deg(-6) * k, 0, pB);
  const roadM = m4.chain(m4.translate(0, 0, 0), m4.rotateY(rotY), m4.rotateX(rotX), m4.rotateZ(rotZ));
  const ex = c.s.extrude / 100;
  const firstRoad = quads.length;
  pushWord(quads, c, {
    text: roadText,
    font: FONT_REG,
    size: roadEm,
    parent: roadM,
    pos: [0, 0, 0],
    color: roadColor,
    start: tR,
    key: li * 100 + 60,
    extrude: ex > 0.01 ? { depth: 0.014 * ex, layers: 6, color: mixHex(roadColor, '#000000', 0.4), back: mixHex(roadColor, '#000000', 0.7) } : undefined,
  });
  for (let i = firstRoad; i < quads.length; i++) NO_DOF.add(quads[i]);
  // --- the end word standing on the far end of the road
  const endText = upperKeep(words[ei].text);
  const endEm = Math.min(1.35, 4.8 / Math.max(1, measureEm(endText, FONT_REG)));
  const endPos: Vec3 = [0, endEm * 0.34, -L / 2 + 1.4];
  pushWord(quads, c, { text: endText, font: FONT_REG, size: endEm, pos: endPos, color: endColor, start: tE, key: li * 100 + 70, layer: 2 });
  // --- camera: far in front of the upright word, then low over the road, flying along it
  const camAPos: Vec3 = [0.3 * camA, 0.2, camFar - progress(t, words[0].start, tB0 - words[0].start) * 2.0 * camA];
  const camATgt: Vec3 = [0, 0.2, 0];
  const flyMax = Math.max(0, L - 7.5) * camA * Math.min(1.4, k + 0.2);
  const fly = ease.outSine(progress(t, tB1 - 0.1, Math.max(0.5, si.end - tB1))) * flyMax;
  const side = 1 - ease.inOutSine(progress(t, tB1 - 0.1, Math.max(0.5, si.end - tB1) * 0.8));
  const camCPos: Vec3 = [1.8 * side * camA, 0.95, L / 2 - 0.6 - fly];
  const camCTgt: Vec3 = [-0.9 * side * camA, 0.6, -L / 2 - 2 - fly];
  const pc = ease.inOutCubic(progress(t, tB0 + 0.05, tB1 - tB0));
  const roll = lerp(deg(-4), deg(0), pc) * camA + deg(-16) * Math.sin(Math.PI * pc) * camA * k;
  const cam = camAt(lerp3(camAPos, camCPos, pc), lerp3(camATgt, camCTgt, pc), roll);
  const focus = lerp(t < tR ? 11 : camFar, Math.max(5, L - 2.0 - fly), pc);
  return { quads, stars, cam: withDrift(cam, c, li), focus };
}

// ---- 3. paragraph: rows of mixed sizes and italics, assembling letter by letter ----------------------

interface ParaWord {
  text: string;
  font: TypoFont;
  size: number;
  alt: { font: TypoFont; size: number } | null;
  morphAt: number;
  row: number;
  color: string;
}

function rowsFor(n: number): number[] {
  // returns the row index of each word
  if (n <= 3) return Array.from({ length: n }, () => 0);
  if (n <= 9) {
    const r0 = Math.ceil(n / 3);
    return Array.from({ length: n }, (_, i) => (i < r0 ? 0 : 1));
  }
  const r0 = Math.ceil(n / 4);
  const r1 = r0 + Math.ceil((n - r0) / 2);
  return Array.from({ length: n }, (_, i) => (i < r0 ? 0 : i < r1 ? 1 : 2));
}

function shotParagraph(si: ShotIn): Shot {
  const { c, words, li } = si;
  const t = c.t;
  const n = words.length;
  const k = c.k;
  const camA = c.cam;
  const v = c.variety;
  const acc = c.s.accents / 100;
  const rowOf = rowsFor(n);
  const nRows = rowOf[n - 1] + 1;
  const accentIdx = n >= 3 ? n - 2 : -1;
  const pw: ParaWord[] = words.map((w, i) => {
    const row = rowOf[i];
    const firstOfRow0 = i === 0;
    const last = i === n - 1;
    const inRow = rowOf.filter((r) => r === row);
    const posInRow = inRow.length > 1 ? rowOf.slice(0, i).filter((r) => r === row).length / (inRow.length - 1) : 0;
    // row 0: a big first word; later rows arrive big and shrink into a crescendo (small words
    // first, the last ones biggest) as the following words come in
    let size = row === 0 ? lerp(1, 0.84, v) : lerp(0.8, 0.98, v);
    if (firstOfRow0) size = lerp(1, 1.3, v);
    if (last && n > 2) size = row === 0 ? size : lerp(0.8, 1.16, v);
    size *= lerp(1, lerp(0.9, 1.08, h01(c, li, i, 1)), v);
    const ital = !firstOfRow0 && row === 0 && h01(c, li, i, 2) < 0.22 * v;
    const font = ital ? FONT_ITAL : FONT_REG;
    // restyling: the first word turns italic near the end; later-row words shrink (some to italics)
    let alt: ParaWord['alt'] = null;
    let morphAt = Infinity;
    if (v > 0.05) {
      if (firstOfRow0 && n >= 4) {
        alt = { font: FONT_ITAL, size: size * 1.02 };
        morphAt = words[Math.max(1, n - 2)].start;
      } else if (row > 0 && !last) {
        const target = lerp(size, lerp(0.6, 1.0, posInRow), v);
        alt = { font: h01(c, li, i, 3) < 0.45 * v ? FONT_ITAL : font, size: target };
        morphAt = words[Math.min(n - 1, i + 3)].start + 0.05;
      } else if (row === 0 && h01(c, li, i, 3) < 0.4 * v && i < n - 1) {
        alt = { font: ital ? FONT_REG : FONT_ITAL, size: size * lerp(0.9, 1.12, h01(c, li, i, 4)) };
        morphAt = words[Math.min(n - 1, i + 3 + Math.floor(h01(c, li, i, 5) * 3))].start + 0.1;
      }
    }
    const color = i === accentIdx ? mixHex(c.pal.text, c.pal.accent, acc) : c.pal.text;
    return { text: w.text, font, size, alt, morphAt, row, color };
  });
  // the first word also grows a bit when the second row starts (camera-reading emphasis)
  const growAt = nRows > 1 ? words[rowOf.indexOf(1)].start : Infinity;
  const grow0 = lerp(1, lerp(1, 1.18, v), ease.inOutCubic(progress(t, growAt, 0.5)));
  // current sizes / widths (pure of t: morphs ease in)
  const morphs = pw.map((p) => (p.alt ? ease.inOutCubic(progress(t, p.morphAt, 0.45)) : 0));
  const sizes = pw.map((p, i) => lerp(p.size, p.alt ? p.alt.size : p.size, morphs[i]) * (i === 0 ? grow0 : 1));
  const widths = pw.map((p, i) => lerp(wordWidth(p.text, p.font, sizes[i]), p.alt ? wordWidth(p.text, p.alt.font, sizes[i]) : wordWidth(p.text, p.font, sizes[i]), morphs[i]));
  const row0Em = 1.0;
  const rowGap = row0Em * 1.08;
  const rowsW: number[] = [];
  const rowX: number[] = [];
  const quads: TextQuad[] = [];
  for (let r = 0; r < nRows; r++) {
    const idx = pw.map((_, i) => i).filter((i) => rowOf[i] === r);
    const gaps = idx.map((i) => 0.3 * sizes[i]);
    const tot = idx.reduce((s, i, j) => s + widths[i] + (j ? gaps[j] : 0), 0);
    rowsW.push(tot);
    rowX.push(r === 0 ? row0Em * 0.3 : -row0Em * 0.5 * r);
  }
  // final layout positions per word (rows left-aligned, each later row starting a little further left)
  const pos: Vec3[] = [];
  const rowCursor = rowsW.map((_, r) => rowX[r] - rowsW[0] / 2);
  pw.forEach((_, i) => {
    const r = rowOf[i];
    const x = rowCursor[r] + widths[i] / 2;
    rowCursor[r] += widths[i] + 0.3 * sizes[i];
    const y = ((nRows - 1) * rowGap) / 2 - r * rowGap - (sizes[i] - (r === 0 ? row0Em : 0.8)) * 0.12;
    pos.push([x, y, 0]);
  });
  // the block: tilted (left side nearer), turning slowly
  const lineStart = words[0].start;
  const sp = progress(t, lineStart, Math.max(0.8, si.end - lineStart));
  const ry = lerp(deg(20), deg(-14), ease.inOutSine(sp)) * Math.min(1.5, k);
  const block = m4.trs([0, 0, 0], [deg(-4) * k, ry, deg(-2.5) * k + Math.sin(t * 0.6) * deg(1.5) * k]);
  pw.forEach((p, i) => {
    pushMorphWord(quads, c, { text: p.text, font: p.font, size: sizes[i], parent: block, pos: pos[i], color: p.color, start: words[i].start, key: li * 100 + i }, p.alt, morphs[i]);
  });
  // camera: framing the revealed words (eased step by step), dollying out as the paragraph grows
  let extent = 0;
  let cx = 0;
  let cy = 0;
  let prevE = 0;
  let prevX = 0;
  let prevY = 0;
  for (let i = 0; i < n; i++) {
    let lo = Infinity;
    let hi = -Infinity;
    let ylo = Infinity;
    let yhi = -Infinity;
    for (let j = 0; j <= i; j++) {
      lo = Math.min(lo, pos[j][0] - widths[j] / 2);
      hi = Math.max(hi, pos[j][0] + widths[j] / 2);
      ylo = Math.min(ylo, pos[j][1]);
      yhi = Math.max(yhi, pos[j][1]);
    }
    const e = Math.max(hi - lo, (yhi - ylo + 1.2) * c.aspect * 0.9);
    const mx = (lo + hi) / 2;
    const my = (ylo + yhi) / 2;
    const p = i === 0 ? 1 : ease.inOutCubic(progress(t, words[i].start - 0.05, 0.7));
    if (i === 0) {
      extent = Math.max(e, rowsW[0] * 1.35);
      cx = mx;
      cy = my;
    } else {
      extent += (e - prevE) * p;
      cx += (mx - prevX) * p;
      cy += (my - prevY) * p;
    }
    prevE = i === 0 ? Math.max(e, rowsW[0] * 1.35) : e;
    prevX = mx;
    prevY = my;
  }
  const fill = 0.66;
  let d = extent / (fill * 2 * TAN * c.aspect);
  d = clamp(d, 5.5, 26);
  d *= lerp(1, 1.12, sp * camA);
  const wob = Math.sin(t * 0.45) * 0.35 * camA;
  const cam = camAt([cx * 0.9 + wob, cy - 0.35 * camA, d], [cx, cy, 0], deg(-3) * camA * k + Math.sin(t * 0.4) * deg(2) * camA);
  return { quads, stars: [], cam: withDrift(cam, c, li), focus: d };
}

// ---- 4. caps: a small word, a fly-through, then widely tracked CAPS tightening -------------------------

function shotCaps(si: ShotIn): Shot {
  const { c, words, li } = si;
  const t = c.t;
  const n = words.length;
  const k = c.k;
  const camA = c.cam;
  const nPre = n - 2;
  const quads: TextQuad[] = [];
  const stars: Star3D[] = [];
  const s0 = words[nPre].start;
  const s1 = words[nPre + 1].start;
  // pre word 0: small, over a star; pre words 1..: fly through the camera
  const camBase = 9.5;
  for (let i = 0; i < nPre; i++) {
    const w = words[i];
    const next = words[i + 1].start;
    if (i === nPre - 1 && nPre > 1) {
      // the fly-through word: from far behind to past the camera, before the caps arrive
      const tA = w.start - 0.05;
      const tB = Math.max(s0 + 0.1, tA + 0.5);
      const p = progress(t, tA, tB - tA);
      if (p <= 0 || p >= 1) continue;
      const z = lerp(-1.5, camBase + 1.0, ease.inQuad(p));
      const size = 1.5;
      pushWord(quads, c, { text: w.text, font: FONT_REG, size, pos: [0.3 + (h01(c, li, i) - 0.5) * 0.6, 0.15, z], rot: [0, deg(-10) * k, deg(-4)], color: c.pal.text, start: w.start, key: li * 100 + i, alpha: 1 - smoothstep(0.82, 1, p) });
      if (c.s.stars > 0) stars.push({ model: starModel([-2.8, 0.4, z - 2.5], [deg(20), deg(-30) + p, t * 0.8]), r: 0.75, depth: 0.35, alpha: 1 - smoothstep(0.85, 1, p), line: 0.05, color: c.pal.star });
    } else {
      // small word(s) over a star, leaving when the next word comes
      const ex = progress(t, next - 0.08, 0.4);
      if (ex >= 1) continue;
      const size = 0.85;
      const y = 0.55;
      const x = (i - (Math.min(nPre, 2) - 1) / 2) * 1.2 - 0.1;
      pushWord(quads, c, { text: w.text, font: FONT_REG, size, pos: [x, y, 0], rot: [ex * deg(-40), ex * deg(-50), 0], color: c.pal.text, start: w.start, key: li * 100 + i, exit: ex });
      if (i === 0 && c.s.stars > 0) {
        const e = ease.inCubic(ex);
        stars.push({ model: starModel([x + 0.15 - e * 2, -0.75 + e, e * 3], [deg(15) * Math.sin(t * 1.3) + e * 2, t * 0.9, t * 0.5]), r: 0.75 * lerp(0.6, 1, c.s.stars / 100), depth: 0.3, alpha: clamp01(progress(t, w.start - 0.25, 0.3)) * (1 - smoothstep(0.5, 1, ex)), line: 0.05, color: c.pal.star });
      }
    }
  }
  // the caps stack
  const r0 = upperKeep(words[nPre].text);
  const r1 = upperKeep(words[nPre + 1].text);
  const maxEm = Math.max(measureEm(r0, FONT_REG) + 0.08 * (r0.length - 1), measureEm(r1, FONT_REG) + 0.08 * (r1.length - 1), 1);
  const em = Math.min(1.9, 8.0 / maxEm);
  const tr0 = lerp(0.9, 0.08, ease.outCubic(progress(t, s0, 0.9)));
  const tr1 = lerp(0.4, 0.08, ease.outCubic(progress(t, s1, 0.9)));
  const sp = progress(t, s0, Math.max(0.8, si.end - s0));
  const block = m4.trs([0, 0, 0], [deg(3) * Math.sin(t * 0.8) * k, deg(-5) * Math.sin(t * 0.5) * k, deg(-1.5) * k]);
  pushWord(quads, c, { text: r0, font: FONT_REG, size: em, parent: block, pos: [-em * 0.1, em * 0.52, 0], color: c.pal.text, start: s0, key: li * 100 + 50, tracking: tr0, enter: 'assemble' });
  pushWord(quads, c, { text: r1, font: FONT_REG, size: em, parent: block, pos: [em * 0.12, -em * 0.55, 0], color: c.pal.text, start: s1, key: li * 100 + 51, tracking: tr1, enter: 'fade' });
  // camera: rush in when the caps arrive, then ease back out
  const rush = ease.outCubic(progress(t, s0 - 0.05, 1.0));
  const back = ease.inOutSine(progress(t, s0 + 1.0, Math.max(0.6, si.end - s0 - 1.0)));
  const d0 = 30;
  const dIn = 10.5;
  const dOut = dIn + 3.2 * camA * k;
  let d = s0 > t ? camBase - 0.6 * progress(t, words[0].start, s0 - words[0].start) * camA : lerp(lerp(d0, dIn, rush), dOut, back);
  if (t >= s0 && camA <= 0.01) d = dIn;
  const roll = t < s0 ? deg(6) * Math.sin(t * 0.9) * camA : lerp(deg(-2), deg(2), sp) * camA;
  const cam = camAt([0.2, 0.15, d], [0, t < s0 ? 0.2 : 0, 0], roll);
  return { quads, stars, cam: withDrift(cam, c, li), focus: t < s0 ? camBase : d };
}

// ---- 5. title: a name in stacked CAPS, the rest of the line in small italics below ---------------------

function shotTitle(si: ShotIn): Shot {
  const { c, words, li } = si;
  const t = c.t;
  const n = words.length;
  const k = c.k;
  const camA = c.cam;
  const v = c.variety;
  const nHead = n >= 4 ? 2 : 1;
  const head = words.slice(0, nHead).map((w) => upperKeep(w.text));
  const tail = words.slice(nHead);
  const quads: TextQuad[] = [];
  const stars: Star3D[] = [];
  const maxEm = Math.max(...head.map((h) => measureEm(h, FONT_REG)), 1);
  const em = Math.min(1.15, 4.3 / maxEm);
  const lineStart = words[0].start;
  const sp = progress(t, lineStart, Math.max(0.8, si.end - lineStart));
  const block = m4.trs([0, 0, 0], [deg(-3) * k, lerp(deg(4), deg(-22), ease.inOutSine(sp)) * Math.min(1.5, k), deg(-3) * k]);
  // head: row 0 turns italic when the tail fills in
  const italAt = tail.length > 1 ? tail[1].start : Infinity;
  const headPos: Vec3[] = head.map((_, i) => [i === 0 ? -em * 0.35 : em * 0.45, em * 0.55 - i * em * 0.98, 0]);
  head.forEach((h, i) => {
    const morph = i === 0 && v > 0.05 ? ease.inOutCubic(progress(t, italAt, 0.3)) : 0;
    pushMorphWord(quads, c, { text: h, font: FONT_REG, size: em, parent: block, pos: headPos[i], color: c.pal.text, start: words[i].start, key: li * 100 + i, enter: i === 0 ? 'assemble' : 'fade' }, { font: FONT_ITAL, size: em * 1.02 }, morph);
  });
  // tail: small words on a row under the head, fading up from grey
  const headW = Math.max(...head.map((h, i) => wordWidth(h, FONT_REG, em) / 2 + Math.abs(headPos[i][0])));
  const tEm = em * 0.5;
  const tailY = headPos[head.length - 1][1] - em * 0.72;
  let x = -headW - em * 0.15;
  const tailRows: { x: number; y: number }[] = [];
  const maxRowW = headW * 2 + em * 4.5;
  let y = tailY;
  tail.forEach((w, i) => {
    const last = i === tail.length - 1 && tail.length > 1;
    const ital = i < tail.length - 1 && h01(c, li, i, 7) < lerp(0, 0.75, v);
    const font = ital ? FONT_ITAL : FONT_REG;
    const size = tEm * (last ? lerp(1, 1.35, v) : 1);
    const wd = wordWidth(w.text, font, size);
    if (x + wd > -headW + maxRowW && i > 0) {
      x = -headW - em * 0.15;
      y -= tEm * 1.3;
    }
    tailRows.push({ x, y });
    pushWord(quads, c, { text: w.text, font, size, parent: block, pos: [x, y - (size - tEm) * 0.3, 0.05], color: c.pal.text, start: w.start, key: li * 100 + 20 + i, enter: 'fade', align: 'left' });
    x += wd + tEm * 0.32;
  });
  // a small spinning star drifting on the left
  if (c.s.stars > 0) {
    stars.push({
      model: starModel([-headW - em * 1.6 - sp * 1.2, em * 0.2 - sp * 1.6, -0.8], [deg(25) * Math.sin(t * 0.9), t * 1.1, t * 0.7]),
      r: 0.32 * lerp(0.6, 1, c.s.stars / 100),
      depth: 0.3,
      alpha: clamp01(progress(t, lineStart - 0.2, 0.4)) * 0.9,
      line: 0.06,
      color: c.pal.star,
    });
  }
  // camera: framing the head, then easing out and down as the tail fills in
  const tailP = tail.length ? ease.inOutCubic(progress(t, tail[0].start - 0.1, Math.max(0.6, (tail[tail.length - 1].start - tail[0].start) + 0.6))) : 0;
  const yLo = tailRows.length ? Math.min(...tailRows.map((r) => r.y)) : tailY;
  const cy = lerp(headPos[head.length - 1][1] * 0.5 + headPos[0][1] * 0.5, (headPos[0][1] + yLo) / 2, tailP);
  const extent = lerp(headW * 2 + em * 0.8, Math.max(headW * 2 + em * 0.8, maxRowW * 1.02), tailP);
  let d = extent / (0.7 * 2 * TAN * c.aspect);
  d = clamp(d, 6, 24) * lerp(1, 1.08, sp * camA);
  const cam = camAt([0.4 * camA * Math.sin(t * 0.4), cy + 0.2, d], [0, cy, 0], deg(-2) * camA + Math.sin(t * 0.5) * deg(2) * camA);
  return { quads, stars, cam: withDrift(cam, c, li), focus: d };
}

const SHOTS: Record<ShotKind, (si: ShotIn) => Shot> = {
  star: shotStar,
  road: shotRoad,
  paragraph: shotParagraph,
  caps: shotCaps,
  title: shotTitle,
};

// =================================================================================================
// Background, bokeh, glow
// =================================================================================================

function drawBackground(ctx: CanvasRenderingContext2D, c: Ctx): void {
  const { W, H } = c;
  fillBackground(ctx, W, H, c.pal.bg);
  const sAmt = c.s.spotlight / 100;
  if (sAmt <= 0) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // wide soft spotlight: an ellipse (radial gradient squashed vertically)
  ctx.translate(W / 2, H * 0.5);
  ctx.scale(1, 0.62);
  const R = W * 0.62;
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
  const spot = mixHex(c.pal.bg, c.pal.spot, sAmt);
  g.addColorStop(0, spot);
  g.addColorStop(0.45, mixHex(c.pal.bg, c.pal.spot, sAmt * 0.6));
  g.addColorStop(1, c.pal.bg);
  ctx.fillStyle = g;
  ctx.fillRect(-W, -H / 0.62, W * 2, (H * 2) / 0.62);
  ctx.restore();
}

/** Deep vignette: the left / right edges go almost black (drawn last, over everything). */
function drawVignette(ctx: CanvasRenderingContext2D, c: Ctx): void {
  const a = c.s.spotlight / 100;
  if (a <= 0) return;
  const { W, H } = c;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.translate(W / 2, H / 2);
  ctx.scale(1, H / W);
  const g = ctx.createRadialGradient(0, 0, W * 0.32, 0, 0, W * 0.72);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${clamp01(0.85 * a)})`);
  ctx.fillStyle = g;
  ctx.fillRect(-W, -W, W * 2, W * 2);
  ctx.restore();
}

const spriteCache = new Map<string, CanvasImageSource | null>();
function dotSprite(soft: number): CanvasImageSource | null {
  const key = `v2dot${Math.round(soft * 10)}`;
  if (spriteCache.has(key)) return spriteCache.get(key) ?? null;
  const S = 64;
  const sc = scratchCanvas(key, S, S);
  let img: CanvasImageSource | null = null;
  if (sc) {
    const g = sc.ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    const hard = clamp(1 - soft, 0.05, 0.9);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(hard * 0.8, 'rgba(255,255,255,0.92)');
    g.addColorStop(Math.min(0.98, hard * 0.8 + 0.12), 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    sc.ctx.clearRect(0, 0, S, S);
    sc.ctx.fillStyle = g;
    sc.ctx.fillRect(0, 0, S, S);
    img = sc.canvas as CanvasImageSource;
  }
  spriteCache.set(key, img);
  return img;
}

/** World-fixed dust and bokeh around the camera (wrapped in a box, so a dolly flies through them). */
function drawBokeh3D(ctx: CanvasRenderingContext2D, cm: CameraMatrices, cam: Camera, c: Ctx, focus: number): void {
  const amt = c.s.bokeh / 100;
  if (amt <= 0) return;
  const dof = c.s.dof / 100;
  const sharp = dotSprite(0.3);
  const soft = dotSprite(0.85);
  if (!sharp || !soft) return;
  const fwd = (() => {
    const d: Vec3 = [cam.target[0] - cam.pos[0], cam.target[1] - cam.pos[1], cam.target[2] - cam.pos[2]];
    const l = Math.hypot(d[0], d[1], d[2]) || 1;
    return [d[0] / l, d[1] / l, d[2] / l] as Vec3;
  })();
  const box: Vec3 = [26, 16, 30];
  const center: Vec3 = [cam.pos[0] + fwd[0] * 14, cam.pos[1] + fwd[1] * 14, cam.pos[2] + fwd[2] * 14];
  const t = c.t;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  const count = Math.round(270 * amt);
  const big = Math.round(26 * amt);
  for (let i = 0; i < count + big; i++) {
    const isBig = i >= count;
    const p: Vec3 = [0, 0, 0];
    const vel: Vec3 = [0.05, 0.12, 0.04];
    for (let a = 0; a < 3; a++) {
      const span = box[a];
      const raw = hash01(c.seed + 501, i, a) * span * 4 + vel[a] * t * (0.5 + hash01(c.seed + 502, i, a));
      const rel = raw - (center[a] - span / 2);
      p[a] = center[a] - span / 2 + (((rel % span) + span) % span);
    }
    const pr = project(cm, p);
    if (!pr.visible || pr.depth < 0.6) continue;
    const wr = isBig ? lerp(0.18, 0.42, hash01(c.seed + 503, i)) : lerp(0.06, 0.22, hash01(c.seed + 503, i) ** 1.6);
    const defocus = clamp01(Math.abs(pr.depth - focus) / 9) * dof;
    let r = wr * pr.pxPerUnit * (1 + defocus * (isBig ? 0.8 : 1.6));
    r = Math.max(0.7, r);
    if (pr.x < -r || pr.x > cm.width + r || pr.y < -r || pr.y > cm.height + r) continue;
    const tw = 0.75 + 0.25 * Math.sin(t * lerp(0.8, 2.6, hash01(c.seed + 504, i)) + i);
    let a = (isBig ? lerp(0.25, 0.6, hash01(c.seed + 505, i)) : lerp(0.55, 1, hash01(c.seed + 505, i))) * tw;
    a *= 1 / (1 + defocus * (isBig ? 0.4 : 0.9));
    a *= smoothstep(0.6, 2.5, pr.depth) * (1 - smoothstep(38, 50, pr.depth));
    if (a <= 0.01) continue;
    ctx.globalAlpha = clamp01(a);
    ctx.drawImage(isBig || defocus > 0.45 ? soft : sharp, pr.x - r, pr.y - r, r * 2, r * 2);
  }
  ctx.restore();
}

/** Downsample-chain glow of a layer, added onto ctx (glyph-shaped halo). */
function glowLayer(ctx: CanvasRenderingContext2D, src: CanvasImageSource, W: number, H: number, strength: number): void {
  if (strength <= 0) return;
  let cur = src;
  let cw = W;
  let ch = H;
  const levels: { c: CanvasImageSource; w: number; h: number }[] = [];
  for (let i = 0; i < 4; i++) {
    const w = Math.max(1, Math.round(cw / 2));
    const h = Math.max(1, Math.round(ch / 2));
    const sc = scratchCanvas(`typoV2-glow${i}`, w, h);
    if (!sc) return;
    sc.ctx.globalCompositeOperation = 'copy';
    sc.ctx.imageSmoothingEnabled = true;
    sc.ctx.drawImage(cur, 0, 0, cw, ch, 0, 0, w, h);
    cur = sc.canvas as CanvasImageSource;
    cw = w;
    ch = h;
    levels.push({ c: cur, w, h });
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.imageSmoothingEnabled = true;
  const weights = [0.3, 0.8, 0.9, 0.7];
  levels.forEach((l, i) => {
    const a = weights[i] * strength;
    if (a <= 0) return;
    ctx.globalAlpha = clamp01(a);
    ctx.drawImage(l.c, 0, 0, l.w, l.h, 0, 0, W, H);
  });
  ctx.restore();
}

// =================================================================================================
// Line timing (fade to black vs. handover)
// =================================================================================================

/** How long a line stays after its last word starts before a pause fades it out (s). */
const SUNG_TAIL = 1.6;
/** A pause shorter than this (after the sung end) hands over instead of fading to black (s). */
const MIN_PAUSE = 1.2;

/**
 * When line li's shot ends and whether it hands over directly to the next line. The renderer gets
 * lines held until the next one starts (display hold), so the sung end is estimated from the last
 * word's start; with `pauses: 'fade'` a real pause after it fades the scene to black like the reference.
 */
function lineSpan(lyrics: readonly LyricLine[], li: number, pauses: 'fade' | 'hold'): { start: number; end: number; handover: boolean } {
  const line = lyrics[li];
  const words = line.words || [];
  const lastStart = words.length ? words[words.length - 1].start : line.start;
  const sung = Math.max(lastStart + 0.8, Math.min(line.end, lastStart + SUNG_TAIL));
  const next = lyrics[li + 1];
  if (next && (pauses === 'hold' || next.start - sung < MIN_PAUSE)) return { start: line.start, end: next.start, handover: true };
  if (!next && pauses === 'hold') return { start: line.start, end: Math.max(line.end, sung), handover: false };
  return { start: line.start, end: sung, handover: false };
}

const HANDOVER_OUT = 1.1;

/** A camera far away looking away from every scene (atlas warm-up pass draws nothing). */
const WARM_CAM: Camera = { pos: [0, 0, 1e5], target: [0, 0, 2e5], fov: FOV, near: 0.1, far: 10 };

// =================================================================================================
// Draw
// =================================================================================================

/** Typographic apostrophes (the reference's He’ll / THAT’S). */
function typeset(text: string): string {
  return text.replace(/(\w)'(\w)/g, '$1\u2019$2').replace(/^'(\w)/, '\u2019$1').replace(/(\w)'$/, '$1\u2019');
}

function lineWords(line: LyricLine): LW[] {
  const ws = (line.words || []).filter((w) => w.text && w.text.trim());
  if (ws.length) return ws.map((w) => ({ text: typeset(w.text.trim()), start: w.start, end: w.end }));
  const parts = (line.text || '').split(/\s+/).filter(Boolean).map(typeset);
  const dur = Math.max(0.2, line.end - line.start);
  return parts.map((p, i) => ({ text: p, start: line.start + (i * dur * 0.6) / Math.max(1, parts.length), end: line.end }));
}

export interface TypographyV2Scene {
  /** Fade envelope (0 = black frame). */
  env: number;
  shots: { kind: ShotKind; li: number; shot: Shot; alpha: number }[];
}

/** The frame's 3D scene (shots, cameras, quads, stars): pure of the frame; used by draw and tests. */
export function typographyV2Scene(f: TypographyFrame<TypographyV2Settings>): TypographyV2Scene & { c: Ctx } {
  const { width: W, height: H, timeSec: t, lyrics, settings: s, colors } = f;
  const extra = COMBO_EXTRA[s.combo] ?? COMBO_EXTRA.night;
  const c: Ctx = {
    t,
    W,
    H,
    aspect: W / Math.max(1, H),
    s,
    seed: f.seed,
    k: clamp(s.intensity / 100, 0, 2),
    cam: clamp(s.camera / 100, 0, 1),
    scatter: clamp(s.scatter / 100, 0, 1),
    variety: clamp(s.variety / 100, 0, 1),
    pal: { text: colors.text, accent: colors.accent, road: extra.road, star: mixHex(extra.star, colors.text, 0.3), spot: extra.spot, bg: colors.bg },
  };
  // which lines are on screen: the current one, plus the previous one while it hands over
  const li = lineIndexAt(lyrics, t + 0.35);
  const active: { li: number; exitP: number; enterP: number }[] = [];
  if (li >= 0) {
    const prev = li - 1;
    if (prev >= 0) {
      const sp = lineSpan(lyrics, prev, s.pauses);
      if (sp.handover && t < lyrics[li].start + HANDOVER_OUT) active.push({ li: prev, exitP: progress(t, lyrics[li].start - 0.25, HANDOVER_OUT + 0.25), enterP: 1 });
    }
    const prevHand = prev >= 0 && lineSpan(lyrics, prev, s.pauses).handover;
    active.push({ li, exitP: 0, enterP: prevHand ? ease.inOutCubic(progress(t, lyrics[li].start - 0.05, 1.45)) : 1 });
  }
  // fade envelope of the current line (fade from / to black around pauses)
  let env = 0;
  if (li >= 0) {
    const sp = lineSpan(lyrics, li, s.pauses);
    const prevHand = li > 0 && lineSpan(lyrics, li - 1, s.pauses).handover;
    const fin = prevHand ? 1 : smoothstep(sp.start - 0.35, sp.start + 0.1, t);
    const fout = sp.handover || s.pauses === 'hold' ? 1 : 1 - smoothstep(sp.end - 0.5, sp.end, t);
    env = fin * fout;
  }
  const shots: TypographyV2Scene['shots'] = [];
  if (env <= 0.002) return { c, env: 0, shots };
  // build the shots
  for (const a of active) {
    const line = lyrics[a.li];
    const words = lineWords(line);
    if (!words.length) continue;
    const kind = typographyV2ShotFor(a.li, words.length, s.layout, f.seed);
    const sp = lineSpan(lyrics, a.li, s.pauses);
    const shot = SHOTS[kind]({ c, line, li: a.li, words, end: sp.end });
    // handover whip: the old shot slides out to the left (camera pans right), the new one comes in
    const camA = Math.max(0.35, c.cam);
    if (a.exitP > 0) {
      const p = ease.inOutSine(a.exitP);
      const vw = visW(c, Math.max(4, shot.focus));
      const dz = p * shot.focus * 0.4 * camA;
      shot.cam = { ...shot.cam, pos: [shot.cam.pos[0] + p * vw * 0.75 * camA, shot.cam.pos[1] + p * 1.4, shot.cam.pos[2] - dz], target: [shot.cam.target[0] + p * vw * 0.95 * camA, shot.cam.target[1] + p * 1.8, shot.cam.target[2] - dz], roll: (shot.cam.roll ?? 0) + p * deg(16) * camA };
    }
    if (a.enterP < 1) {
      const p = 1 - a.enterP;
      const vw = visW(c, Math.max(4, shot.focus));
      const dz = p * shot.focus * 0.7 * camA;
      shot.cam = { ...shot.cam, pos: [shot.cam.pos[0] - p * vw * 0.5 * camA, shot.cam.pos[1] - p * vw * 0.18, shot.cam.pos[2] + dz], target: [shot.cam.target[0] - p * vw * 0.5 * camA, shot.cam.target[1] - p * vw * 0.18, shot.cam.target[2]], roll: (shot.cam.roll ?? 0) + p * deg(8) * camA };
    }
    shots.push({ kind, li: a.li, shot, alpha: a.exitP > 0 ? 1 - smoothstep(0.7, 1, a.exitP) : 1 });
  }
  return { c, env, shots };
}

/** Paint one frame of typography v2. */
export function drawTypographyV2(f: TypographyFrame<TypographyV2Settings>): void {
  const { ctx, width: W, height: H } = f;
  const { c, env, shots } = typographyV2Scene(f);
  drawBackground(ctx, c);
  if (env <= 0.002) {
    fillBackground(ctx, W, H, '#000000');
    return;
  }
  // text, stars and bokeh on their own layer (so the glow follows the glyphs and the dots)
  const layer = scratchCanvas('typoV2-layer', W, H);
  const target = (layer ? layer.ctx : ctx) as CanvasRenderingContext2D;
  if (layer) {
    layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
    layer.ctx.globalCompositeOperation = 'source-over';
    layer.ctx.globalAlpha = 1;
    layer.ctx.clearRect(0, 0, W, H);
  }
  const main = shots[shots.length - 1]?.shot;
  if (main) {
    const cm = cameraMatrices(main.cam, W, H);
    drawBokeh3D(target, cm, main.cam, c, main.focus);
  }
  // Warm the shared text atlas with every glyph run of this frame first (a camera that sees
  // nothing): the atlas wipes itself when full, and a wipe in the middle of a draw would leave the
  // runs fetched before it pointing at stale pixels.
  const all: TextQuad[] = [];
  for (const { shot } of shots) all.push(...shot.quads);
  if (all.length) renderScene(target, all, WARM_CAM, W, H, { glows: false });
  const dof = c.s.dof / 100;
  for (const { shot, alpha } of shots) {
    const cm = cameraMatrices(shot.cam, W, H);
    for (const st of shot.stars) st.alpha *= alpha;
    if (c.s.stars > 0) drawStars(target, cm, shot.stars, c);
    // depth of field + far fade
    for (const q of shot.quads) {
      if (NO_DOF.has(q)) {
        q.alpha = (q.alpha ?? 1) * alpha;
        continue;
      }
      const pr = project(cm, [q.model[12], q.model[13], q.model[14]]);
      const defocus = clamp01(Math.abs(pr.depth - shot.focus) / Math.max(3, shot.focus * 0.9)) * dof;
      q.blur = Math.max(q.blur ?? 0, defocus * 0.9);
      q.alpha = (q.alpha ?? 1) * alpha * (1 - smoothstep(shot.focus * 2.2, shot.focus * 3.2, pr.depth));
      if (pr.depth < 2.5) q.alpha *= smoothstep(0.4, 2.5, pr.depth);
    }
    renderScene(target, shot.quads, cm, W, H, { glows: false });
  }
  const g = c.s.glow / 100;
  if (layer) {
    glowLayer(ctx, layer.canvas as CanvasImageSource, W, H, g * 1.1);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.drawImage(layer.canvas as CanvasImageSource, 0, 0, W, H, 0, 0, W, H);
    ctx.restore();
  } else if (g > 0) bloom(ctx, W, H, g * 0.6, 3, 'screen');
  drawVignette(ctx, c);
  // fade to black
  if (env < 1) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = clamp01(1 - env);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
    ctx.restore();
  }
}

export const TYPOGRAPHY_V2: TypographyStyleModule<TypographyV2Settings> = {
  id: 'typography-v2',
  field: 'typographyV2',
  label: 'typography v2',
  defaults: TYPOGRAPHY_V2_DEFAULTS,
  combos: TYPOGRAPHY_V2_COMBOS,
  settings: typographyV2Settings,
  fontLoads: TYPOGRAPHY_V2_FONT_LOADS,
  effects: [
    { id: 'intensity', label: 'Motion', hint: 'How far words fly, turn and tumble.', parts: [{ path: 'typographyV2.intensity', off: 0, on: 100 }] },
    { id: 'glow', label: 'Glow', hint: 'A soft white glow around letters and stars.', parts: [{ path: 'typographyV2.glow', off: 0, on: 65 }] },
    { id: 'stars', label: 'Stars', hint: 'Outlined 3D stars spinning around the words.', parts: [{ path: 'typographyV2.stars', off: 0, on: 100 }] },
    { id: 'bokeh', label: 'Bokeh', hint: 'Glowing dust and soft bokeh discs in 3D space.', parts: [{ path: 'typographyV2.bokeh', off: 0, on: 70 }] },
    { id: 'camera', label: 'Camera', hint: 'Dolly, whip pans and roll between the words.', parts: [{ path: 'typographyV2.camera', off: 0, on: 70 }] },
    { id: 'dof', label: 'Depth blur', hint: 'Near and far words go soft, like a real lens.', parts: [{ path: 'typographyV2.dof', off: 0, on: 60 }] },
    { id: 'accents', label: 'Accent words', hint: 'One red word and a yellow road word per line.', parts: [{ path: 'typographyV2.accents', off: 0, on: 100 }] },
  ],
  effectSettings: {
    intensity: [
      { kind: 'slider', path: 'typographyV2.intensity', label: 'Amount', min: 0, max: 200, unit: '%' },
      { kind: 'slider', path: 'typographyV2.scatter', label: 'Letter scatter', min: 0, max: 100, unit: '%' },
    ],
    glow: [{ kind: 'slider', path: 'typographyV2.glow', label: 'Amount', min: 0, max: 100, unit: '%' }],
    stars: [
      { kind: 'slider', path: 'typographyV2.stars', label: 'Size', min: 0, max: 100, unit: '%' },
      { kind: 'slider', path: 'typographyV2.extrude', label: '3D depth', min: 0, max: 100, unit: '%' },
    ],
    bokeh: [{ kind: 'slider', path: 'typographyV2.bokeh', label: 'Amount', min: 0, max: 100, unit: '%' }],
    camera: [{ kind: 'slider', path: 'typographyV2.camera', label: 'Amount', min: 0, max: 100, unit: '%' }],
    dof: [{ kind: 'slider', path: 'typographyV2.dof', label: 'Amount', min: 0, max: 100, unit: '%' }],
    accents: [{ kind: 'slider', path: 'typographyV2.accents', label: 'Strength', min: 0, max: 100, unit: '%' }],
  },
  draw: drawTypographyV2,
};
