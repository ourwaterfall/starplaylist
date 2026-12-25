/**
 * The glowing serif line shared by "typography edit" v2 and v5: a lyric line set in staggered rows,
 * floating in 3D (tilted, slowly orbiting), its letters flying in one by one from the distance, the
 * group shrinking to fit as words arrive, then flying past the camera (or fading in a long gap) when
 * the next line comes. Pure maths + sprite copies; each style adds its own scene around it.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { capOf, fontString, measureAdvance, textSprite } from './textSpriteCache';
import { canvasFontReady } from './fonts';
import {
  coarsePx,
  drawGlyphPlane,
  drawSpritePlane,
  VECTOR_GLYPH_PX,
  easeOutCubic,
  easeInCubic,
  easeInOutCubic,
  glide,
  glyphLayout,
  hash3,
  poseApply,
  smooth,
  typoDisplay,
  typoRows,
  typoWords,
  type Cam,
  type Pose,
  type TypoCase,
  type TypoWord,
} from './typoEditCommon';

export interface SerifLine {
  li: number;
  words: TypoWord[];
  start: number;
  /** End of its last word (before the hold). */
  end: number;
  /** Next line's start (Infinity for the last). */
  next: number;
  /** Rows: word indexes. */
  rows: number[][];
  /** Base placement and orbit (radians / fractions of the frame). */
  x: number;
  y: number;
  rx0: number;
  rx1: number;
  ry0: number;
  ry1: number;
  rz0: number;
  rz1: number;
  /** Fly-out direction on screen (radians). */
  flyAng: number;
}

export interface SerifOpts {
  seed: number;
  maxChars: number;
  tiltX: number;
  tiltY: number;
  roll: number;
  /** Line placement wander, % of the frame. */
  wander: number;
}

export function planSerifLines(lyrics: readonly LyricLine[], o: SerifOpts, display: (w: TypoWord) => string): SerifLine[] {
  const words = typoWords(lyrics);
  const byLine = new Map<number, TypoWord[]>();
  for (const w of words) byLine.set(w.line, [...(byLine.get(w.line) ?? []), w]);
  const D = Math.PI / 180;
  const lines: SerifLine[] = [];
  for (const ws of byLine.values()) {
    const li = lines.length;
    const h = (k: number) => hash3(o.seed, li * 19 + 11, k);
    const texts = ws.map(display);
    const rows = typoRows(texts, o.maxChars);
    const sy = h(1) < 0.5 ? -1 : 1;
    lines.push({
      li,
      words: ws,
      start: ws[0].start,
      end: ws[ws.length - 1].end,
      next: Infinity,
      rows,
      x: (h(2) - 0.5) * (o.wander / 100) * 0.5,
      y: (h(3) - 0.5) * (o.wander / 100) * 0.4,
      rx0: (h(4) - 0.5) * 2 * o.tiltX * D,
      rx1: (h(5) - 0.5) * 2 * o.tiltX * D,
      ry0: sy * o.tiltY * (0.4 + 0.6 * h(6)) * D,
      ry1: -sy * o.tiltY * (0.2 + 0.5 * h(7)) * D,
      rz0: (h(8) - 0.5) * 2 * o.roll * D,
      rz1: (h(9) - 0.5) * 2 * o.roll * D,
      flyAng: h(10) * Math.PI * 2,
    });
  }
  for (let i = 0; i < lines.length - 1; i++) lines[i].next = lines[i + 1].start;
  return lines;
}

export interface SerifLook {
  family: string;
  weight: number;
  /** Cap height of the text at 100 % size, fraction of the frame height. */
  capH: number;
  /** Widest a line may be, fraction of the frame width. */
  fitW: number;
  /** Letter spacing for all-caps words / other words, em. */
  capsTrack: number;
  track: number;
  /** Row stagger (rows shift left / right alternately), em. */
  stagger: number;
  /** Row gap, fraction of the cap height. */
  rowGap: number;
  textCase: TypoCase;
  color: string;
  glow: number;
  glowColor: string;
  /** Letter fly-in. */
  letterOn: boolean;
  letterStagger: number;
  letterSec: number;
  /** How far behind the letters start (x the plane distance). */
  letterDepth: number;
  /** Group arrival from the distance, s (0 = none). */
  arriveSec: number;
  /** Exit: fly past the camera. */
  exitOn: boolean;
  exitSec: number;
  /** A line held longer than this before a gap fades out instead, s. */
  gapFade: number;
  holdMax: number;
  /** Group shrinks to fit while words arrive (glide time, s). */
  fitSec: number;
  /** Orbit: the line turns from its start tilt to its end tilt. */
  orbitOn: boolean;
  /** Ghost copies while flying (0..1). */
  smear: number;
}

