/**
 * typography v5: white serif caps with real 3D extrusion on tilted, slowly turning 3D "cards" over a
 * dark grey radial background that switches to a teal / cyan grade for a section (cyan accent word,
 * cyan burst), then flashes white back to grey. Letters arrive staggered (pop out of depth in a random
 * order, swing in from the side past the camera, or rise up from the floor), with echo trails. Cards
 * leave by swinging past the camera, flying through it, or lingering big / small beside the next card.
 * Outlined glowing stars and triangles ride behind the cards, the air is full of 3D bokeh dots, hearts
 * or snowflakes, light streaks and bursts cover the cuts, text bloom on top. (No watermark.)
 *
 * Reference: files/uploads/1000033639-65251e0effb2.mp4 (1024x576, 30 fps, 12.5 s).
 * Font: Playfair Display 500 (Old Standard Bold / Cormorant Bold as alternatives).
 *
 * Generalises to any lyrics: each line is split into cards of one or two words (a cheap DP prefers
 * short pairs stacked in two rows), motifs cycle per line (stars, dots, triangles + snow, hearts) and
 * the colour grade cycles every eight lines (on just after the last word of line 8n+1 lands, off
 * when line 8n+4 starts). Everything is a pure function of the frame inputs (hash01 for randomness).
 *
 * MODULE CONTRACT: docs/TYPOGRAPHY.md. The shared wiring only reads `TYPOGRAPHY_V5` at the bottom.
 */
