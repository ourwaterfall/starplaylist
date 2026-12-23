/**
 * vibey v1 renderer: espresso / greige (or any of the colour combos) hard-cutting on every word, a
 * star intro, giant condensed words (sliding in at first), script words over a transparent giant
 * word, typed lines zooming in, condensed stacks, single words, italic lines and 3-row serif blocks
 * fading in word by word. Rules, timings and measurements live in vibeyV1Style.ts (pure, tested).
 *
 * Cheap: one background fill, a few fillText calls per frame; a blur filter only on a fading word's
 * first few frames. Every position is fractional (sub-pixel) and every motion is a smooth function
 * of the lyric clock, so the preview and the export draw the same frame for the same time.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { canvasFontReady } from './fonts';
import {
  VIBEY_FONT,
  buildVibeyPlan,
  vibeyBgLight,
  vibeyBigFit,
  vibeyColors,
  vibeyFadeAt,
  vibeyFontPxScale,
  vibeyHash,
  vibeyIntroPaper,
  vibeyLineZoom,
  vibeyScriptFamily,
  vibeyScriptZoomScale,
  vibeySegAt,
  vibeySlideOffset,
  vibeySlideProgress,
  vibeyStackZoom,
  vibeyMix,
  vibeyStarAt,
  vibeyStarPoints,
  vibeyWordInAt,
  VIBEY_POSE_REST,
  vibeyTypedFraction,
  vibeyTypedLetters,
  vibeyV1Settings,
  vibeyWordAt,
  vibeyWrapRows,
  vibeyFadeLayout,
  vibeyIsShortWord,
  vibeyItalicRowTilts,
  vibeyRowAt,
  vibeySplitTwo,
  VIBEY_EVX_TILT_SEC,
  smoothstep,
  type VibeyColors,
  type VibeyPlan,
  type VibeySeg,
  type VibeyV1Settings,
} from './vibeyV1Style';
import { withResolvedWatermark } from './watermarkCreator';
import { EVX_FOCAL, evxProject, evxTilt, type EvxTilt } from './evxStyle';
import { scratchCanvas } from './scratchCanvas';
import { vibeyIntroFrame, type VibeyIntroItem } from './vibeyIntro';
import { vibeySymbol, vibeySymbolGeo, type VibeySymbolDef } from './vibeySymbols';
import type { VibeyWordInPose } from './vibeyV1Style';

export interface VibeyV1FrameInput {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Lyric clock (timing offset applied). */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  durationSec: number;
  exporting?: boolean;
}

// ---- caches ----------------------------------------------------------------------------------------

let settingsCache: { src: unknown; s: VibeyV1Settings } | null = null;
function settingsFor(style: LyricStyleConfig): VibeyV1Settings {
  if (settingsCache && settingsCache.src === style.vibeyV1 && style.vibeyV1) return settingsCache.s;
  const s = vibeyV1Settings(style);
  settingsCache = { src: style.vibeyV1, s };
  return s;
}

let planCache: { lyrics: LyricLine[]; key: string; plan: VibeyPlan } | null = null;
function planFor(lyrics: LyricLine[], s: VibeyV1Settings, durationSec: number): VibeyPlan {
  const key = [
    s.only, s.wBig, s.wScript, s.wType, s.wStack, s.wSingle, s.wItalic, s.wFade, s.scriptInBig, s.maxWords,
    s.slideWords, s.slideAfterGapSec, s.scriptZoom, s.flipOnWords, s.intro, s.seed, Math.round(durationSec * 10),
  ].join('|');
  if (planCache && planCache.lyrics === lyrics && planCache.key === key) return planCache.plan;
  const plan = buildVibeyPlan(lyrics, s, durationSec);
  planCache = { lyrics, key, plan };
  return plan;
}

type Ctx = CanvasRenderingContext2D & { letterSpacing?: string };

const widthCache = new Map<string, number>();
function measure(ctx: Ctx, font: string, text: string, spacing = '0px'): number {
  const k = font + '\u0000' + spacing + '\u0000' + text;
  let w = widthCache.get(k);
  if (w === undefined) {
    ctx.font = font;
    if ('letterSpacing' in ctx) ctx.letterSpacing = spacing;
    w = ctx.measureText(text).width;
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    // never cache a fallback face's width (fonts still loading on a slow phone)
    if (canvasFontReady(font)) {
      if (widthCache.size > 6000) widthCache.clear();
      widthCache.set(k, w);
    }
  }
  return w;
}

const REF = 100; // measuring size (px)