export interface SerifWordLook {
  color?: string;
  glowColor?: string;
  /** Not drawn here (the style draws it itself). */
  skip?: boolean;
}

/** Visibility of a line at t: 0 before / after, 1 while shown; plus exit progress. */
export function serifLineState(l: SerifLine, look: Pick<SerifLook, 'exitOn' | 'exitSec' | 'gapFade' | 'holdMax' | 'arriveSec'>, t: number): { on: boolean; arrive: number; exit: number; fade: number; leave: number } {
  const holdEnd = Math.min(l.end + look.holdMax, l.next);
  const gap = l.next - l.end;
  const fades = gap > look.gapFade;
  const leave = fades ? holdEnd : l.next;
  const len = fades ? 0.6 : look.exitSec;
  if (t < l.start - 0.001 || t > leave + len) return { on: false, arrive: 0, exit: 0, fade: 0, leave };
  const arrive = look.arriveSec > 0 ? easeOutCubic((t - l.start) / look.arriveSec) : 1;
  const u = t > leave ? Math.min(1, (t - leave) / len) : 0;
  return { on: true, arrive, exit: fades || !look.exitOn ? 0 : u, fade: fades || !look.exitOn ? u : 0, leave };
}

/** The group pose (camera space) of a line at t. */
export function serifGroupPose(l: SerifLine, look: SerifLook, cam: Cam, W: number, H: number, t: number, fitScale: number): { pose: Pose; alpha: number; state: ReturnType<typeof serifLineState> } {
  const st = serifLineState(l, look, t);
  const span = Math.max(0.4, st.leave - l.start);
  const u = look.orbitOn ? easeInOutCubic((t - l.start) / span) : 0;
  const after = look.orbitOn ? Math.max(0, t - st.leave) / span : 0;
  let z = cam.f * (1 + (1 - st.arrive) * 1.6);
  let x = l.x * W;
  let y = l.y * H;
  let rz = l.rz0 + (l.rz1 - l.rz0) * (u + after);
  const ry = l.ry0 + (l.ry1 - l.ry0) * (u + after);
  const rx = l.rx0 + (l.rx1 - l.rx0) * u;
  let alpha = smooth(st.arrive * 2.2) * (1 - smooth(st.fade));
  if (st.exit > 0) {
    const k = easeInCubic(st.exit);
    z = cam.f * (1 - 0.78 * k);
    x += Math.cos(l.flyAng) * W * 0.35 * k;
    y += Math.sin(l.flyAng) * H * 0.3 * k;
    rz += 0.35 * k * (l.flyAng > Math.PI ? 1 : -1);
    alpha *= 1 - smooth((st.exit - 0.3) / 0.7);
  }
  return { pose: { x, y, z, rx, ry, rz, s: fitScale }, alpha, state: st };
}

interface LaidGlyph {
  ch: string;
  wi: number;
  inWord: number;
  /** Letter centre x / cap-centre y in group px at scale 1. */
  x: number;
  y: number;
}

const layCache = new Map<string, { glyphs: LaidGlyph[]; rowW: number[]; wordRight: number[]; px: number }>();