import type { LyricStyleConfig } from '../../types/studio';
import { newCanvas, scratchCanvas, type ScratchCanvas, type ScratchCtx } from '../scratchCanvas';
import {
  cameraMatrices,
  clamp,
  clamp01,
  comboColors,
  deg,
  ease,
  glowStroke,
  hash01,
  layoutLetters,
  lerp,
  lineUntil,
  m4,
  mixHex,
  noise1,
  normaliseSettings,
  progress,
  project,
  renderScene,
  smoothstep,
  visibleHeightAt,
  type Camera,
  type CameraMatrices,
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

export const TYPOGRAPHY_V5_VERSION = 2;

export type TypoV5Motif = 'auto' | 'stars' | 'triangles' | 'hearts' | 'dots' | 'snow';
export type TypoV5Grade = 'cycle' | 'mono' | 'graded';
export type TypoV5Font = 'playfair' | 'oldstandard' | 'cormorant';

export interface TypographyV5Settings {
  /** Settings version (internal). */
  v: number;
  /** Colour combo id (TYPOGRAPHY_V5_COMBOS). */
  combo: string;
  /** Overall motion / effect intensity, 0-200 %. */
  intensity: number;
  /** Seed for every random choice (internal). */
  seed: number;
  /** Text bloom / glow, 0-100 %. */
  glow: number;
  /** 3D extrusion depth of the letters, 0-100 %. */
  extrude: number;
  /** Camera drift and card turning, 0-100 %. */
  camera: number;
  /** Amount of 3D particles (dots, hearts, snowflakes), 0-100 %. */
  particles: number;
  /** Which particles / shapes: auto cycles per line like the reference. */
  motif: string;
  /** Outlined glowing stars / triangles behind the words, 0-100 %. */
  shapes: number;
  /** Colour grade: cycle (grey, then the combo's colour section), mono (grey only), graded (always colour). */
  grade: string;
  /** Light streaks, bursts and flashes on cuts, 0-100 %. */
  flashes: number;
  /** Echo trails behind fast letters, 0-100 %. */
  echo: number;
  /** Serif face. */
  font: string;
  /** Text size, 60-140 %. */
  size: number;
  /** Letter spacing, 0-100 %. */
  tracking: number;
}

export const TYPOGRAPHY_V5_COMBOS: TypoCombo[] = [
  { id: 'midnight', label: 'Midnight cyan', bg: '#0B0B0D', text: '#FFFFFF', accent: '#2EF2FF' },
  { id: 'teal', label: 'Deep teal', bg: '#04191C', text: '#F2FFFF', accent: '#2EF2FF' },
  { id: 'violet', label: 'Violet', bg: '#0C0815', text: '#FFFFFF', accent: '#C77DFF' },
  { id: 'rose', label: 'Rose', bg: '#120A0D', text: '#FFFFFF', accent: '#FF6B98' },
  { id: 'ember', label: 'Ember', bg: '#120806', text: '#FFF4E8', accent: '#FFB347' },
];

/** Background gradients per combo: the base (grey) look and the graded section. */
const GRADES: Record<string, { baseIn: string; baseOut: string; gradeIn: string; gradeOut: string; peak: string }> = {
  midnight: { baseIn: '#454548', baseOut: '#070709', gradeIn: '#2C6E70', gradeOut: '#06201F', peak: '#BFF4F2' },
  teal: { baseIn: '#1F6A70', baseOut: '#021113', gradeIn: '#36A6AD', gradeOut: '#03191C', peak: '#C8FAF8' },
  violet: { baseIn: '#48464E', baseOut: '#050407', gradeIn: '#5C2F8E', gradeOut: '#0E0519', peak: '#E6CCFF' },
  rose: { baseIn: '#4B4648', baseOut: '#060405', gradeIn: '#8E2F52', gradeOut: '#1A0510', peak: '#FFD1E0' },
  ember: { baseIn: '#4B423D', baseOut: '#070403', gradeIn: '#8E4E20', gradeOut: '#1A0A03', peak: '#FFE2BF' },
};

export const TYPOGRAPHY_V5_DEFAULTS: TypographyV5Settings = {
  v: TYPOGRAPHY_V5_VERSION,
  combo: 'midnight',
  intensity: 100,
  seed: 114532,
  glow: 60,
  extrude: 45,
  camera: 60,
  particles: 70,
  motif: 'auto',
  shapes: 80,
  grade: 'cycle',
  flashes: 70,
  echo: 50,
  font: 'playfair',
  size: 100,
  tracking: 70,
};

const SPEC: TypoSpec<TypographyV5Settings> = {
  intensity: [0, 200],
  seed: [0, 2147483647],
  glow: [0, 100],
  extrude: [0, 100],
  camera: [0, 100],
  particles: [0, 100],
  motif: ['auto', 'stars', 'triangles', 'hearts', 'dots', 'snow'],
  shapes: [0, 100],
  grade: ['cycle', 'mono', 'graded'],
  flashes: [0, 100],
  echo: [0, 100],
  font: ['playfair', 'oldstandard', 'cormorant'],
  size: [60, 140],
  tracking: [0, 100],
};

/** Normalised settings of a style (every key present and in range). */
export function typographyV5Settings(style: Pick<LyricStyleConfig, 'typographyV5'> | null | undefined): TypographyV5Settings {
  return normaliseSettings(style?.typographyV5, TYPOGRAPHY_V5_DEFAULTS, SPEC, TYPOGRAPHY_V5_COMBOS);
}

/** The lyric face (registered in src/index.css and scripts/style-frames/render.ts). */
export const TYPOGRAPHY_V5_FONT: TypoFont = { family: 'Playfair Display', weight: 500 };
const FONTS: Record<TypoV5Font, TypoFont> = {
  playfair: TYPOGRAPHY_V5_FONT,
  oldstandard: { family: 'Typo Old Standard', weight: 700 },
  cormorant: { family: 'Thunder Serif', weight: 700 },
};
export const TYPOGRAPHY_V5_FONT_LOADS: readonly string[] = ['500 64px "Playfair Display"', '700 64px "Typo Old Standard"', '700 64px "Thunder Serif"'];

// =================================================================================================
// Timeline: cards (1-2 words), their exits, the grade sections and the cut events
// =================================================================================================

type Enter = 'pop' | 'swing' | 'rise';
type Exit = 'swing' | 'through' | 'linger';

interface CardWord {
  w: TypoWord;
  text: string;
  enter: Enter;
  side: number;
  accent: boolean;
}

interface Card {
  i: number;
  line: number;
  /** Index of the card within its line. */
  li: number;
  words: CardWord[];
  start: number;
  /** When the next card takes over (exit / linger begins). */
  exitAt: number;
  exit: Exit;
  /** For lingering cards: when they finally leave. */
  leaveAt: number;
  side: number;
  /** Linger direction / depth. */
  lingerDir: number;
  lingerFwd: boolean;
  /** The card before / after (for linger spacing). */
  prev: Card | null;
  next: Card | null;
}

interface CutEvent {
  t: number;
  kind: 'burst' | 'white' | 'streak' | 'whoosh';
  dir: number;
}

interface Timeline {
  cards: Card[];
  events: CutEvent[];
  /** Grade sections [on, off]. */
  grades: Array<[number, number]>;
  /** Line start times. */
  lineStarts: number[];
  accentWords: Set<number>;
}

/** Split a line's words into cards of 1-2 words (prefers short stacked pairs, like the reference). */
function splitLine(words: TypoWord[]): TypoWord[][] {
  const n = words.length;
  const len = (w: TypoWord) => Array.from(w.text).length;
  const best: number[] = new Array(n + 1).fill(Infinity);
  const how: number[] = new Array(n + 1).fill(1);
  best[0] = 0;
  for (let i = 1; i <= n; i++) {
    const a = words[i - 1];
    const single = best[i - 1] + 1 + (len(a) <= 3 ? 0.45 : 0);
    best[i] = single;
    how[i] = 1;
    if (i >= 2) {
      const p = words[i - 2];
      const tot = len(p) + len(a);
      const gap = a.start - p.start;
      const pair = best[i - 2] + (tot <= 9 ? 0.6 : 2.4) + 0.05 * len(p) + (gap > 1.6 ? 1.2 : 0);
      if (pair < best[i]) {
        best[i] = pair;
        how[i] = 2;
      }
    }
  }
  const out: TypoWord[][] = [];
  let i = n;
  while (i > 0) {
    const k = how[i];
    out.unshift(words.slice(i - k, i));
    i -= k;
  }
  return out;
}

let tlCache: { key: unknown; seed: number; grade: string; tl: Timeline } | null = null;

function buildTimeline(f: TypographyFrame<TypographyV5Settings>): Timeline {
  const { lyrics, words, seed } = f;
  const grade = f.settings.grade;
  if (tlCache && tlCache.key === words && tlCache.seed === seed && tlCache.grade === grade) return tlCache.tl;
  const byLine: TypoWord[][] = lyrics.map(() => []);
  for (const w of words) if (byLine[w.line] && w.text.trim()) byLine[w.line].push(w);
  const lineStarts = lyrics.map((l, i) => byLine[i][0]?.start ?? l.start);

  // grade sections: on at the last word of line 4n+1, off when line 4n+4 starts
  const grades: Array<[number, number]> = [];
  const accentWords = new Set<number>();
  if (grade === 'graded') grades.push([-1e9, 1e9]);
  else if (grade === 'cycle') {
    for (let li = 1; li < lyrics.length; li += 8) {
      const lw = byLine[li];
      if (!lw.length) continue;
      const last = lw[lw.length - 1];
      accentWords.add(last.global);
      const offLine = li + 3;
      const off = offLine < lyrics.length ? lineStarts[offLine] : lineUntil(lyrics, lyrics.length - 1, 1.2) + 0.5;
      const on = last.start + clamp((last.end - last.start) * 0.6, 0.12, 0.35);
      if (off > on + 0.3) grades.push([on, off]);
    }
  }
  if (grade !== 'cycle') {
    // still one accent word per eight lines (last word of line 8n+1)
    for (let li = 1; li < lyrics.length; li += 8) {
      const lw = byLine[li];
      if (lw.length) accentWords.add(lw[lw.length - 1].global);
    }
  }

  const cards: Card[] = [];
  byLine.forEach((lw, line) => {
    if (!lw.length) return;
    splitLine(lw).forEach((ws, li) => {
      const i = cards.length;
      const cw: CardWord[] = ws.map((w, k) => {
        const h = hash01(seed, w.global, 11);
        const accent = accentWords.has(w.global);
        let enter: Enter = h < 0.5 ? 'pop' : h < 0.8 ? 'swing' : 'rise';
        if (w.global === 0) enter = 'pop';
        if (accent) enter = 'swing';
        const side = accent ? -1 : hash01(seed, w.global, 12) < 0.5 ? -1 : 1;
        return { w, text: w.text.toUpperCase(), enter, side: k === 0 && enter === 'swing' && !accent ? -side : side, accent };
      });
      cards.push({ i, line, li, words: cw, start: ws[0].start, exitAt: 0, exit: 'swing', leaveAt: 0, side: hash01(seed, i, 21) < 0.5 ? -1 : 1, lingerDir: hash01(seed, i, 22) < 0.5 ? -1 : 1, lingerFwd: hash01(seed, i, 23) < 0.5, prev: null, next: null });
    });
  });
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const nx = cards[i + 1];
    const lastWord = c.words[c.words.length - 1].w;
    const holdEnd = Math.max(lastWord.end, lastWord.start + 0.4) + 2.5;
    const lineEnd = nx && nx.line !== c.line;
    if (!nx) {
      c.exitAt = Math.max(lineUntil(lyrics, c.line, 1.2), lastWord.start + 0.6);
      c.exit = 'through';
    } else {
      c.exitAt = Math.min(nx.start, holdEnd);
      // a card lingers beside the next one (at most two in a row); short cards almost always do
      const chain = (i > 0 && cards[i - 1].exit === 'linger' ? 1 : 0) + (i > 1 && cards[i - 1].exit === 'linger' && cards[i - 2].exit === 'linger' ? 1 : 0);
      const h = hash01(seed, i, 24);
      const short = nx.start - c.start < 0.75;
      const canLinger = chain < 2 && nx.start <= holdEnd;
      const atFlash = grades.some(([, off]) => Math.abs(off - nx.start) < 0.3);
      const pLinger = short ? 0.85 : lineEnd ? 0.4 : 0.45;
      if (lineEnd) c.exit = canLinger && !atFlash && h < pLinger ? 'linger' : 'through';
      else c.exit = canLinger && h < pLinger ? 'linger' : 'swing';
      if (c.exit === 'linger' && chain > 0) c.lingerDir = -cards[i - 1].lingerDir;
    }
    c.leaveAt = c.exitAt;
  }
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    if (c.exit !== 'linger') continue;
    const nx = cards[i + 1];
    c.leaveAt = nx ? nx.exitAt : c.exitAt + 1.5;
  }
  cards.forEach((c, i) => {
    c.prev = cards[i - 1] ?? null;
    c.next = cards[i + 1] ?? null;
  });

  // cut events
  const events: CutEvent[] = [];
  for (const [on, off] of grades) {
    if (on > -1e8) events.push({ t: on, kind: 'burst', dir: 1 });
    if (off < 1e8) events.push({ t: off, kind: 'white', dir: 1 });
  }
  for (let li = 1; li < lyrics.length; li++) {
    const t = lineStarts[li];
    if (!byLine[li].length || events.some((e) => Math.abs(e.t - t) < 0.3)) continue;
    const prevCard = cards.filter((c) => c.line < li).pop();
    if (prevCard && prevCard.exit === 'linger') continue;
    events.push({ t, kind: hash01(seed, li, 31) < 0.5 ? 'streak' : 'whoosh', dir: hash01(seed, li, 32) < 0.5 ? -1 : 1 });
  }
  for (const c of cards) {
    if (c.exit !== 'swing') continue;
    if (events.some((e) => Math.abs(e.t - c.exitAt) < 0.5)) continue;
    if (hash01(seed, c.i, 33) < 0.35) events.push({ t: c.exitAt, kind: 'streak', dir: c.side });
  }
  events.sort((a, b) => a.t - b.t);
  const tl = { cards, events, grades, lineStarts, accentWords };
  tlCache = { key: words, seed, grade, tl };
  return tl;
}

