/**
 * evxlyrics v1 renderer: tight packed clusters of bold condensed words that build word by word on a
 * two-colour background flipping on phrases (and on a word inside long ones), a camera that glides (or cuts) as words land, a plane
 * turned in real perspective, big blurred echoes at the edges and a vignette (no grain). Timing and layout come from evxStyle.ts (pure).
 *
 * Words are drawn as cached bitmaps blitted at sub-pixel positions (smooth motion even where canvas
 * text snaps to whole pixels).
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { applyTextCase } from './lyrics';
import { finisherDrawText, finisherSymbol, finisherText, typingFinisherFor, typingSchedule, wordFinisherSettings } from './wordFinisher';
import { syllableTimingKey } from './syllableTiming';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { canvasFontReady, formatCanvasFontStack } from './fonts';
import { newCanvas, scratchCanvas, setLetterSpacing, type ScratchCtx } from './scratchCanvas';
import { NAT_DOT_GAP, NAT_DOT_R, NAT_FLIP_MIN_GAP, phraseAlpha, wordIn, type NatPhrase, type NatPlan } from './natlusStyle';
import {
  EVX_ECHO_ALPHA,
  EVX_ECHO_BOT,
  EVX_ECHO_TOP,
  buildEvxPlan,
  evxBgLight,
  evxCamera,
  evxColors,
  evxPhraseAt,
  evxPush,
  evxSettings,
  evxTilt,
  EVX_SETTLE_SEC,
  evxProject,
  EVX_FOCAL,
  evxUnit,
  evxWordVis,
  evxFlickers,
  evxWmBlink,
  layoutEvx,
  type EvxLayout,
  type EvxSettings,
} from './evxStyle';
import { withResolvedWatermark } from './watermarkCreator';
import { noteTikTokAnchor } from './tiktokWatermark';
import type { EvxBox } from './evxStyle';

export interface EvxFrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec?: number;
  exporting?: boolean;
}

/** Regular Arial Narrow (reference 1000032853); Bold is a setting. Set per frame in renderEvxFrame. */
let WEIGHT = 400;
let TRACK_EM = -0.01;

// ---- caches ----------------------------------------------------------------------------------------

let lastPlan: { key: string; plan: NatPlan } | null = null;

function linesSig(lines: LyricLine[]): string {
  let sig = `${lines.length}`;
  for (const l of lines) sig += `|${l?.start}:${l?.end}:${l?.text}:${l?.words?.length ?? 0}`;
  return sig;
}

export function evxPlan(lines: LyricLine[], s: EvxSettings, durationSec: number, style?: Pick<LyricStyleConfig, 'finisher'> | null): NatPlan {
  // 'Invert by: Word' with the word finisher ("typing", drawn when words come in without a fade):
  // every finisher step ("per-" -> "perfect-" -> "perfection") inverts too, on the step's own frame
  const fin = wordFinisherSettings(style);
  const sym = s.autoInvert && s.invertBy === 'word' && s.fadeMs <= 0 && fin.mode === 'typing' ? finisherText(fin) : '';
  const key = [linesSig(lines), s.startLight, s.dots, s.gapMin, s.gapFlipSec, s.flipLeadMs, s.midFlipSec, s.autoInvert, s.invertBy, Math.round(durationSec * 10), sym, sym ? `${fin.keepMark}|${syllableTimingKey()}` : ''].join('/');
  if (lastPlan && lastPlan.key === key) return lastPlan.plan;
  let plan = buildEvxPlan(lines, s, durationSec);
  if (sym) {
    // the same schedule the renderer draws the steps by (finisherDrawText: the word's text, start, end)
    const extra: number[] = [];
    for (const p of plan.phrases) {
      if (p.kind !== 'words') continue;
      for (const w of p.words) {
        const sc = typingSchedule(w.text, w.start, Number.isFinite(w.end) ? (w.end as number) : Number.NaN, sym, fin.keepMark);
        if (sc) for (const x of sc.times) if (x > w.start) extra.push(x);
      }
    }
    if (extra.length) {
      const all = [...plan.flips, ...extra].sort((a, b) => a - b);
      // two flips on one frame would cancel out
      const flips: number[] = [];
      for (const f of all) if (!flips.length || f - flips[flips.length - 1] >= NAT_FLIP_MIN_GAP) flips.push(f);
      plan = { ...plan, flips };
    }
  }
  lastPlan = { key, plan };
  return plan;
}

