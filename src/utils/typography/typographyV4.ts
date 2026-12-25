/**
 * typography v4: Black, white / grey Bebas Neue. Words on tilted 3D planes at various angles and
 * depths (near white, far grey and blurred), the camera swings between them; a giant rounded letter
 * 'O' zooms toward the camera with the next word inside its counter; words slide along their plane,
 * previous words recede into depth.
 *
 * Reference: files/uploads/1000033638-a08632c6f31f.mp4 (1024x576, 24 fps, 13.4 s).
 * Font: Bebas Neue (caps only; cap height 0.70 em, caps centred 0.10 em above the middle line).
 *
 * HOW IT WORKS
 *   Words are grouped into CLUSTERS (one word, or two quick words on one plane, inline or stacked,
 *   like "KISS ME" / "YOUR" over "CAR"). Every cluster sits on its own plane in 3D and is reached
 *   from the one before by one of four moves, chosen per cluster with the seed:
 *     - swing:   a new plane at another angle, nearer or farther than the last; the camera swings
 *                (rolls, yaws, dollies) over to it and the old words recede grey and blurred (or fly
 *                past the camera when the new plane is behind them);
 *     - portal:  the next words sit inside the counter of an O / D / Q / 0 of the current word,
 *                turned 90 deg along it; the camera dives through the letter, which grows huge, goes
 *                grey and passes the camera (the reference's giant rounded O);
 *     - replace: the next words land on the same spot, slightly turned, while the old ones ghost away;
 *     - intro:   (song start or after a long gap) the camera spins in from far away.
 *   Each word's letters slide in along the plane from wide spacing (grey to white), a cluster keeps
 *   sliding slowly along its plane while held, the camera keeps dollying in, and the end of a phrase
 *   before a long gap recedes into black.
 *
 *   Placement is stored as RELATIVE transforms (cluster c in the frame of c-1), and every frame is
 *   rendered in the frame of the current cluster, so a song of any length never drifts numerically.
 *   Everything is a pure function of time (plans are cached by their inputs only).
 */
import type { LyricStyleConfig } from '../../types/studio';
import {
  clamp,
  clamp01,
  ease,
  fillBackground,
  hash01,
  layoutLetters,
  lerp,
  m4,
  measureEm,
  mixHex,
  normaliseSettings,
  noise1,
  renderScene,
  smoothstep,
  v3,
  vignette,
  type Camera,
  type Mat4,
  type TextQuad,
  type TypoCombo,
  type TypoFont,
  type TypoSpec,
  type TypoWord,
  type TypographyFrame,
  type TypographyStyleModule,
  type Vec3,
} from './shared';

export const TYPOGRAPHY_V4_VERSION = 2;

export interface TypographyV4Settings {
  /** Settings version (internal). */
  v: number;
  /** Colour combo id (TYPOGRAPHY_V4_COMBOS). */
  combo: string;
  /** Overall motion / effect intensity, 0-200 %. */
  intensity: number;
  /** Seed for every random choice (internal). */
  seed: number;
  /** Glow around the words, 0-100 %. */
  glow: number;
  /** 3D extrusion depth of the letters, 0-100 %. */
  extrude: number;
  /** Camera swing between planes (angles, tilt of the view), 0-100 %. */
  camera: number;
  /** How often the camera dives through an O / D / Q / 0 into the next word, 0-100 %. */
  portal: number;
  /** Depth haze: far words go grey and blurred, 0-100 %. */
  depth: number;
  /** Letters slide in along the plane from wide spacing, 0-100 %. */
  letterSlide: number;
  /** Motion blur on fast camera moves, 0-100 %. */
  motionBlur: number;
  /** Words keep sliding along their plane while held, 0-100 %. */
  slide: number;
  /** How many previous word planes stay visible behind (1-6). */
  trail: number;
  /** Word size, 60-150 %. */
  size: number;
  /** Two quick words share one plane (KISS ME, YOUR / CAR). */
  pairs: boolean;
  /** Corner darkening, 0-100 %. */
  vignette: number;
}

export const TYPOGRAPHY_V4_COMBOS: TypoCombo[] = [
  { id: 'mono', label: 'Mono', bg: '#000000', text: '#FFFFFF', accent: '#6F6F6F' },
  { id: 'smoke', label: 'Smoke', bg: '#0E0E0E', text: '#E6E6E6', accent: '#505050' },
  { id: 'ice', label: 'Ice', bg: '#03070D', text: '#EAF6FF', accent: '#4E6F8A' },
  { id: 'ember', label: 'Ember', bg: '#0A0503', text: '#FFE9D2', accent: '#8A4A2A' },
  { id: 'paper', label: 'Paper', bg: '#F2F0EB', text: '#111111', accent: '#A9A6A0' },
];