/** The card plan of a lyric set (tests / tooling): words per card, enter modes and exits. */
export function typographyV5Plan(f: Pick<TypographyFrame<TypographyV5Settings>, 'lyrics' | 'words' | 'seed' | 'settings'>): Array<{ words: string[]; enter: string[]; exit: string; start: number; exitAt: number; leaveAt: number }> {
  const tl = buildTimeline(f as TypographyFrame<TypographyV5Settings>);
  return tl.cards.map((c) => ({ words: c.words.map((w) => w.text), enter: c.words.map((w) => w.enter + (w.enter === 'swing' ? (w.side < 0 ? '<' : '>') : '')), exit: c.exit + (c.exit === 'linger' ? (c.lingerFwd ? '+' : '-') : ''), start: c.start, exitAt: c.exitAt, leaveAt: c.leaveAt }));
}

function gradeAt(tl: Timeline, t: number): number {
  let g = 0;
  for (const [on, off] of tl.grades) g = Math.max(g, smoothstep(on - 0.05, on + 0.08, t) * (1 - smoothstep(off - 0.04, off + 0.06, t)));
  return g;
}

/** 0..1 brightening of the graded background just before it flashes white. */
function gradePeak(tl: Timeline, t: number): number {
  let p = 0;
  for (const [, off] of tl.grades) if (off < 1e8) p = Math.max(p, smoothstep(off - 0.9, off, t) * (1 - smoothstep(off, off + 0.05, t)));
  return p;
}

function motifOf(s: TypographyV5Settings, line: number): Exclude<TypoV5Motif, 'auto'> {
  if (s.motif !== 'auto') return s.motif as Exclude<TypoV5Motif, 'auto'>;
  return (['stars', 'dots', 'triangles', 'triangles', 'hearts', 'hearts'] as const)[((line % 6) + 6) % 6];
}

// =================================================================================================
// Card and letter motion
// =================================================================================================

interface Ctx3 {
  t: number;
  k: number;
  cam: number;
  visW: number;
  visH: number;
  aspect: number;
  font: TypoFont;
  em: number;
  tracking: number;
  seed: number;
}

interface CardGeom {
  rows: Array<{ cw: CardWord; em: number; y: number; letters: Array<{ ch: string; x: number }>; width: number }>;
  height: number;
  width: number;
}

const geomCache = new Map<string, CardGeom>();

function cardGeom(c: Card, x: Ctx3): CardGeom {
  const key = `${c.i}|${c.words.map((w) => w.text).join(' ')}|${x.font.family}|${x.em.toFixed(3)}|${x.tracking}|${x.visW.toFixed(2)}`;
  const hit = geomCache.get(key);
  if (hit) return hit;
  const maxW = x.visW * lerp(0.86, 0.7, clamp01((x.aspect - 0.6) / 1.2));
  const tr = x.tracking;
  const base = c.words.map((cw) => {
    const ls = layoutLetters(cw.text, x.font);
    const n = ls.length;
    const total = n ? ls[n - 1].x + ls[n - 1].width + tr * (n - 1) : 0;
    const rel = Array.from(cw.text).length <= 2 && c.words.length > 1 ? 0.82 : 1;
    return { cw, ls, total, rel };
  });
  const widest = Math.max(0.1, ...base.map((b) => b.total * b.rel));
  const em = Math.min(x.em, maxW / widest);
  const rowGap = 0.95;
  const rows = base.map((b, r) => {
    const e = em * b.rel;
    const letters = b.ls.map((l, i) => ({ ch: l.char, x: (l.x + tr * i + l.width / 2 - b.total / 2) * e }));
    const y = c.words.length === 1 ? 0 : (r === 0 ? 0.5 : -0.5) * rowGap * em + (r === 0 ? (1 - b.rel) * 0.3 * em : 0);
    return { cw: b.cw, em: e, y, letters, width: b.total * e };
  });
  const g: CardGeom = { rows, height: c.words.length * rowGap * em, width: Math.max(...rows.map((r) => r.width)) };
  if (geomCache.size > 400) geomCache.clear();
  geomCache.set(key, g);
  return g;
}

interface CardState {
  model: Mat4;
  alpha: number;
  blur: number;
  /** 0..1 exit progress (for shapes). */
  exitP: number;
}

/** Where the card is at time t (null when not on screen). */
function cardState(c: Card, x: Ctx3, t: number): CardState | null {
  const end = c.exit === 'linger' ? c.leaveAt : c.exitAt;
  const exitDur = c.exit === 'through' ? 0.42 : 0.45;
  if (t < c.start - 0.02 || t > end + exitDur) return null;
  const { k, cam, visW, seed } = x;
  const h = (n: number) => hash01(seed, c.i, n);
  const age = clamp(t - c.start, 0, 6);
  let px = (h(1) - 0.5) * visW * 0.08;
  // the card before lingers beside this one: make room on the other side
  const pv = c.prev;
  if (pv && pv.exit === 'linger' && t < pv.leaveAt + 0.45) {
    const sep = (cardGeom(pv, x).width + cardGeom(c, x).width) * 0.5 * 0.75;
    px -= pv.lingerDir * sep * 0.42 * (1 - ease.inCubic(progress(t, pv.leaveAt, 0.6)));
  }
  let py = (h(2) - 0.5) * 0.55;
  let pz = -0.7 + Math.min(age, 4) * 0.28 * (0.4 + cam * 0.6);
  let ry = c.side * deg(9 + 15 * h(3)) * k;
  let rx = deg(-11 + 20 * h(4)) * k;
  let rz = deg((h(5) - 0.5) * 12) * k;
  // slow 3D turn while it is on screen
  ry += -c.side * deg(5 + 6 * h(6)) * age * cam * Math.min(1, k);
  rx += deg((h(7) - 0.5) * 8) * age * cam * Math.min(1, k);
  rz += deg((h(8) - 0.5) * 4) * age * cam;
  // arrive from a little further back
  const pin = ease.outCubic(progress(t, c.start, 0.6));
  pz -= (1 - pin) * 1.6 * k;
  let alpha = 1;
  let blur = 0;
  let exitP = 0;
  if (c.exit === 'linger') {
    const d = ease.outCubic(progress(t, c.exitAt, 0.5));
    const sep = c.next ? (cardGeom(c, x).width + cardGeom(c.next, x).width) * 0.5 * 0.75 : visW * 0.2;
    px += c.lingerDir * sep * (c.lingerFwd ? 0.75 : 0.58) * d;
    py += (c.lingerFwd ? -0.25 : 0.35) * d;
    pz += (c.lingerFwd ? 3.6 : -3.0) * d;
    ry += c.lingerDir * deg(c.lingerFwd ? 24 : 14) * d;
    alpha *= lerp(1, c.lingerFwd ? 0.82 : 0.45, d);
    blur += (c.lingerFwd ? 0.08 : 0.22) * d;
    const e = ease.inCubic(progress(t, c.leaveAt - 0.15, 0.38));
    exitP = e;
    px += c.lingerDir * visW * 0.6 * e;
    pz += 3.5 * e;
    ry += c.lingerDir * deg(40) * e;
    alpha *= 1 - smoothstep(0.55, 1, e);
    blur += e * 0.7;
  } else if (c.exit === 'swing') {
    const e = ease.inQuad(progress(t, c.exitAt - 0.28, 0.38));
    exitP = e;
    const sy = h(9) < 0.5 ? -1 : 1;
    px += c.side * visW * 0.7 * e;
    py += sy * 0.9 * e;
    pz += 5.2 * e;
    ry += c.side * deg(72) * e * Math.max(0.4, k);
    rx += sy * deg(18) * e;
    alpha *= 1 - smoothstep(0.7, 1, e);
    blur += e * 0.9;
  } else {
    const e = ease.inQuad(progress(t, c.exitAt - 0.26, exitDur));
    exitP = e;
    // fly through the camera, or (sometimes) fall away into the distance
    const away = h(10) < 0.3;
    px += c.side * (away ? 0.8 : 1.6) * e;
    pz += (away ? -14 : 8.2) * e;
    rz += c.side * deg(25) * e * k;
    ry += -c.side * deg(30) * e * k;
    alpha *= 1 - smoothstep(0.72, 1, e);
    blur += e * 0.8;
  }
  return { model: m4.trs([px, py, pz], [rx, ry, rz], 1), alpha, blur, exitP };
}