const layoutCache = new Map<string, EvxLayout>();

function fontStack(style: LyricStyleConfig): string {
  return formatCanvasFontStack('Arial Narrow', style.customFontFamily);
}

function shownWord(text: string, style: LyricStyleConfig): string {
  const cased = applyTextCase(text, style.textCase ?? 'none');
  return shouldBlurLyricWord(cased, style.blurProfanity !== false) ? maskCurseWord(cased) : cased;
}

function getLayout(pi: number, p: NatPhrase, c: ScratchCtx, W: number, H: number, u: number, s: EvxSettings, style: LyricStyleConfig): EvxLayout {
  const stack = fontStack(style);
  const words = p.words.map((w) => shownWord(w.text, style));
  const key = [pi, p.line, W, H, WEIGHT, s.textSize, s.spacing, s.sizeMix, s.seed, s.wmText, s.wmChance, s.wmSize, stack, words.join(' ')].join('|');
  const hit = layoutCache.get(key);
  if (hit) return hit;
  if (layoutCache.size > 400) layoutCache.clear();
  const measure = (text: string, px: number) => {
    c.font = `${WEIGHT} ${px.toFixed(2)}px ${stack}`;
    const ok = setLetterSpacing(c, TRACK_EM * px);
    const w = c.measureText(text).width;
    if (ok) setLetterSpacing(c, 0);
    return Math.max(1, ok ? w - TRACK_EM * px : w);
  };
  const lay = layoutEvx(words, { W, H, u, s, line: p.line, measure });
  // measured with a fallback face while Arial Narrow / Liberation Sans Narrow is still loading:
  // use it for this frame only, so the real face lays the phrase out once it has arrived
  if (canvasFontReady(`${WEIGHT} 40px ${stack}`)) layoutCache.set(key, lay);
  return lay;
}

// ---- word sprites ----------------------------------------------------------------------------------

interface Sprite {
  canvas: CanvasImageSource;
  ox: number;
  oy: number;
  w: number;
  h: number;
  k: number;
}

const sprites = new Map<string, Sprite>();

function sprite(text: string, px: number, stack: string, color: string, k: number, weight = WEIGHT): Sprite | null {
  const kq = Math.max(0.1, Math.round(k * 20) / 20);
  const key = `${stack}|${weight}|${px.toFixed(2)}|${kq}|${color}|${text}`;
  const hit = sprites.get(key);
  if (hit) return hit;
  if (sprites.size > 400) sprites.clear();
  const fpx = px * kq;
  const probe = newCanvas(4, 4);
  const pc = probe ? (probe.getContext('2d') as ScratchCtx | null) : null;
  if (!pc) return null;
  pc.font = `${weight} ${fpx.toFixed(2)}px ${stack}`;
  setLetterSpacing(pc, TRACK_EM * fpx);
  const tw = pc.measureText(text).width;
  const pad = Math.ceil(fpx * 0.12) + 2;
  const w = Math.ceil(tw + pad * 2);
  const h = Math.ceil(fpx * 1.25 + pad * 2);
  const cv = newCanvas(w, h);
  const c = cv ? (cv.getContext('2d') as ScratchCtx | null) : null;
  if (!cv || !c) return null;
  const oy = pad + fpx * 0.95;
  c.font = `${weight} ${fpx.toFixed(2)}px ${stack}`;
  setLetterSpacing(c, TRACK_EM * fpx);
  c.fillStyle = color;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.fillText(text, pad, oy);
  const sp: Sprite = { canvas: cv as CanvasImageSource, ox: pad, oy, w, h, k: kq };
  if (canvasFontReady(`${weight} 40px ${stack}`)) sprites.set(key, sp);
  return sp;
}

// ---- drawing ----------------------------------------------------------------------------------------