function fontStr(weight: number, px: number, family: string, italic = false): string {
  return `${italic ? 'italic ' : ''}${weight} ${px.toFixed(3)}px ${family}`;
}

function clean(text: string, style: LyricStyleConfig): string {
  return shouldBlurLyricWord(text, style.blurProfanity !== false) ? maskCurseWord(text) : text;
}
function lineText(text: string, s: VibeyV1Settings, style: LyricStyleConfig): string {
  return clean(s.lineCase === 'lower' ? text.toLowerCase() : text, style);
}
function bigText(text: string, style: LyricStyleConfig): string {
  return clean(text, style).toUpperCase();
}

interface Paint {
  light: boolean;
  bg: string;
  text: string;
  script: string;
  ghost: string;
}
function paintFor(c: VibeyColors, light: boolean): Paint {
  return light
    ? { light, bg: c.light, text: c.textOnLight, script: c.scriptOnLight, ghost: c.ghostOnLight }
    : { light, bg: c.dark, text: c.textOnDark, script: c.scriptOnDark, ghost: c.ghostOnDark };
}

// ---- pieces --------------------------------------------------------------------------------------------

/** Traces a symbol's outline (unit box) as the current path. */
function traceSymbol(ctx: Ctx, sym: VibeySymbolDef) {
  ctx.beginPath();
  for (const c of sym.cmds) {
    if (c[0] === 'M') ctx.moveTo(c[1], c[2]);
    else if (c[0] === 'L') ctx.lineTo(c[1], c[2]);
    else if (c[0] === 'C') ctx.bezierCurveTo(c[1], c[2], c[3], c[4], c[5], c[6]);
    else ctx.closePath();
  }
}

/** RGB-split colours of the glitch intro / word entry, leaning on the ink. */
const splitA = (ink: string) => vibeyMix(ink, '#FF2D55', 0.85);
const splitB = (ink: string) => vibeyMix(ink, '#00E5FF', 0.85);

function drawIntroItem(ctx: Ctx, it: VibeyIntroItem, S: number, colours: { ink: string; paper: string }) {
  if (it.alpha <= 0.001 || it.scale <= 0.05) return;
  const sym = vibeySymbol(it.sym);
  const colour = it.ink === 'paper' ? colours.paper : it.ink === 'accentA' ? splitA(colours.ink) : it.ink === 'accentB' ? splitB(colours.ink) : colours.ink;
  ctx.save();
  ctx.globalAlpha = Math.min(1, it.alpha);
  if (it.blur > 0.4 && 'filter' in ctx) ctx.filter = `blur(${it.blur.toFixed(2)}px)`;
  ctx.translate(it.x, it.y);
  ctx.rotate(it.rot);
  ctx.scale(it.scale * it.sx, it.scale * it.sy);
  traceSymbol(ctx, sym);
  if (it.trace !== undefined && it.trace < 1 + 1e-9 && (it.fill ?? 1) < 1) {
    // "draw on": the outline traced so far, then the fill fading in
    const len = vibeySymbolGeo(sym).perimeter;
    ctx.strokeStyle = colour;
    ctx.lineWidth = Math.max(0.035, (0.006 * S) / Math.max(1e-3, it.scale));
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    if ('setLineDash' in ctx) {
      ctx.setLineDash([len * it.trace, len * 2]);
      ctx.lineDashOffset = 0;
    }
    if (it.trace > 0) ctx.stroke();
    if ('setLineDash' in ctx) ctx.setLineDash([]);
    if ((it.fill ?? 0) > 0) {
      ctx.globalAlpha = Math.min(1, it.alpha) * (it.fill ?? 0);
      ctx.fillStyle = colour;
      ctx.fill(sym.rule);
    }
  } else {
    ctx.fillStyle = colour;
    ctx.fill(sym.rule);
  }
  if (it.blur > 0.4 && 'filter' in ctx) ctx.filter = 'none';
  ctx.restore();
}

/** The intro: paper, then the chosen symbols animating in, until the main one covers the frame. */
function drawIntro(ctx: Ctx, W: number, H: number, t: number, plan: VibeyPlan, c: VibeyColors, s: VibeyV1Settings) {
  const paper = vibeyIntroPaper(c);
  const dur = s.introSec > 0 ? Math.min(s.introSec, plan.introEnd) : plan.introEnd;
  const t0 = plan.introEnd - dur;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);
  if (t < t0) return;
  const f = vibeyIntroFrame({ anim: s.introAnim, symbols: s.introSymbols, mix: s.introMix, seed: s.seed, size: s.introSize }, t - t0, dur, W, H);
  if (f.covered) {
    ctx.fillStyle = c.dark;
    ctx.fillRect(0, 0, W, H);
    return;
  }
  if (s.introAnim === 'reference' && f.items.length === 1 && f.items[0].sym === 'star5') {
    // the reference star, drawn from its corner points exactly as it always was
    const star = vibeyStarAt(t - t0, dur, W, H);
    const pts = vibeyStarPoints(W / 2, H / 2, star.r, star.rot);
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
    ctx.fillStyle = c.dark;
    ctx.fill();
    return;
  }
  const S = Math.min(W, H);
  for (const it of f.items) drawIntroItem(ctx, it, S, { ink: c.dark, paper });
}

