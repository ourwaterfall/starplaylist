/**
 * ourplaylist v2 renderer: flat two-colour background swapping on every word / syllable (and on the
 * beat while a line holds), the text in the other colour, normal lines and big words (one huge word
 * at a time) in Coolvetica Rg by default, a small spinning 7-point star under the text, a grunge
 * print texture eating into the normal lines (big words clean unless bigGrunge is up) and a jumping
 * "- handle -" watermark.
 * Timing and geometry come from ourplaylist2Style.ts (pure).
 *
 * Cheap on phones: one fillRect for the background, a handful of fillText calls into a scratch layer
 * the size of the text, one pattern fill (destination-out) for the grunge, one path for the star.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { ARIAL_STACK, canvasFontReady } from './fonts';
import { drawGrain, newCanvas, scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import {
  OP2_BIG_CAP,
  OP2_LINE_CAP,
  OP2_MAX_W,
  op2BigFitScale,
  OP2_STAR_DY,
  OP2_STAR_INNER,
  OP2_STAR_R,
  OP2_WM_EM,
  OP2_WM_DROP,
  OP2_WM_INSET,
  buildOp2Plan,
  op2Colors,
  op2EndFade,
  op2Flicker,
  op2Hash,
  op2IsLight,
  op2LineAt,
  op2StarAngle,
  op2StarIntro,
  op2StarPoints,
  op2Unit,
  op2Visible,
  op2WmLabel,
  op2WmX,
  ourplaylist2Settings,
  type Op2Line,
  type Op2Plan,
  type Ourplaylist2Settings,
} from './ourplaylist2Style';
import { withResolvedWatermark } from './watermarkCreator';

export interface Ourplaylist2FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec?: number;
  exporting?: boolean;
}

/** Bundled faces (SIL OFL): Archivo ExtraCondensed ExtraBold (lines) and Anton (big words): the "Condensed" option. */
export const OP2_LINE_FAMILY = 'Op2 Lines';
export const OP2_BIG_FAMILY = 'Op2 Big';
const LINE_STACK = `"${OP2_LINE_FAMILY}", "Arial Narrow", "Liberation Sans Narrow", "Roboto Condensed", sans-serif`;
const BIG_STACK = `"${OP2_BIG_FAMILY}", "League Gothic", "Oswald", Impact, "Arial Narrow", sans-serif`;
/**
 * Default face (v2): Coolvetica Rg, regular weight. "Coolvetica Rg" is the family an installed copy
 * or an upload registers under (fontStore aliases "coolvetica rg.otf"), "Coolvetica" the web font
 * linked in index.html (cdnfonts, weight 400). Onest (bundled) draws until either is there.
 */
export const OP2_COOLVETICA_STACK = '"Coolvetica Rg", "Coolvetica", "Onest", "Plus Jakarta Sans", sans-serif';

interface Face {
  stack: string;
  weight: number;
  /** Cap height / em (from the OS/2 tables). */
  capEm: number;
}
const COOLVETICA_FACE: Face = { stack: OP2_COOLVETICA_STACK, weight: 400, capEm: 0.615 };
const CONDENSED_LINE_FACE: Face = { stack: LINE_STACK, weight: 800, capEm: 0.686 };
const CONDENSED_BIG_FACE: Face = { stack: BIG_STACK, weight: 400, capEm: 0.859 };

// ---- caches ----------------------------------------------------------------------------------------

let lastPlan: { key: string; plan: Op2Plan } | null = null;

function linesSig(lines: LyricLine[]): string {
  let sig = `${lines.length}`;
  for (const l of lines) {
    sig += `|${l?.start}:${l?.end}:${l?.text}`;
    for (const w of l?.words ?? []) sig += `,${w?.start}`;
  }
  return sig;
}

export function ourplaylist2Plan(lines: LyricLine[], s: Ourplaylist2Settings, durationSec: number): Op2Plan {
  const key = [linesSig(lines), s.bigRule, s.bigMaxWords, s.reveal, s.flipOnWords, s.idleFlipSec, s.holdSec, s.wmEvery, Math.round(durationSec * 10)].join('/');
  if (lastPlan && lastPlan.key === key) return lastPlan.plan;
  const plan = buildOp2Plan(lines, s, durationSec);
  lastPlan = { key, plan };
  return plan;
}