interface Bounds {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Draws the phrase cluster. `all` draws every word of the phrase at full strength (no flicker, no
 * watermark) for the depth-of-field echoes. Returns the cluster's screen bounds.
 */
function drawCluster(c: ScratchCtx, W: number, H: number, lay: EvxLayout, p: NatPhrase, t: number, s: EvxSettings, style: LyricStyleConfig, color: string, alpha: number, all = false): Bounds | null {
  const stack = fontStack(style);
  const starts = p.words.map((w) => w.start);
  const first = starts[0] ?? p.start;
  // Settle before last word: tilt and camera come to rest just before the last word appears
  const lastAge = s.tiltSettle && starts.length ? Math.max(...starts) - first : undefined;
  const settleAt = lastAge !== undefined ? first + lastAge - EVX_SETTLE_SEC : undefined;
  const cam = evxCamera(lay, starts, t, s.camera, s.cameraMode, s.seed, p.line, settleAt);
  const age = t - p.start;
  const scale = cam.fit * evxPush(age, s.pushIn);
  const base = evxTilt(s, p.line, t - first, (p.end ?? t) - first, lastAge);
  const tilt = { yaw: base.yaw + cam.yaw, pitch: base.pitch + cam.pitch, roll: base.roll };
  const flat = tilt.yaw === 0 && tilt.pitch === 0 && tilt.roll === 0;
  const focal = EVX_FOCAL * Math.max(W, H);
  // layout px -> screen px (perspective about the frame centre)
  const proj = (x: number, y: number): [number, number] => {
    const px = (x - cam.cx) * scale;
    const py = (y - cam.cy) * scale;
    if (flat) return [W / 2 + px, H / 2 + py];
    const [qx, qy] = evxProject(tilt, focal, px, py);
    return [W / 2 + qx, H / 2 + qy];
  };
  if (!all) {
    // TikTok watermark: under the top word row, on the block's left edge (visible words, projected)
    let left = Infinity;
    let top: EvxBox | null = null;
    for (const b of lay.boxes) {
      const w = b.word >= 0 ? p.words[b.word] : null;
      if (!w || w.start > t) continue;
      left = Math.min(left, b.x);
      if (!top || b.y - b.asc < top.y - top.asc) top = b;
    }
    if (top && Number.isFinite(left)) {
      const [ax, ay] = proj(left, top.y);
      const [, ty] = proj(left, top.y - top.px * 0.716);
      noteTikTokAnchor(null, { x: ax, y: ay, cap: Math.max(1, ay - ty), screen: p.line, start: p.start, end: p.end ?? Number.POSITIVE_INFINITY });
    }
  }
  c.imageSmoothingEnabled = true;
  (c as CanvasRenderingContext2D).imageSmoothingQuality = 'high';
  const bb: Bounds = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const box of lay.boxes) {
    for (const [x, y] of [
      [box.x, box.y - box.asc],
      [box.x + box.w, box.y - box.asc],
      [box.x, box.y + box.desc],
      [box.x + box.w, box.y + box.desc],
    ]) {
      const [qx, qy] = proj(x, y);
      bb.x0 = Math.min(bb.x0, qx);
      bb.x1 = Math.max(bb.x1, qx);
      bb.y0 = Math.min(bb.y0, qy);
      bb.y1 = Math.max(bb.y1, qy);
    }
  }
  const draw = (box: { text: string; px: number; x: number; y: number; w: number; asc: number }, start: number, weight = WEIGHT, flick = false, text = box.text, blink = 1) => {
    const k = all ? 1 : evxWordVis(start, t, s.fadeMs, flick) * blink;
    if (k <= 0.003) return;
    // the sprite is anchored at the word's left edge (sp.ox), so a shorter finisher text ("per-")
    // sits in the finished word's slot and nothing around it moves
    // tilted: the near side is magnified by the perspective, so the word bitmap is rasterised
    // sharper (up to 1.5x) instead of being stretched soft
    const sp = sprite(text, box.px, stack, color, flat ? scale : scale * Math.min(1.5, 1 + Math.abs(tilt.yaw) * 1.4), weight);
    if (!sp) return;
    // words land in place at full size (no slide / settle); only the camera moves
    const z = 1;
    const mx = box.x + box.w / 2;
    const my = box.y - box.asc / 2;
    // sprite rect in layout px
    const lw = sp.w / sp.k;
    const lh = sp.h / sp.k;
    const lx0 = mx + (box.x - sp.ox / sp.k - mx) * z;
    const ly0 = my + (box.y - sp.oy / sp.k - my) * z;
    const zw = lw * z;
    const zh = lh * z;
    // vertical strips, each with its own affine, so the word follows the perspective (near side bigger)
    // narrow strips (~4 px on screen) so the perspective reads as one smooth surface, not facets
    const n = flat ? 1 : Math.min(160, Math.max(4, Math.ceil((zw * scale) / 4)));
    const strips = (shift: number) => {
      for (let i = 0; i < n; i++) {
        // each strip reaches 1.5 source px past both its edges, so neighbours overlap where their
        // anti-aliased edges are, and no hairline of background shows through the letters
        const ov = n > 1 ? 1.5 : 0;
        const sx0 = Math.max(0, (sp.w * i) / n - (i > 0 ? ov : 0));
        const sx1 = Math.min(sp.w, (sp.w * (i + 1)) / n + (i < n - 1 ? ov : 0));
        const sw = sx1 - sx0;
        const ux0 = lx0 + shift + (zw * sx0) / sp.w;
        const ux1 = lx0 + shift + (zw * sx1) / sp.w;
        const o = proj(ux0, ly0);
        const ex = proj(ux1, ly0);
        const ey = proj(ux0, ly0 + zh);
        c.setTransform((ex[0] - o[0]) / sw, (ex[1] - o[1]) / sw, (ey[0] - o[0]) / sp.h, (ey[1] - o[1]) / sp.h, o[0], o[1]);
        c.drawImage(sp.canvas, sx0, 0, sw, sp.h, 0, 0, sw, sp.h);
      }
    };
    // the flicker's dim frames are a soft, slightly doubled image (as in the reference), not a hard blink
    const dim = flick && k > 0.05 && k < 0.9;
    if (dim) {
      const dx = (W * 0.005) / Math.max(1e-6, scale);
      c.globalAlpha = k * alpha * 0.3;
      strips(-dx);
      strips(dx);
      c.globalAlpha = k * alpha * 0.75;
      strips(0);
    } else {
      c.globalAlpha = k * alpha;
      strips(0);
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
  };
  // word finisher ("typing"): the word being sung is drawn in syllable steps ("per-" -> "perfect-"
  // -> "perfection") over its finished layout; the depth-of-field echoes (`all`) keep whole words
  const fin = all || s.fadeMs > 0 ? null : typingFinisherFor(style);
  const sym = fin ? finisherSymbol(style) : '';
  const prep = (x: string) => shownWord(x, style);
  for (const box of lay.boxes) {
    const w = p.words[box.word];
    if (!w) continue;
    const shown = fin ? finisherDrawText(fin, w.text, w.start, w.end, t, prep, sym) : null;
    draw(box, w.start, WEIGHT, !all && evxFlickers(s, p.line, box.word), shown ?? box.text);
  }
  if (!all && lay.wm && lay.wmWith >= 0 && p.words[lay.wmWith]) {
    // the watermark flickers in like a word, then blinks now and then while it is up
    const ws = p.words[lay.wmWith].start;
    draw(lay.wm, ws, 400, s.wmFlicker, lay.wm.text, s.wmFlicker ? evxWmBlink(s.seed, p.line, t - ws) : 1);
  }
  c.globalAlpha = 1;
  return Number.isFinite(bb.x0) ? bb : null;
}

function drawDots(c: ScratchCtx, W: number, H: number, u: number, p: NatPhrase, t: number, s: EvxSettings, color: string): void {
  const a = Math.min(wordIn({ start: p.start }, t, 250), phraseAlpha(p, t, 0));
  if (a <= 0.003) return;
  const k = (u / 720) * (s.textSize / 100) * 1.1;
  c.save();
  c.globalAlpha = a;
  c.fillStyle = color;
  for (let i = -1; i <= 1; i++) {
    c.beginPath();
    c.arc(W / 2 + i * NAT_DOT_GAP * 0.62 * k, H * 0.5, NAT_DOT_R * 1.1 * k, 0, Math.PI * 2);
    c.fill();
  }
  c.restore();
}

function drawVignette(ctx: CanvasRenderingContext2D, W: number, H: number, amount: number): void {
  if (amount <= 0) return;
  const r = Math.hypot(W, H) / 2;
  const g = ctx.createRadialGradient(W / 2, H / 2, r * 0.35, W / 2, H / 2, r);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(0,0,0,${(0.55 * amount) / 100})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

/**
 * Depth of field: the WHOLE phrase (every word, even ones not sung yet) drawn once, blurred, and laid
 * down twice behind the sharp cluster, pinned to the frame edges as on the reference: a ~1x copy whose
 * bottom row sits at the top-left edge and a ~1.65x copy whose top row rises from the bottom edge.
 */
function drawEchoes(ctx: CanvasRenderingContext2D, c: ScratchCtx, src: CanvasImageSource, W: number, H: number, u: number, lay: EvxLayout, p: NatPhrase, t: number, s: EvxSettings, style: LyricStyleConfig, color: string, alpha: number): void {
  if (alpha <= 0.003) return;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.clearRect(0, 0, W, H);
  const bb = drawCluster(c, W, H, lay, p, t, s, style, color, 1, true);
  if (!bb) return;
  const cx = (bb.x0 + bb.x1) / 2;
  const cy = (bb.y0 + bb.y1) / 2;
  const q = 4;
  const sw = Math.ceil(W / q);
  const sh = Math.ceil(H / q);
  const blurK = (s.echoBlur / 100) * (u / 720);
  const copies = [
    { o: EVX_ECHO_TOP, sc: EVX_ECHO_TOP.scale, ty: EVX_ECHO_TOP.bottomAt * H - (cy + (bb.y1 - cy) * EVX_ECHO_TOP.scale), key: 'evx-echo-a' },
    { o: EVX_ECHO_BOT, sc: EVX_ECHO_BOT.scale, ty: EVX_ECHO_BOT.topAt * H - (cy + (bb.y0 - cy) * EVX_ECHO_BOT.scale), key: 'evx-echo-b' },
  ];
  for (const cp of copies) {
    const small = scratchCanvas(cp.key, sw, sh);
    if (!small) continue;
    const e = small.ctx;
    e.setTransform(1, 0, 0, 1, 0, 0);
    e.globalAlpha = 1;
    e.clearRect(0, 0, sw, sh);
    const blur = (cp.o.blur * blurK) / q;
    e.filter = blur > 0.1 ? `blur(${blur.toFixed(2)}px)` : 'none';
    e.drawImage(src, 0, 0, W, H, 0, 0, sw, sh);
    e.filter = 'none';
    // scale about the cluster centre, shift sideways, pin the row to its edge
    const dw = W * cp.sc;
    const dh = H * cp.sc;
    const x = cx - cx * cp.sc + cp.o.dx * W;
    const y = cy - cy * cp.sc + cp.ty;
    ctx.globalAlpha = alpha * (s.echoStrength / 100) * EVX_ECHO_ALPHA;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(small.canvas as CanvasImageSource, x, y, dw, dh);
  }
  ctx.globalAlpha = 1;
}

export function renderEvxFrame(i: EvxFrameInput): void {
  const { ctx, width: W, height: H, style } = i;
  const t = i.timeSec;
  const s = withResolvedWatermark(evxSettings(style), style);
  WEIGHT = s.bold ? 700 : 400;
  TRACK_EM = s.bold ? -0.025 : -0.01;
  const col = evxColors(s);
  const lines = Array.isArray(i.lyrics) ? i.lyrics : [];
  const plan = evxPlan(lines, s, i.durationSec ?? 0, style);
  const u = evxUnit(W, H);
  const light = evxBgLight(plan, t);
  const bg = light ? col.bgLight : col.bgDark;
  const fg = light ? col.textOnLight : col.textOnDark;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const pi = evxPhraseAt(plan, t);
  const p = pi >= 0 ? plan.phrases[pi] : null;
  if (p) {
    const layer = scratchCanvas('evx-layer', W, H);
    const c: ScratchCtx = layer ? layer.ctx : ctx;
    if (layer) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.clearRect(0, 0, W, H);
    }
    if (p.kind === 'dots') {
      drawDots(c, W, H, u, p, t, s, fg);
      if (layer) ctx.drawImage(layer.canvas, 0, 0);
    } else {
      const lay = getLayout(pi, p, c, W, H, u, s, style);
      const pa = phraseAlpha(p, t, 0);
      if (layer && s.echo && s.echoStrength > 0) drawEchoes(ctx, layer.ctx, layer.canvas as CanvasImageSource, W, H, u, lay, p, t, s, style, fg, pa);
      if (layer) {
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.globalAlpha = 1;
        c.clearRect(0, 0, W, H);
      }
      drawCluster(c, W, H, lay, p, t, s, style, fg, pa);
      if (layer) ctx.drawImage(layer.canvas, 0, 0);
    }
  }
  drawVignette(ctx, W, H, s.vignette);
  ctx.restore();
}

// ---- one line in the evxlyrics look, on another style's frame ---------------------------------------

export interface EvxLineInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  timeSec: number;
  /** The line's words with their timing (every word that has started stays on screen). */
  words: ReadonlyArray<{ text: string; start: number; end?: number }>;
  /** When the line comes on / goes off (it is drawn for start <= t < end). */
  start: number;
  end: number;
  /** Seeds the random sizes / placement / camera / tilt side, like evxlyrics' line index. */
  line: number;
  style: LyricStyleConfig;
  /** Text colour (the host style's paint). */
  color: string;
  /** Overrides of evxlyrics' own settings (the host style's look; defaults are evxlyrics v1's). */
  settings?: Partial<EvxSettings>;
}