/**
 * Draws a word with its entry pose about (cx, cy); h = the word's height, wordW its width (px). `draw(colour)` draws
 * it at rest in the given colour (undefined = its own).
 */
function withPose(ctx: Ctx, pose: VibeyWordInPose, cx: number, cy: number, h: number, wordW: number, ink: string, draw: (colour?: string) => void) {
  if (pose.alpha <= 0.001 || pose.scale <= 0.001 || pose.reveal <= 0) return;
  ctx.save();
  if (pose.reveal < 1) {
    ctx.beginPath();
    // wipe: left to right across the word (a touch wider for its edges)
    const x0 = cx - wordW / 2 - 0.05 * h;
    ctx.rect(x0 - 1e5, -1e5, 1e5 + (wordW + 0.1 * h) * pose.reveal, 2e5);
    ctx.clip();
  }
  ctx.translate(cx + pose.dx * h, cy + pose.dy * h);
  ctx.rotate(pose.rot);
  ctx.scale(pose.scale * pose.sx, pose.scale * pose.sy);
  ctx.translate(-cx, -cy);
  const blur = pose.blur * h;
  if (blur > 0.4 && 'filter' in ctx) ctx.filter = `blur(${blur.toFixed(2)}px)`;
  if (pose.split > 0.002) {
    const d = pose.split * h;
    ctx.globalAlpha = 0.75 * pose.alpha;
    ctx.save();
    ctx.translate(-d, 0);
    draw(splitA(ink));
    ctx.restore();
    ctx.save();
    ctx.translate(d, 0);
    draw(splitB(ink));
    ctx.restore();
  }
  ctx.globalAlpha = pose.alpha;
  draw();
  if (blur > 0.4 && 'filter' in ctx) ctx.filter = 'none';
  ctx.restore();
}

function drawFlicker(ctx: Ctx, W: number, H: number, t: number, s: VibeyV1Settings, light: boolean) {
  if (s.flicker <= 0) return;
  const f = Math.floor(t * 30 + 1e-6);
  const h = vibeyHash(77, f);
  // reference: dark frames 14 <-> 21 of 255, light frames 199 <-> 202
  const a = (s.flicker / 100) * (light ? 0.012 : 0.028) * h;
  if (a < 0.002) return;
  ctx.globalAlpha = Math.min(0.2, a);
  ctx.fillStyle = light ? '#000000' : '#FFFFFF';
  ctx.fillRect(0, 0, W, H);
  ctx.globalAlpha = 1;
}

function centerY(H: number, frac: number, s: VibeyV1Settings): number {
  return H * (frac + (s.textY - 50) / 100);
}

/** One big Bebas word (plain), maybe sliding in. */
function drawBigWord(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, k: number, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const w = seg.words[k];
  const txt = bigText(w.text, style);
  const fam = VIBEY_FONT.big.family;
  const natW = measure(ctx, fontStr(400, REF, fam), txt) / (REF * VIBEY_FONT.big.cap);
  const fit = vibeyBigFit(natW, W, H, s);
  const px = fit.cap / VIBEY_FONT.big.cap;
  const wpx = natW * fit.cap * fit.sx;
  // cap centre 0.517 H: the reference ink sits at 101..643 px at 720p
  const cy = centerY(H, 0.517, s);
  const base = cy + fit.cap / 2;
  let dx = 0;
  let dy = 0;
  if (w.slide !== undefined) {
    const u = (t - w.start) / Math.max(0.05, s.slideSec);
    if (u < 1) {
      const o = vibeySlideOffset(w.slide, vibeySlideProgress(u), { x0: W / 2 - wpx / 2, x1: W / 2 + wpx / 2, y0: base - fit.cap, y1: base }, W, H);
      dx = o.dx;
      dy = o.dy;
    }
  }
  const paint = (colour?: string) => {
    ctx.save();
    ctx.translate(W / 2 + dx, base + dy);
    ctx.scale(fit.sx, 1);
    ctx.font = fontStr(400, px, fam);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = colour ?? p.text;
    ctx.fillText(txt, 0, 0);
    ctx.restore();
  };
  // a sliding word keeps its slide; any other word takes the chosen entry
  const pose = w.slide !== undefined ? null : vibeyWordInAt(s.wordIn, t - w.start, s.wordInSec, seg.index * 31 + k);
  if (pose && pose !== VIBEY_POSE_REST) withPose(ctx, pose, W / 2, base - fit.cap / 2, fit.cap, wpx, p.text, paint);
  else paint();
}

