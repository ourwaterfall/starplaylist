/**
 * kenn v1 renderer: two-colour navy / ice-blue frames flipping on every word, heavy grotesk lines
 * typing on, giant ultra-condensed words (build, echo, outline, split), smear and circle exits, a
 * rain / drip / scratch overlay that swaps the two colours under it, and the "@Ken lyrics" mark.
 * All timing comes from kennStyle.ts (pure, tested), so the preview and the export draw the same frames.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { sharedFont } from './fontCatalogue';
import { applyTextCase } from './lyrics';
import { finisherDrawText, finisherSymbol, finisherText, typingFinisherFor, typingSchedule, wordFinisherSettings, type TypingFinisher } from './wordFinisher';
import { syllableTimingKey } from './syllableTiming';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { KENN_GIANT_STACK, KENN_SCRIPT_STACK, KENN_TEXT_STACK } from './fonts';
import { drawGrain, scratchCanvas, setLetterSpacing, type ScratchCtx } from './scratchCanvas';
import {
  KENN_CIRCLE_R0,
  KENN_GIANT_CAP,
  KENN_GIANT_CY,
  KENN_GIANT_MAX_W,
  KENN_GIANT_SQUEEZE,
  KENN_KARA_CAP,
  KENN_KARA_PITCH,
  KENN_SCATTER_L,
  KENN_SCATTER_R,
  KENN_SPLIT_GAP,
  KENN_SPLIT_FILL,
  KENN_SPLIT_XH,
  KENN_SPLIT_XH_MAX,
  KENN_STACK_PITCH,
  KENN_STACK_XH,
  KENN_TEXT_CY,
  KENN_THIN_XH,
  KENN_TRACK_EM,
  KENN_WM_BASELINE,
  KENN_WM_CAP,
  KENN_XH,
  buildKennPlan,
  buildLetters,
  circleProgress,
  currentWord,
  echoGhosts,
  giantText,
  kennBgLight,
  kennSceneIndexAt,
  kennSettings,
  kennUnit,
  kennWatermarkOn,
  outlineChunk,
  squeezeOn,
  hash01,
  KENN_SCRIPT,
  lowerFirstWord,
  KENN_SQUEEZE_CAP,
  KENN_SQUEEZE_SX,
  splitOpen,
  visibleWords,
  type KennPlan,
  type KennScene,
  type KennSettings,
  type KennWord,
} from './kennStyle';
import { withResolvedWatermark } from './watermarkCreator';
import { extendTikTokBox, noteTikTokAnchor } from './tiktokWatermark';

export interface KennFrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric time (timing offset applied). */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  exporting?: boolean;
}

/** League Gothic's cap height per em. */
const LG_CAP = 0.735;

// ---- line face: Coolvetica Rg (the reference font) when the device has it or the user uploaded it,
// else Onest. Metrics are measured from the real glyphs so the measured x-height holds for either. ----

export interface LineFace {
  stack: string;
  /** Weights for typed lines, outline caps / watermark, thin lines. */
  heavy: number;
  bold: number;
  thin: number;
  thinStack: string;
  /** x-height and cap height per em, tracking in em. */
  xh: number;
  cap: number;
  trackEm: number;
  coolvetica: boolean;
}

const ONEST_FACE: LineFace = { stack: KENN_TEXT_STACK, heavy: 800, bold: 700, thin: 400, thinStack: KENN_TEXT_STACK, xh: 0.527, cap: 0.708, trackEm: KENN_TRACK_EM, coolvetica: false };
let faceCache: { face: LineFace; custom: string; checkedAt: number } | null = null;

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/** Is `family` really drawn (not a fallback)? Compared against two generic fallbacks. */
function familyDrawn(c: ScratchCtx, family: string): boolean {
  const probe = 'Hamburgefonstiv 0123';
  for (const generic of ['monospace', 'serif']) {
    c.font = `400 40px ${generic}`;
    const a = c.measureText(probe).width;
    c.font = `400 40px ${family}, ${generic}`;
    if (Math.abs(c.measureText(probe).width - a) > 0.5) return true;
  }
  return false;
}

function glyphMetrics(c: ScratchCtx, font: string): { xh: number; cap: number } | null {
  c.font = font;
  const mx = c.measureText('x') as TextMetrics;
  const mh = c.measureText('H') as TextMetrics;
  const px = parseFloat(font.replace(/^\d+\s+/, ''));
  if (!Number.isFinite(mx.actualBoundingBoxAscent) || !(mx.actualBoundingBoxAscent > 0) || !(px > 0)) return null;
  return { xh: mx.actualBoundingBoxAscent / px, cap: mh.actualBoundingBoxAscent / px };
}