/**
 * Draws one lyric line EXACTLY as evxlyrics v1 lays out and moves a phrase - Arial Narrow (Liberation
 * Sans Narrow fallback, the same stack), random word sizes and random packed placement, the camera
 * glide from word to word, the push-in and the 3D tilt - onto any style's frame in `color`, with no
 * background, echoes, vignette or watermark. Every word stays once it has appeared (nothing hides
 * after it is typed); the line fades out only at `end`. For other styles' "evxlyrics" effect (vibey v1).
 * Returns false when nothing was drawn.
 */
export function drawEvxLine(i: EvxLineInput): boolean {
  const { ctx, width: W, height: H, style } = i;
  const t = i.timeSec;
  if (!(t >= i.start) || !(t < i.end) || !i.words.length) return false;
  const s = { ...evxSettings(style), ...(i.settings ?? {}) } as EvxSettings;
  const prevW = WEIGHT;
  const prevT = TRACK_EM;
  WEIGHT = s.bold ? 700 : 400;
  TRACK_EM = s.bold ? -0.025 : -0.01;
  try {
    const words = i.words.map((w, k) => {
      const next = i.words[k + 1];
      const end = Number.isFinite(w.end) ? (w.end as number) : next ? next.start : i.end;
      return { text: w.text, start: w.start, end, holdEnd: i.end };
    });
    const p: NatPhrase = { kind: 'words', line: i.line, words, start: i.start, end: i.end };
    const u = evxUnit(W, H);
    const layer = scratchCanvas('evx-line-layer', W, H);
    const c: ScratchCtx = layer ? layer.ctx : (ctx as unknown as ScratchCtx);
    if (layer) {
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      c.filter = 'none';
      c.clearRect(0, 0, W, H);
    }
    // its own layout slot (negative index), so it never shares a cached layout with evxlyrics' phrases
    const lay = getLayout(-1 - Math.abs(i.line), p, c, W, H, u, s, style);
    drawCluster(c, W, H, lay, p, t, s, style, i.color, phraseAlpha(p, t, 0));
    if (layer) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.drawImage(layer.canvas as CanvasImageSource, 0, 0);
      ctx.restore();
    }
    return true;
  } finally {
    WEIGHT = prevW;
    TRACK_EM = prevT;
  }
}