/** The lines' face: an uploaded font first (when the user picked one), then the chosen face. */
export function op2LineFace(style: LyricStyleConfig, s: Ourplaylist2Settings): Face {
  const base = s.font === 'condensed' ? CONDENSED_LINE_FACE : COOLVETICA_FACE;
  const custom = (style.customFontFamily || '').replace(/"/g, '').trim();
  return custom ? { ...base, stack: `"${custom}", ${base.stack}` } : base;
}

/** The big words' face: the lines' face, or the bundled ultra-condensed Anton. */
export function op2BigFace(style: LyricStyleConfig, s: Ourplaylist2Settings): Face {
  return s.bigFont === 'condensed' ? CONDENSED_BIG_FACE : op2LineFace(style, s);
}

/** Canvas font string of a face at `px`. */
export function op2Font(face: Face, px: number): string {
  return `${face.weight} ${px.toFixed(2)}px ${face.stack}`;
}

function shown(text: string, mode: Parameters<typeof applyTextCase>[1], style: LyricStyleConfig): string {
  const cased = applyTextCase(text, mode);
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

function hexRgb(h: string): [number, number, number] {
  const v = parseInt(h.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function scaled(h: string, k: number): string {
  const [r, g, b] = hexRgb(h);
  const f = (x: number) => Math.max(0, Math.min(255, Math.round(x * k)));
  return `rgb(${f(r)},${f(g)},${f(b)})`;
}

// ---- grunge texture ----------------------------------------------------------------------------------

const GRUNGE_TILE = 256;
let grunge: { key: string; canvas: ScratchCanvas; pattern: CanvasPattern | null } | null = null;

/**
 * A tile of print damage (specks, chips and thin near-vertical scratches) at the reference's scale
 * (k = unit / 720). Opaque marks on transparent: used with destination-out to eat into the letters.
 */
function grungePattern(ctx: CanvasRenderingContext2D | ScratchCtx, k: number, amount: number, seed: number): CanvasPattern | null {
  const kq = Math.max(0.25, Math.round(k * 8) / 8);
  const key = `${kq}|${Math.round(amount)}|${seed}`;
  if (grunge && grunge.key === key) {
    if (!grunge.pattern) grunge.pattern = ctx.createPattern(grunge.canvas as CanvasImageSource, 'repeat');
    return grunge.pattern;
  }
  const size = Math.max(32, Math.round(GRUNGE_TILE * kq));
  const cv = newCanvas(size, size);
  const c = cv ? (cv.getContext('2d') as ScratchCtx | null) : null;
  if (!cv || !c) return null;
  c.clearRect(0, 0, size, size);
  c.fillStyle = '#000';
  c.strokeStyle = '#000';
  const a = amount / 100;
  const specks = Math.round(16 * a);
  const scratches = Math.round(5 * a);
  const chips = Math.round(4 * a);
  let n = 0;
  for (let i = 0; i < specks; i++) {
    const x = op2Hash(seed, 11, n++) * size;
    const y = op2Hash(seed, 12, n++) * size;
    const r = (0.5 + op2Hash(seed, 13, n++) * 1.6) * kq;
    c.beginPath();
    c.ellipse(x, y, r, r * (0.6 + op2Hash(seed, 14, n++) * 0.8), op2Hash(seed, 15, n++) * Math.PI, 0, Math.PI * 2);
    c.fill();
  }
  for (let i = 0; i < chips; i++) {
    // small crescent-like chips (the "moon" holes seen in the reference letters)
    const x = op2Hash(seed, 21, n++) * size;
    const y = op2Hash(seed, 22, n++) * size;
    const r = (1.6 + op2Hash(seed, 23, n++) * 1.8) * kq;
    c.beginPath();
    c.arc(x, y, r, 0.3, Math.PI * 1.5);
    c.lineWidth = Math.max(0.8, 0.9 * kq);
    c.stroke();
  }
  c.lineCap = 'round';
  for (let i = 0; i < scratches; i++) {
    const x = op2Hash(seed, 31, n++) * size;
    const y = op2Hash(seed, 32, n++) * size;
    const len = (8 + op2Hash(seed, 33, n++) * 34) * kq;
    const lean = (op2Hash(seed, 34, n++) - 0.5) * 0.35;
    c.lineWidth = Math.max(0.6, (0.7 + op2Hash(seed, 35, n++) * 0.9) * kq);
    c.beginPath();
    c.moveTo(x, y);
    c.quadraticCurveTo(x + lean * len * 0.6 + 0.8 * kq, y + len * 0.5, x + lean * len, y + len);
    c.stroke();
  }
  grunge = { key, canvas: cv, pattern: ctx.createPattern(cv as CanvasImageSource, 'repeat') };
  return grunge.pattern;
}

// ---- text layer ----------------------------------------------------------------------------------

interface Run {
  text: string;
  x: number;
}

/** Draws runs (already positioned, in frame px) into a scratch layer with grunge, then onto ctx. */
function drawTextLayer(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  runs: Run[],
  font: string,
  squeeze: number,
  baseline: number,
  box: { x0: number; x1: number; top: number; bottom: number },
  color: string,
  grungeAmt: number,
  k: number,
  seed: number,
  lineIdx: number
): void {
  const pad = 4;
  const bx = Math.max(0, Math.floor(box.x0 - pad));
  const by = Math.max(0, Math.floor(box.top - pad));
  const bw = Math.min(W, Math.ceil(box.x1 + pad)) - bx;
  const bh = Math.min(H, Math.ceil(box.bottom + pad)) - by;
  if (bw <= 0 || bh <= 0) return;
  const layer = grungeAmt > 0 ? scratchCanvas('op2-text', bw, bh) : null;
  const target: CanvasRenderingContext2D | ScratchCtx = layer ? layer.ctx : ctx;
  const ox = layer ? -bx : 0;
  const oy = layer ? -by : 0;
  target.save();
  if (layer) {
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalCompositeOperation = 'source-over';
    target.clearRect(0, 0, bw, bh);
  }
  target.font = font;
  target.fillStyle = color;
  target.textAlign = 'left';
  target.textBaseline = 'alphabetic';
  for (const r of runs) {
    target.setTransform(squeeze, 0, 0, 1, r.x + ox, baseline + oy);
    target.fillText(r.text, 0, 0);
  }
  if (layer) {
    const pat = grungePattern(target, k, grungeAmt, seed);
    if (pat) {
      // the texture stays put on screen (frame coordinates), shifted per line
      const sx = Math.round(op2Hash(seed, 41, lineIdx) * GRUNGE_TILE * k);
      const sy = Math.round(op2Hash(seed, 42, lineIdx) * GRUNGE_TILE * k);
      target.setTransform(1, 0, 0, 1, ox + sx, oy + sy);
      target.globalCompositeOperation = 'destination-out';
      target.fillStyle = pat;
      target.fillRect(bx - sx, by - sy, bw, bh);
    }
  }
  target.restore();
  if (layer) ctx.drawImage(layer.canvas as CanvasImageSource, 0, 0, bw, bh, bx, by, bw, bh);
}

// ---- frame -----------------------------------------------------------------------------------------

const measureCache = new Map<string, number>();
function measure(ctx: CanvasRenderingContext2D, font: string, text: string): number {
  const key = `${font}|${text}`;
  const hit = measureCache.get(key);
  if (hit !== undefined) return hit;
  if (measureCache.size > 2000) measureCache.clear();
  ctx.font = font;
  const w = ctx.measureText(text).width;
  // widths taken while a web font is still loading are the fallback's: never keep them
  if (canvasFontReady(font)) measureCache.set(key, w);
  return w;
}

export function renderOurplaylist2Frame(input: Ourplaylist2FrameInput): void {
  const { ctx, width: W, height: H, timeSec: t, style } = input;
  const s = withResolvedWatermark(ourplaylist2Settings(style), style);
  const col = op2Colors(s);
  const dur = input.durationSec ?? 0;
  const plan = ourplaylist2Plan(input.lyrics, s, dur);
  const u = op2Unit(W, H);
  const k = u / 720;
  const light = op2IsLight(plan, t, s.startDark);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = light ? scaled(col.bgLight, op2Flicker(t, s.flicker)) : col.bgDark;
  ctx.fillRect(0, 0, W, H);
  const ink = light ? col.textOnLight : col.textOnDark;

  const line = op2LineAt(plan, t);
  if (line) drawLine(ctx, W, H, u, k, t, line, s, style, ink, light);

  if (s.symbol) drawStar(ctx, W, H, u, t, s, col.textOnDark, col.textOnLight);
  if (s.grain > 0) drawGrain(ctx, W, H, u, t, s.grain, s.seed);

  const fade = op2EndFade(t, dur, s.endFade);
  if (fade < 1) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1 - fade;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
  }
  ctx.restore();
}

function drawLine(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  u: number,
  k: number,
  t: number,
  line: Op2Line,
  s: Ourplaylist2Settings,
  style: LyricStyleConfig,
  ink: string,
  light: boolean
): void {
  const vis = op2Visible(line, t);
  if (!vis.text) return;
  const maxW = W * OP2_MAX_W;
  if (line.big) {
    const mode = s.bigCaps ? 'upper' : style.textCase ?? 'none';
    const full = shown(line.words[vis.word] ?? vis.text, mode, style);
    const part = shown(vis.part, mode, style);
    const face = op2BigFace(style, s);
    let cap = OP2_BIG_CAP * u * (s.bigSize / 100);
    let px = cap / face.capEm;
    const sq = s.bigSqueeze / 100;
    let font = op2Font(face, px);
    const fw = measure(ctx, font, full) * sq;
    const f = op2BigFitScale(fw, cap, W, H, s.bigFit, s.bigMaxWidth);
    if (f < 1) {
      px *= f;
      cap *= f;
      font = op2Font(face, px);
    }
    const pw = measure(ctx, font, part) * sq;
    const x = W / 2 - pw / 2;
    const baseline = H / 2 + cap / 2;
    // big words are drawn clean unless the user turns their own worn-print texture up (bigGrunge)
    drawTextLayer(ctx, W, H, [{ text: part, x }], font, sq, baseline, { x0: x - px * 0.1, x1: x + pw + px * 0.1, top: baseline - cap * 1.12 - px * 0.1, bottom: baseline + px * 0.3 }, ink, s.bigGrunge, k, s.seed, line.index);
    return;
  }

  // normal line: words so far, centred (re-centred as it grows), size fixed by the whole line
  const face = op2LineFace(style, s);
  const mode = style.textCase ?? 'none';
  const words = line.words.map((w) => shown(w, mode, style));
  let cap = OP2_LINE_CAP * u * (s.lineSize / 100);
  let px = cap / face.capEm;
  const sq = s.lineSqueeze / 100;
  let font = op2Font(face, px);
  const spaceOf = (f: string) => measure(ctx, f, ' ') * (s.wordSpace / 100);
  const widthOf = (f: string, ws: string[]) => {
    let w = 0;
    ws.forEach((x, i) => {
      w += measure(ctx, f, x) + (i ? spaceOf(f) : 0);
    });
    return w * sq;
  };
  const fullW = widthOf(font, words);
  if (fullW > maxW) {
    const f = maxW / fullW;
    px *= f;
    cap *= f;
    font = op2Font(face, px);
  }
  const shownWords = words.slice(0, vis.word);
  shownWords.push(shown(vis.part, mode, style));
  const visW = widthOf(font, shownWords);
  const x0 = W / 2 - visW / 2;
  const baseline = H / 2 + cap / 2;
  const runs: Run[] = [];
  let x = x0;
  const sp = spaceOf(font) * sq;
  shownWords.forEach((w, i) => {
    if (i) x += sp;
    runs.push({ text: w, x });
    x += measure(ctx, font, w) * sq;
  });
  drawTextLayer(ctx, W, H, runs, font, sq, baseline, { x0: x0 - px * 0.1, x1: x0 + visW + px * 0.1, top: baseline - px * 0.95, bottom: baseline + px * 0.3 }, ink, s.grunge, k, s.seed, line.index);

  // watermark under the finished line
  if (line.wm && vis.complete) {
    const label = op2WmLabel(s.wmText, s.wmDashes);
    if (!label) return;
    const em = OP2_WM_EM * u * (s.wmSize / 100) * Math.min(1, cap / (OP2_LINE_CAP * u * (s.lineSize / 100)));
    const wmFont = `700 ${em.toFixed(2)}px ${ARIAL_STACK}`;
    const ww = measure(ctx, wmFont, label);
    const capRatio = cap / OP2_LINE_CAP;
    const wx = op2WmX(s.wmPlace, light, x0, x0 + visW, ww, OP2_WM_INSET * capRatio);
    const wy = baseline + OP2_WM_DROP * capRatio;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.font = wmFont;
    ctx.fillStyle = ink;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(label, Math.max(2, Math.min(W - ww - 2, wx)), wy);
    ctx.restore();
  }
}

function drawStar(ctx: CanvasRenderingContext2D, W: number, H: number, u: number, t: number, s: Ourplaylist2Settings, fill: string, outline: string): void {
  const grow = op2StarIntro(t);
  if (grow <= 0) return;
  const r = OP2_STAR_R * u * (s.symbolSize / 100) * grow;
  const cx = W / 2;
  const cy = Math.min(H - r * 1.3, H / 2 + OP2_STAR_DY * u * (s.symbolDistance / 100));
  const pts = op2StarPoints(s.symbolPoints, r, r * OP2_STAR_INNER, op2StarAngle(t, s.symbolSpin));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, cx, cy);
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  ctx.closePath();
  // the bright colour with a dark outline: filled on the dark background, an outlined star on the light one
  ctx.lineJoin = 'round';
  ctx.strokeStyle = outline;
  ctx.lineWidth = Math.max(1, r * 0.26);
  ctx.stroke();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.restore();
}