/** The face kenn's lines use now (re-checked every 2 s until Coolvetica shows up, e.g. after an upload). */
export function kennLineFace(c: ScratchCtx, custom: string): LineFace {
  const t = nowMs();
  if (faceCache && faceCache.custom === custom && (faceCache.face.coolvetica || t - faceCache.checkedAt < 2000)) return faceCache.face;
  let face = ONEST_FACE;
  c.save();
  // 2026-12-31 a face of the one shared list (fontCatalogue.ts) picked in StyleFontPicker resolves to its CSS family
  const shared = sharedFont(custom);
  const famName = shared ? shared.family : custom;
  const fam = famName ? `"${famName.replace(/"/g, '')}"` : '"Coolvetica Rg"';
  const candidates = famName ? [fam] : ['"Coolvetica Rg"', '"Coolvetica"'];
  const hit = candidates.find((f) => familyDrawn(c, f));
  if (hit) {
    const m = glyphMetrics(c, `400 100px ${hit}`);
    face = {
      stack: `${hit}, ${KENN_TEXT_STACK}`,
      heavy: 400,
      bold: 400,
      thin: 400,
      thinStack: KENN_TEXT_STACK,
      xh: m && m.xh > 0.3 && m.xh < 0.8 ? m.xh : 0.53,
      cap: m && m.cap > 0.5 && m.cap < 0.95 ? m.cap : 0.72,
      // Coolvetica is spaced tight already
      trackEm: -0.015,
      coolvetica: true,
    };
  }
  c.restore();
  faceCache = { face, custom, checkedAt: t };
  return face;
}

// ---- plan cache ------------------------------------------------------------------------------------

const planCache = new WeakMap<LyricLine[], { key: string; plan: KennPlan }>();

function planKey(lines: LyricLine[], s: KennSettings): string {
  let sig = `${lines.length}`;
  for (const l of lines) sig += `|${l?.start}:${l?.end}:${l?.text}:${l?.words?.length ?? 0}`;
  return [
    sig,
    s.seed,
    s.flip,
    s.startLight,
    s.giantMode,
    s.giantChance,
    s.giantWords,
    s.echo,
    s.build,
    s.outline,
    s.split,
    s.splitChance,
    s.scatterChance,
    s.stackChance,
    s.karaokeChance,
    s.thinChance,
    s.circle,
    s.circleChance,
    s.squeeze,
    s.squeezeChance,
    s.script,
    s.scriptChance,
    s.scriptWords,
  ].join('/');
}

let lastPlan: { key: string; plan: KennPlan } | null = null;

/**
 * The scene plan, cached. The renderer gets a fresh display-lines array every frame, so besides the
 * per-array cache the last plan is kept by content key: the plan is built once per change, not per frame.
 */
export function kennPlan(lines: LyricLine[], s: KennSettings, style?: Pick<LyricStyleConfig, 'finisher'> | null): KennPlan {
  // word finisher ("typing"): each step flips too, timed exactly as the renderer draws the step
  // (finisherDrawText -> typingFinisherFor: the word's own text, start and end)
  const fin = wordFinisherSettings(style);
  const sym = fin.mode === 'typing' ? finisherText(fin) : '';
  const steps = sym ? (text: string, start: number, end: number) => typingSchedule(text, start, Number.isFinite(end) ? end : Number.NaN, sym, fin.keepMark)?.times.slice(1) ?? [] : undefined;
  const key = planKey(lines, s) + '/' + (sym ? `${sym}|${fin.keepMark}|${syllableTimingKey()}` : '');
  const hit = planCache.get(lines);
  if (hit && hit.key === key) return hit.plan;
  const plan = lastPlan && lastPlan.key === key ? lastPlan.plan : buildKennPlan(lines, s, steps);
  lastPlan = { key, plan };
  planCache.set(lines, { key, plan });
  return plan;
}

// ---- colour helpers --------------------------------------------------------------------------------

function rgb(hexStr: string): [number, number, number] {
  return [1, 3, 5].map((k) => parseInt(hexStr.slice(k, k + 2), 16)) as [number, number, number];
}
function mix(a: string, b: string, k: number): string {
  const x = rgb(a);
  const y = rgb(b);
  const m = x.map((v, i) => Math.round(v + (y[i] - v) * k));
  return `rgb(${m[0]},${m[1]},${m[2]})`;
}

// ---- tracked text ------------------------------------------------------------------------------------

interface Ink {
  c: ScratchCtx;
  font: string;
  track: number;
}

function setFont(c: ScratchCtx, family: string, weight: number, px: number, track: number): Ink {
  const font = `${weight} ${Math.max(1, px).toFixed(2)}px ${family}`;
  c.font = font;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  const ok = setLetterSpacing(c, track);
  return { c, font, track: ok ? track : Number.NaN };
}

/** Width of text with the ink's tracking (tracking emulated by a horizontal scale where unsupported). */
function textWidth(ink: Ink, text: string, trackPx: number): number {
  const w = ink.c.measureText(text).width;
  if (Number.isNaN(ink.track)) {
    const n = Array.from(text).length;
    return Math.max(1, w + trackPx * Math.max(0, n - 1));
  }
  return Math.max(1, w - trackPx);
}

/** The scene being drawn, until its first lyric text reports the TikTok watermark anchor. */
let pendingAnchor: { screen: number; start: number; end: number } | null = null;