export const TYPOGRAPHY_V4_DEFAULTS: TypographyV4Settings = {
  v: TYPOGRAPHY_V4_VERSION,
  combo: 'mono',
  intensity: 100,
  seed: 31676,
  glow: 0,
  extrude: 0,
  camera: 70,
  portal: 70,
  depth: 70,
  letterSlide: 70,
  motionBlur: 50,
  slide: 50,
  trail: 2,
  size: 100,
  pairs: true,
  vignette: 0,
};

const SPEC: TypoSpec<TypographyV4Settings> = {
  intensity: [0, 200],
  seed: [0, 2147483647],
  glow: [0, 100],
  extrude: [0, 100],
  camera: [0, 100],
  portal: [0, 100],
  depth: [0, 100],
  letterSlide: [0, 100],
  motionBlur: [0, 100],
  slide: [0, 100],
  trail: [1, 6],
  size: [60, 150],
  vignette: [0, 100],
};

/** Normalised settings of a style (every key present and in range). */
export function typographyV4Settings(style: Pick<LyricStyleConfig, 'typographyV4'> | null | undefined): TypographyV4Settings {
  const s = normaliseSettings(style?.typographyV4, TYPOGRAPHY_V4_DEFAULTS, SPEC, TYPOGRAPHY_V4_COMBOS);
  s.trail = Math.round(s.trail);
  return s;
}

/** The lyric face (registered in src/index.css and scripts/style-frames/render.ts). */
export const TYPOGRAPHY_V4_FONT: TypoFont = { family: 'OPB Bebas Neue', weight: 400 };
export const TYPOGRAPHY_V4_FONT_LOADS: readonly string[] = ['400 64px "OPB Bebas Neue"'];

// =================================================================================================
// Font geometry (Bebas Neue, measured in Chromium at 1000 px, textBaseline 'middle')
// =================================================================================================

/** Caps' visual centre above the atlas middle line (em) and cap height (em). */
const CAP_CY = 0.1;
const CAP_H = 0.7;
/** Counters big enough to fly through: centre x as a fraction of the glyph advance, size in em. */
const COUNTERS: Record<string, { cx: number; w: number; h: number }> = {
  O: { cx: 0.5, w: 0.113, h: 0.52 },
  '0': { cx: 0.5, w: 0.113, h: 0.52 },
  Q: { cx: 0.5, w: 0.113, h: 0.5 },
  D: { cx: 0.51, w: 0.111, h: 0.5 },
};

const FOV = 40;
const TAN = Math.tan((FOV * Math.PI) / 360);

// =================================================================================================
// Small matrix helpers (rigid + uniform scale transforms)
// =================================================================================================