/** Transparent big word + the same word in script across it (maybe zooming in). */
function drawScriptWord(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, k: number, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const w = seg.words[k];
  const big = bigText(w.text, style);
  const fam = VIBEY_FONT.big.family;
  const natW = measure(ctx, fontStr(400, REF, fam), big) / (REF * VIBEY_FONT.big.cap);
  const fit = vibeyBigFit(natW, W, H, s, s.ghostSize / 100);
  const px = fit.cap / VIBEY_FONT.big.cap;
  const ghostW = natW * fit.cap * fit.sx;
  const cy = centerY(H, 0.505, s);
  const base = cy + fit.cap / 2;

  const script = lineText(w.text, s, style);
  const sFam = vibeyScriptFamily(s.scriptFont);
  const sNat = Math.max(1e-3, measure(ctx, fontStr(400, REF, sFam), script) / REF); // width per em
  const k100 = s.scriptSize / 100;
  let em = ((0.64 * ghostW) / sNat) * k100;
  em = Math.min(0.75 * fit.cap * k100, Math.max(0.4 * fit.cap * k100, em));
  if (em * sNat > W * 0.96) em = (W * 0.96) / sNat;
  const sCy = cy - 0.064 * fit.cap;
  const sBase = sCy + (VIBEY_FONT.script.asc * em) / 2;

  const paintScript = (colour?: string) => {
    ctx.save();
    if (w.zoom) {
      const u = (t - w.start) / Math.max(0.05, s.scriptZoomSec);
      if (u < 1) {
        const z = vibeyScriptZoomScale(u, s.scriptZoomFrom / 100);
        ctx.translate(W / 2, H / 2);
        ctx.scale(z, z);
        ctx.translate(-W / 2, -H / 2);
      }
    }
    // the transparent giant word
    ctx.save();
    ctx.globalAlpha *= s.ghostOpacity / 100;
    ctx.translate(W / 2, base);
    ctx.scale(fit.sx, 1);
    ctx.font = fontStr(400, px, fam);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = colour ?? p.ghost;
    ctx.fillText(big, 0, 0);
    ctx.restore();
    // the script word across it
    ctx.font = fontStr(400, em, sFam);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = colour ?? p.script;
    ctx.fillText(script, W / 2 + 0.008 * W, sBase);
    ctx.restore();
  };
  const pose = w.zoom ? VIBEY_POSE_REST : vibeyWordInAt(s.wordIn, t - w.start, s.wordInSec, seg.index * 31 + k);
  if (pose !== VIBEY_POSE_REST) {
    withPose(ctx, pose, W / 2, cy, fit.cap, Math.max(ghostW, em * sNat), p.text, paintScript);
    return;
  }
  paintScript();
}

/** One condensed word alone, centred and still. */
function drawSingle(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, k: number, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const txt = lineText(seg.words[k].text, s, style);
  const F = VIBEY_FONT.single;
  const S = vibeyFontPxScale(W, H);
  const perEm = (measure(ctx, fontStr(F.weight, REF, F.family), txt) / REF) * F.squeeze;
  let em = 0.204 * S * (s.singleSize / 100);
  if (perEm * em > 0.88 * W) em = (0.88 * W) / perEm;
  const cy = centerY(H, 0.505, s);
  const base = cy + (F.asc * em) / 2;
  const paint = (colour?: string) => {
    ctx.save();
    ctx.translate(W / 2, base);
    ctx.scale(F.squeeze, 1);
    ctx.font = fontStr(F.weight, em, F.family);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = colour ?? p.text;
    ctx.fillText(txt, 0, 0);
    ctx.restore();
  };
  const pose = vibeyWordInAt(s.wordIn, t - seg.words[k].start, s.wordInSec, seg.index * 31 + k);
  if (pose !== VIBEY_POSE_REST) withPose(ctx, pose, W / 2, cy, F.asc * em, perEm * em, p.text, paint);
  else paint();
}

