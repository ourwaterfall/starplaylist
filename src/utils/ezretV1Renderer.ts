/**
 * ezret v1 renderer: draws the plan from ezretV1Style.ts - flat two-colour screens cut with a short
 * cross-dissolve, a serif italic line typing in syllable by syllable with a horizontal smear, giant
 * squeezed capitals slammed / built up / outlined and filled in with a vertical stretch, a white
 * halo on the light screen, a few percent of background flicker, a slow camera weave, the small
 * "@handle" under a finished line and the fade of the last word to black.
 *
 * Everything is a function of the lyric clock (no state carried between frames), so the preview and
 * the export draw the same frame for the same time. A frame costs: one background fill, a handful of
 * fillText calls (plus a blurred copy for the halo) and, on the two frames of a cut, two full-frame
 * layers composited with a cross-dissolve.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { canvasFontReady } from './fonts';
import { scratchCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { withResolvedWatermark } from './watermarkCreator';
import { noteTikTokAnchor } from './tiktokWatermark';
import { beatInvertSettings, drawGapSymbol, instrGapAt, instrGapPlan, styleLyricFlipAt } from './beatInvert';
import {
  EZRET_GEOM,
  EZRET_WM_FAMILY,
  ezretBigFace,
  ezretBigFit,
  ezretColors,
  ezretCutAt,
  ezretCutLead,
  ezretEndFadeAt,
  ezretFillStretch,
  ezretFlicker,
  ezretIntroProgress,
  ezretLandingK,
  ezretLineFace,
  ezretPlanKey,
  ezretStateAt,
  ezretV1Settings,
  ezretV1GapSymbolPlace,
  ezretWeave,
  planEzret,
  type EzretFace,
  type EzretPlan,
  type EzretState,
  type EzretV1Settings,
} from './ezretV1Style';

export interface EzretV1FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric clock (timing offset applied). */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
  /** Song beats (seconds) for the instrumental beat invert. */
  beats?: readonly number[] | null;
}

type Ctx = (CanvasRenderingContext2D | ScratchCtx) & { letterSpacing?: string; filter?: string };

// ---- caches ----------------------------------------------------------------------------------------

let settingsCache: { src: unknown; s: EzretV1Settings } | null = null;
function settingsFor(style: LyricStyleConfig): EzretV1Settings {
  if (settingsCache && settingsCache.src === style.ezretV1 && style.ezretV1) return settingsCache.s;
  const s = ezretV1Settings(style);
  settingsCache = { src: style.ezretV1, s };
  return s;
}

let planCache: { lyrics: LyricLine[]; key: string; plan: EzretPlan } | null = null;
function planFor(lyrics: LyricLine[], s: EzretV1Settings, durationSec: number): EzretPlan {
  const key = ezretPlanKey(s, durationSec);
  if (planCache && planCache.lyrics === lyrics && planCache.key === key) return planCache.plan;
  const plan = planEzret(lyrics, s, durationSec);
  planCache = { lyrics, key, plan };
  return plan;
}

const metricCache = new Map<string, number>();
function measure(ctx: Ctx, font: string, text: string): number {
  const k = font + '\u0000' + text;
  let w = metricCache.get(k);
  if (w === undefined) {
    ctx.save();
    ctx.font = font;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    w = ctx.measureText(text).width;
    ctx.restore();
    if (canvasFontReady(font)) {
      if (metricCache.size > 4000) metricCache.clear();
      metricCache.set(k, w);
    }
  }
  return w;
}

function fontStr(weight: number, px: number, family: string): string {
  return `${weight} ${px.toFixed(3)}px ${family}`;
}

/** Cap height of a face as a fraction of its em (measured on "H"). */
function capRatio(ctx: Ctx, face: EzretFace): number {
  const font = fontStr(face.weight, 100, face.family);
  const k = 'cap\u0000' + font;
  let r = metricCache.get(k);
  if (r === undefined) {
    ctx.save();
    ctx.font = font;
    const m = ctx.measureText('H');
    ctx.restore();
    r = m.actualBoundingBoxAscent > 1 ? m.actualBoundingBoxAscent / 100 : face.cap;
    if (canvasFontReady(font)) metricCache.set(k, r);
  }
  return r;
}