/** Lays the line's letters out in rows (group px, centred on 0). */
export function serifLayout(l: SerifLine, look: SerifLook, style: Pick<LyricStyleConfig, 'blurProfanity'>, H: number): { glyphs: LaidGlyph[]; rowW: number[]; wordRight: number[]; px: number } {
  const cap = capOf(look.family, look.weight, 0.66);
  const px = (look.capH * H) / cap;
  const ready = canvasFontReady(fontString(look.weight, 64, look.family));
  const key = [l.li, l.start, look.family, look.weight, look.capsTrack, look.track, look.stagger, look.rowGap, look.textCase, Math.round(px * 10), ready, l.words.map((w) => w.text).join(' '), style.blurProfanity !== false].join('|');
  const hit = layCache.get(key);
  if (hit) return hit;
  const measure = (s: string) => measureAdvance(s, look.family, look.weight, 100) / 100;
  const texts = l.words.map((w) => typoDisplay(w.text, style, look.textCase));
  const glyphs: LaidGlyph[] = [];
  const rowW: number[] = [];
  const wordRight: number[] = new Array(texts.length).fill(0);
  const rowH = cap * px * (1 + look.rowGap);
  const nRows = l.rows.length;
  l.rows.forEach((row, r) => {
    const lays = row.map((wi) => {
      const t = texts[wi];
      const caps = t === t.toUpperCase() && /[A-Z]/.test(t) && t.length > 1;
      return glyphLayout(t, look.family + look.weight, measure, caps ? look.capsTrack : look.track, ready);
    });
    const space = 0.3;
    const wEm = lays.reduce((a, b) => a + b.adv, 0) + space * (lays.length - 1);
    rowW.push(wEm * px);
    const shift = nRows > 1 ? (r % 2 === 0 ? -1 : 1) * look.stagger * px : 0;
    let x = (-wEm * px) / 2 + shift;
    const y = (r - (nRows - 1) / 2) * rowH;
    row.forEach((wi, k) => {
      for (const g of lays[k].glyphs) glyphs.push({ ch: g.ch, wi, inWord: g.li, x: x + g.cx * px, y });
      x += lays[k].adv * px;
      wordRight[wi] = Math.abs(x) + Math.abs(y) * 0;
      x += space * px;
    });
  });
  const out = { glyphs, rowW, wordRight, px };
  if (layCache.size > 200) layCache.clear();
  if (ready) layCache.set(key, out);
  return out;
}

/** Fit scale keys: as each word arrives the group shrinks so the rows shown so far fit `fitW`. */
export function serifFitScale(l: SerifLine, lay: ReturnType<typeof serifLayout>, look: SerifLook, W: number, t: number): number {
  const keys: Array<{ t: number; v: number }> = [];
  for (let i = 0; i < l.words.length; i++) {
    // widest extent of any glyph of words <= i
    let ext = 0;
    for (const g of lay.glyphs) if (g.wi <= i) ext = Math.max(ext, Math.abs(g.x) + lay.px * 0.4);
    keys.push({ t: l.words[i].start, v: Math.min(1, (look.fitW * W) / 2 / Math.max(1, ext)) });
  }
  return glide(keys, t, look.fitSec);
}

/** When a letter starts flying in. */
export function serifLetterStart(w: TypoWord, inWord: number, look: Pick<SerifLook, 'letterOn' | 'letterStagger'>): number {
  if (!look.letterOn) return w.start;
  const n = Math.max(1, w.text.length);
  const span = Math.max(0, w.end - w.start) * 0.55;
  const st = Math.max(look.letterStagger * 0.6, Math.min(look.letterStagger * 1.8, span / n));
  return w.start + inWord * st;
}

/**
 * Draws a line's letters (those that have started) on its group pose. `wordLook` recolours or skips
 * words (red word, accent words). Returns the pose used (for scene pieces anchored to the line).
 */