interface LetterState {
  local: Mat4;
  alpha: number;
  blur: number;
  /** 0..1 arrival (1 = settled). */
  p: number;
}

function letterState(cw: CardWord, li: number, n: number, rowEm: number, x: Ctx3, t: number): LetterState | null {
  const w = cw.w;
  const stag = clamp(0.2 / Math.max(1, n), 0.015, 0.045);
  let rank = li;
  if (cw.enter === 'pop') {
    // random order of appearance (stable per word)
    const keys = Array.from({ length: n }, (_, i) => hash01(x.seed, w.global, 40 + i));
    const mine = keys[li];
    rank = keys.filter((v) => v < mine).length;
  } else if (cw.enter === 'swing' && cw.side > 0) rank = n - 1 - li;
  const ls = w.start + rank * stag;
  if (t < ls) return null;
  const k = x.k;
  if (cw.enter === 'pop') {
    const p = ease.outCubic(progress(t, ls, 0.3));
    const rs = hash01(x.seed, w.global, 60 + li) < 0.5 ? -1 : 1;
    const local = m4.chain(m4.translate(0, 0, -3.4 * (1 - p) * k), m4.rotateY(rs * deg(40) * (1 - p) * k), m4.scale(lerp(0.2, 1, p)));
    return { local, alpha: clamp01(progress(t, ls, 0.1)), blur: (1 - p) ** 2 * 0.8, p };
  }
  if (cw.enter === 'swing') {
    const p = ease.outCubic(progress(t, ls, 0.38));
    const q = 1 - p;
    const s = cw.side;
    const local = m4.chain(m4.translate(s * 3.4 * q * k, 0.4 * q * k, 4.2 * q * k), m4.rotateY(-s * deg(85) * q * Math.min(1.3, k)));
    return { local, alpha: clamp01(progress(t, ls, 0.08)), blur: q ** 1.5 * 0.9, p };
  }
  const p = ease.outCubic(progress(t, ls, 0.42));
  const q = 1 - p;
  const pivot = rowEm * 0.36;
  const local = m4.chain(m4.translate(0, -2.4 * q * k, 3.6 * q * k), m4.translate(0, -pivot, 0), m4.rotateX(-deg(86) * q * Math.min(1.2, k)), m4.translate(0, pivot, 0));
  return { local, alpha: clamp01(progress(t, ls, 0.08)), blur: q ** 1.5 * 0.7, p };
}

// =================================================================================================
// Sprites, particles, outlined shapes
// =================================================================================================