function inv(m: Mat4): Mat4 {
  // general 4x4 inverse (column-major)
  const o = new Float32Array(16);
  const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
  const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
  const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
  const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
  const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
  let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!det) return m4.identity();
  det = 1 / det;
  o[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
  o[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
  o[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
  o[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
  o[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
  o[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
  o[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
  o[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
  o[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
  o[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
  o[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
  o[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
  o[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
  o[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
  o[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
  o[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
  return o;
}

const pt = (m: Mat4, p: Vec3): Vec3 => {
  const r = m4.apply(m, p);
  return [r[0], r[1], r[2]];
};
const dirOf = (m: Mat4, d: Vec3): Vec3 => v3.norm([m[0] * d[0] + m[4] * d[1] + m[8] * d[2], m[1] * d[0] + m[5] * d[1] + m[9] * d[2], m[2] * d[0] + m[6] * d[1] + m[10] * d[2]]);
const scaleOf = (m: Mat4) => Math.hypot(m[0], m[1], m[2]);

function nlerp(a: Vec3, b: Vec3, t: number): Vec3 {
  const r = v3.lerp(a, b, t);
  return v3.len(r) < 1e-6 ? b : v3.norm(r);
}

// =================================================================================================
// The plan: clusters, their placement and camera poses (cached by inputs)
// =================================================================================================

type Kind = 'intro' | 'swing' | 'portal' | 'replace';

interface Beat {
  word: TypoWord;
  text: string;
  /** Centre of the word on the cluster plane (local units; 1 unit = 1 em at scale 1). */
  x: number;
  y: number;
  scale: number;
  widthEm: number;
}

/** A camera pose in some cluster frame. */
interface Pose {
  target: Vec3;
  /** Unit vector from the target to the eye. */
  dir: Vec3;
  dist: number;
  up: Vec3;
}

interface Cluster {
  kind: Kind;
  beats: Beat[];
  /** First word start / last word end. */
  start: number;
  end: number;
  /** Local bounding box (centre + size). */
  cx: number;
  cy: number;
  w: number;
  h: number;
  /** Maps this cluster's local coords into the previous cluster's local coords. */
  rel: Mat4;
  relInv: Mat4;
  /** Resting camera pose in this cluster's frame. */
  pose: Pose;
  /** When the camera starts moving to this cluster, and for how long. */
  tIn: number;
  dur: number;
  /** Slide direction along the plane (+1 / -1). */
  slideDir: number;
  /** The phrase ends here (long gap or song end): recede into black. */
  fadeOut: number;
  /** Roll for the intro spin. */
  introRoll: number;
  /** When the next cluster is a portal through one of our letters: when its dive ends. */
  diveEnd: number;
  /** Inside a portal: when the push past the giant letter starts (0 = none). */
  portalPush: number;
}

interface Plan {
  clusters: Cluster[];
}

const LEAD = 0.12;

function fitDistance(w: number, h: number, aspect: number, size: number): number {
  const byW = w / (0.6 * 2 * TAN * aspect);
  const byH = h / (0.42 * 2 * TAN);
  return Math.max(byW, byH, 0.5) / size;
}

function buildPlan(words: readonly TypoWord[], s: TypographyV4Settings, aspect: number): Plan {
  const seed = s.seed;
  const k = clamp(s.intensity / 100, 0, 2);
  const cam = clamp(s.camera / 100, 0, 1) * Math.min(1.4, 0.35 + 0.65 * k);
  const size = s.size / 100;
  const H = (a: number, b = 0, c = 0) => hash01(seed, a, b, c);
  const sgn = (a: number, b = 0) => (H(a, b, 77) < 0.5 ? -1 : 1);

  // ---- group words into clusters
  const groups: TypoWord[][] = [];
  for (const w of words) {
    if (!w.text.trim()) continue;
    const g = groups[groups.length - 1];
    const prev = g?.[g.length - 1];
    const chars = g ? g.reduce((n, x) => n + x.text.length, 0) + w.text.length : 0;
    const join = s.pairs && g && prev && g.length < 2 && prev.line === w.line && w.start - prev.start <= 0.19 && chars <= 10 && w.text.length <= 8;
    if (join) g.push(w);
    else groups.push([w]);
  }

  const clusters: Cluster[] = [];
  groups.forEach((g, ci) => {
    const start = g[0].start;
    const end = Math.max(g[g.length - 1].end, g[g.length - 1].start + 0.05);
    const prevC = clusters[ci - 1];
    const gapBefore = prevC ? start - prevC.end : Infinity;

    // ---- how we get here
    let kind: Kind = 'swing';
    let portalAt: { x: number; y: number; w: number; h: number; scale: number } | null = null;
    if (!prevC || gapBefore > 1.6) kind = 'intro';
    else {
      const cooled = clusters.slice(Math.max(0, ci - 3)).every((c) => c.kind !== 'portal');
      if (s.portal > 0 && cooled && H(ci, 10) < s.portal / 100) {
        // the last letter with a counter in the previous cluster's words (prefer the last word)
        for (let bi = prevC.beats.length - 1; bi >= 0 && !portalAt; bi--) {
          const b = prevC.beats[bi];
          if (b.text.length > 5) continue; // a short word: its O is big on screen
          const letters = layoutLetters(b.text, TYPOGRAPHY_V4_FONT);
          const total = b.widthEm;
          for (let li = letters.length - 1; li >= 0; li--) {
            const c = COUNTERS[letters[li].char];
            if (!c) continue;
            const lx = letters[li].x + letters[li].width * c.cx - total / 2;
            portalAt = { x: b.x + lx * b.scale, y: b.y, w: c.w * b.scale, h: c.h * b.scale, scale: b.scale };
            break;
          }
        }
      }
      if (portalAt) kind = 'portal';
      else if (prevC.kind === 'portal' || (H(ci, 11) < 0.26 && prevC.kind !== 'replace')) kind = 'replace';
    }

    const inPortal = kind === 'portal' || (kind === 'replace' && prevC?.kind === 'portal');

    // ---- layout on the plane
    const beats: Beat[] = [];
    const texts = g.map((w) => w.text.toUpperCase());
    const widths = texts.map((t) => measureEm(t, TYPOGRAPHY_V4_FONT));
    if (g.length === 1) {
      beats.push({ word: g[0], text: texts[0], x: 0, y: 0, scale: 1, widthEm: widths[0] });
    } else {
      const stacked = !inPortal && texts[1].length >= 3 && texts[0].length >= 2 && H(ci, 1) < 0.45;
      const sc1 = H(ci, 2) < 0.55 ? 0.74 : 1;
      if (stacked) {
        const lh = 0.66;
        const off = (H(ci, 3) - 0.5) * 0.6;
        beats.push({ word: g[0], text: texts[0], x: -off * 0.5, y: lh * 0.5, scale: 1, widthEm: widths[0] });
        beats.push({ word: g[1], text: texts[1], x: off * 0.5, y: -lh * 0.5 * (0.5 + sc1 * 0.5), scale: sc1, widthEm: widths[1] });
      } else {
        const gap = 0.14;
        const total = widths[0] + gap + widths[1] * sc1;
        beats.push({ word: g[0], text: texts[0], x: -total / 2 + widths[0] / 2, y: 0, scale: 1, widthEm: widths[0] });
        beats.push({ word: g[1], text: texts[1], x: total / 2 - (widths[1] * sc1) / 2, y: (sc1 - 1) * CAP_H * 0.5, scale: sc1, widthEm: widths[1] });
      }
    }
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const b of beats) {
      x0 = Math.min(x0, b.x - (b.widthEm * b.scale) / 2);
      x1 = Math.max(x1, b.x + (b.widthEm * b.scale) / 2);
      y0 = Math.min(y0, b.y - (CAP_H * b.scale) / 2);
      y1 = Math.max(y1, b.y + (CAP_H * b.scale) / 2);
    }

    // ---- camera pose in this cluster's own frame (views the plane a little obliquely, rolled)
    const cw = x1 - x0;
    const ch = y1 - y0;
    const ccx = (x0 + x1) / 2;
    const ccy = (y0 + y1) / 2;
    // (a portal is entered head-on, so the giant letter stays parallel to the lens as it passes)
    const headOn = inPortal ? 0.15 : 1;
    const ox = (H(ci, 20) - 0.5) * 1.3 * cam * headOn;
    const oy = (H(ci, 21) - 0.5) * 0.9 * cam * headOn;
    const roll = (H(ci, 22) - 0.5) * 2 * 0.62 * cam * (inPortal ? 0.4 : 1); // up to ~±35 deg at full camera
    const pose: Pose = {
      target: [ccx, ccy, 0],
      dir: v3.norm([ox, oy, 1]),
      // inside a portal the words fill less of the frame, leaving room for the giant letter around them
      dist: fitDistance(cw, ch, aspect, size) * (inPortal ? 1.45 : 1),
      up: [Math.sin(roll), Math.cos(roll), 0],
    };

    // ---- placement relative to the previous cluster
    let rel = m4.identity();
    if (prevC) {
      const pp = prevC.pose;
      const pEye = v3.add(pp.target, v3.scale(pp.dir, pp.dist));
      if (kind === 'portal' && portalAt) {
        // inner words along the counter's long axis, deep behind the letter
        const rollIn = Math.PI / 2; // reads bottom-to-top along the counter, as in the reference
        // fit the counter's length; the words may be a little taller than the counter is wide (as in the reference)
        const fitS = Math.min((1.25 * portalAt.w) / Math.max(0.2, ch), (0.8 * portalAt.h) / Math.max(0.2, cw));
        // inner view distance per unit of scale
        const A = pose.dist;
        // depth behind the letter plane: after the dive the letter sits ~0.8 of the inner view distance from
        // the camera (magnified ~1.25x), a giant ring framing the words, and the hold dolly then carries it past the camera
        const q = clamp((0.2 * fitS * A) / pp.dist, 0, 0.7);
        const depthK = (q * pp.dist) / (1 - q);
        const sc = (fitS * (pp.dist + depthK)) / pp.dist;
        rel = m4.chain(m4.translate(portalAt.x, portalAt.y, -depthK), m4.rotateZ(rollIn), m4.scale(sc), m4.translate(-ccx, -ccy, 0));
      } else if (kind === 'replace') {
        const r = (H(ci, 31) - 0.5) * 0.6 * cam * (inPortal ? 0.3 : 1);
        // inside a portal keep the camera distance, so the giant letter keeps framing the words
        const sc = inPortal ? clamp(pp.dist / pose.dist, 0.2, 5) : clamp(Math.min(prevC.w / Math.max(0.3, cw), (prevC.h * 1.15) / Math.max(0.3, ch)) * lerp(0.8, 1.05, H(ci, 32)), 0.35, 2.5);
        rel = m4.chain(m4.translate(pp.target[0], pp.target[1], inPortal ? -pp.dist * 0.04 : -pp.dist * 0.12), m4.rotateZ(r), m4.rotateY((H(ci, 33) - 0.5) * 0.5 * cam), m4.scale(sc), m4.translate(-ccx, -ccy, 0));
      } else {
        // swing / intro: a new plane nearer (old words recede) or farther (camera flies past them)
        const nearer = H(ci, 40) < 0.62;
        const zf = nearer ? lerp(0.5, 0.72, H(ci, 41)) : -lerp(0.5, 1.2, H(ci, 41));
        const along = pp.dist * zf;
        const visH = 2 * TAN * pp.dist;
        const lat: Vec3 = [sgn(ci, 42) * lerp(0.25, 0.55, H(ci, 43)) * visH * aspect, sgn(ci, 44) * lerp(0.15, 0.45, H(ci, 45)) * visH, 0];
        const centre = v3.add(v3.add(pp.target, v3.scale(pp.dir, along)), v3.scale(lat, 1 - zf));
        const apparent = (pp.dist - along) / pp.dist; // keep a similar on-screen size
        const sc = clamp(((prevC.w / Math.max(0.3, cw)) * 0.5 + 0.5) * apparent * lerp(0.8, 1.15, H(ci, 46)), 0.05, 20);
        const rz = sgn(ci, 47) * lerp(0.3, 1.25, H(ci, 48)) * cam * (kind === 'intro' ? 0.6 : 1);
        const ry = sgn(ci, 49) * lerp(0.15, 0.75, H(ci, 50)) * cam;
        const rx = sgn(ci, 51) * lerp(0.1, 0.5, H(ci, 52)) * cam;
        rel = m4.chain(m4.translate(centre[0], centre[1], centre[2]), m4.rotateY(ry), m4.rotateX(rx), m4.rotateZ(rz), m4.scale(sc), m4.translate(-ccx, -ccy, 0));
        void pEye;
      }
    }

    // ---- timing of the camera move into this cluster
    const prevStart = prevC ? prevC.start : start - 1;
    const room = Math.max(0.12, start - prevStart);
    const base = kind === 'portal' ? 0.4 : kind === 'intro' ? 0.6 : kind === 'replace' ? 0.3 : 0.42;
    const dur = Math.min(base / Math.max(0.6, Math.sqrt(Math.max(0.25, k))), kind === 'intro' ? 9 : room * 0.9);
    // portal: the inner words appear small in the counter first, then the camera dives
    const tIn = kind === 'intro' ? start - 0.04 : kind === 'portal' ? start + Math.min(0.03, room * 0.1) : start - Math.min(dur * 0.45, LEAD + 0.08);

    clusters.push({
      kind,
      beats,
      start,
      end,
      cx: ccx,
      cy: ccy,
      w: cw,
      h: ch,
      rel,
      relInv: inv(rel),
      pose,
      tIn,
      dur,
      slideDir: sgn(ci, 60),
      fadeOut: Infinity,
      introRoll: sgn(ci, 61) * lerp(1.6, 2.6, H(ci, 62)) * cam,
      diveEnd: Infinity,
      portalPush: 0,
    });
  });

  // phrase ends: recede when the next cluster is far away (or none)
  clusters.forEach((c, i) => {
    const next = clusters[i + 1];
    if (next?.kind === 'portal') c.diveEnd = next.tIn + next.dur;
    if (c.kind === 'portal') {
      c.portalPush = c.tIn + c.dur + 0.04;
      if (next?.kind === 'replace') next.portalPush = c.portalPush;
    }
    if (!next) c.fadeOut = c.end + 0.25;
    else if (next.kind === 'intro') c.fadeOut = Math.min(c.end + 0.25, next.tIn - 0.55);
  });
  return { clusters };
}

const planCache = new Map<string, Plan>();
function planFor(words: readonly TypoWord[], s: TypographyV4Settings, aspect: number): Plan {
  const key = [s.seed, s.intensity, s.camera, s.portal, s.size, s.pairs ? 1 : 0, aspect.toFixed(3), words.map((w) => `${w.text}@${w.start.toFixed(3)}-${w.end.toFixed(3)}/${w.line}`).join('|')].join('#');
  let p = planCache.get(key);
  if (!p) {
    p = buildPlan(words, s, aspect);
    if (planCache.size > 6) planCache.clear();
    planCache.set(key, p);
  }
  return p;
}

// =================================================================================================
// Camera
// =================================================================================================

/** Index of the cluster the camera belongs to at t (its move has started), -1 before the first. */
function clusterAt(cs: readonly Cluster[], t: number): number {
  let lo = 0, hi = cs.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cs[mid].tIn <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** A cluster's own pose at time t (hold drift, intro spin, phrase-end recede), in its own frame. */
function heldPose(c: Cluster, t: number, s: TypographyV4Settings, seed: number, ci: number): Pose {
  const k = clamp(s.intensity / 100, 0, 2);
  const tau = Math.max(0, t - c.tIn);
  const p = c.pose;
  let dist = p.dist * (1 - 0.16 * k * (1 - Math.exp(-tau / 1.3)));
  // through a portal the camera keeps pushing, carrying the giant letter past the lens
  if (c.portalPush) dist *= 1 - 0.5 * Math.min(1, k) * ease.inOutSine(clamp01((t - c.portalPush) / 0.45));
  let up = p.up;
  let dir = p.dir;
  // slow drift of the view angle
  const dr = noise1(seed + ci * 13, tau * 0.6) * 0.05 * k;
  up = v3.norm([up[0] * Math.cos(dr) - up[1] * Math.sin(dr), up[0] * Math.sin(dr) + up[1] * Math.cos(dr), 0]);
  dir = v3.norm(v3.add(dir, [noise1(seed + ci * 7, tau * 0.5) * 0.05 * k, noise1(seed + ci * 5, tau * 0.45) * 0.04 * k, 0]));
  if (c.kind === 'intro') {
    const e = ease.outCubic(clamp01(tau / Math.max(0.2, c.dur)));
    dist *= lerp(9, 1, e);
    const r = c.introRoll * (1 - e);
    up = v3.norm([up[0] * Math.cos(r) - up[1] * Math.sin(r), up[0] * Math.sin(r) + up[1] * Math.cos(r), 0]);
  }
  if (Number.isFinite(c.fadeOut)) dist *= lerp(1, 1.5, ease.inCubic(clamp01((t - c.fadeOut) / 0.6)));
  return { target: p.target, dir, dist, up };
}

function poseToFrame(p: Pose, m: Mat4): Pose {
  const eye = pt(m, v3.add(p.target, v3.scale(p.dir, p.dist)));
  const target = pt(m, p.target);
  const d = v3.sub(eye, target);
  return { target, dir: v3.norm(d), dist: v3.len(d), up: dirOf(m, p.up) };
}

/** The camera at t, in the frame of cluster `ci` (the current one). */
function cameraPose(plan: Plan, ci: number, t: number, s: TypographyV4Settings, seed: number): Pose {
  const cs = plan.clusters;
  const c = cs[ci];
  const B = heldPose(c, t, s, seed, ci);
  if (ci === 0 || c.kind === 'intro') return B;
  const p = clamp01((t - c.tIn) / c.dur);
  if (p >= 1) return B;
  const A = poseToFrame(heldPose(cs[ci - 1], t, s, seed, ci - 1), c.relInv);
  const e = c.kind === 'portal' ? ease.inOutCubic(p) : ease.inOutCubic(p);
  return {
    target: v3.lerp(A.target, B.target, e),
    dir: nlerp(A.dir, B.dir, e),
    dist: Math.exp(lerp(Math.log(A.dist), Math.log(B.dist), e)),
    up: nlerp(A.up, B.up, e),
  };
}

function poseCamera(p: Pose): Camera {
  const eye = v3.add(p.target, v3.scale(p.dir, p.dist));
  return { pos: eye, target: p.target, up: p.up, fov: FOV, near: p.dist * 0.02, far: p.dist * 60 };
}

// =================================================================================================
// Draw
// =================================================================================================

/** One frame's scene (text quads + camera), or null when nothing is on screen. Pure of its inputs. */
export function typographyV4Scene(f: Omit<TypographyFrame<TypographyV4Settings>, 'ctx' | 'style' | 'backdrop' | 'exporting' | 'durationSec' | 'lyrics'>): { quads: TextQuad[]; camera: Camera } | null {
  const { width: W, height: H, timeSec: t, colors, settings: s, seed } = f;
  if (!f.words.length) return null;
  const plan = planFor(f.words, s, W / Math.max(1, H));
  const cs = plan.clusters;
  if (!cs.length) return null;
  const ci = clusterAt(cs, t);
  if (ci < 0) return null;
  const k = clamp(s.intensity / 100, 0, 2);
  const cur = cs[ci];
  const pose = cameraPose(plan, ci, t, s, seed);
  const cam = poseCamera(pose);
  const eye = cam.pos;
  const fwd = v3.scale(pose.dir, -1);
  // previous camera (for motion blur), in the same frame
  const dtB = 1 / 30;
  let prevCam: Camera | null = null;
  if (s.motionBlur > 0) {
    const cj = clusterAt(cs, t - dtB);
    if (cj === ci) prevCam = poseCamera(cameraPose(plan, ci, t - dtB, s, seed));
    else if (cj === ci - 1 && cj >= 0) prevCam = poseCamera(poseToFrame(cameraPose(plan, cj, t - dtB, s, seed), cur.relInv));
  }
  const pT = clamp01((t - cur.tIn) / cur.dur);
  const depthAmt = s.depth / 100;
  const slideAmt = (s.letterSlide / 100) * Math.min(1.5, k);
  const holdSlide = (s.slide / 100) * k;
  const D = pose.dist;
  const viewM = m4.lookAt(cam.pos, cam.target, cam.up);
  const prevView = prevCam ? m4.lookAt(prevCam.pos, prevCam.target, prevCam.up) : null;
  const projF = H / (2 * TAN);

  // models of the visible clusters in the current frame
  const models = new Map<number, Mat4>();
  models.set(ci, m4.identity());
  let m = m4.identity();
  for (let j = ci; j > Math.max(0, ci - s.trail - 1); j--) {
    m = m4.mul(m, cs[j].relInv);
    models.set(j - 1, m);
  }
  m = m4.identity();
  for (let j = ci + 1; j < Math.min(cs.length, ci + 3); j++) {
    m = m4.mul(m, cs[j].rel);
    models.set(j, m);
  }

  const quads: TextQuad[] = [];
  const glow = s.glow / 100;
  const extrude = s.extrude / 100;
  for (const [j, model] of models) {
    const c = cs[j];
    // cluster alpha: trail age, replace ghosting, phrase-end fade, not before its time
    // age in camera moves (a 'replace' lands on the same spot, so it does not push the old words back)
    let steps = 0;
    for (let q = j + 1; q < ci; q++) if (cs[q].kind !== 'replace') steps++;
    const ageEff = steps + (cur.kind === 'replace' ? 0 : pT);
    let ca = 1;
    // the letter we dived through: a giant white ring framing the words, then grey, then gone
    const ring = Number.isFinite(c.diveEnd) && j < ci;
    let ringGrey = 0;
    if (ring) {
      ringGrey = smoothstep(c.diveEnd + 0.02, c.diveEnd + 0.2, t);
      ca *= 1 - 0.45 * ringGrey - 0.55 * smoothstep(c.diveEnd + 0.14, c.diveEnd + 0.38, t);
    } else if (j < ci) ca *= 1 - smoothstep(s.trail - 1, s.trail - 0.15, ageEff);
    const nx = cs[j + 1];
    if (nx && j + 1 <= ci && nx.kind === 'replace') ca *= 1 - smoothstep(0.1, 0.85, clamp01((t - nx.tIn) / nx.dur));
    if (j === ci - 1 && cur.kind === 'intro') ca *= 1 - smoothstep(0, 0.4, pT);
    if (Number.isFinite(c.fadeOut)) ca *= 1 - smoothstep(c.fadeOut, c.fadeOut + 0.55, t);
    if (ca <= 0.004) continue;
    const mScale = scaleOf(model);
    const slide = c.slideDir * holdSlide * 0.16 * Math.max(0, t - c.start);
    for (const b of c.beats) {
      const w = b.word;
      const tw = w.start - LEAD;
      if (t < tw) continue;
      const letters = layoutLetters(b.text, TYPOGRAPHY_V4_FONT);
      const n = letters.length;
      const stagger = Math.min(0.045, Math.max(0.015, (w.end - w.start) * 0.35) / Math.max(1, n));
      for (let li = 0; li < n; li++) {
        const L = letters[li];
        if (!L.char.trim()) continue;
        const tau = t - tw - li * stagger * (slideAmt > 0 ? 1 : 0);
        if (tau < 0) continue;
        const pl = slideAmt > 0 ? ease.outCubic(clamp01(tau / 0.34)) : 1;
        const spread = (1 - pl) * (0.25 + 0.34 * li) * slideAmt;
        const xEm = L.x + L.width / 2 - b.widthEm / 2 + spread + slide;
        const lx = b.x + xEm * b.scale;
        const ly = b.y - CAP_CY * b.scale;
        const lz = -(1 - pl) * 0.35 * slideAmt * b.scale;
        const lm = m4.chain(model, m4.translate(lx, ly, lz), m4.scale(b.scale));
        // depth of the letter's centre
        const centre = pt(lm, [0, CAP_CY, 0]);
        const rel = v3.sub(centre, eye);
        const depth = v3.dot(rel, fwd);
        let minDepth = Infinity;
        // the atlas box of a glyph is padded 0.25 em each side and 2 em tall: every corner must be in front
        const hw = L.width / 2 + 0.25;
        for (const cx of [-hw, hw]) for (const cy of [-1, 1]) minDepth = Math.min(minDepth, v3.dot(v3.sub(pt(lm, [cx, cy, 0]), eye), fwd));
        if (minDepth < D * 0.04) continue;
        // near: huge letters passing the camera go translucent grey then vanish
        let a = ca * (ring ? smoothstep(D * 0.04, D * 0.2, depth) : smoothstep(D * 0.08, D * 0.62, depth));
        // other giant letters sweeping past the lens stay faint (no flat white walls)
        if (!ring) a *= 1 - 0.8 * smoothstep(1.1, 2.6, ((CAP_H * b.scale * mScale) / Math.max(1e-4, depth)) * projF / H);
        a *= slideAmt > 0 ? smoothstep(0, 0.45, pl) : clamp01(tau / 0.08);
        // far: grey + blurred
        const far = smoothstep(D * 1.1, D * 2.6, depth) * depthAmt;
        const colorFar = mixHex(colors.text, colors.accent, clamp01(far * 1.25));
        const entering = (1 - pl) * 0.55;
        const color = mixHex(colorFar, colors.accent, Math.max(entering, ringGrey * 0.35));
        a *= 1 - 0.55 * far * far;
        let blur = far * 0.85 + (1 - pl) * 0.25 * slideAmt;
        // near defocus for the giant passing letters
        blur += (1 - smoothstep(D * 0.2, D * 0.6, depth)) * 0.35 * depthAmt;
        if (prevView && s.motionBlur > 0) {
          const v0 = m4.apply(viewM, centre);
          const v1 = m4.apply(prevView, centre);
          if (v0[2] < -1e-3 && v1[2] < -1e-3) {
            const dx = (v0[0] / -v0[2] - v1[0] / -v1[2]) * projF;
            const dy = (v0[1] / -v0[2] - v1[1] / -v1[2]) * projF;
            const px = Math.hypot(dx, dy);
            blur += clamp01((px / H) * 9) * 0.75 * (s.motionBlur / 100);
          }
        }
        if (a <= 0.004) continue;
        quads.push({
          text: L.char,
          font: TYPOGRAPHY_V4_FONT,
          size: 1,
          model: lm,
          color,
          alpha: clamp01(a),
          align: 'center',
          blur: clamp01(blur),
          extrude: extrude > 0.005 ? { depth: extrude * 0.25, layers: 12, color: mixHex(color, colors.bg, 0.45), back: mixHex(color, colors.bg, 0.85) } : undefined,
          glow: glow > 0.005 ? { color: mixHex(colors.text, colors.accent, 0.3), size: glow * 0.35, alpha: 0.5 * glow * (1 - far) } : undefined,
        });
      }
    }
  }
  return { quads, camera: cam };
}

/** Paint one frame of typography v4. */
export function drawTypographyV4(f: TypographyFrame<TypographyV4Settings>): void {
  const { ctx, width: W, height: H, colors, settings: s } = f;
  fillBackground(ctx, W, H, colors.bg);
  const scene = typographyV4Scene(f);
  if (scene && scene.quads.length) renderScene(ctx, scene.quads, scene.camera, W, H);
  if (s.vignette > 0) vignette(ctx, W, H, (s.vignette / 100) * 0.8, colors.bg);
}

export const TYPOGRAPHY_V4: TypographyStyleModule<TypographyV4Settings> = {
  id: 'typography-v4',
  field: 'typographyV4',
  label: 'typography v4',
  defaults: TYPOGRAPHY_V4_DEFAULTS,
  combos: TYPOGRAPHY_V4_COMBOS,
  settings: typographyV4Settings,
  fontLoads: TYPOGRAPHY_V4_FONT_LOADS,
  effects: [
    { id: 'portal', label: 'O zoom-through', hint: 'The camera dives through an O into the next word.', parts: [{ path: 'typographyV4.portal', off: 0, on: 70 }] },
    { id: 'camera', label: 'Camera swing', hint: 'Words sit on tilted planes; the camera swings between them.', parts: [{ path: 'typographyV4.camera', off: 0, on: 70 }] },
    { id: 'depth', label: 'Depth haze', hint: 'Far words fade grey and blur.', parts: [{ path: 'typographyV4.depth', off: 0, on: 70 }] },
    { id: 'letterSlide', label: 'Letter slide', hint: 'Letters slide in along the plane from wide spacing.', parts: [{ path: 'typographyV4.letterSlide', off: 0, on: 70 }] },
    { id: 'motionBlur', label: 'Motion blur', hint: 'Blur on fast camera moves.', parts: [{ path: 'typographyV4.motionBlur', off: 0, on: 50 }] },
    { id: 'glow', label: 'Glow', hint: 'A soft glow around the words.', parts: [{ path: 'typographyV4.glow', off: 0, on: 60 }] },
    { id: 'extrude', label: '3D depth', hint: 'Letters get a solid extruded side.', parts: [{ path: 'typographyV4.extrude', off: 0, on: 70 }] },
  ],
  effectSettings: {
    portal: [{ kind: 'slider', path: 'typographyV4.portal', label: 'How often', min: 0, max: 100, unit: '%' }],
    camera: [{ kind: 'slider', path: 'typographyV4.camera', label: 'Amount', min: 0, max: 100, unit: '%' }],
    depth: [{ kind: 'slider', path: 'typographyV4.depth', label: 'Amount', min: 0, max: 100, unit: '%' }],
    letterSlide: [{ kind: 'slider', path: 'typographyV4.letterSlide', label: 'Amount', min: 0, max: 100, unit: '%' }],
    motionBlur: [{ kind: 'slider', path: 'typographyV4.motionBlur', label: 'Amount', min: 0, max: 100, unit: '%' }],
    glow: [{ kind: 'slider', path: 'typographyV4.glow', label: 'Amount', min: 0, max: 100, unit: '%' }],
    extrude: [{ kind: 'slider', path: 'typographyV4.extrude', label: 'Depth', min: 0, max: 100, unit: '%' }],
  },
  draw: drawTypographyV4,
};