export function drawSerifLine(
  ctx: CanvasRenderingContext2D,
  cam: Cam,
  W: number,
  H: number,
  l: SerifLine,
  look: SerifLook,
  style: Pick<LyricStyleConfig, 'blurProfanity'>,
  t: number,
  wordLook: (wi: number) => SerifWordLook,
  alphaMul = 1,
  extraScale = 1
): { pose: Pose; alpha: number } | null {
  const lay = serifLayout(l, look, style, H);
  const fit = serifFitScale(l, lay, look, W, t);
  const g = serifGroupPose(l, look, cam, W, H, t, fit * extraScale);
  if (!g.state.on || g.alpha <= 0.003) return null;
  const pose = g.pose;
  const alpha = g.alpha * alphaMul;
  for (const gl of lay.glyphs) {
    const w = l.words[gl.wi];
    const wl = wordLook(gl.wi);
    if (wl.skip) continue;
    const ls = serifLetterStart(w, gl.inWord, look);
    const dt = t - ls;
    if (dt < 0) continue;
    const u = look.letterOn ? easeOutCubic(dt / look.letterSec) : 1;
    const la = look.letterOn ? Math.min(1, Math.pow(u, 0.6) * 1.15) : 1;
    // from the distance (behind), a little low and to the right
    const lz = (1 - u) * look.letterDepth * cam.f;
    const p = poseApply(pose, gl.x + (1 - u) * lay.px * 0.4, gl.y + (1 - u) * lay.px * 0.3, lz / Math.max(0.01, pose.s));
    const lp: Pose = { x: p[0], y: p[1], z: p[2], rx: pose.rx, ry: pose.ry, rz: pose.rz, s: pose.s };
    const screen = (lay.px * lp.s * cam.f) / Math.max(8, lp.z);
    if (screen < 1.2) continue;
    const color = wl.color ?? look.color;
    const gc = wl.glowColor ?? look.glowColor;
    // a letter flying in from the distance uses the sprite of its resting size (drawn downscaled):
    // one sprite per letter instead of one per size step on the way in
    const rest = (lay.px * pose.s * cam.f) / Math.max(8, poseApply(pose, gl.x, gl.y, 0)[2]);
    // without a glow, a letter at a readable size is filled as a path (a filtered sprite copy costs
    // several times more on a software canvas)
    const vec = look.glow <= 0 && screen >= VECTOR_GLYPH_PX * 0.5;
    const sp = textSprite({ text: gl.ch, family: look.family, weight: look.weight, px: vec ? coarsePx(Math.min(VECTOR_GLYPH_PX, Math.max(screen, rest))) : coarsePx(Math.max(screen, rest)), color, tight: true, glow: look.glow > 0 ? { em: 0.12 * look.glow, color: gc, strength: 2 } : undefined });
    if (!sp) continue;
    if (vec) drawGlyphPlane(ctx, sp, gl.ch, fontString(look.weight, sp.px, look.family), color, lay.px, lp, cam, alpha * la);
    else drawSpritePlane(ctx, sp, lay.px, lp, cam, alpha * la, 1);
  }
  return { pose, alpha };
}

/** Word px of a line (for scene pieces sized to the text). */
export function serifPx(look: SerifLook, H: number): number {
  return (look.capH * H) / capOf(look.family, look.weight, 0.66);
}

const groupCache = new WeakMap<readonly LyricLine[], { key: string; out: LyricLine[] }>();
/**
 * Splits each lyric line into small groups shown one after another: a short word (<= `shortLetters`
 * letters) joins the word after it, at most `maxWords` a group ("INSIDE" / "THIS PLACE" / "IS WARM").
 * maxWords 0 keeps whole lines. Display only (cached per lyric array).
 */
export function groupLyricLines(lyrics: readonly LyricLine[], maxWords: number, shortLetters = 4): LyricLine[] {
  if (maxWords <= 0) return lyrics as LyricLine[];
  const key = `${maxWords}|${shortLetters}`;
  const hit = groupCache.get(lyrics);
  if (hit && hit.key === key) return hit.out;
  const out: LyricLine[] = [];
  const words = typoWords(lyrics);
  let cur: TypoWord[] = [];
  const flush = () => {
    if (!cur.length) return;
    const ws = cur.map((w) => ({ text: w.text, start: w.start, end: w.end }));
    const last = cur[cur.length - 1];
    const lastInLine = last.wi === last.nw - 1;
    out.push({ id: `g${out.length}`, text: ws.map((w) => w.text).join(' '), start: ws[0].start, end: lastInLine ? Math.max(last.end, last.lineEnd) : last.end, words: ws } as unknown as LyricLine);
    cur = [];
  };
  for (const w of words) {
    const prev = cur[cur.length - 1];
    const prevShort = prev && prev.text.replace(/[^\p{L}\p{N}]/gu, '').length <= shortLetters;
    if (cur.length && (!prevShort || prev.line !== w.line || cur.length >= maxWords)) flush();
    cur.push(w);
  }
  flush();
  // a group ends where the next one starts (within a line), so it never overlaps the next group
  for (let i = 0; i + 1 < out.length; i++) if (out[i].end > out[i + 1].start) out[i].end = out[i + 1].start;
  groupCache.set(lyrics, { key, out });
  return out;
}