const spriteCache = new Map<string, ScratchCanvas | null>();
function sprite(kind: 'dot' | 'soft' | 'heart' | 'snow', color: string): ScratchCanvas | null {
  const key = `${kind}|${color}`;
  if (spriteCache.has(key)) return spriteCache.get(key) ?? null;
  const S = 64;
  const c = newCanvas(S, S);
  const g = c?.getContext('2d') as ScratchCtx | null;
  if (c && g) {
    const m = /^#?([0-9a-f]{6})$/i.exec(color);
    const n = m ? parseInt(m[1], 16) : 0xffffff;
    const rgb = `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
    if (kind === 'dot' || kind === 'soft') {
      const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
      gr.addColorStop(0, `rgba(${rgb},1)`);
      gr.addColorStop(kind === 'dot' ? 0.35 : 0.1, `rgba(${rgb},${kind === 'dot' ? 0.95 : 0.6})`);
      gr.addColorStop(kind === 'dot' ? 0.5 : 0.6, `rgba(${rgb},${kind === 'dot' ? 0.25 : 0.2})`);
      gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr;
      g.fillRect(0, 0, S, S);
    } else if (kind === 'heart') {
      const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
      gr.addColorStop(0, `rgba(${rgb},0.35)`);
      gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr;
      g.fillRect(0, 0, S, S);
      g.fillStyle = `rgba(${rgb},1)`;
      g.translate(S / 2, S / 2 + 2);
      const r = S * 0.26;
      g.beginPath();
      g.moveTo(0, r * 0.9);
      g.bezierCurveTo(-r * 1.5, -r * 0.1, -r * 0.75, -r * 1.25, 0, -r * 0.45);
      g.bezierCurveTo(r * 0.75, -r * 1.25, r * 1.5, -r * 0.1, 0, r * 0.9);
      g.closePath();
      g.fill();
    } else {
      const gr = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
      gr.addColorStop(0, `rgba(${rgb},0.3)`);
      gr.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = gr;
      g.fillRect(0, 0, S, S);
      g.strokeStyle = `rgba(${rgb},1)`;
      g.lineCap = 'round';
      g.lineWidth = 3;
      const r = S * 0.3;
      g.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i * Math.PI) / 3;
        const ex = S / 2 + Math.cos(a) * r;
        const ey = S / 2 + Math.sin(a) * r;
        g.moveTo(S / 2, S / 2);
        g.lineTo(ex, ey);
        for (const fr of [0.55, 0.8]) {
          const bx = S / 2 + Math.cos(a) * r * fr;
          const by = S / 2 + Math.sin(a) * r * fr;
          for (const sg of [-1, 1]) {
            g.moveTo(bx, by);
            g.lineTo(bx + Math.cos(a + sg * 0.8) * r * 0.28, by + Math.sin(a + sg * 0.8) * r * 0.28);
          }
        }
      }
      g.stroke();
    }
  }
  spriteCache.set(key, c);
  return c;
}

interface FieldOpts {
  kind: 'dot' | 'heart' | 'snow';
  count: number;
  color: string;
  size: number;
  vel: Vec3;
  alpha: number;
  salt: number;
}

/** 3D particle field: flies towards the camera and wraps (pure of t). */
function drawField(ctx: CanvasRenderingContext2D, cm: CameraMatrices, t: number, seed: number, o: FieldOpts) {
  const spr = sprite(o.kind, o.color);
  const soft = o.kind === 'dot' ? sprite('soft', o.color) : spr;
  if (!spr || !soft || o.count <= 0 || o.alpha <= 0.004) return;
  const box: Vec3 = [17, 10, 22];
  const center: Vec3 = [0, 0, -4];
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  for (let i = 0; i < o.count; i++) {
    const p: Vec3 = [0, 0, 0];
    for (let a = 0; a < 3; a++) {
      const span = box[a];
      const v = o.vel[a] * lerp(0.6, 1.3, hash01(seed, i, o.salt + 7));
      const raw = hash01(seed, i, o.salt + a) * span + v * t;
      p[a] = center[a] - span / 2 + (((raw % span) + span) % span);
    }
    const pr = project(cm, p);
    if (!pr.visible || pr.depth < 0.6) continue;
    const r = o.size * pr.pxPerUnit * lerp(0.5, 1.4, hash01(seed, i, o.salt + 9) ** 2);
    if (r < 0.4) continue;
    if (pr.x < -r || pr.x > cm.width + r || pr.y < -r || pr.y > cm.height + r) continue;
    const near = smoothstep(0.6, 2.4, pr.depth);
    const far = 1 - smoothstep(14, 26, pr.depth);
    const tw = 0.75 + 0.25 * Math.sin(t * lerp(1.5, 4, hash01(seed, i, o.salt + 11)) + i);
    ctx.globalAlpha = clamp01(o.alpha * near * lerp(0.25, 1, far) * lerp(0.45, 1, hash01(seed, i, o.salt + 10)) * tw);
    const useSoft = pr.depth < 4 || pr.depth > 17;
    const img = (useSoft ? soft : spr) as CanvasImageSource;
    const rr = useSoft && o.kind === 'dot' ? r * 1.6 : r;
    if (o.kind === 'heart' || o.kind === 'snow') {
      const rot = (hash01(seed, i, o.salt + 12) - 0.5) * 0.9 + Math.sin(t * 0.8 + i) * 0.25;
      ctx.translate(pr.x, pr.y);
      ctx.rotate(rot);
      ctx.drawImage(img, -rr * 1.6, -rr * 1.6, rr * 3.2, rr * 3.2);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    } else ctx.drawImage(img, pr.x - rr, pr.y - rr, rr * 2, rr * 2);
  }
  ctx.restore();
}

/** Points of a star / triangle outline in its own plane (unit radius). */
function shapePoints(kind: 'star' | 'tri'): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  if (kind === 'star') {
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 1 : 0.42;
      const a = Math.PI / 2 + (i * Math.PI) / 5;
      pts.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
  } else for (let i = 0; i < 3; i++) pts.push([Math.cos(Math.PI / 2 + (i * 2 * Math.PI) / 3), Math.sin(Math.PI / 2 + (i * 2 * Math.PI) / 3)]);
  return pts;
}

/** Stroke a star / triangle outline placed in 3D by `model` (perspective-correct, neon glow). */
function strokeShape3D(ctx: CanvasRenderingContext2D, cm: CameraMatrices, model: Mat4, kind: 'star' | 'tri', color: string, widthWorld: number, alpha: number, glow: number) {
  if (alpha <= 0.01) return;
  const pts = shapePoints(kind).map(([x, y]) => {
    const p = m4.apply(model, [x, y, 0]);
    return project(cm, [p[0], p[1], p[2]]);
  });
  if (pts.some((p) => !p.visible || p.depth < 0.5)) return;
  const ppu = pts.reduce((a, p) => a + p.pxPerUnit, 0) / pts.length;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  glowStroke(ctx, color, Math.max(1, widthWorld * ppu), glow, clamp01(alpha));
  ctx.restore();
}

// =================================================================================================
// Frame
// =================================================================================================

function textGlow(ctx: CanvasRenderingContext2D, src: ScratchCanvas, W: number, H: number, strength: number) {
  if (strength <= 0) return;
  let cur: CanvasImageSource = src as CanvasImageSource;
  let w = W;
  let h = H;
  const levels: CanvasImageSource[] = [];
  for (let i = 0; i < 4; i++) {
    w = Math.max(1, Math.round(w / 2));
    h = Math.max(1, Math.round(h / 2));
    const sc = scratchCanvas(`typo-v5-glow-${i}`, w, h);
    if (!sc) return;
    if (sc.canvas.width !== w || sc.canvas.height !== h) {
      sc.canvas.width = w;
      sc.canvas.height = h;
    }
    sc.ctx.setTransform(1, 0, 0, 1, 0, 0);
    sc.ctx.globalCompositeOperation = 'copy';
    sc.ctx.imageSmoothingEnabled = true;
    sc.ctx.drawImage(cur, 0, 0, w, h);
    cur = sc.canvas as CanvasImageSource;
    levels.push(cur);
  }
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.imageSmoothingEnabled = true;
  const wts = [0.12, 0.28, 0.42, 0.5];
  levels.forEach((lv, i) => {
    ctx.globalAlpha = clamp01(strength * wts[i]);
    ctx.drawImage(lv, 0, 0, W, H);
  });
  ctx.restore();
}

function zoomBlur(ctx: CanvasRenderingContext2D, W: number, H: number, amount: number) {
  if (amount <= 0.01) return;
  const sc = scratchCanvas('typo-v5-zoom', W, H);
  if (!sc) return;
  if (sc.canvas.width !== W || sc.canvas.height !== H) {
    sc.canvas.width = W;
    sc.canvas.height = H;
  }
  sc.ctx.setTransform(1, 0, 0, 1, 0, 0);
  sc.ctx.globalCompositeOperation = 'copy';
  sc.ctx.drawImage(ctx.canvas as CanvasImageSource, 0, 0, W, H);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (let i = 1; i <= 4; i++) {
    const s = 1 + amount * 0.07 * i;
    ctx.globalAlpha = clamp01(amount * 0.32);
    ctx.drawImage(sc.canvas as CanvasImageSource, (W - W * s) / 2, (H - H * s) / 2, W * s, H * s);
  }
  ctx.restore();
}

function streak(ctx: CanvasRenderingContext2D, W: number, H: number, p: number, dir: number, color: string, alpha: number) {
  if (alpha <= 0.01) return;
  const S = Math.hypot(W, H);
  const cx = W / 2 + dir * lerp(-0.75, 0.75, p) * W;
  const cy = H / 2 + lerp(0.25, -0.15, p) * H;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = 'lighter';
  ctx.translate(cx, cy);
  ctx.rotate(dir * deg(-58));
  const bw = S * 0.17;
  const g = ctx.createLinearGradient(-bw, 0, bw, 0);
  const m = /^#?([0-9a-f]{6})$/i.exec(color);
  const n = m ? parseInt(m[1], 16) : 0xffffff;
  const rgb = `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
  g.addColorStop(0, `rgba(${rgb},0)`);
  g.addColorStop(0.35, `rgba(${rgb},${0.35 * alpha})`);
  g.addColorStop(0.5, `rgba(255,255,255,${0.95 * alpha})`);
  g.addColorStop(0.65, `rgba(${rgb},${0.35 * alpha})`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  ctx.fillStyle = g;
  ctx.fillRect(-bw, -S, bw * 2, S * 2);
  ctx.restore();
}

function hexRgb(c: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(c);
  const n = m ? parseInt(m[1], 16) : 0;
  return `${(n >> 16) & 255},${(n >> 8) & 255},${n & 255}`;
}

/** Paint one frame of typography v5. */
export function drawTypographyV5(f: TypographyFrame<TypographyV5Settings>): void {
  const { ctx, width: W, height: H, timeSec: t, settings: s, seed } = f;
  const colors = f.colors ?? comboColors(TYPOGRAPHY_V5_COMBOS, s.combo);
  const pal = GRADES[s.combo] ?? GRADES.midnight;
  const tl = buildTimeline(f);
  const k = clamp(s.intensity / 100, 0, 2);
  const camAmt = s.camera / 100;
  const g = gradeAt(tl, t);
  const peak = gradePeak(tl, t);
  const accent = colors.accent;

  // ---- background --------------------------------------------------------------------------------
  const inner = mixHex(mixHex(pal.baseIn, pal.gradeIn, g), pal.peak, peak * 0.75);
  const outer = mixHex(mixHex(pal.baseOut, pal.gradeOut, g), mixHex(pal.gradeIn, pal.peak, 0.3), peak * 0.6);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = outer;
  ctx.fillRect(0, 0, W, H);
  {
    // soft vertical ellipse: lit centre column, dark left / right edges (like the reference)
    const R = H * 0.62;
    ctx.save();
    ctx.translate(W * 0.5, H * 0.5);
    ctx.scale(Math.max(1, W / H) * 0.62, 1);
    const bg = ctx.createRadialGradient(0, 0, 0, 0, 0, R * 1.25);
    bg.addColorStop(0, inner);
    bg.addColorStop(0.45, mixHex(inner, outer, 0.45));
    bg.addColorStop(0.8, mixHex(inner, outer, 0.85));
    bg.addColorStop(1, outer);
    ctx.fillStyle = bg;
    ctx.fillRect(-R * 3, -R * 2, R * 6, R * 4);
    ctx.restore();
  }
  // top spotlight
  const spot = ctx.createRadialGradient(W * 0.5, -H * 0.04, 0, W * 0.5, -H * 0.04, H * 0.42);
  const spotC = hexRgb(mixHex('#FFFFFF', accent, g * 0.6));
  spot.addColorStop(0, `rgba(${spotC},${0.42 - 0.1 * g})`);
  spot.addColorStop(0.22, `rgba(${spotC},0.08)`);
  spot.addColorStop(1, `rgba(${spotC},0)`);
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = spot;
  ctx.fillRect(0, 0, W, H * 0.5);
  // faint swirl rings (lens arcs)
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    const r = H * (0.3 + 0.1 * i);
    const a0 = t * (0.35 + 0.1 * i) * (i % 2 ? -1 : 1) + i * 2.1;
    ctx.strokeStyle = `rgba(255,255,255,${0.022 + 0.025 * g + 0.05 * peak})`;
    ctx.lineWidth = H * (0.018 - 0.004 * i);
    ctx.beginPath();
    ctx.arc(W * 0.5, H * 0.5, r, a0, a0 + 1.6);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(W * 0.5, H * 0.5, r, a0 + Math.PI, a0 + Math.PI + 1.1);
    ctx.stroke();
  }
  ctx.restore();
  if (f.backdrop) {
    ctx.save();
    ctx.globalAlpha = 0.35;
    ctx.globalCompositeOperation = 'screen';
    ctx.drawImage(f.backdrop, 0, 0, W, H);
    ctx.restore();
  }

  // ---- camera ------------------------------------------------------------------------------------
  const cam: Camera = {
    pos: [noise1(seed + 1, t * 0.35) * 0.9 * camAmt, noise1(seed + 2, t * 0.3) * 0.5 * camAmt, 10],
    target: [noise1(seed + 3, t * 0.25) * 0.25 * camAmt, 0, 0],
    fov: 40,
    near: 0.1,
    far: 200,
    roll: noise1(seed + 4, t * 0.2) * 0.05 * camAmt,
  };
  const cm = cameraMatrices(cam, W, H);
  const visH = visibleHeightAt(40, 10);
  const aspect = W / Math.max(1, H);
  const visW = visH * aspect;
  const font = FONTS[s.font as TypoV5Font] ?? TYPOGRAPHY_V5_FONT;
  const x3: Ctx3 = { t, k, cam: camAmt, visW, visH, aspect, font, em: 1.6 * (s.size / 100) * Math.min(1, aspect / 1.2 + 0.25), tracking: (s.tracking / 100) * 0.12, seed };

  // ---- particles and small outlines (per line motif, crossfaded) -----------------------------------
  const pAmt = s.particles / 100;
  const lineAt = (() => {
    let li = -1;
    for (let i = 0; i < tl.lineStarts.length; i++) if (tl.lineStarts[i] <= t + 0.25) li = i;
    return li;
  })();
  const partColor = mixHex('#FFFFFF', mixHex(accent, '#FFFFFF', 0.25), g);
  const motifs: Array<[number, number]> = [];
  for (const li of [lineAt - 1, lineAt, lineAt < 0 ? 0 : -9]) {
    if (li < 0 || li >= f.lyrics.length) continue;
    const ls = tl.lineStarts[li];
    const ln = tl.lineStarts[li + 1] ?? 1e9;
    const a = (li === 0 ? 1 : smoothstep(ls - 0.15, ls + 0.2, t)) * (1 - smoothstep(ln - 0.15, ln + 0.2, t));
    if (a > 0.01) motifs.push([li, a]);
  }
  const fieldT = t * (0.4 + 0.6 * k);
  for (const [li, a] of motifs) {
    const motif = motifOf(s, li);
    if (pAmt > 0) {
      if (motif === 'dots' || motif === 'stars')
        drawField(ctx, cm, fieldT, seed + li * 7, { kind: 'dot', count: Math.round((motif === 'dots' ? 240 : 80) * pAmt), color: partColor, size: motif === 'dots' ? 0.2 : 0.14, vel: [0, -0.3, 1.8], alpha: a, salt: 100 });
      if (motif === 'hearts') drawField(ctx, cm, fieldT, seed + li * 7, { kind: 'heart', count: Math.round(260 * pAmt), color: '#FFFFFF', size: 0.13, vel: [0, 0.25, 1.4], alpha: a * 1.4, salt: 200 });
      if (motif === 'triangles' || motif === 'snow') {
        drawField(ctx, cm, fieldT, seed + li * 7, { kind: 'snow', count: Math.round((motif === 'snow' ? 90 : 40) * pAmt), color: mixHex(accent, '#FFFFFF', 0.15), size: 0.11, vel: [0.15, -0.35, 0.9], alpha: a * 0.9, salt: 300 });
        drawField(ctx, cm, fieldT, seed + li * 7, { kind: 'dot', count: Math.round(40 * pAmt), color: mixHex(accent, '#FFFFFF', 0.3), size: 0.16, vel: [0, -0.2, 0.7], alpha: a * 0.5, salt: 400 });
      }
    }
    // distant small outlines
    const shAmt = s.shapes / 100;
    if (shAmt > 0 && (motif === 'stars' || motif === 'triangles')) {
      const kind = motif === 'stars' ? 'star' : 'tri';
      const col = motif === 'stars' ? mixHex('#FFFFFF', accent, g * 0.7) : accent;
      const n = motif === 'stars' ? 3 : 6;
      for (let i = 0; i < n; i++) {
        const h = (m: number) => hash01(seed + li * 13, i, 500 + m);
        const z = lerp(-12, -4, h(1));
        const pos: Vec3 = [(h(2) - 0.5) * 22 + Math.sin(t * 0.3 + i) * 0.3, (h(3) - 0.5) * 12, z];
        const model = m4.trs(pos, [deg(60) * (h(4) - 0.5) + t * 0.4 * (h(5) - 0.5), t * (0.5 + h(6)) * (h(7) < 0.5 ? -1 : 1), t * 0.6 * (h(8) - 0.5)], lerp(0.25, 0.75, h(9)));
        strokeShape3D(ctx, cm, model, kind, col, 0.06, a * shAmt * lerp(0.12, motif === 'stars' ? 0.3 : 0.55, h(10)), 0.6);
      }
    }
  }
  // big soft bokeh discs
  if (pAmt > 0) {
    const bCol = mixHex('#FFFFFF', accent, g);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const S = Math.min(W, H);
    for (let i = 0; i < 9; i++) {
      const h = (m: number) => hash01(seed, i, 600 + m);
      const r = S * lerp(0.02, 0.07, h(1));
      const x = ((h(2) * 1.2 - 0.1 + t * 0.012 * (h(3) - 0.5)) % 1.2) * W;
      const y = (h(4) * 1.1 - 0.05) * H + Math.sin(t * 0.4 + i) * S * 0.02;
      const a = pAmt * lerp(0.05, 0.18, h(5)) * (0.6 + 0.4 * g) * (0.7 + 0.3 * Math.sin(t * 1.3 + i * 2));
      const gr = ctx.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, `rgba(${hexRgb(bCol)},${a})`);
      gr.addColorStop(0.7, `rgba(${hexRgb(bCol)},${a * 0.6})`);
      gr.addColorStop(1, `rgba(${hexRgb(bCol)},0)`);
      ctx.fillStyle = gr;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    ctx.restore();
  }

  // ---- cards: big shapes + text ------------------------------------------------------------------
  const quads: TextQuad[] = [];
  const glowAmt = s.glow / 100;
  const ext = (s.extrude / 100) * 0.34;
  const echoN = Math.round((s.echo / 100) * 3);
  const shapesAmt = s.shapes / 100;
  const sideNear = mixHex(colors.text, mixHex('#000000', pal.gradeOut, g), 0.22);
  const sideFar = mixHex(colors.text, mixHex('#000000', pal.gradeOut, g), 0.6);

  const pushCard = (c: Card, time: number, alphaMul: number, ghost: boolean, now = time) => {
    const st = cardState(c, x3, time);
    if (!st) return;
    const exitingNow = ghost && (cardState(c, x3, now)?.exitP ?? 0) > 0.02;
    const geom = cardGeom(c, x3);
    // big outlined shape behind the card (a side shape pushes the words the other way)
    let shiftX = 0;
    const motif = motifOf(s, c.line);
    if (shapesAmt > 0 && (motif === 'stars' || (motif === 'triangles' && c.li === 0))) {
      const kind = motif === 'stars' ? 'star' : 'tri';
      const hm = (m: number) => hash01(seed, c.i, 700 + m);
      const mode = c.li === 0 && c.line === 0 ? 'corner' : kind === 'tri' ? 'behind' : hm(1) < 0.5 ? 'behind' : 'side';
      const R = mode === 'corner' ? geom.height * 0.55 + 0.3 : mode === 'behind' ? Math.max(geom.height * 1.05, geom.width * 0.42) : Math.max(1.4, geom.height * 1.15);
      const sg = hm(2) < 0.5 ? 1 : -1;
      const off: Vec3 = mode === 'corner' ? [geom.width * 0.3, geom.height * 0.5 + R * 0.75, -0.5] : mode === 'behind' ? [0, -0.1 * R, -0.45] : [-sg * (geom.width / 2 + R * 0.85), 0.1, -0.35];
      if (mode === 'side') shiftX = -off[0] / 2;
      if (!ghost) {
        const pin = ease.outBack(progress(time, c.start, 0.5), 1.4);
        const spin = (1 - ease.outCubic(progress(time, c.start, 0.6))) * deg(-120) + (time - c.start) * 0.3 * (hm(3) < 0.5 ? -1 : 1);
        const model = m4.chain(st.model, m4.translate(off[0] + shiftX, off[1], off[2]), m4.rotateY(Math.sin((time - c.start) * 0.8 + hm(4) * 6) * deg(24)), m4.rotateX(deg((hm(6) - 0.5) * 30)), m4.rotateZ(spin + deg((hm(5) - 0.5) * 30)), m4.scale(Math.max(0.001, pin * R)));
        const col = kind === 'star' ? mixHex('#FFFFFF', accent, g * 0.8) : accent;
        strokeShape3D(ctx, cm, model, kind, col, kind === 'star' ? 0.06 : 0.055, st.alpha * alphaMul * shapesAmt * (1 - st.exitP * 0.5), 0.9);
      }
    }
    for (const row of geom.rows) {
      const cw = row.cw;
      const n = row.letters.length;
      const color = cw.accent ? accent : colors.text;
      row.letters.forEach((L, li) => {
        if (!L.ch.trim()) return;
        const ls = letterState(cw, li, n, row.em, x3, time);
        if (!ls) return;
        if (ghost && !exitingNow) {
          // trails only behind letters still flying in
          const cur = letterState(cw, li, n, row.em, x3, now);
          if (!cur || cur.p > 0.9) return;
        }
        const model = m4.chain(st.model, m4.translate(L.x + shiftX, row.y, 0), ls.local);
        const a = ls.alpha * st.alpha * alphaMul;
        if (a <= 0.004) return;
        quads.push({
          text: L.ch,
          font,
          size: row.em,
          model,
          color: ghost ? mixHex(color, '#000000', 0.15) : color,
          alpha: a,
          blur: clamp01(ls.blur + st.blur + (ghost ? 0.25 : 0)),
          align: 'center',
          extrude: !ghost && ext > 0.004 ? { depth: ext, layers: f.exporting ? 16 : 12, color: cw.accent ? mixHex(accent, '#000000', 0.35) : sideNear, back: cw.accent ? mixHex(accent, '#000000', 0.8) : sideFar } : undefined,
          layer: ghost ? -1 : 0,
        });
      });
    }
  };

  const ghostMoving = (c: Card, time: number) => {
    // a card leaves trails while letters fly in or while it swings / flies away
    const st = cardState(c, x3, time);
    if (!st) return false;
    if (st.exitP > 0.02) return true;
    return c.words.some((cw) => time >= cw.w.start && time < cw.w.start + 0.75);
  };

  for (const c of tl.cards) {
    if (t < c.start - 0.05) break;
    if (!cardState(c, x3, t)) continue;
    pushCard(c, t, 1, false);
    if (echoN > 0 && ghostMoving(c, t)) {
      for (let gi = 1; gi <= echoN; gi++) pushCard(c, t - gi * 0.045, 0.32 * (1 - gi / (echoN + 1)), true, t);
    }
  }

  // render the text scene on its own layer so it can bloom
  const layer = scratchCanvas('typo-v5-text', W, H);
  if (layer && glowAmt > 0) {
    if (layer.canvas.width !== W || layer.canvas.height !== H) {
      layer.canvas.width = W;
      layer.canvas.height = H;
    }
    const lc = layer.ctx as unknown as CanvasRenderingContext2D;
    lc.setTransform(1, 0, 0, 1, 0, 0);
    lc.globalCompositeOperation = 'source-over';
    lc.globalAlpha = 1;
    lc.clearRect(0, 0, W, H);
    renderScene(lc, quads, cm, W, H, { glows: false });
    textGlow(ctx, layer.canvas, W, H, glowAmt * 1.5);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(layer.canvas as CanvasImageSource, 0, 0, W, H);
    ctx.restore();
  } else renderScene(ctx, quads, cm, W, H, { glows: false });

  // ---- cuts: bursts, white flash, streaks, whooshes ------------------------------------------------
  const fl = s.flashes / 100;
  if (fl > 0) {
    for (const e of tl.events) {
      const dt = t - e.t;
      if (dt < -0.25 || dt > 0.5) continue;
      if (e.kind === 'burst') {
        const a = (dt < 0 ? smoothstep(-0.06, 0, dt) : 1 - smoothstep(0, 0.22, dt)) * fl;
        zoomBlur(ctx, W, H, a * 1.2);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = 'lighter';
        const gr = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.hypot(W, H) * 0.55);
        gr.addColorStop(0, `rgba(255,255,255,${0.75 * a})`);
        gr.addColorStop(0.35, `rgba(${hexRgb(accent)},${0.6 * a})`);
        gr.addColorStop(1, `rgba(${hexRgb(accent)},${0.15 * a})`);
        ctx.fillStyle = gr;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      } else if (e.kind === 'white') {
        const a = (dt < 0 ? smoothstep(-0.2, -0.02, dt) : 1 - smoothstep(0.06, 0.32, dt)) * (0.45 + 0.55 * fl);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        const gr = ctx.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, Math.hypot(W, H) * 0.5);
        gr.addColorStop(0, `rgba(255,255,255,${a})`);
        gr.addColorStop(0.5, `rgba(255,255,255,${0.92 * a})`);
        gr.addColorStop(1, `rgba(${hexRgb(mixHex(pal.peak, '#FFFFFF', 0.4))},${0.75 * a})`);
        ctx.fillStyle = gr;
        ctx.fillRect(0, 0, W, H);
        // anamorphic flare line
        const fg = ctx.createLinearGradient(0, H / 2, W, H / 2);
        fg.addColorStop(0, 'rgba(150,200,255,0)');
        fg.addColorStop(0.5, `rgba(200,230,255,${0.5 * a})`);
        fg.addColorStop(1, 'rgba(150,200,255,0)');
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = fg;
        ctx.fillRect(0, H / 2 - H * 0.012, W, H * 0.024);
        ctx.restore();
      } else if (e.kind === 'streak') {
        const p = progress(dt, -0.12, 0.42);
        const a = Math.sin(Math.PI * p) * fl;
        streak(ctx, W, H, p, e.dir, mixHex('#FFFFFF', accent, g), a);
      } else {
        const a = (dt < 0 ? smoothstep(-0.12, 0, dt) : 1 - smoothstep(0, 0.25, dt)) * fl;
        zoomBlur(ctx, W, H, a);
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = `rgba(${hexRgb(mixHex('#FFFFFF', accent, g))},${0.12 * a})`;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
    }
  }

  // ---- grade wash, vignette, fades -----------------------------------------------------------------
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, `rgba(0,0,0,${0.62 - 0.3 * peak})`);
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  const dur = f.durationSec > 0 ? f.durationSec : 1e9;
  const fade = Math.max(1 - smoothstep(0, 0.35, t), smoothstep(dur - 1.0, dur - 0.35, t));
  if (fade > 0.002) {
    ctx.globalAlpha = clamp01(fade);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

export const TYPOGRAPHY_V5: TypographyStyleModule<TypographyV5Settings> = {
  id: 'typography-v5',
  field: 'typographyV5',
  label: 'typography v5',
  defaults: TYPOGRAPHY_V5_DEFAULTS,
  combos: TYPOGRAPHY_V5_COMBOS,
  settings: typographyV5Settings,
  fontLoads: TYPOGRAPHY_V5_FONT_LOADS,
  effects: [
    { id: 'intensity', label: 'Motion', hint: 'How far letters fly, turn and swing past the camera.', parts: [{ path: 'typographyV5.intensity', off: 0, on: 100 }] },
    { id: 'glow', label: 'Bloom', hint: 'Soft glow around the letters.', parts: [{ path: 'typographyV5.glow', off: 0, on: 60 }] },
    { id: 'extrude', label: '3D depth', hint: 'Letters get a solid extruded side.', parts: [{ path: 'typographyV5.extrude', off: 0, on: 45 }] },
    { id: 'camera', label: 'Camera drift', hint: 'The camera floats and the word cards keep turning.', parts: [{ path: 'typographyV5.camera', off: 0, on: 60 }] },
    { id: 'particles', label: 'Particles', hint: 'Bokeh dots, hearts or snowflakes flying in 3D.', parts: [{ path: 'typographyV5.particles', off: 0, on: 70 }] },
    { id: 'shapes', label: 'Neon shapes', hint: 'Outlined glowing stars and triangles behind the words.', parts: [{ path: 'typographyV5.shapes', off: 0, on: 80 }] },
    { id: 'flashes', label: 'Light cuts', hint: 'Light streaks, bursts and white flashes on cuts.', parts: [{ path: 'typographyV5.flashes', off: 0, on: 70 }] },
    { id: 'echo', label: 'Echo trails', hint: 'Fast letters leave a fading trail.', parts: [{ path: 'typographyV5.echo', off: 0, on: 50 }] },
    { id: 'grade', label: 'Colour sections', hint: 'Grey, then a coloured section with a cyan word.', parts: [{ path: 'typographyV5.grade', off: 'mono', on: 'cycle' }] },
  ],
  effectSettings: {
    intensity: [{ kind: 'slider', path: 'typographyV5.intensity', label: 'Amount', min: 0, max: 200, unit: '%' }],
    glow: [{ kind: 'slider', path: 'typographyV5.glow', label: 'Amount', min: 0, max: 100, unit: '%' }],
    extrude: [{ kind: 'slider', path: 'typographyV5.extrude', label: 'Depth', min: 0, max: 100, unit: '%' }],
    camera: [{ kind: 'slider', path: 'typographyV5.camera', label: 'Amount', min: 0, max: 100, unit: '%' }],
    particles: [
      { kind: 'slider', path: 'typographyV5.particles', label: 'Amount', min: 0, max: 100, unit: '%' },
      {
        kind: 'seg',
        path: 'typographyV5.motif',
        label: 'Kind',
        options: [
          ['auto', 'Auto'],
          ['stars', 'Stars'],
          ['dots', 'Dots'],
          ['triangles', 'Triangles'],
          ['hearts', 'Hearts'],
          ['snow', 'Snow'],
        ],
      },
    ],
    shapes: [{ kind: 'slider', path: 'typographyV5.shapes', label: 'Amount', min: 0, max: 100, unit: '%' }],
    flashes: [{ kind: 'slider', path: 'typographyV5.flashes', label: 'Amount', min: 0, max: 100, unit: '%' }],
    echo: [{ kind: 'slider', path: 'typographyV5.echo', label: 'Amount', min: 0, max: 100, unit: '%' }],
    grade: [
      {
        kind: 'seg',
        path: 'typographyV5.grade',
        label: 'Grade',
        options: [
          ['cycle', 'Sections'],
          ['mono', 'Grey'],
          ['graded', 'Colour'],
        ],
      },
    ],
  },
  draw: drawTypographyV5,
};