/** Condensed rows stacking up, the block centred and growing. */
function drawStack(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const F = VIBEY_FONT.stack;
  const S = vibeyFontPxScale(W, H);
  const rows = seg.rows ?? seg.words.map((_, i) => [i]);
  const font100 = fontStr(F.weight, REF, F.family);
  const texts = seg.words.map((w) => lineText(w.text, s, style));
  const wordW = texts.map((x) => (measure(ctx, font100, x) / REF) * F.squeeze); // per em
  const spaceW = (measure(ctx, font100, ' ') / REF) * F.squeeze * 0.6;
  const rowW = rows.map((r) => r.reduce((a, i, j) => a + wordW[i] + (j ? spaceW : 0), 0));
  const pitch = 0.89;
  const rate = s.stackZoom / 100;
  const dur = Math.min(8, Math.max(0.2, seg.until - seg.start));
  const zEnd = vibeyStackZoom(dur, rate);
  let em0 = 0.0926 * S * (s.stackSize / 100);
  const hPerEm = (rows.length - 1) * pitch + F.asc + F.desc;
  const wPerEm = Math.max(...rowW);
  em0 = Math.min(em0, (0.9 * H) / (hPerEm * zEnd), (0.9 * W) / (wPerEm * zEnd));
  const z = vibeyStackZoom(t - seg.start, rate);
  const em = em0 * z;
  // rows ease in (0.08 s) so the block re-centres smoothly as it grows
  let nEff = 0;
  for (const r of rows) nEff += smoothstep((t - seg.words[r[0]].start) / 0.08);
  nEff = Math.max(1, nEff);
  const blockH = ((nEff - 1) * pitch + F.asc) * em;
  const cy = centerY(H, 0.493, s);
  const top = cy - blockH / 2;
  ctx.save();
  ctx.font = fontStr(F.weight, em, F.family);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.text;
  rows.forEach((r, ri) => {
    if (seg.words[r[0]].start > t + 1e-9) return;
    // the row's visible width eases as its words land (no jump when "i" joins "why")
    let visW = 0;
    r.forEach((i, j) => {
      // a row's first word is centred at once; a word joining it glides the row over 0.1 s
      const k = j === 0 ? (seg.words[i].start <= t + 1e-9 ? 1 : 0) : smoothstep((t - seg.words[i].start) / 0.1);
      visW += (wordW[i] + (j ? spaceW : 0)) * k;
    });
    const base = top + F.asc * em + ri * pitch * em;
    let x = W / 2 - (visW * em) / 2;
    r.forEach((i, j) => {
      if (j) x += spaceW * em;
      if (seg.words[i].start <= t + 1e-9) {
        ctx.save();
        ctx.translate(x, base);
        ctx.scale(F.squeeze, 1);
        ctx.fillText(texts[i], 0, 0);
        ctx.restore();
      }
      x += wordW[i] * em;
    });
  });
  ctx.restore();
}

/**
 * Type + zoom line (letters typing in) or the italic line (whole words), centred, zooming in.
 * A line too long for one row at the reference size is cut into balanced rows; with "one row at a
 * time" (default) each row replaces the last, restarting the zoom, otherwise rows stack up.
 * Italic lines with the evx tilt alternate a flat row and a row on an evxlyrics-style turned plane
 * (evxTilt / evxProject, shared with evxlyrics v1); a 4+ word italic line always makes both.
 */