/** Reports the first lyric text of the scene (left edge, baseline, cap from the font size). */
function reportAnchor(c: ScratchCtx, x: number, y: number, px: number, capEm = 0.72): void {
  if (!pendingAnchor) return;
  noteTikTokAnchor(c, { x, y, cap: px * capEm, ...pendingAnchor });
  pendingAnchor = null;
}

/** While a scene's lyrics are drawn: every piece of text grows the TikTok watermark's keep-clear box. */
let boxingScene = false;

function drawText(ink: Ink, text: string, x: number, y: number, trackPx: number, mode: 'fill' | 'stroke' = 'fill'): void {
  const c = ink.c;
  const m = /([\d.]+)px/.exec(ink.font);
  if (pendingAnchor && m) reportAnchor(c, x, y, Number(m[1]));
  if (boxingScene && m) {
    const px = Number(m[1]);
    extendTikTokBox(c, { x0: x, y0: y - px * 0.78, x1: x + textWidth(ink, text, trackPx), y1: y + px * 0.22 });
  }
  if (Number.isNaN(ink.track)) {
    const w0 = Math.max(1, c.measureText(text).width);
    const k = textWidth(ink, text, trackPx) / w0;
    c.save();
    c.translate(x, y);
    c.scale(k, 1);
    if (mode === 'fill') c.fillText(text, 0, 0);
    else c.strokeText(text, 0, 0);
    c.restore();
    return;
  }
  if (mode === 'fill') c.fillText(text, x, y);
  else c.strokeText(text, x, y);
}

// ---- text prep ---------------------------------------------------------------------------------------