// ---- colours ---------------------------------------------------------------------------------------

function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
/** A colour times the frame's brightness flicker. */
function tint(hex: string, m: number): string {
  const [r, g, b] = hexRgb(hex);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v * m)));
  return `rgb(${c(r)},${c(g)},${c(b)})`;
}

function clean(text: string, style: LyricStyleConfig): string {
  return shouldBlurLyricWord(text, style.blurProfanity !== false) ? maskCurseWord(text) : text;
}

// ---- layers ----------------------------------------------------------------------------------------

interface Layer {
  canvas: ScratchCanvas | null;
  ctx: Ctx;
}
/** A transparent full-frame layer (falls back to the frame itself when no canvas can be made). */
function layer(key: string, main: Ctx, W: number, H: number): Layer {
  const sc = scratchCanvas(key, W, H);
  if (!sc) return { canvas: null, ctx: main };
  const c = sc.ctx as Ctx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.filter = 'none';
  c.clearRect(0, 0, W, H);
  return { canvas: sc.canvas, ctx: c };
}

// ---- serif line ------------------------------------------------------------------------------------

interface LineLayout {
  font: string;
  px: number;
  words: Array<{ text: string; x: number; w: number }>;
  total: number;
  x0: number;
  base: number;
  em: number;
}

function lineLayout(ctx: Ctx, text: string, s: EzretV1Settings, W: number, H: number): LineLayout {
  const face = ezretLineFace(s.lineFont);
  const em = EZRET_GEOM.lineEm * H * (s.smallSize / 100);
  const font = fontStr(face.weight, em, face.family);
  const parts = text.split(' ');
  const space = measure(ctx, font, ' ') + (s.wordSpacing / 100) * em;
  const widths = parts.map((t) => measure(ctx, font, t));
  const total = widths.reduce((a, b) => a + b, 0) + space * Math.max(0, parts.length - 1);
  const x0 = (W - total) / 2;
  let x = x0;
  const words = parts.map((t, i) => {
    const o = { text: t, x, w: widths[i] };
    x += widths[i] + space;
    return o;
  });
  return { font, px: em, words, total, x0, base: EZRET_GEOM.lineBase * H * (s.textY / 100), em };
}