function drawLine(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint, italic: boolean) {
  const F = italic ? VIBEY_FONT.italic : VIBEY_FONT.line;
  const S = vibeyFontPxScale(W, H);
  const font100 = fontStr(F.weight, REF, F.family, italic);
  const track = `${(F.tracking * REF).toFixed(2)}px`;
  const texts = seg.words.map((w) => lineText(w.text, s, style));
  const wordW = texts.map((x) => measure(ctx, font100, x, track) / REF);
  const spaceW = measure(ctx, font100, ' ') / REF;
  const amount = s.lineZoom / 100;
  const dur = Math.min(8, Math.max(0.2, seg.until - seg.start));
  const zEnd = vibeyLineZoom(dur, amount);
  const want = (italic ? 0.0685 * (s.italicSize / 100) : 0.0735 * (s.lineSize / 100)) * S;
  const oneRow = s.oneRow;
  const tiltOn = oneRow && italic && s.italicTilt > 0;
  // one row like the reference while it fits the frame at its full zoom; a longer line (or a narrow,
  // portrait frame) is wrapped into up to 3 balanced rows rather than shrunk to a sliver
  const short = texts.map(vibeyIsShortWord);
  const rowWidth = (r: number[]) => r.reduce((a, i, j) => a + wordW[i] + (j ? spaceW : 0), 0);
  const fullW = rowWidth(texts.map((_, i) => i));
  let em0 = Math.min(want, (0.9 * W) / (fullW * zEnd));
  let rows: number[][] = [texts.map((_, i) => i)];
  if (tiltOn && texts.length >= 4) {
    // evx alternation: a 4+ word italic line is always a flat row, then a tilted one
    rows = vibeySplitTwo(wordW, spaceW, short);
    em0 = Math.min(want, (0.9 * W) / (Math.max(...rows.map(rowWidth)) * zEnd));
  }
  if (em0 < want * 0.7 && texts.length > 1) {
    let e = want;
    for (let tries = 0; tries < 30; tries++) {
      const r = vibeyWrapRows(wordW, spaceW, (0.9 * W) / (e * zEnd), 3, short);
      if (r && (!tiltOn || r.length > 1 || texts.length < 4)) {
        rows = r;
        em0 = e;
        break;
      }
      e *= 0.94;
    }
  }
  const rowStarts = rows.map((r) => seg.words[r[0]].start);
  const cur = oneRow ? vibeyRowAt(rowStarts, t) : -1;
  if (oneRow && cur < 0) return;
  // one row at a time: each row is a fresh line (its own zoom from its first word)
  const z = vibeyLineZoom(t - (oneRow ? rowStarts[cur] : seg.start), amount);
  const pitch = 1.18;
  let nEff = 0;
  if (oneRow) nEff = 1;
  else for (const r of rows) nEff += seg.words[r[0]].start <= t + 1e-9 ? (r === rows[0] ? 1 : smoothstep((t - seg.words[r[0]].start) / 0.08)) : 0;
  nEff = Math.max(1, nEff);
  const cy = centerY(H, 0.503, s);
  // italic: a hair of stroke in the text colour gives the reference's heavier bold italic
  const stroke = 'stroke' in F ? F.stroke * em0 : 0;
  // the asc..baseline block of the rows shown so far is centred (one row: as the reference)
  const top = -(((nEff - 1) * pitch + F.asc) * em0) / 2;
  const visWOf = (r: number[]) => {
    // visible width (continuous: a typing word counts by its typed fraction; italic: a row's first
    // word is centred at once, a later word glides the row over 0.08 s)
    let visW = 0;
    r.forEach((i, j) => {
      const w = seg.words[i];
      if (w.start > t + 1e-9) return;
      const f = italic ? (j === 0 ? 1 : smoothstep((t - w.start) / 0.08)) : vibeyTypedFraction({ ...w, text: texts[i] }, t, s.typeCps);
      visW += (wordW[i] + (j ? spaceW : 0)) * f;
    });
    return visW;
  };
  /** Draws the rows (in line space: origin at the line centre, 1 unit = 1 px before the zoom). */
  const paint = (c: Ctx) => {
    c.font = fontStr(F.weight, em0, F.family, italic);
    if ('letterSpacing' in c) c.letterSpacing = `${(F.tracking * em0).toFixed(3)}px`;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    c.fillStyle = p.text;
    if (stroke > 0) {
      c.strokeStyle = p.text;
      c.lineWidth = stroke;
      c.lineJoin = 'round';
    }
    rows.forEach((r, ri) => {
      if (seg.words[r[0]].start > t + 1e-9) return;
      if (oneRow && ri !== cur) return;
      const base = top + F.asc * em0 + (oneRow ? 0 : ri) * pitch * em0;
      let x = -(visWOf(r) * em0) / 2;
      r.forEach((i, j) => {
        const w = seg.words[i];
        if (w.start > t + 1e-9) return;
        if (j) x += spaceW * em0;
        const txt = texts[i];
        const shown = italic ? txt : Array.from(txt).slice(0, vibeyTypedLetters({ ...w, text: txt }, t, s.typeCps)).join('');
        if (stroke > 0) c.strokeText(shown, x, base);
        c.fillText(shown, x, base);
        x += wordW[i] * em0;
      });
    });
    if ('letterSpacing' in c) c.letterSpacing = '0px';
  };
  if (tiltOn && vibeyItalicRowTilts(cur, rows.length, seg.alt ?? 0)) {
    const rowEnd = cur + 1 < rows.length ? rowStarts[cur + 1] : seg.until;
    if (drawTiltedRow(ctx, W, H, cy, z, em0, F.asc, 'desc' in F ? F.desc : 0.25, rowWidth(rows[cur]) * em0, t - rowStarts[cur], rowEnd - rowStarts[cur], s.italicTilt, paint)) return;
  }
  ctx.save();
  ctx.translate(W / 2, cy);
  ctx.scale(z, z);
  paint(ctx);
  ctx.restore();
}