function smallWord(text: string, style: LyricStyleConfig): string {
  const cased = applyTextCase(text, style.textCase ?? 'none');
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

/** A small scene's words as shown: cased, masked, and (v3) the first one in lower case. */
function sceneWords(sc: Scene, scene: KennScene): string[] {
  return wordsShown(sc, scene.words);
}

function wordsShown(sc: Scene, words: KennWord[]): string[] {
  const lower = sc.s.lowerFirst && (sc.style.textCase ?? 'none') === 'none';
  return words.map((w, i) => smallWord(i === 0 && lower ? lowerFirstWord(w.text) : w.text, sc.style));
}

/**
 * Word finisher ("typing") for small text: what each word draws at this frame ("per-" while
 * "perfection" is being sung), null = the word as laid out. Lines are always measured and placed
 * with the finished words; only the drawn text changes, from the word's left edge.
 */
function finisherShown(sc: Scene, words: KennWord[], upper = false): Array<string | null> {
  if (!sc.fin) return words.map(() => null);
  const lower = !upper && sc.s.lowerFirst && (sc.style.textCase ?? 'none') === 'none';
  return words.map((w, i) => {
    const prep = (r: string) => {
      const x = smallWord(i === 0 && lower ? lowerFirstWord(r) : r, sc.style);
      return upper ? x.toUpperCase() : x;
    };
    return finisherDrawText(sc.fin, w.text, w.start, w.end, sc.t, prep, sc.finSym);
  });
}

/**
 * A row of words drawn from x: one string while every word reads as laid out; else the settled
 * words before the first finishing one as one string, then each word from its own slot in the
 * finished row (so a word "per-" never pulls the words after it).
 */
function drawRow(ink: Ink, full: string[], shown: Array<string | null>, x: number, y: number, trackPx: number, mode: 'fill' | 'stroke' = 'fill'): void {
  const i0 = shown.findIndex((v, i) => v != null && v !== full[i]);
  if (i0 < 0) {
    drawText(ink, full.join(' '), x, y, trackPx, mode);
    return;
  }
  if (i0 > 0) drawText(ink, full.slice(0, i0).join(' '), x, y, trackPx, mode);
  for (let j = i0; j < full.length; j++) {
    const at = j > 0 ? x + textWidth(ink, full.slice(0, j).join(' ') + ' ', trackPx) + trackPx : x;
    const txt = shown[j] ?? full[j];
    if (txt) drawText(ink, txt, at, y, trackPx, mode);
  }
}

// ---- scene drawing -------------------------------------------------------------------------------------

interface Scene {
  c: ScratchCtx;
  W: number;
  H: number;
  u: number;
  s: KennSettings;
  style: LyricStyleConfig;
  fg: string;
  bg: string;
  t: number;
  face: LineFace;
  /** Word finisher ("typing"), null when off. */
  fin: TypingFinisher | null;
  finSym: string;
}

/** One centred line of words at a given x-height (shrunk to fit `maxW`). Returns font px used. */
function lineFont(sc: Scene, words: string[], xh: number, weight: number, maxW: number, thin = false): { ink: Ink; px: number; track: number } {
  const f = sc.face;
  const stack = thin ? f.thinStack : f.stack;
  const xhEm = thin ? ONEST_FACE.xh : f.xh;
  const tEm = thin ? ONEST_FACE.trackEm : f.trackEm;
  let px = xh / xhEm;
  let track = tEm * px;
  let ink = setFont(sc.c, stack, weight, px, track);
  const full = textWidth(ink, words.join(' '), track);
  if (full > maxW) {
    px *= maxW / full;
    track = tEm * px;
    ink = setFont(sc.c, stack, weight, px, track);
  }
  return { ink, px, track };
}

function drawBuild(sc: Scene, scene: KennScene, thin: boolean, xhFrac: number): void {
  const all = sceneWords(sc, scene);
  const n = Math.max(1, visibleWords(scene, sc.t));
  const xh = xhFrac * sc.u * (sc.s.textSize / 100);
  const { ink, px, track } = lineFont(sc, all, xh, thin ? sc.face.thin : sc.face.heavy, sc.W * 0.97, thin);
  const text = all.slice(0, n).join(' ');
  const w = textWidth(ink, text, track);
  const base = sc.H * KENN_TEXT_CY + (px * (thin ? ONEST_FACE.xh : sc.face.xh)) / 2;
  sc.c.fillStyle = sc.fg;
  drawRow(ink, all.slice(0, n), finisherShown(sc, scene.words.slice(0, n)), sc.W / 2 - w / 2, base, track);
}

function drawScatter(sc: Scene, scene: KennScene): void {
  const all = sceneWords(sc, scene);
  const i = Math.max(0, currentWord(scene, sc.t));
  const xh = KENN_XH * sc.u * (sc.s.textSize / 100);
  const L = sc.W * KENN_SCATTER_L;
  const R = sc.W * KENN_SCATTER_R;
  const { ink, px, track } = lineFont(sc, all, xh, sc.face.heavy, R - L);
  const widths = all.map((t) => textWidth(ink, t, track));
  const space = textWidth(ink, 'a a', track) - 2 * textWidth(ink, 'a', track);
  const natural = widths.reduce((a, b) => a + b, 0) + space * (all.length - 1);
  const gap = all.length > 1 ? Math.max(space, (R - L - widths.reduce((a, b) => a + b, 0)) / (all.length - 1)) : 0;
  const total = widths.reduce((a, b) => a + b, 0) + gap * (all.length - 1);
  let x = all.length > 1 ? (sc.W - Math.max(natural, total)) / 2 + (L + R - sc.W) / 2 : sc.W / 2 - widths[0] / 2;
  const base = sc.H * KENN_TEXT_CY + (px * sc.face.xh) / 2;
  // the scattered words' left edge (the first word's slot), not the word on screen now
  reportAnchor(sc.c, x, base, px);
  for (let k = 0; k < i; k++) x += widths[k] + gap;
  sc.c.fillStyle = sc.fg;
  drawText(ink, finisherShown(sc, scene.words)[i] ?? all[i], x, base, track);
}

/** v3 solo: one word at a time, centred, at a steady size for the whole line. */
function drawSolo(sc: Scene, scene: KennScene): void {
  const all = sceneWords(sc, scene);
  const i = Math.max(0, currentWord(scene, sc.t));
  const xh = KENN_XH * 1.12 * sc.u * (sc.s.textSize / 100);
  // one size for every word of the line (sized so the longest word fits), so words do not jump in size
  const longest = all.reduce((a, b) => (b.length > a.length ? b : a), '');
  const { ink, px, track } = lineFont(sc, [longest], xh, sc.face.heavy, sc.W * 0.9);
  const word = all[i] ?? '';
  const w = textWidth(ink, word, track);
  const base = sc.H * KENN_TEXT_CY + (px * sc.face.xh) / 2;
  sc.c.fillStyle = sc.fg;
  // centred by the finished word; a finisher step is drawn from its left edge
  drawText(ink, finisherShown(sc, scene.words)[i] ?? word, sc.W / 2 - w / 2, base, track);
}

let ghostKey = '';
let ghostCanvas: unknown = null;

/** v3 ghost: the line's key word in the giant face, huge and faint, behind the small text. */
function drawGhost(sc: Scene, scene: KennScene): void {
  if (scene.ghost < 0 || !sc.s.ghost || sc.s.ghostAlpha <= 0) return;
  const text = giantText(smallWord(scene.words[scene.ghost]?.text ?? '', sc.style), sc.s.giantFollowsCase);
  if (!text) return;
  const key = [text, sc.W, sc.H, sc.fg, sc.s.giantSize].join('|');
  const cache = scratchCanvas('kenn-ghost', sc.W, sc.H);
  const paint = (c: ScratchCtx) => {
    const cap = Math.min(KENN_GIANT_CAP * sc.H, 0.62 * sc.W) * (sc.s.giantSize / 100) * 1.08;
    const px = cap / LG_CAP;
    const ink = setFont(c, KENN_GIANT_STACK, 400, px, 0);
    const natural = textWidth(ink, text, 0);
    const sx = Math.min(KENN_GIANT_SQUEEZE, (sc.W * 1.02) / Math.max(1, natural));
    c.save();
    c.fillStyle = sc.fg;
    c.translate(sc.W / 2 - (natural * sx) / 2, sc.H * KENN_GIANT_CY + cap / 2);
    c.scale(sx, 1);
    c.fillText(text, 0, 0);
    c.restore();
  };
  const a = sc.s.ghostAlpha / 100;
  const c = sc.c;
  c.save();
  c.globalAlpha = a;
  if (cache) {
    if (ghostKey !== key || ghostCanvas !== cache.canvas) {
      const g = cache.ctx;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.clearRect(0, 0, sc.W, sc.H);
      paint(g);
      ghostKey = key;
      ghostCanvas = cache.canvas;
    }
    c.drawImage(cache.canvas as CanvasImageSource, 0, 0);
  } else paint(c);
  c.restore();
}

function drawStack(sc: Scene, scene: KennScene): void {
  const all = sceneWords(sc, scene);
  const n = Math.max(1, visibleWords(scene, sc.t));
  const xh = KENN_STACK_XH * sc.u * (sc.s.textSize / 100);
  const pitch = KENN_STACK_PITCH * sc.u * (sc.s.textSize / 100);
  // rows of the full scene (for a steady font size), then only the visible words
  const rows: string[][] = [];
  let k = 0;
  for (const r of scene.rows) {
    rows.push(all.slice(k, k + r));
    k += r;
  }
  const widest = rows.reduce((a, r) => (r.join(' ').length > a.join(' ').length ? r : a), rows[0] ?? []);
  const { ink, px, track } = lineFont(sc, widest, xh, sc.face.heavy, sc.W * 0.94);
  const shown: string[][] = [];
  const fins: Array<Array<string | null>> = [];
  const finAll = finisherShown(sc, scene.words);
  let left = n;
  let first = 0;
  for (const r of rows) {
    if (left <= 0) break;
    shown.push(r.slice(0, left));
    fins.push(finAll.slice(first, first + Math.min(left, r.length)));
    first += r.length;
    left -= r.length;
  }
  const cy = sc.H * KENN_TEXT_CY;
  sc.c.fillStyle = sc.fg;
  shown.forEach((r, i) => {
    const text = r.join(' ');
    const w = textWidth(ink, text, track);
    const midY = cy + (i - (shown.length - 1) / 2) * (pitch * (px / (xh / sc.face.xh)));
    drawRow(ink, r, fins[i], sc.W / 2 - w / 2, midY + (px * sc.face.xh) / 2, track);
  });
}

function drawKaraoke(sc: Scene, scene: KennScene): void {
  const caps = !sc.s.giantFollowsCase;
  const all = scene.words.map((w) => (caps ? smallWord(w.text, sc.style).toUpperCase() : smallWord(w.text, sc.style)));
  const fin = finisherShown(sc, scene.words, caps);
  const cur = currentWord(scene, sc.t);
  const cap = KENN_KARA_CAP * sc.u * (sc.s.textSize / 100);
  let px = cap / sc.face.cap;
  const pitch0 = KENN_KARA_PITCH * sc.u * (sc.s.textSize / 100);
  let track = (sc.face.coolvetica ? 0 : -0.02) * px;
  let ink = setFont(sc.c, sc.face.stack, sc.face.bold, px, track);
  const rows: number[][] = [];
  let k = 0;
  for (const r of scene.rows) {
    rows.push(Array.from({ length: r }, (_, j) => k + j));
    k += r;
  }
  const rowW = (r: number[]) => textWidth(ink, r.map((i) => all[i]).join(' '), track);
  const widest = Math.max(...rows.map(rowW));
  if (widest > sc.W * 0.94) {
    px *= (sc.W * 0.94) / widest;
    track = (sc.face.coolvetica ? 0 : -0.02) * px;
    ink = setFont(sc.c, sc.face.stack, sc.face.bold, px, track);
  }
  const pitch = pitch0 * (px / (cap / sc.face.cap));
  const space = textWidth(ink, 'A A', track) - 2 * textWidth(ink, 'A', track);
  const cy = sc.H * 0.505;
  const c = sc.c;
  c.lineJoin = 'round';
  c.lineWidth = Math.max(1, 2.4 * (sc.u / 720) * (px / (cap / sc.face.cap)));
  c.strokeStyle = sc.fg;
  c.fillStyle = sc.fg;
  rows.forEach((r, ri) => {
    const w = rowW(r);
    let x = sc.W / 2 - w / 2;
    const base = cy + (ri - (rows.length - 1) / 2) * pitch + (px * sc.face.cap) / 2;
    for (const i of r) {
      const ww = textWidth(ink, all[i], track);
      const txt = fin[i] ?? all[i];
      if (i === cur) {
        drawText(ink, txt, x, base, track, 'fill');
        drawText(ink, txt, x, base, track, 'stroke');
      } else drawText(ink, txt, x, base, track, 'stroke');
      x += ww + space;
    }
  });
}

interface GiantGeom {
  ink: Ink;
  text: string;
  sx: number;
  cx: number;
  cy: number;
  base: number;
  left: number;
  width: number;
  px: number;
}

function giantGeom(sc: Scene, scene: KennScene): GiantGeom {
  const text = giantText(scene.words.map((w) => smallWord(w.text, sc.style)).join(' '), sc.s.giantFollowsCase) || giantText(scene.words.map((w) => w.text).join(' '), sc.s.giantFollowsCase);
  const cap = Math.min(KENN_GIANT_CAP * sc.H, 0.62 * sc.W) * (sc.s.giantSize / 100);
  const px = cap / LG_CAP;
  const ink = setFont(sc.c, KENN_GIANT_STACK, 400, px, 0);
  const natural = textWidth(ink, text, 0);
  let sx = KENN_GIANT_SQUEEZE;
  if (natural * sx > sc.W * KENN_GIANT_MAX_W) sx = (sc.W * KENN_GIANT_MAX_W) / natural;
  const cx = sc.W / 2;
  const cy = sc.H * KENN_GIANT_CY;
  const width = natural * sx;
  reportAnchor(sc.c, cx - width / 2, cy + cap / 2, px, LG_CAP);
  return { ink, text, sx, cx, cy, base: cy + cap / 2, left: cx - width / 2, width, px };
}

/** Draws giant text (or a part of it) at its slot in the full word. */
function giantPart(sc: Scene, g: GiantGeom, from: number, to: number, mode: 'fill' | 'stroke', scale = 1, dx = 0): void {
  const chars = Array.from(g.text);
  const head = chars.slice(0, from).join('');
  const part = chars.slice(from, to).join('');
  if (!part) return;
  const c = sc.c;
  c.save();
  c.translate(g.cx + dx, g.cy);
  c.scale(scale, scale);
  c.translate(-g.cx, -g.cy);
  c.translate(g.left, g.base);
  c.scale(g.sx, 1);
  const x0 = head ? g.ink.c.measureText(head).width : 0;
  if (boxingScene) extendTikTokBox(c, { x0, y0: -g.px * LG_CAP * 1.04, x1: x0 + g.ink.c.measureText(part).width, y1: g.px * 0.12 });
  if (mode === 'fill') c.fillText(part, x0, 0);
  else c.strokeText(part, x0, 0);
  c.restore();
}

let giantCacheKey = '';
let giantCacheCanvas: unknown = null;

function drawGiantMain(sc: Scene, scene: KennScene, g: GiantGeom, n: number, build: number, chunk: [number, number] | null): void {
  const c = sc.c;
  c.fillStyle = sc.fg;
  c.strokeStyle = sc.fg;
  if (build >= 0) {
    giantPart(sc, g, 0, build, 'fill');
  } else if (scene.fx === 'outline') {
    // karaoke fill by syllable: all outlined, then one chunk solid at a time (IMMA|TURITY)
    c.lineWidth = Math.max(1, (2.6 * sc.u) / 720 / g.sx);
    c.lineJoin = 'round';
    if (!chunk) giantPart(sc, g, 0, n, 'stroke');
    else {
      if (chunk[0] > 0) giantPart(sc, g, 0, chunk[0], 'stroke');
      giantPart(sc, g, chunk[0], chunk[1], 'fill');
      if (chunk[1] < n) giantPart(sc, g, chunk[1], n, 'stroke');
    }
  } else {
    giantPart(sc, g, 0, n, 'fill');
  }
}

function drawGiant(sc: Scene, scene: KennScene): void {
  const g = giantGeom(sc, scene);
  const c = sc.c;
  const n = Array.from(g.text).length;
  const w0 = scene.words[0];
  const dt = sc.t - scene.start;
  const open = splitOpen(scene, sc.t);
  const gap = KENN_SPLIT_GAP * sc.H * open * (sc.s.giantSize / 100);
  c.save();
  if (gap > 0.5) {
    // the giant word is cut through the middle; the companion line sits in the gap
    c.beginPath();
    c.rect(0, 0, sc.W, g.cy - gap / 2);
    c.rect(0, g.cy + gap / 2, sc.W, sc.H);
    c.clip();
  }
  if (scene.fx === 'echo') {
    for (const gh of echoGhosts(dt)) {
      c.fillStyle = mix(sc.fg, sc.bg, gh.mix);
      giantPart(sc, g, 0, n, 'fill', gh.scale, gh.dx * sc.W);
    }
  }
  // The giant word itself only changes a few times per scene (build step, outline chunk), so it is
  // drawn once into a cached bitmap and blitted every frame. Stroking ~600 px outlined glyphs every
  // frame is what stalled playback on Android Chrome (outline words); a blit costs next to nothing.
  const build = scene.fx === 'build' && scene.words.length === 1 ? buildLetters(w0, sc.t, g.text) : -1;
  const chunk = scene.fx === 'outline' ? outlineChunk(scene, sc.t, g.text) : null;
  const key = [g.text, sc.W, sc.H, g.px.toFixed(2), g.sx.toFixed(4), scene.fx, build, chunk ? chunk.join('-') : 'x', sc.fg, sc.u].join('|');
  const cache = scratchCanvas('kenn-giant', sc.W, sc.H);
  if (cache) {
    if (giantCacheKey !== key || giantCacheCanvas !== cache.canvas) {
      const gc = cache.ctx;
      gc.setTransform(1, 0, 0, 1, 0, 0);
      gc.globalAlpha = 1;
      gc.globalCompositeOperation = 'source-over';
      gc.clearRect(0, 0, sc.W, sc.H);
      const sc2: Scene = { ...sc, c: gc };
      drawGiantMain(sc2, scene, giantGeom(sc2, scene), n, build, chunk);
      setLetterSpacing(gc, 0);
      giantCacheKey = key;
      giantCacheCanvas = cache.canvas;
    }
    c.drawImage(cache.canvas as CanvasImageSource, 0, 0, sc.W, sc.H, 0, 0, sc.W, sc.H);
  } else {
    drawGiantMain(sc, scene, g, n, build, chunk);
  }
  c.restore();
  // TikTok watermark: keep clear of the whole giant word (it is blitted from a cache, not redrawn)
  if (boxingScene) extendTikTokBox(c, { x0: g.left, y0: g.base - g.px * LG_CAP * 1.04, x1: g.left + g.width, y1: g.base + g.px * 0.03 });
  if (scene.script) drawScript(sc, scene);
  if (scene.companion && open > 0) {
    const lower = sc.s.lowerFirst && (sc.style.textCase ?? 'none') === 'none';
    const words = scene.companion.map((w, i) => smallWord(i === 0 && lower ? lowerFirstWord(w.text) : w.text, sc.style));
    const k = sc.u * (sc.s.textSize / 100);
    const probe = lineFont(sc, words, KENN_SPLIT_XH * k, sc.face.heavy, sc.W * 0.78);
    const grow = Math.min(KENN_SPLIT_XH_MAX / KENN_SPLIT_XH, (KENN_SPLIT_FILL * sc.W) / Math.max(1, textWidth(probe.ink, words.join(' '), probe.track)));
    const { ink, px, track } = grow > 1 ? lineFont(sc, words, KENN_SPLIT_XH * k * grow, sc.face.heavy, sc.W * 0.78) : probe;
    const text = words.join(' ');
    const w = textWidth(ink, text, track);
    c.fillStyle = sc.fg;
    drawRow(ink, words, finisherShown(sc, scene.companion), sc.W / 2 - w / 2, g.cy + (px * sc.face.xh) / 2, track);
  }
}

/** Red monoline script copy of the word written across a giant word ("Scared" over SCARED). */
function drawScript(sc: Scene, scene: KennScene): void {
  const raw = scene.words.map((w) => smallWord(w.text, sc.style)).join(' ').replace(/[^\p{L}\p{N}' -]/gu, '');
  if (!raw.trim()) return;
  const text = raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  const c = sc.c;
  c.save();
  let px = sc.H * 0.3;
  c.font = `400 ${px.toFixed(2)}px ${KENN_SCRIPT_STACK}`;
  const w0 = Math.max(1, c.measureText(text).width);
  px *= Math.min(1.6, (KENN_SCRIPT.width * sc.W) / w0);
  c.font = `400 ${px.toFixed(2)}px ${KENN_SCRIPT_STACK}`;
  const w = c.measureText(text).width;
  c.translate(KENN_SCRIPT.cx * sc.W, KENN_SCRIPT.cy * sc.H);
  c.rotate((KENN_SCRIPT.tiltDeg * Math.PI) / 180);
  c.fillStyle = sc.s.scriptColor;
  c.textBaseline = 'middle';
  c.fillText(text, -w / 2, px * 0.12);
  c.restore();
}

/** Squeeze flash: the scene's first word in the giant face, blown up past the frame and squeezed into a column. */
function drawSqueeze(sc: Scene, scene: KennScene, line: number): void {
  const word = smallWord(scene.words[0]?.text ?? '', sc.style);
  const text = scene.kind === 'giant' ? giantText(word, sc.s.giantFollowsCase) : word.replace(/[^\p{L}\p{N}']/gu, '');
  if (!text) return;
  const cap = KENN_SQUEEZE_CAP * sc.H;
  const px = cap / LG_CAP;
  const ink = setFont(sc.c, KENN_GIANT_STACK, 400, px, 0);
  const natural = textWidth(ink, text, 0);
  const sx = Math.min(KENN_SQUEEZE_SX, (sc.W * 0.5) / Math.max(1, natural));
  const w = natural * sx;
  // at the left edge or a little left of centre (seeded)
  const where = hash01(sc.s.seed, line, 71);
  const left = where < 0.5 ? -w * 0.08 : sc.W * (0.28 + 0.12 * where) - w / 2;
  const c = sc.c;
  c.save();
  c.fillStyle = sc.fg;
  c.translate(left, sc.H / 2 + cap / 2);
  c.scale(sx, 1);
  c.fillText(text, 0, 0);
  c.restore();
}

function drawScene(sc: Scene, scene: KennScene): void {
  if (squeezeOn(scene, sc.t)) {
    drawSqueeze(sc, scene, scene.line * 131 + Math.round(scene.start * 30));
    return;
  }
  if (scene.kind !== 'giant') drawGhost(sc, scene);
  switch (scene.kind) {
    case 'solo':
      drawSolo(sc, scene);
      break;
    case 'giant':
      drawGiant(sc, scene);
      break;
    case 'scatter':
      drawScatter(sc, scene);
      break;
    case 'stack':
      drawStack(sc, scene);
      break;
    case 'karaoke':
      drawKaraoke(sc, scene);
      break;
    case 'thin':
      drawBuild(sc, scene, true, KENN_THIN_XH);
      break;
    default:
      drawBuild(sc, scene, false, KENN_XH);
  }
  setLetterSpacing(sc.c, 0);
}

// ---- compositing ---------------------------------------------------------------------------------------

function compositeWobble(ctx: CanvasRenderingContext2D, layer: CanvasImageSource, W: number, H: number, u: number, t: number, amount: number): void {
  const amp = (amount / 100) * 2.2 * (u / 720);
  if (amp < 0.15) {
    ctx.drawImage(layer, 0, 0);
    return;
  }
  const strip = Math.max(2, Math.round((4 * u) / 720));
  for (let y = 0; y < H; y += strip) {
    const h = Math.min(strip, H - y);
    const k = y / Math.max(1, u);
    const dx = amp * (0.6 * Math.sin(k * 36 + t * 9.1) + 0.4 * Math.sin(k * 9.4 - t * 4.3));
    ctx.drawImage(layer, 0, y, W, h, dx, y, W, h);
  }
}

function drawWatermark(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, s: KennSettings, color: string, face: LineFace): void {
  const text = s.wmText.trim();
  if (!text) return;
  const cap = KENN_WM_CAP * u * (s.wmSize / 100);
  const px = cap / face.cap;
  const tr = (face.coolvetica ? 0 : -0.03) * px;
  ctx.save();
  const ink = setFont(ctx, face.stack, face.bold, px, tr);
  const w = textWidth(ink, text, tr);
  ctx.fillStyle = color;
  drawText(ink, text, W / 2 - w / 2, H * KENN_WM_BASELINE, tr);
  setLetterSpacing(ctx, 0);
  ctx.restore();
}

// ---- frame ----------------------------------------------------------------------------------------------

export function renderKennFrame(i: KennFrameInput): void {
  const { ctx, width: W, height: H, style } = i;
  const t = i.timeSec;
  const s = withResolvedWatermark(kennSettings(style), style);
  const lines = Array.isArray(i.lyrics) ? i.lyrics : [];
  const plan = kennPlan(lines, s, style);
  const u = kennUnit(W, H);
  const flipOff = s.flip === 'off';
  const light = kennBgLight(plan, t, flipOff);
  const bg = light ? s.light : s.dark;
  const fg = light ? s.dark : s.light;
  const face = kennLineFace(ctx, style.customFontFamily || '');
  // word finisher ("typing") on the small lines; the giant words keep their own letter build
  const fin = typingFinisherFor(style);
  const finSym = fin ? finisherSymbol(style) : '';

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const idx = kennSceneIndexAt(plan, t);
  const scene = idx >= 0 ? plan.scenes[idx] : null;
  pendingAnchor = scene ? { screen: idx, start: scene.start, end: scene.end } : null;
  if (scene) {
    // the text layer is only needed for the wobble; otherwise draw straight onto the frame
    const layer = s.wobble > 0 ? scratchCanvas('kenn-layer', W, H) : null;
    if (layer) {
      const c = layer.ctx;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.globalCompositeOperation = 'source-over';
      c.clearRect(0, 0, W, H);
      c.save();
      boxingScene = true;
      try {
        drawScene({ c, W, H, u, s, style, fg, bg, t, face, fin, finSym }, scene);
      } finally {
        boxingScene = false;
      }
      c.restore();
      compositeWobble(ctx, layer.canvas, W, H, u, t, s.wobble);
    } else {
      ctx.save();
      boxingScene = true;
      try {
        drawScene({ c: ctx, W, H, u, s, style, fg, bg, t, face, fin, finSym }, scene);
      } finally {
        boxingScene = false;
      }
      ctx.restore();
    }
  }

  pendingAnchor = null;
  if (kennWatermarkOn(s, scene)) drawWatermark(ctx, W, H, u, s, fg, face);

  if (scene) {
    const cp = circleProgress(scene, t);
    if (cp > 0) {
      const nextLight = kennBgLight(plan, scene.end + 1e-4, flipOff);
      const r0 = KENN_CIRCLE_R0 * H;
      const rMax = Math.hypot(W, H) / 2 + 2;
      ctx.fillStyle = nextLight ? s.light : s.dark;
      ctx.beginPath();
      ctx.arc(W / 2, H / 2, r0 + (rMax - r0) * cp, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  drawGrain(ctx, W, H, u, t, s.grain, s.seed);
  ctx.restore();
}