function drawLineState(ctx: Ctx, W: number, H: number, st: EzretState, dt: number, t: number, s: EzretV1Settings, style: LyricStyleConfig, ink: string, halo: { sigma: number; alpha: number }, wmText: string) {
  const text = clean(st.text, style);
  const prev = clean(st.prevText, style);
  const L = lineLayout(ctx, text, s, W, H);
  const last = L.words[L.words.length - 1];
  if (!last) return;
  // the piece that landed with this state: the end of the line past `prev`
  let chunk = text.startsWith(prev) ? text.slice(prev.length).trim() : last.text;
  if (!chunk || !last.text.endsWith(chunk)) chunk = last.text;
  const prefix = last.text.slice(0, last.text.length - chunk.length);
  const chunkX = last.x + (prefix ? measure(ctx, L.font, prefix) : 0);
  const k = ezretLandingK(dt, 'line');
  const amt = s.blur / 100;

  const drawBase = (c: string, alpha: number) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = L.font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = c;
    for (let i = 0; i < L.words.length - 1; i++) ctx.fillText(L.words[i].text, L.words[i].x, L.base);
    if (prefix) ctx.fillText(prefix, last.x, L.base);
    if (k >= 1) ctx.fillText(chunk, chunkX, L.base);
    else {
      // a short smear: the piece blurred and nudged right for a frame, sharpening where it lands
      const sig = 0.012 * W * amt * (1 - k);
      ctx.save();
      if (sig > 0.3 && 'filter' in ctx) ctx.filter = `blur(${sig.toFixed(2)}px)`;
      ctx.globalAlpha = alpha * (1 - k) * 1.1;
      ctx.fillText(chunk, chunkX + 0.025 * W * amt * (1 - k), L.base);
      ctx.restore();
      ctx.fillText(chunk, chunkX, L.base);
    }
    ctx.restore();
  };

  if (halo.alpha > 0.002 && 'filter' in ctx) {
    ctx.save();
    ctx.filter = `blur(${halo.sigma.toFixed(2)}px)`;
    drawBase('#FFFFFF', halo.alpha);
    ctx.restore();
  }
  drawBase(ink, 1);

  if (st.wm && wmText) {
    const px = EZRET_GEOM.wmEm * H * (s.wmSize / 100);
    const base = L.base + EZRET_GEOM.wmDrop * H;
    ctx.save();
    ctx.font = fontStr(500, px, EZRET_WM_FAMILY);
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${(EZRET_GEOM.wmTrack * px).toFixed(2)}px`;
    ctx.textAlign = st.wmSide === 'left' ? 'left' : 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = ink;
    ctx.fillText(wmText, st.wmSide === 'left' ? L.x0 : L.x0 + L.total, base);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    ctx.restore();
  }
  noteTikTokAnchor(null, { x: L.x0, y: L.base, cap: L.em * 0.72, screen: st.index, start: st.t, end: st.until, box: { x0: L.x0, y0: L.base - L.em * 0.72, x1: L.x0 + L.total, y1: L.base } });
}

// ---- giant words -----------------------------------------------------------------------------------

interface BigLayout {
  font: string;
  px: number;
  cap: number;
  cy: number;
  base: number;
  cx: number;
  /** Text x inside the squeezed space (textAlign left). */
  tx: number;
  natW: number;
  sx: number;
  long: boolean;
  outline: number;
}

function bigLayout(ctx: Ctx, word: string, s: EzretV1Settings, W: number, H: number): BigLayout {
  const face = ezretBigFace(s.bigFont);
  const cr = capRatio(ctx, face);
  const size = s.bigSize / 100;
  let cap = EZRET_GEOM.bigCap * H * size;
  let px = cap / cr;
  let font = fontStr(face.weight, px, face.family);
  let natW = measure(ctx, font, word);
  let fit = ezretBigFit(natW, W, s, face.squeeze);
  if (fit.long) {
    cap = EZRET_GEOM.bigCapLong * H * size;
    px = cap / cr;
    font = fontStr(face.weight, px, face.family);
    natW = measure(ctx, font, word);
    fit = { sx: (EZRET_GEOM.bigMaxW * W) / Math.max(1, natW), long: true };
  }
  const cy = (fit.long ? EZRET_GEOM.bigCyLong : EZRET_GEOM.bigCy) * H * (s.textY / 100);
  const cx = W / 2;
  return {
    font,
    px,
    cap,
    cy,
    base: cy + cap / 2,
    cx,
    tx: cx - natW / 2,
    natW,
    sx: fit.sx,
    long: fit.long,
    outline: EZRET_GEOM.outline * H * (s.outlineWidth / 100),
  };
}

/** Runs `fn` in the giant word's squeezed space, stretched vertically by `sy` about its centre. */
function withBig(ctx: Ctx, L: BigLayout, sy: number, fn: (c: Ctx) => void) {
  ctx.save();
  ctx.translate(L.cx, L.cy);
  ctx.scale(L.sx, sy);
  ctx.translate(-L.cx, -L.cy);
  fn(ctx);
  ctx.restore();
}

function drawSlamState(ctx: Ctx, W: number, H: number, st: EzretState, dt: number, s: EzretV1Settings, style: LyricStyleConfig, ink: string, halo: { sigma: number; alpha: number }) {
  const word = clean(st.text, style);
  if (!word) return;
  const L = bigLayout(ctx, word, s, W, H);
  const k = ezretLandingK(dt, 'slam');
  const amt = s.blur / 100;
  const styleText = (c: Ctx, alpha: number, sy: number, dy: number) => {
    c.save();
    c.globalAlpha = alpha;
    c.font = L.font;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.fillStyle = ink;
    withBig(c, L, sy, (g) => g.fillText(word, L.tx, L.base + dy / sy));
    c.restore();
  };
  const haloDraw = (c: Ctx) => {
    c.save();
    c.font = L.font;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.fillStyle = '#FFFFFF';
    withBig(c, L, 1, (g) => g.fillText(word, L.tx, L.base));
    c.restore();
  };
  if (halo.alpha > 0.002 && 'filter' in ctx) {
    ctx.save();
    ctx.filter = `blur(${halo.sigma.toFixed(2)}px)`;
    ctx.globalAlpha = halo.alpha;
    haloDraw(ctx);
    ctx.restore();
  }
  if (k >= 1) styleText(ctx, 1, 1, 0);
  else {
    // landing: the word drops in stretched tall, streaked down its height, sharpening within a frame
    const sy = 1 + EZRET_GEOM.slamStretch * amt * (1 - k) * (1 - k);
    const rows = EZRET_GEOM.streakRows;
    const span = L.cap * 0.09 * amt * (1 - k);
    const sig = 0.008 * H * amt * (1 - k);
    ctx.save();
    if (sig > 0.3 && 'filter' in ctx) ctx.filter = `blur(${sig.toFixed(2)}px)`;
    for (let r = 0; r < rows; r++) {
      const fy = (r / (rows - 1)) * 2 - 1;
      styleText(ctx, 1 - Math.pow(1 - 0.98, 1 / rows), sy, fy * span);
    }
    ctx.restore();
  }
  const halfW = (L.natW * L.sx) / 2;
  noteTikTokAnchor(null, { x: L.cx - halfW, y: L.base, cap: L.cap, screen: st.index, start: st.t, end: st.until, box: { x0: L.cx - halfW, y0: L.cy - L.cap / 2, x1: L.cx + halfW, y1: L.cy + L.cap / 2 } });
}

function drawFillState(ctx: Ctx, W: number, H: number, st: EzretState, dt: number, s: EzretV1Settings, style: LyricStyleConfig, ink: string, halo: { sigma: number; alpha: number }) {
  // The whole word is always on screen as an outline; only the syllable that lands now is solid.
  const full = clean(st.prevText, style);
  const piece = clean(st.text, style);
  if (!full) return;
  const L = bigLayout(ctx, full, s, W, H);
  const k = ezretLandingK(dt, 'fill');
  const amt = s.blur / 100;
  const sy = ezretFillStretch(dt, s.stretch);
  const lw = L.outline / Math.sqrt(Math.max(0.2, L.sx));
  const outline = (c: Ctx, color: string, alpha: number) => {
    c.save();
    c.globalAlpha = alpha;
    c.font = L.font;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.strokeStyle = color;
    c.lineWidth = lw;
    c.lineJoin = 'round';
    withBig(c, L, 1, (g) => g.strokeText(full, L.tx, L.base));
    c.restore();
  };
  // the landing syllable sits at its own offset inside the word (measured in the squeezed space)
  const pieceX = L.tx + (st.at > 0 ? measure(ctx, L.font, full.slice(0, st.at)) : 0);
  const fillAt = (c: Ctx, color: string, alpha: number, dx: number, dy: number, syMul: number) => {
    if (!piece) return;
    c.save();
    c.globalAlpha = alpha;
    c.font = L.font;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.fillStyle = color;
    withBig(c, L, syMul, (g) => g.fillText(piece, pieceX + dx / L.sx, L.base + dy / syMul));
    c.restore();
  };
  if (halo.alpha > 0.002 && 'filter' in ctx) {
    ctx.save();
    ctx.filter = `blur(${halo.sigma.toFixed(2)}px)`;
    outline(ctx, '#FFFFFF', halo.alpha);
    fillAt(ctx, '#FFFFFF', halo.alpha, 0, 0, sy);
    ctx.restore();
  }
  outline(ctx, ink, 1);
  if (k >= 1) fillAt(ctx, ink, 1, 0, 0, 1);
  else {
    // landing: the syllable arrives stretched tall and streaked down its height, settling in a frame
    const rows = EZRET_GEOM.streakRows;
    const span = (sy - 1) * L.cap * 0.45 * (1 - k);
    const sig = 0.012 * H * amt * (1 - k);
    ctx.save();
    if (sig > 0.3 && 'filter' in ctx) ctx.filter = `blur(${sig.toFixed(2)}px)`;
    for (let r = 0; r < rows; r++) {
      const fy = (r / (rows - 1)) * 2 - 1;
      fillAt(ctx, ink, 1 - Math.pow(1 - 0.98, 1 / rows), 0, fy * span, sy);
    }
    ctx.restore();
  }
  const halfW = (L.natW * L.sx) / 2;
  noteTikTokAnchor(null, { x: L.cx - halfW, y: L.base, cap: L.cap, screen: st.index, start: st.t, end: st.until, box: { x0: L.cx - halfW, y0: L.cy - L.cap / 2, x1: L.cx + halfW, y1: L.cy + L.cap / 2 } });
}
// ---- one screen ------------------------------------------------------------------------------------

function drawContent(ctx: Ctx, W: number, H: number, st: EzretState, t: number, s: EzretV1Settings, style: LyricStyleConfig, plan: EzretPlan, m: number, wmText: string) {
  const col = ezretColors(s);
  const light = st.bg === 'light';
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.fillStyle = tint(light ? col.light : col.dark, m);
  ctx.fillRect(0, 0, W, H);
  ctx.restore();

  // the flicker dips the background only: the text ink keeps its full colour (as in the reference)
  const ink = light ? col.inkLight : col.inkDark;
  const haloAmt = s.halo / 100;
  // the white halo only shows on the light screen (on black the reference letters have a crisp edge)
  const bigHalo = light ? { sigma: EZRET_GEOM.halo * H, alpha: 0.16 * haloAmt } : { sigma: EZRET_GEOM.halo * H * 0.3, alpha: 0 };
  const lineHalo = light ? { sigma: EZRET_GEOM.halo * H * 0.75, alpha: 0.12 * haloAmt } : { sigma: EZRET_GEOM.halo * H * 0.22, alpha: 0.1 * haloAmt };

  const wv = ezretWeave(t, s.seed, s.weave);
  const ef = ezretEndFadeAt(plan, t);
  const endK = 1 - 0.04 * ef;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.translate(W / 2 + wv.dx * W, H / 2 + wv.dy * H);
  ctx.scale(wv.k * endK, wv.k * endK);
  ctx.translate(-W / 2, -H / 2);
  const dt = t - st.t;
  if (st.kind === 'line') drawLineState(ctx, W, H, st, dt, t, s, style, ink, lineHalo, wmText);
  else if (st.kind === 'slam') drawSlamState(ctx, W, H, st, dt, s, style, ink, bigHalo);
  else drawFillState(ctx, W, H, st, dt, s, style, ink, bigHalo);
  ctx.restore();
}

// ---- frame -----------------------------------------------------------------------------------------

export function renderEzretV1Frame(o: EzretV1FrameInput) {
  const main = o.ctx as Ctx;
  const W = o.width;
  const H = o.height;
  const t = o.timeSec;
  const style = o.style;
  const s = settingsFor(style);
  const plan = planFor(Array.isArray(o.lyrics) ? o.lyrics : [], s, o.durationSec);
  const wmText = s.wmShow ? withResolvedWatermark(s, style).wmText.trim() : '';
  main.save();
  main.setTransform(1, 0, 0, 1, 0, 0);
  main.globalAlpha = 1;
  main.globalCompositeOperation = 'source-over';
  main.filter = 'none';
  main.fillStyle = '#000000';
  main.fillRect(0, 0, W, H);
  // 2026-12-30 Instrumental beat invert (beatInvert.ts): in an instrumental gap (before the first
  // lyric, between sung lines, after the last) the screen flips light / dark on the song's beats
  // and shows the picked symbol, in the same two colours the lyrics use
  const bi = beatInvertSettings(style);
  if ((bi.beatOn || bi.symOn) && s.flip) {
    const lines = Array.isArray(o.lyrics) ? o.lyrics : [];
    const gp = instrGapPlan(lines, o.durationSec, bi, o.beats ?? null, { every: bi.every, offsetMs: bi.offsetMs, minGap: bi.minGap, beatOn: bi.beatOn });
    const gs = instrGapAt(gp, t);
    if (gs) {
      const col = ezretColors(s);
      const light = gs.parity ? !s.startLight : s.startLight;
      const m = ezretFlicker(t, s.seed, s.flicker);
      main.fillStyle = tint(light ? col.light : col.dark, m);
      main.fillRect(0, 0, W, H);
      if (bi.symOn) {
        // the style's text centre (giant word centre, shifted by textY), sized against the frame height
        const gp = ezretV1GapSymbolPlace(s, W, H);
        drawGapSymbol(main, gp.cx, gp.cy, gp.unit, gs, t, bi, light ? col.inkLight : col.inkDark);
      }
      main.restore();
      return;
    }
  }
  const k = ezretStateAt(plan, t);
  if (k < 0) {
    main.restore();
    return;
  }
  const m = ezretFlicker(t, s.seed, s.flicker);
  // The cut into a state starts transLead s BEFORE its time (an instant cut starts right at it), so
  // at t the newest state already under way is the last one whose time is <= t + lead.
  const lead = ezretCutLead(s);
  let j = k;
  while (j + 1 < plan.states.length && plan.states[j + 1].t <= t + lead + 1e-9) j++;
  let st = plan.states[j];
  // Flip on lyrics (beatInvert lyricMode): every line or every word swaps the light / dark screen
  if (bi.lyricMode !== 'off') {
    const lf = styleLyricFlipAt(style, Array.isArray(o.lyrics) ? o.lyrics : [], t);
    if (lf) st = { ...st, bg: lf.parity ? 'light' : 'dark' };
  }
  if (j === 0) {
    const p = ezretIntroProgress(t, plan.first);
    if (p < 1) {
      const B = layer('ezret-b', main, W, H);
      drawContent(B.ctx, W, H, st, t, s, style, plan, m, wmText);
      main.save();
      main.globalAlpha = p;
      if (B.canvas) main.drawImage(B.canvas, 0, 0, W, H);
      main.restore();
    } else drawContent(main, W, H, st, t, s, style, plan, m, wmText);
  } else {
    let prev = plan.states[j - 1];
    if (bi.lyricMode !== 'off') {
      const lf = styleLyricFlipAt(style, Array.isArray(o.lyrics) ? o.lyrics : [], t);
      if (lf) prev = { ...prev, bg: lf.parity ? 'light' : 'dark' };
    }
    const p = ezretCutAt(t, st.t, s);
    if (p >= 1) drawContent(main, W, H, st, t, s, style, plan, m, wmText);
    else if (s.cutMode === 'instant') drawContent(main, W, H, prev, t, s, style, plan, m, wmText);
    else {
      const A = layer('ezret-a', main, W, H);
      const B = layer('ezret-b', main, W, H);
      drawContent(A.ctx, W, H, prev, t, s, style, plan, m, wmText);
      drawContent(B.ctx, W, H, st, t, s, style, plan, m, wmText);
      if (!A.canvas || !B.canvas) {
        drawContent(main, W, H, st, t, s, style, plan, m, wmText);
      } else {
        main.save();
        // the outgoing screen first, then the same screen softened (its own border stays covered) ...
        main.drawImage(A.canvas, 0, 0, W, H);
        const b = 0.012 * H * (1 - p);
        if (b > 0.3 && 'filter' in main) main.filter = `blur(${b.toFixed(2)}px)`;
        main.drawImage(A.canvas, 0, 0, W, H);
        main.filter = 'none';
        // ... then the new screen fading in over it
        main.globalAlpha = p;
        main.drawImage(B.canvas, 0, 0, W, H);
        main.restore();
      }
    }
  }
  const ef = ezretEndFadeAt(plan, t);
  if (ef > 0) {
    main.save();
    main.globalAlpha = ef;
    main.fillStyle = '#000000';
    main.fillRect(0, 0, W, H);
    main.restore();
  }
  main.restore();
}