/**
 * Draws one italic row on an evxlyrics v1 style turned plane: the row is painted flat into a scratch
 * canvas, then mapped through the same perspective as evxlyrics (evxTilt's turn: starts flat at the
 * row's first word, gathers speed, keeps drifting to the cut) in narrow vertical strips, the near
 * side bigger. A row that would leave the frame at its full turn is scaled down a little. Returns
 * false when no scratch canvas can be made (the row is then drawn flat).
 */
function drawTiltedRow(
  ctx: Ctx,
  W: number,
  H: number,
  cy: number,
  z: number,
  em0: number,
  asc: number,
  desc: number,
  rowPx: number,
  age: number,
  rowSec: number,
  tiltPct: number,
  paint: (c: Ctx) => void
): boolean {
  // the band the row occupies on the flat plane (screen px), with room for the italic overhang
  // (the row's baseline sits asc / 2 em below the line centre, see drawLine)
  const y0 = Math.floor(cy - (asc * 0.5 + 0.4) * em0 * z);
  const y1 = Math.ceil(cy + (asc * 0.5 + desc + 0.4) * em0 * z);
  const bh = Math.max(2, y1 - y0);
  const sc = scratchCanvas('vibey-evx-row', W, bh);
  if (!sc) return false;
  const c = sc.ctx as Ctx;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, sc.canvas.width, sc.canvas.height);
  c.globalAlpha = 1;
  c.filter = 'none';
  c.translate(W / 2, cy - y0);
  c.scale(z, z);
  paint(c);
  c.setTransform(1, 0, 0, 1, 0, 0);
  const tilt: EvxTilt = evxTilt({ tilt: tiltPct, tiltEvery: 1, tiltSec: VIBEY_EVX_TILT_SEC, tiltSide: 'right' }, 0, age, rowSec);
  const focal = EVX_FOCAL * Math.max(W, H);
  // the whole row's width (a word still gliding in is drawn at its full width), plus the italic overhang
  const half = (rowPx * z) / 2 + 0.5 * em0 * z;
  const xa = Math.max(0, Math.floor(W / 2 - half));
  const xb = Math.min(W, Math.ceil(W / 2 + half));
  if (xb - xa < 1) return true;
  // keep the turned row inside the frame (the near side grows): scale about the frame centre
  const proj0 = (x: number, y: number) => evxProject(tilt, focal, x - W / 2, y - H / 2);
  let span = 0;
  for (const [x, y] of [
    [xa, y0],
    [xb, y0],
    [xa, y1],
    [xb, y1],
  ])
    span = Math.max(span, Math.abs(proj0(x, y)[0]));
  const fit = Math.min(1, (0.47 * W) / Math.max(1e-6, span));
  const proj = (x: number, y: number): [number, number] => {
    const [qx, qy] = evxProject(tilt, focal, (x - W / 2) * fit, (y - H / 2) * fit);
    return [W / 2 + qx, H / 2 + qy];
  };
  const n = Math.min(160, Math.max(4, Math.ceil((xb - xa) / 4)));
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  for (let i = 0; i < n; i++) {
    // strips overlap 1.5 px so no hairline of background shows between them
    const ov = n > 1 ? 1.5 : 0;
    const sx0 = Math.max(0, xa + ((xb - xa) * i) / n - (i > 0 ? ov : 0));
    const sx1 = Math.min(W, xa + ((xb - xa) * (i + 1)) / n + (i < n - 1 ? ov : 0));
    const sw = sx1 - sx0;
    if (sw <= 0) continue;
    const o = proj(sx0, y0);
    const ex = proj(sx1, y0);
    const ey = proj(sx0, y0 + bh);
    ctx.setTransform((ex[0] - o[0]) / sw, (ex[1] - o[1]) / sw, (ey[0] - o[0]) / bh, (ey[1] - o[1]) / bh, o[0], o[1]);
    ctx.drawImage(sc.canvas as CanvasImageSource, sx0, 0, sw, bh, 0, 0, sw, bh);
  }
  ctx.restore();
  return true;
}

/** Up to 3 serif rows laid out for the whole line; each word fades in (blurred at first) in place. */
function drawFade(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const F = VIBEY_FONT.fade;
  const S = vibeyFontPxScale(W, H);
  const texts = seg.words.map((w) => lineText(w.text, s, style));
  const trackOf = (e: number) => `${(F.tracking * e).toFixed(3)}px`;
  // widths in em, measured at the starting size (widths scale with the size, tracking included)
  const em0 = 0.154 * S * (s.fadeSize / 100);
  const font0 = fontStr(F.weight, em0, F.family);
  const wEm = texts.map((x) => measure(ctx, font0, x, trackOf(em0)) / em0);
  const spaceEm = measure(ctx, font0, ' ') / em0 + F.wordGap;
  const layout = vibeyFadeLayout(wEm, spaceEm, W, em0, s.fadeRows, texts.map(vibeyIsShortWord));
  const em = layout.em;
  const rows = layout.rows;
  const fontE = fontStr(F.weight, em, F.family);
  const wordW = texts.map((x) => measure(ctx, fontE, x, trackOf(em)));
  const space = measure(ctx, fontE, ' ') + F.wordGap * em;
  const pitch = 0.905 * em;
  const blockH = F.asc * em + (rows.length - 1) * pitch;
  const cy = centerY(H, 0.494, s);
  const top = cy - blockH / 2;
  const font = fontStr(F.weight, em, F.family);
  const maxBlur = 6 * (S / 720) * (s.fadeBlur / 100);
  ctx.save();
  ctx.font = font;
  if ('letterSpacing' in ctx) ctx.letterSpacing = trackOf(em);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.text;
  rows.forEach((r, ri) => {
    const rw = r.reduce((a, i, j) => a + wordW[i] + (j ? space : 0), 0);
    let x = W / 2 - rw / 2;
    const base = top + F.asc * em + ri * pitch;
    r.forEach((i, j) => {
      if (j) x += space;
      const w = seg.words[i];
      if (w.start <= t + 1e-9) {
        const f = vibeyFadeAt((t - w.start) / Math.max(0.01, s.fadeSec));
        ctx.globalAlpha = f.alpha;
        const blur = maxBlur * f.blur;
        if (blur > 0.25 && 'filter' in ctx) ctx.filter = `blur(${blur.toFixed(2)}px)`;
        ctx.fillText(texts[i], x, base);
        if (blur > 0.25 && 'filter' in ctx) ctx.filter = 'none';
      }
      x += wordW[i];
    });
  });
  ctx.globalAlpha = 1;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  ctx.restore();
}

function drawWatermark(ctx: Ctx, W: number, H: number, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const r = withResolvedWatermark(s, style);
  const txt = r.wmText.trim();
  if (!txt) return;
  const S = vibeyFontPxScale(W, H);
  const px = 0.03 * S * (s.wmSize / 100);
  ctx.save();
  ctx.globalAlpha = 0.85;
  ctx.font = fontStr(600, px, VIBEY_FONT.line.family);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.text;
  ctx.fillText(txt, W / 2, H * 0.94);
  ctx.restore();
}

// ---- frame ------------------------------------------------------------------------------------------------

export function renderVibeyV1Frame(o: VibeyV1FrameInput) {
  const ctx = o.ctx as Ctx;
  const W = o.width;
  const H = o.height;
  const t = o.timeSec;
  const style = o.style;
  const s = settingsFor(style);
  const c = vibeyColors(s);
  const plan = planFor(Array.isArray(o.lyrics) ? o.lyrics : [], s, o.durationSec);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  if (plan.introEnd > 0 && t < plan.introEnd) {
    drawIntro(ctx, W, H, t, plan, c, s);
    ctx.restore();
    return;
  }
  const p = paintFor(c, vibeyBgLight(plan, s, t));
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, W, H);
  drawFlicker(ctx, W, H, t, s, p.light);
  const si = vibeySegAt(plan, t);
  if (si >= 0) {
    const seg = plan.segs[si];
    switch (seg.effect) {
      case 'big':
      case 'script': {
        const k = vibeyWordAt(seg, t);
        if (k >= 0) {
          if (seg.effect === 'script' || seg.words[k].script) drawScriptWord(ctx, W, H, t, seg, k, s, style, p);
          else drawBigWord(ctx, W, H, t, seg, k, s, style, p);
        }
        break;
      }
      case 'single': {
        const k = vibeyWordAt(seg, t);
        if (k >= 0) drawSingle(ctx, W, H, t, seg, k, s, style, p);
        break;
      }
      case 'stack':
        drawStack(ctx, W, H, t, seg, s, style, p);
        break;
      case 'type':
        drawLine(ctx, W, H, t, seg, s, style, p, false);
        break;
      case 'italic':
        drawLine(ctx, W, H, t, seg, s, style, p, true);
        break;
      default:
        drawFade(ctx, W, H, t, seg, s, style, p);
    }
  }
  if (s.wmShow) drawWatermark(ctx, W, H, s, style, p);
  ctx.restore();
}
