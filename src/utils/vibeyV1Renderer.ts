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
import { canvasFontReady, formatCanvasFontStack } from './fonts';
import { NAT_ECHO_A, NAT_ECHO_B, NAT_ECHO_BLUR, natSyllableDelay, syllableSplit } from './natlusStyle';
import { scratchCanvas } from './scratchCanvas';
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
  vibeyMinTextPx,
  vibeyItalicRowTilts,
  vibeyRowAt,
  vibeySplitTwo,
  VIBEY_EVX_TILT_SEC,
  smoothstep,
  vibeyStretchAt,
  vibeyWordsAlpha,
  vibeySerifEntry,
  vibeyBannerAt,
  vibeyPanelAt,
  vibeyWipeAt,
  vibeyLeftRows,
  vibeyOutroAt,
  vibeyBeatAt,
  VIBEY_FLASH_SEC,
  VIBEY_STRETCH_SEC,
  vibeyCameraAt,
  vibeyNatFrame,
  vibeyNatLayout,
  vibeyNatUnit,
  VIBEY_NAT_ECHO_ALPHA,
  VIBEY_NAT_ECHO_BLUR_K,
  type VibeyNatLayout,
  type VibeyCamPoint,
  type VibeyColors,
  type VibeyPlan,
  type VibeySeg,
  type VibeyV1Settings,
} from './vibeyV1Style';
import { withResolvedWatermark } from './watermarkCreator';
import { EVX_FOCAL, evxProject, evxTilt, type EvxTilt } from './evxStyle';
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
  /** The song's beats (s), when known: the director and the letter stutter use them. */
  beats?: number[] | null;
}

// ---- caches ----------------------------------------------------------------------------------------

let settingsCache: { src: unknown; s: VibeyV1Settings } | null = null;
function settingsFor(style: LyricStyleConfig): VibeyV1Settings {
  if (settingsCache && settingsCache.src === style.vibeyV1 && style.vibeyV1) return settingsCache.s;
  const s = vibeyV1Settings(style);
  settingsCache = { src: style.vibeyV1, s };
  return s;
}

let planCache: { lyrics: LyricLine[]; key: string; beats: number[] | null; plan: VibeyPlan } | null = null;
function planFor(lyrics: LyricLine[], s: VibeyV1Settings, durationSec: number, beats: number[] | null): VibeyPlan {
  const key = [
    s.only, s.wBig, s.wScript, s.wType, s.wStack, s.wSingle, s.wItalic, s.wFade, s.scriptInBig, s.maxWords,
    s.slideWords, s.slideAfterGapSec, s.scriptZoom, s.flipOnWords, s.intro, s.seed, Math.round(durationSec * 10),
    s.director, s.refMix, s.order.join(','), JSON.stringify(s.pins), s.audioCues, s.wSlam, s.wOutline, s.wScatter, s.wCorner,
    s.wBuild, s.wCaps, s.wBand, s.wStutter, s.wSpell, s.stutterSec, s.wNatlus, s.wCamera,
    s.wWords, s.wWalk, s.wSerif, s.wRedOutline, s.wLeft, s.wRedStutter, s.fxOff.join(','), s.lineHold,
    s.capsRepeat, s.flashOn, s.stretch, s.serifIn, s.sidePanel, s.redStutterSec, s.introAnim,
  ].join('|');
  if (planCache && planCache.lyrics === lyrics && planCache.key === key && planCache.beats === beats) return planCache.plan;
  const plan = buildVibeyPlan(lyrics, s, durationSec, beats);
  planCache = { lyrics, key, beats, plan };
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
  const zoomStar = s.introAnim === 'zoomStar';
  // red reference: the symbol, in the first word's background colour, grows out of near-black
  const firstBg = s.startLight ? c.light : c.dark;
  const paper = zoomStar ? (s.startLight ? vibeyMix(c.dark, '#000000', 0.92) : vibeyIntroPaper(c)) : vibeyIntroPaper(c);
  const ink = zoomStar ? firstBg : c.dark;
  const dur = s.introSec > 0 ? Math.min(s.introSec, plan.introEnd) : plan.introEnd;
  const t0 = plan.introEnd - dur;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);
  if (t < t0) return;
  const f = vibeyIntroFrame({ anim: s.introAnim, symbols: s.introSymbols, mix: s.introMix, seed: s.seed, size: s.introSize }, t - t0, dur, W, H);
  if (f.covered) {
    ctx.fillStyle = ink;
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
  for (const it of f.items) drawIntroItem(ctx, it, S, { ink, paper });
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

function drawFlicker(ctx: Ctx, W: number, H: number, t: number, s: VibeyV1Settings, light: boolean, lift = '#FFFFFF') {
  if (s.flicker <= 0) return;
  const f = Math.floor(t * 30 + 1e-6);
  const h = vibeyHash(77, f);
  // reference: dark frames 14 <-> 21 of 255, light frames 199 <-> 202 (the dark frames lift towards
  // the light colour, so a tinted dark such as the red reference's black-red stays in its hue)
  const a = (s.flicker / 100) * (light ? 0.012 : 0.028) * h;
  if (a < 0.002) return;
  ctx.globalAlpha = Math.min(0.2, a);
  ctx.fillStyle = light ? '#000000' : lift;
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
  // never below the readable minimum: a very long word is squeezed narrower instead
  em = Math.max(em, vibeyMinTextPx(W, H) / F.asc);
  const sq = F.squeeze * Math.min(1, (0.94 * W) / Math.max(1e-3, perEm * em));
  const cy = centerY(H, 0.505, s);
  const base = cy + (F.asc * em) / 2;
  const paint = (colour?: string) => {
    ctx.save();
    ctx.translate(W / 2, base);
    ctx.scale(sq, 1);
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
  const minEm = vibeyMinTextPx(W, H) / F.asc;
  const roomEm = Math.min((0.9 * H) / hPerEm, (0.9 * W) / wPerEm);
  em0 = Math.min(em0, roomEm / zEnd);
  // a long stack must not start as a sliver: start readable and grow less (or not at all)
  let zRate = rate;
  if (em0 < minEm) {
    em0 = Math.max(minEm, Math.min(0.0926 * S * (s.stackSize / 100), roomEm));
    const zAllowed = roomEm / em0;
    zRate = zEnd > 1 + 1e-6 && zAllowed > 1 ? rate * Math.min(1, (zAllowed - 1) / (zEnd - 1)) : 0;
  }
  const z = vibeyStackZoom(t - seg.start, zRate);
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
  const tiltOn = s.oneRow && italic && s.italicTilt > 0;
  // one row like the reference while it fits the frame at its full zoom; a narrow (portrait) frame
  // wraps the line into up to 3 balanced rows rather than shrinking it to a sliver
  const short = texts.map(vibeyIsShortWord);
  const rowWidth = (r: number[]) => r.reduce((a, i, j) => a + wordW[i] + (j ? spaceW : 0), 0);
  const fullW = rowWidth(texts.map((_, i) => i));
  const minEm = vibeyMinTextPx(W, H) / F.asc;
  // a long line (wider than ~3/4 of the frame at its size) goes onto balanced rows at full size
  // and keeps its zoom, instead of one thin row; otherwise it zooms in less rather than starting small
  if (texts.length >= 5 && fullW * want > 0.74 * W) {
    for (let maxRows = 2; maxRows <= 3; maxRows++) {
      const r = vibeyWrapRows(wordW, spaceW, (0.9 * W) / (want * zEnd), maxRows, short);
      if (r && r.length > 1) {
        drawLineRows(ctx, W, H, t, seg, s, p, italic, F, texts, wordW, spaceW, want, r, amount);
        return;
      }
    }
  }
  let rows: number[][] = [texts.map((_, i) => i)];
  // evx alternation: a 4+ word italic line is always a flat row, then a tilted one
  if (tiltOn && texts.length >= 4) rows = vibeySplitTwo(wordW, spaceW, short);
  const widest = Math.max(...rows.map(rowWidth));
  let amt = amount;
  if (widest * want * zEnd > 0.9 * W && zEnd > 1) {
    const zFit = (0.9 * W) / (widest * want);
    amt = zFit > 1 ? amount * Math.min(1, (zFit - 1) / (zEnd - 1)) : 0;
  }
  const zEndEff = vibeyLineZoom(dur, amt);
  let em0 = Math.min(want, (0.9 * W) / (widest * zEndEff));
  // wrap into balanced rows rather than shrinking a long line much below its size
  if (em0 < Math.max(want * 0.85, minEm) && texts.length > 1) {
    let e = want;
    let done = false;
    for (let maxRows = 3; maxRows <= 5 && !done; maxRows++) {
      e = want;
      for (let tries = 0; tries < 40; tries++) {
        const r = vibeyWrapRows(wordW, spaceW, (0.9 * W) / (e * zEndEff), maxRows, short);
        if (r && (!tiltOn || r.length > 1 || texts.length < 4)) {
          rows = r;
          em0 = e;
          done = true;
          break;
        }
        e *= 0.94;
        if (e < minEm) break;
      }
    }
  }
  em0 = Math.max(em0, minEm);
  drawLineRows(ctx, W, H, t, seg, s, p, italic, F, texts, wordW, spaceW, em0, rows, amt);
}

/**
 * Draws a typed / italic line's rows (em0 at zoom 1), centred, zooming in by `amt`. With "one row at
 * a time" (oneRow) each row replaces the last as a fresh line (its own zoom from its first word), and
 * italic rows alternate flat and on an evxlyrics-style tilted plane (italicTilt).
 */
function drawLineRows(
  ctx: Ctx,
  W: number,
  H: number,
  t: number,
  seg: VibeySeg,
  s: VibeyV1Settings,
  p: Paint,
  italic: boolean,
  F: typeof VIBEY_FONT.line | typeof VIBEY_FONT.italic,
  texts: string[],
  wordW: number[],
  spaceW: number,
  em0: number,
  rows: number[][],
  amt: number
) {
  const oneRow = s.oneRow;
  const tiltOn = oneRow && italic && s.italicTilt > 0;
  const rowWidth = (r: number[]) => r.reduce((a, i, j) => a + wordW[i] + (j ? spaceW : 0), 0);
  const rowStarts = rows.map((r) => seg.words[r[0]].start);
  const cur = oneRow ? vibeyRowAt(rowStarts, t) : -1;
  if (oneRow && cur < 0) return;
  const z = vibeyLineZoom(t - (oneRow ? rowStarts[cur] : seg.start), amt);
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
  const layout = vibeyFadeLayout(wEm, spaceEm, W, em0, s.fadeRows, texts.map(vibeyIsShortWord), vibeyMinTextPx(W, H) / F.asc);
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

// ---- effects from the 2nd reference video ------------------------------------------------------------------
//
// Measured on 1000032824 (a 720x404 band inside a 720x1280 frame, 30 fps): giant condensed words that
// smear in with motion blur for ~3 frames and then push in slowly (ALL / NIGHT / POLICE / LIGHTS); an
// outlined giant word with the next word rising in filled below it (DISHES / BREAKING); single small
// words landing in a new spot each time (i'm / breaking / dishes / up / in / here); a top-left stack
// with a heavy last word and a sideways tag in a side bar (I ain't / gon / STOP / until); lines building
// word by word in lower case, then again in capitals with the strongest word flashing giant (I'MMA
// FIGHT A MAN TONIGHT / FIGHT); a slit band opening across the last frame with the next line in it; a
// held word stuttering through its letters on the beat with the colours swapping (A / MAN / A / MA /
// AN), then fading out; and bold words whose letters fade in one by one (i see). Only vibey v1's own
// faces are used (Bebas Neue, Onest, Fraunces Soft), never a glow.

const refK = (s: VibeyV1Settings) => s.refSize / 100;

/** Natural width of a Bebas word per 1 px of cap height (no squeeze). */
function bebasNat(ctx: Ctx, txt: string): number {
  return measure(ctx, fontStr(400, REF, VIBEY_FONT.big.family), txt) / (REF * VIBEY_FONT.big.cap);
}

/** Fills (or strokes) a Bebas word with its baseline at (x, base), squeezed sx. */
function bebasText(ctx: Ctx, txt: string, x: number, base: number, cap: number, sx: number, colour: string, align: CanvasTextAlign = 'center', strokeW = 0) {
  ctx.save();
  ctx.translate(x, base);
  ctx.scale(sx, 1);
  ctx.font = fontStr(400, cap / VIBEY_FONT.big.cap, VIBEY_FONT.big.family);
  ctx.textAlign = align;
  ctx.textBaseline = 'alphabetic';
  if (strokeW > 0) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = strokeW / sx;
    ctx.lineJoin = 'miter';
    ctx.strokeText(txt, 0, 0);
  } else {
    ctx.fillStyle = colour;
    ctx.fillText(txt, 0, 0);
  }
  ctx.restore();
}

/** A giant word's cap and squeeze to fill the frame: up to `capFrac` of H and `wFrac` of W. */
function giantFit(ctx: Ctx, txt: string, W: number, H: number, s: VibeyV1Settings, capFrac: number, wFrac: number): { cap: number; sx: number; nat: number } {
  const nat = Math.max(1e-3, bebasNat(ctx, txt));
  // the reference's giant words run edge to edge: the letters widen (up to 1.6x the vibey squeeze)
  // or narrow to fill the width, then the height gives way for very long words
  const base = (s.bigWidth / 100) * 1.12;
  let cap = H * capFrac;
  let sx = Math.min(base * 1.6, Math.max(base * 0.82, (W * wFrac) / (nat * cap)));
  if (nat * cap * sx > W * wFrac) cap = (W * wFrac) / (nat * sx);
  return { cap: Math.max(cap, vibeyMinTextPx(W, H)), sx, nat };
}

/**
 * Directional motion blur without a glow: a few faint copies spread along the motion, the word itself
 * fading up over them. `d` = the smear length (px), `vertical` its direction.
 */
function smeared(ctx: Ctx, d: number, vertical: boolean, alpha: number, draw: () => void) {
  if (d > 0.5) {
    const n = 6;
    for (let i = 0; i < n; i++) {
      const o = (i / (n - 1) - 0.5) * 2 * d;
      ctx.save();
      ctx.globalAlpha = 0.2 * Math.min(1, alpha + 0.4);
      ctx.translate(vertical ? 0 : o, vertical ? o : 0);
      draw();
      ctx.restore();
    }
  }
  ctx.save();
  ctx.globalAlpha = alpha;
  draw();
  ctx.restore();
}

/** Motion-blur slam: one giant word, smearing in (~0.12 s), then pushing in slowly. */
function drawSlam(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, k: number, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const w = seg.words[k];
  const txt = bigText(w.text, style);
  const fit = giantFit(ctx, txt, W, H, s, 0.78 * refK(s), 0.95);
  const dt = Math.max(0, t - w.start);
  const u = Math.min(1, dt / 0.12);
  const eo = 1 - Math.pow(1 - u, 3);
  const vertical = vibeyHash(seg.index * 31 + k, 211) < 0.4;
  // a touch small and smeared on the first frames (reference ALL 0.85 -> 1), then a slow push-in
  const z = (0.9 + 0.1 * eo) * (1 + 0.045 * Math.min(dt, 3));
  const cy = centerY(H, 0.5, s);
  ctx.save();
  ctx.translate(W / 2, cy);
  ctx.scale(z, z);
  ctx.translate(-W / 2, -cy);
  const base = cy + fit.cap / 2;
  smeared(ctx, (1 - eo) * 0.3 * fit.cap, vertical, 0.35 + 0.65 * eo, () => bebasText(ctx, txt, W / 2, base, fit.cap, fit.sx, p.text));
  ctx.restore();
}

/** Rows of an outline stack: each word its own row up to 3 rows, else balanced groups. */
function outlineRows(n: number): number[][] {
  if (n <= 3) return Array.from({ length: n }, (_, i) => [i]);
  const rows = Math.min(3, Math.ceil(n / 2));
  const out: number[][] = [];
  let i = 0;
  for (let r = 0; r < rows; r++) {
    const take = Math.round((n - i) / (rows - r));
    out.push(Array.from({ length: take }, (_, x) => i + x));
    i += take;
  }
  return out;
}

/** Outline + fill stack: outlined giant word(s), the next row rising in filled with a blurred wipe. */
function drawOutline(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const rows = outlineRows(seg.words.length);
  const texts = rows.map((r) => r.map((i) => bigText(seg.words[i].text, style)).join(' '));
  const n = rows.length;
  const gap = 0.1;
  const capMax = (0.84 * H * refK(s)) / (n + gap * (n - 1));
  const fits = texts.map((x) => giantFit(ctx, x, W, H, s, Math.min(0.62, capMax / H), 0.86));
  const caps = fits.map((f) => Math.min(f.cap, capMax));
  const blockH = caps.reduce((a, c) => a + c, 0) + gap * capMax * (n - 1);
  const dtAll = Math.max(0, t - seg.start);
  const z = 1 + 0.02 * Math.min(dtAll, 4);
  const cy = centerY(H, 0.5, s);
  ctx.save();
  ctx.translate(W / 2, cy);
  ctx.scale(z, z);
  ctx.translate(-W / 2, -cy);
  let y = cy - blockH / 2;
  rows.forEach((r, ri) => {
    const cap = caps[ri];
    const base = y + cap;
    y += cap + gap * capMax;
    const w0 = seg.words[r[0]];
    if (w0.start > t + 1e-9) return;
    // the row's text so far (a multi-word row grows as its words land)
    const shown = r.filter((i) => seg.words[i].start <= t + 1e-9).map((i) => bigText(seg.words[i].text, style)).join(' ');
    const outline = ri < n - 1 && ri % 2 === 0;
    const dt = t - w0.start;
    const u = Math.min(1, dt / 0.24);
    const eo = 1 - Math.pow(1 - u, 3);
    const draw = () => bebasText(ctx, shown, W / 2, base + (1 - eo) * 0.22 * cap, cap, fits[ri].sx, p.text, 'center', outline ? Math.max(1.2, 0.014 * cap) : 0);
    if (u >= 1 || ri === 0) {
      draw();
      return;
    }
    // rising in from below: a wipe from the bottom with a vertical smear at its leading edge
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, base - cap * 1.1 * eo - 0.02 * cap, W, cap * 1.3);
    ctx.clip();
    smeared(ctx, (1 - eo) * 0.25 * cap, true, 0.4 + 0.6 * eo, draw);
    ctx.restore();
  });
  ctx.restore();
}

/** Scattered words: one at a time, each in a new spot (lanes left / middle / right, varied height). */
function drawScatter(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, k: number, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const F = VIBEY_FONT.line;
  const S = vibeyFontPxScale(W, H);
  const w = seg.words[k];
  const txt = lineText(w.text, s, style);
  let em = Math.max(vibeyMinTextPx(W, H) * 1.25, 0.08 * S * refK(s)) / F.asc;
  const perEm = measure(ctx, fontStr(F.weight, REF, F.family), txt, `${(F.tracking * REF).toFixed(2)}px`) / REF;
  if (perEm * em > 0.9 * W) em = Math.max(vibeyMinTextPx(W, H) / F.asc, (0.9 * W) / perEm);
  const ww = perEm * em;
  // lane: never the lane of the word before
  const seed = seg.index * 131 + k;
  const prevLane = k > 0 ? Math.floor(vibeyHash(seg.index * 131 + k - 1, 223) * 3) : -1;
  let lane = Math.floor(vibeyHash(seed, 223) * 3);
  if (lane === prevLane) lane = (lane + 1 + Math.floor(vibeyHash(seed, 227) * 2)) % 3;
  const fx = [0.27, 0.5, 0.73][lane] + (vibeyHash(seed, 229) - 0.5) * 0.08;
  const fy = 0.36 + vibeyHash(seed, 233) * 0.28 + (s.textY - 50) / 100;
  const margin = 0.05 * W;
  const cx = Math.min(W - margin - ww / 2, Math.max(margin + ww / 2, fx * W));
  const dt = Math.max(0, t - w.start);
  const a = smoothstep(dt / 0.07);
  const drift = 0.012 * W * Math.min(1, dt / 1.5);
  ctx.save();
  ctx.globalAlpha = a;
  ctx.font = fontStr(F.weight, em, F.family);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${(F.tracking * em).toFixed(3)}px`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.text;
  ctx.fillText(txt, cx + drift - (1 - a) * 0.02 * W, H * fy + (F.asc * em) / 2);
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  ctx.restore();
}

/**
 * Soft blur-in for the corner stack (0.18 s): faint copies smeared vertically around the word as it
 * fades up (no blur filter, so a 9:16 preview stays well inside its 60 fps budget).
 */
function blurIn(ctx: Ctx, dt: number, blurPx: number, draw: () => void) {
  const u = Math.min(1, Math.max(0, dt) / 0.18);
  const eo = 1 - Math.pow(1 - u, 3);
  smeared(ctx, (1 - eo) * blurPx * 1.6, true, 0.25 + 0.75 * eo, draw);
}

/** Corner stack + side tag: small rows from the top left, a heavy word at the bottom left, the last word sideways in a side bar. */
function drawCorner(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const F = VIBEY_FONT.fade;
  const S = vibeyFontPxScale(W, H);
  const n = seg.words.length;
  const minPx = vibeyMinTextPx(W, H);
  const tagI = n >= 2 ? n - 1 : -1;
  const heroI = n >= 3 ? n - 2 : 0;
  const small = Array.from({ length: Math.max(0, heroI) }, (_, i) => i);
  const smallRows: number[][] = [];
  for (const i of small) {
    const cur = smallRows[smallRows.length - 1];
    if (cur && cur.length < 2 && small.length > 2) cur.push(i);
    else smallRows.push([i]);
  }
  const tracking = (e: number) => `${(F.tracking * e).toFixed(3)}px`;
  const barW = tagI >= 0 ? Math.max(0.12 * W, (minPx / 0.708) * 1.25) : 0;
  const x0 = 0.04 * W;
  const maxW = W - barW - 0.08 * W;
  // small rows
  let em = Math.max(minPx, 0.13 * S * refK(s)) / F.asc;
  const font100 = fontStr(F.weight, REF, F.family);
  const smallTexts = smallRows.map((r) => r.map((i) => lineText(seg.words[i].text, s, style)).join(' '));
  const widest = Math.max(1e-3, ...smallTexts.map((x) => measure(ctx, font100, x, tracking(REF)) / REF));
  if (widest * em > maxW) em = Math.max(minPx / F.asc, maxW / widest);
  // the heavy word
  const heroTxt = clean(seg.words[heroI].text, style).toUpperCase();
  const heroNat = Math.max(1e-3, measure(ctx, font100, heroTxt, tracking(REF)) / REF);
  const rowsH = smallRows.length * 0.92 * em;
  let heroEm = Math.min((0.4 * H * refK(s)) / 0.72, maxW / heroNat, (0.88 * H - rowsH) / 0.9);
  heroEm = Math.max(heroEm, minPx / 0.7);
  const top = 0.07 * H;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.text;
  smallRows.forEach((r, ri) => {
    const w = seg.words[r[0]];
    if (w.start > t + 1e-9) return;
    const shown = r.filter((i) => seg.words[i].start <= t + 1e-9).map((i) => lineText(seg.words[i].text, s, style)).join(' ');
    const base = top + F.asc * em + ri * 0.92 * em;
    blurIn(ctx, t - w.start, 0.08 * em, () => {
      ctx.font = fontStr(F.weight, em, F.family);
      if ('letterSpacing' in ctx) ctx.letterSpacing = tracking(em);
      ctx.fillText(shown, x0, base);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    });
  });
  const hw = seg.words[heroI];
  if (hw.start <= t + 1e-9) {
    const dt = t - hw.start;
    const rise = (1 - (1 - Math.pow(1 - Math.min(1, dt / 0.2), 3))) * 0.3 * heroEm;
    const base = Math.min(0.95 * H, Math.max(top + rowsH + 0.78 * heroEm, smallRows.length ? 0.95 * H : centerY(H, 0.5, s) + 0.36 * heroEm));
    blurIn(ctx, dt, 0.06 * heroEm, () => {
      ctx.font = fontStr(F.weight, heroEm, F.family);
      if ('letterSpacing' in ctx) ctx.letterSpacing = tracking(heroEm);
      ctx.fillText(heroTxt, x0, base + rise);
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    });
  }
  // the sideways tag in its bar, sliding in from the right edge
  if (tagI >= 0 && seg.words[tagI].start <= t + 1e-9) {
    const w = seg.words[tagI];
    const dt = t - w.start;
    const u = Math.min(1, dt / 0.16);
    const eo = 1 - Math.pow(1 - u, 3);
    const LF = VIBEY_FONT.line;
    const txt = lineText(w.text, s, style);
    const nat = Math.max(1e-3, measure(ctx, fontStr(LF.weight, REF, LF.family), txt) / REF);
    let tem = (barW * 0.86) / (LF.asc + LF.desc);
    if (nat * tem > 0.88 * H) tem = Math.max(minPx / LF.asc, (0.88 * H) / nat);
    const bx = W - barW * eo;
    ctx.fillStyle = p.text;
    ctx.fillRect(bx, 0, barW + 1, H);
    ctx.save();
    ctx.translate(bx + barW / 2, H / 2);
    ctx.rotate(Math.PI / 2);
    ctx.font = fontStr(LF.weight, tem, LF.family);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = p.bg;
    ctx.globalAlpha = 0.3 + 0.7 * eo;
    ctx.fillText(txt, 0, ((LF.asc - LF.desc) * tem) / 2);
    ctx.restore();
  }
  ctx.restore();
}

/**
 * A centred line in Onest laid out for readability: one row at `want` em when it fits 90 % of the
 * width, else balanced rows (up to 3, then 5 at the minimum size), never below the readable minimum.
 */
function lineLayout(wordW: number[], spaceW: number, want: number, minEm: number, W: number, H: number, short: boolean[]): { em: number; rows: number[][] } {
  const maxW = 0.9 * W;
  const full = wordW.reduce((a, b) => a + b, 0) + spaceW * Math.max(0, wordW.length - 1);
  if (full * want <= maxW || wordW.length < 2) return { em: Math.max(minEm, Math.min(want, maxW / Math.max(1e-3, full))), rows: [wordW.map((_, i) => i)] };
  for (let maxRows = 2; maxRows <= 5; maxRows++) {
    let e = want;
    while (e >= minEm - 1e-9) {
      const r = vibeyWrapRows(wordW.map((x) => x * e), spaceW * e, maxW, maxRows, short);
      if (r && r.length * 1.2 * e <= 0.86 * H) return { em: e, rows: r };
      e *= 0.95;
      if (maxRows < 3 && e < want * 0.8) break;
    }
  }
  return { em: minEm, rows: wordW.map((_, i) => [i]) };
}

/**
 * Word build (lower case) or caps build (capitals, a giant flash on the strongest word): the line
 * builds word by word, centred, each word fading in, the block re-centring smoothly.
 */
function buildLayout(ctx: Ctx, W: number, H: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, caps: boolean, inBand: boolean) {
  const F = VIBEY_FONT.line;
  const S = vibeyFontPxScale(W, H);
  const texts = seg.words.map((w) => (caps ? clean(w.text, style).toUpperCase() : lineText(w.text, s, style)));
  const track = caps ? 0.01 : F.tracking;
  const font100 = fontStr(F.weight, REF, F.family);
  const wordW = texts.map((x) => measure(ctx, font100, x, `${(track * REF).toFixed(2)}px`) / REF);
  const spaceW = measure(ctx, font100, ' ') / REF;
  const minEm = vibeyMinTextPx(W, H) / F.asc;
  const want = (((caps ? 0.068 : 0.07) * (inBand ? 1.1 : 1)) * S * refK(s)) / F.asc;
  const { em, rows } = lineLayout(wordW, spaceW, Math.max(want, minEm), minEm, W, H, texts.map(vibeyIsShortWord));
  return { texts, track, wordW, spaceW, em, rows };
}

function drawBuild(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint, caps: boolean, inBand = false) {
  const F = VIBEY_FONT.line;
  const { texts, track, wordW, spaceW, em, rows } = buildLayout(ctx, W, H, seg, s, style, caps, inBand);
  // caps: the flash word fills the frame for a beat, colours inverted
  if (caps && seg.flash !== undefined && !inBand) {
    const fw = seg.words[seg.flash];
    const fd = Math.min(0.24, Math.max(0.1, fw.end - fw.start));
    if (t >= fw.start && t < fw.start + fd) {
      ctx.fillStyle = p.text;
      ctx.fillRect(0, 0, W, H);
      const txt = bigText(fw.text, style);
      const fit = giantFit(ctx, txt, W, H, s, 0.8, 0.94);
      const z = 1 + 0.06 * ((t - fw.start) / fd);
      const cy = centerY(H, 0.5, s);
      ctx.save();
      ctx.translate(W / 2, cy);
      ctx.scale(z, z);
      bebasText(ctx, txt, 0, fit.cap / 2, fit.cap, fit.sx, p.bg);
      ctx.restore();
      return;
    }
  }
  const pitch = 1.2;
  const fadeSec = caps ? 0.05 : 0.14;
  let nEff = 0;
  for (const r of rows) nEff += seg.words[r[0]].start <= t + 1e-9 ? (r === rows[0] ? 1 : smoothstep((t - seg.words[r[0]].start) / 0.1)) : 0;
  nEff = Math.max(1, nEff);
  const cy = centerY(H, 0.5, s);
  const z = inBand ? 1 : 1 + 0.025 * Math.min(4, Math.max(0, t - seg.start));
  ctx.save();
  ctx.translate(W / 2, cy);
  ctx.scale(z, z);
  ctx.font = fontStr(F.weight, em, F.family);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${(track * em).toFixed(3)}px`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.text;
  const top = -(((nEff - 1) * pitch + F.asc) * em) / 2;
  rows.forEach((r, ri) => {
    if (seg.words[r[0]].start > t + 1e-9) return;
    let visW = 0;
    r.forEach((i, j) => {
      const w = seg.words[i];
      if (w.start > t + 1e-9) return;
      const f = j === 0 ? 1 : smoothstep((t - w.start) / 0.1);
      visW += (wordW[i] + (j ? spaceW : 0)) * f;
    });
    const base = top + F.asc * em + ri * pitch * em;
    let x = -(visW * em) / 2;
    r.forEach((i, j) => {
      const w = seg.words[i];
      if (w.start > t + 1e-9) return;
      if (j) x += spaceW * em;
      const a = smoothstep((t - w.start) / fadeSec);
      ctx.globalAlpha = 0.15 + 0.85 * a;
      ctx.fillText(texts[i], x, base + (1 - a) * 0.08 * em);
      x += wordW[i] * em;
    });
  });
  ctx.globalAlpha = 1;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  ctx.restore();
}

/** Letter fade: bold words whose letters fade in one after another (reference "i see"). */
function drawSpell(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const F = VIBEY_FONT.line;
  const S = vibeyFontPxScale(W, H);
  const texts = seg.words.map((w) => lineText(w.text, s, style));
  const track = `${(F.tracking * REF).toFixed(2)}px`;
  const font100 = fontStr(F.weight, REF, F.family);
  const wordW = texts.map((x) => measure(ctx, font100, x, track) / REF);
  const spaceW = measure(ctx, font100, ' ') / REF;
  const minEm = vibeyMinTextPx(W, H) / F.asc;
  const want = (0.12 * S * refK(s)) / F.asc;
  const { em, rows } = lineLayout(wordW, spaceW, Math.max(want, minEm), minEm, W, H, texts.map(vibeyIsShortWord));
  const pitch = 1.15;
  const blockH = ((rows.length - 1) * pitch + F.asc) * em;
  const cy = centerY(H, 0.5, s);
  ctx.save();
  ctx.font = fontStr(F.weight, em, F.family);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${(F.tracking * em).toFixed(3)}px`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.text;
  rows.forEach((r, ri) => {
    // the row's landed words are centred (each word's full width reserved as it lands)
    let visW = 0;
    r.forEach((i, j) => {
      const w = seg.words[i];
      if (w.start > t + 1e-9) return;
      visW += (wordW[i] + (j ? spaceW : 0)) * (j === 0 ? 1 : smoothstep((t - w.start) / 0.1));
    });
    const base = cy - blockH / 2 + F.asc * em + ri * pitch * em;
    let x = W / 2 - (visW * em) / 2;
    r.forEach((i, j) => {
      const w = seg.words[i];
      if (w.start > t + 1e-9) return;
      if (j) x += spaceW * em;
      const letters = Array.from(texts[i]);
      const per = Math.min(0.045, (Math.max(0.1, w.end - w.start) * 0.5) / Math.max(1, letters.length));
      let lx = x;
      letters.forEach((ch, li) => {
        const a = smoothstep((t - w.start - li * per) / 0.1);
        const cw = measure(ctx, fontStr(F.weight, REF, F.family), ch, track) * (em / REF);
        if (a > 0.001) {
          ctx.globalAlpha = a;
          ctx.fillText(ch, lx, base);
        }
        lx += cw;
      });
      x += wordW[i] * em;
    });
  });
  ctx.globalAlpha = 1;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  ctx.restore();
}

/** Letter stutter: earlier words cut in giant, the held last word steps through its letters, then fades out. */
function drawStutter(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, k: number, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const w = seg.words[k];
  const txt = bigText(w.text, style);
  const fit = giantFit(ctx, txt, W, H, s, 0.8 * refK(s), 0.94);
  const cy = centerY(H, 0.5, s);
  const base = cy + fit.cap / 2;
  const last = k === seg.words.length - 1;
  let a = 0;
  let b = Array.from(txt).length;
  if (last && seg.stutter) {
    for (const st of seg.stutter) if (st.t <= t + 1e-9) {
      a = st.a;
      b = st.b;
    }
  }
  let alpha = 1;
  if (last && seg.fadeFrom !== undefined && t > seg.fadeFrom) alpha = 1 - 0.88 * smoothstep((t - seg.fadeFrom) / Math.max(0.1, seg.until - seg.fadeFrom));
  const letters = Array.from(txt);
  // the run keeps the place it has in the whole word (MAN -> A in the middle, MA left, AN right)
  const font100 = fontStr(400, REF, VIBEY_FONT.big.family);
  const totalW = measure(ctx, font100, txt);
  const preW = measure(ctx, font100, letters.slice(0, a).join(''));
  const run = letters.slice(a, b).join('');
  const k100 = fit.cap / VIBEY_FONT.big.cap / REF;
  const x = W / 2 + (-totalW / 2 + preW) * k100 * fit.sx;
  ctx.save();
  ctx.globalAlpha = alpha;
  const dt = t - w.start;
  const z = 1 + 0.03 * Math.min(3, Math.max(0, dt));
  ctx.translate(W / 2, cy);
  ctx.scale(z, z);
  ctx.translate(-W / 2, -cy);
  bebasText(ctx, run, x, base, fit.cap, fit.sx, p.text, 'left');
  ctx.restore();
}

/** Slit band: a band opens across the frozen last frame and the line builds inside it. */
function drawBand(ctx: Ctx, W: number, H: number, t: number, plan: VibeyPlan, si: number, s: VibeyV1Settings, style: LyricStyleConfig, c: VibeyColors, p: Paint, depth: number) {
  const seg = plan.segs[si];
  const prev = plan.segs[si - 1];
  if (prev && depth === 0 && prev.until >= seg.start - 0.05) {
    // the frame the last line ended on, held under the band and dimmed
    const tp = Math.max(prev.start, prev.until - 1e-3);
    const pp = paintFor(c, vibeyBgLight(plan, s, tp));
    ctx.fillStyle = pp.bg;
    ctx.fillRect(0, 0, W, H);
    drawSegment(ctx, W, H, tp, plan, si - 1, s, style, c, pp, depth + 1);
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = pp.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  const u = Math.min(1, Math.max(0, t - seg.start) / 0.16);
  const eo = 1 - Math.pow(1 - u, 3);
  // the band is as tall as the line's rows need (at least a quarter of the frame)
  const lay = buildLayout(ctx, W, H, seg, s, style, false, true);
  const hFull = Math.min(0.9 * H, Math.max(0.24 * H, ((lay.rows.length - 1) * 1.2 + 1.35) * lay.em));
  const h = hFull * eo;
  const cy = centerY(H, 0.5, s);
  if (h < 0.5) return;
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, cy - h / 2, W, h);
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = p.text;
  const hair = Math.max(1, H / 720);
  ctx.fillRect(0, cy - h / 2, W, hair);
  ctx.fillRect(0, cy + h / 2 - hair, W, hair);
  ctx.globalAlpha = 1;
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, cy - h / 2, W, h);
  ctx.clip();
  drawBuild(ctx, W, H, t, seg, s, style, p, false, true);
  ctx.restore();
}

/** Draws segment si at t (the background is already painted). depth > 0: a frozen frame under a band. */
// ---- Random words (natlusmd v1 for a line) ---------------------------------------------------------------

/** The font of a random-words line: Arial Narrow (an uploaded font first; Liberation Sans Narrow where Arial Narrow is missing), or the line font. */
function natFamily(s: VibeyV1Settings, style: LyricStyleConfig): { family: string; weight: number } {
  if (s.natNarrow) return { family: formatCanvasFontStack('Arial Narrow', style.customFontFamily), weight: 400 };
  return { family: VIBEY_FONT.line.family, weight: VIBEY_FONT.line.weight };
}

const natLayoutCache = new Map<string, VibeyNatLayout>();
function natLayout(ctx: Ctx, W: number, H: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig): { lay: VibeyNatLayout; texts: string[]; family: string; weight: number } {
  const { family, weight } = natFamily(s, style);
  const texts = seg.words.map((w) => lineText(w.text, s, style));
  const cy = centerY(H, 0.5, s);
  const key = [seg.index, W, H, s.natSize, s.natSpread, s.natDrift, s.seed, cy.toFixed(1), family, weight, texts.join(' ')].join('|');
  let lay = natLayoutCache.get(key);
  if (!lay) {
    lay = vibeyNatLayout(texts, {
      W,
      H,
      seed: s.seed,
      seg: seg.index,
      size: s.natSize,
      spread: s.natSpread,
      drift: s.natDrift,
      // readable: a landed word's x-height / ascender never under the vibey minimum
      minPx: vibeyMinTextPx(W, H) / 0.7,
      cy,
      measure: (text, px) => measure(ctx, fontStr(weight, px, family), text),
    });
    if (natLayoutCache.size > 200) natLayoutCache.clear();
    natLayoutCache.set(key, lay);
  }
  return { lay, texts, family, weight };
}

/** natlusmd v1's syllable reveal for a long word: when its second chunk lands and where it splits. */
function natSplitAt(text: string, start: number, end: number): { delay: number; split: number } {
  const delay = natSyllableDelay(text, start, end);
  return { delay, split: delay > 0 ? syllableSplit(text, end - start) : 0 };
}

/**
 * natlusmd v1 for one line: every word appears as it is sung at its own random spot and size (spread
 * out, never overlapping, inside the safe area; vibeyNatLayout) sliding in from its own side (left,
 * right, top or bottom) with a short fade, long words by syllables, and ALL the line's words stay
 * until the line ends; the cluster glides gently as one piece. Arial Narrow, the text in the colour
 * opposite the background, blurred echo copies of the words at the frame edges like natlusmd v1.
 */
function drawNatlus(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const { lay, texts, family, weight } = natLayout(ctx, W, H, seg, s, style);
  const k720 = vibeyNatUnit(W, H) / 720;
  const states = vibeyNatFrame(lay, seg.words, t, { seed: s.seed, seg: seg.index, segStart: seg.start, until: seg.until, drift: s.natDrift, k720, syllables: true, splitAt: natSplitAt });
  const paint = (c: Ctx) => {
    c.save();
    if ('letterSpacing' in c) c.letterSpacing = '0px';
    c.fillStyle = p.text;
    c.textAlign = 'left';
    c.textBaseline = 'alphabetic';
    for (const st of states) {
      if (!st.visible || st.alpha <= 0.003) continue;
      const text = texts[st.word];
      c.font = fontStr(weight, st.px, family);
      const chars = Array.from(text);
      if (st.head < chars.length) {
        const head = chars.slice(0, st.head).join('');
        c.globalAlpha = st.alpha;
        c.fillText(head, st.x, st.y);
        if (st.tailAlpha > 0.003) {
          c.globalAlpha = st.alpha * st.tailAlpha;
          c.fillText(chars.slice(st.head).join(''), st.x + c.measureText(head).width, st.y);
        }
      } else {
        c.globalAlpha = st.alpha;
        c.fillText(text, st.x, st.y);
      }
    }
    c.restore();
  };
  if (s.natEcho && states.some((st) => st.visible)) {
    // natlusmd v1's depth of field: two blurred copies of the words peek in at the edges
    const q = 4;
    const layer = scratchCanvas('vibey-nat-layer', W, H);
    const small = layer ? scratchCanvas('vibey-nat-echo', Math.ceil(W / q), Math.ceil(H / q)) : null;
    if (layer && small) {
      const lc = layer.ctx as Ctx;
      lc.setTransform(1, 0, 0, 1, 0, 0);
      lc.globalAlpha = 1;
      lc.clearRect(0, 0, W, H);
      paint(lc);
      const e = small.ctx as Ctx;
      e.setTransform(1, 0, 0, 1, 0, 0);
      e.clearRect(0, 0, small.canvas.width, small.canvas.height);
      const blur = (NAT_ECHO_BLUR * VIBEY_NAT_ECHO_BLUR_K * k720) / q;
      e.filter = blur > 0.1 ? `blur(${blur.toFixed(2)}px)` : 'none';
      e.drawImage(layer.canvas as CanvasImageSource, 0, 0, W, H, 0, 0, small.canvas.width, small.canvas.height);
      e.filter = 'none';
      ctx.save();
      ctx.globalAlpha = VIBEY_NAT_ECHO_ALPHA;
      for (const o of [NAT_ECHO_A, NAT_ECHO_B]) ctx.drawImage(small.canvas as CanvasImageSource, o.x * W, o.y * H, W, H);
      ctx.restore();
    }
  }
  paint(ctx);
}

// ---- Camera focus ----------------------------------------------------------------------------------------------

interface CamLayout {
  texts: string[];
  em: number;
  /** Left / baseline of each word (frame px, camera at rest). */
  x: number[];
  y: number[];
  w: number[];
  pts: VibeyCamPoint[];
  track: number;
}
const camCache = new Map<string, CamLayout>();
function camLayout(ctx: Ctx, W: number, H: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig): CamLayout {
  const F = VIBEY_FONT.line;
  const key = [seg.index, W, H, s.camSize, s.camZoom, s.textY, s.lineCase, style.customFontFamily ?? '', seg.words.map((w) => w.text + '@' + w.start.toFixed(3)).join(' ')].join('|');
  const hit = camCache.get(key);
  if (hit) return hit;
  const S = vibeyFontPxScale(W, H);
  const texts = seg.words.map((w) => lineText(w.text, s, style));
  const track = F.tracking;
  const font100 = fontStr(F.weight, REF, F.family);
  const wordW = texts.map((x) => measure(ctx, font100, x, `${(track * REF).toFixed(2)}px`) / REF);
  const spaceW = measure(ctx, font100, ' ') / REF;
  const minEm = vibeyMinTextPx(W, H) / F.asc;
  const want = Math.max(minEm, (0.07 * S * (s.camSize / 100)) / F.asc);
  const { em, rows } = lineLayout(wordW, spaceW, want, minEm, W, H, texts.map(vibeyIsShortWord));
  const pitch = 1.2;
  const cy = centerY(H, 0.5, s);
  const top = cy - (((rows.length - 1) * pitch + F.asc) * em) / 2;
  const x: number[] = [];
  const y: number[] = [];
  rows.forEach((r, ri) => {
    const rw = r.reduce((acc, i, j) => acc + wordW[i] + (j ? spaceW : 0), 0) * em;
    let cx = W / 2 - rw / 2;
    const base = top + F.asc * em + ri * pitch * em;
    r.forEach((i, j) => {
      if (j) cx += spaceW * em;
      x[i] = cx;
      y[i] = base;
      cx += wordW[i] * em;
    });
  });
  const pts: VibeyCamPoint[] = seg.words.map((w, i) => {
    const ww = wordW[i] * em;
    // never zoom a word past ~80 % of the width / 45 % of the height
    const maxZoom = Math.max(1, Math.min(s.camZoom / 100, (0.8 * W) / Math.max(1, ww), (0.45 * H) / Math.max(1, F.asc * em)));
    return { x: x[i] + ww / 2, y: y[i] - (F.asc * em) / 2, start: w.start, maxZoom };
  });
  const out = { texts, em, x, y, w: wordW.map((v) => v * em), pts, track };
  if (camCache.size > 200) camCache.clear();
  camCache.set(key, out);
  return out;
}

/**
 * Camera focus: the line in the normal line font at its plain layout; a virtual camera zooms in on
 * the word being sung and glides smoothly to each next word in time with the vocal, then zooms back
 * out (unfocuses) when the next line uses another effect (vibeyCameraAt).
 */
function drawCamera(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const F = VIBEY_FONT.line;
  const L = camLayout(ctx, W, H, seg, s, style);
  const cy = centerY(H, 0.5, s);
  const cam = vibeyCameraAt(L.pts, t, seg, { zoom: s.camZoom / 100, panSec: s.camPanSec, outSec: s.camOutSec, W, H, cy });
  ctx.save();
  ctx.translate(W / 2, cy);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x, -cam.y);
  ctx.font = fontStr(F.weight, L.em, F.family);
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${(L.track * L.em).toFixed(3)}px`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.text;
  seg.words.forEach((w, i) => {
    const age = t - w.start;
    if (age < 0) return;
    const a = smoothstep(age / 0.14);
    ctx.globalAlpha = 0.15 + 0.85 * a;
    ctx.fillText(L.texts[i], L.x[i], L.y[i] + (1 - a) * 0.08 * L.em);
  });
  ctx.globalAlpha = 1;
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  ctx.restore();
}

function drawSegment(ctx: Ctx, W: number, H: number, t: number, plan: VibeyPlan, si: number, s: VibeyV1Settings, style: LyricStyleConfig, c: VibeyColors, p: Paint, depth = 0) {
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
    case 'slam': {
      const k = vibeyWordAt(seg, t);
      if (k >= 0) drawSlam(ctx, W, H, t, seg, k, s, style, p);
      break;
    }
    case 'outline':
      drawOutline(ctx, W, H, t, seg, s, style, p);
      break;
    case 'scatter': {
      const k = vibeyWordAt(seg, t);
      if (k >= 0) drawScatter(ctx, W, H, t, seg, k, s, style, p);
      break;
    }
    case 'corner':
      drawCorner(ctx, W, H, t, seg, s, style, p);
      break;
    case 'build':
      drawBuild(ctx, W, H, t, seg, s, style, p, false);
      break;
    case 'caps':
      drawBuild(ctx, W, H, t, seg, s, style, p, true);
      break;
    case 'band':
      drawBand(ctx, W, H, t, plan, si, s, style, c, p, depth);
      break;
    case 'stutter': {
      const k = vibeyWordAt(seg, t);
      if (k >= 0) drawStutter(ctx, W, H, t, seg, k, s, style, p);
      break;
    }
    case 'spell':
      drawSpell(ctx, W, H, t, seg, s, style, p);
      break;
    case 'natlus':
      drawNatlus(ctx, W, H, t, seg, s, style, p);
      break;
    case 'camera':
      drawCamera(ctx, W, H, t, seg, s, style, p);
      break;
    case 'serif':
    case 'redStutter': {
      const k = vibeyWordAt(seg, t);
      if (k >= 0) drawSerif(ctx, W, H, t, seg, k, s, style, p);
      break;
    }
    case 'walk': {
      const k = vibeyWordAt(seg, t);
      if (k >= 0) drawWalk(ctx, W, H, t, seg, k, s, style, p);
      break;
    }
    case 'words':
      drawWords(ctx, W, H, t, seg, s, style, p, c);
      break;
    case 'redOutline':
      drawRedOutline(ctx, W, H, t, seg, s, style, p);
      break;
    case 'left':
      drawLeft(ctx, W, H, t, seg, s, style, p, c);
      break;
    default:
      drawFade(ctx, W, H, t, seg, s, style, p);
  }
}

// ---- red / black reference, second pass (word-by-word, in-place scatter, serif, outline + band, left stack, held-word stutter) ---------------------------------------------------------------------

/** Faces of the red reference effects (fractions of the em, read from the font files). */
const RED_FONT = {
  serif: { family: '"VibeyV1 Serif", "Abril Fatface", "Playfair Display", Georgia, serif', weight: 400, cap: 0.7 },
  sans: { family: '"VibeyV1 Italic", "Cadence Arial", Arial, sans-serif', weight: 700, asc: 0.729, cap: 0.688 },
  left: { family: '"VibeyV1 Fade", Georgia, serif', weight: 700, cap: 0.7, asc: 0.75 },
} as const;

/** Draws `draw` n times from (-dx, -dy) to (0, 0) (a motion smear), the copies adding up to solid. */
function smear(ctx: Ctx, dx: number, dy: number, draw: () => void, n = 10) {
  if (Math.hypot(dx, dy) < 0.5) {
    draw();
    return;
  }
  const base = ctx.globalAlpha;
  const a = 1 - Math.pow(0.04, 1 / n);
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1);
    ctx.save();
    ctx.translate(-dx * (1 - f), -dy * (1 - f));
    ctx.globalAlpha = base * a;
    draw();
    ctx.restore();
  }
  ctx.globalAlpha = base;
}

/** A serif word's cap height (px) and squeeze, fitted inside maxW. */
function serifFit(ctx: Ctx, txt: string, cap0: number, sx0: number, maxW: number): { cap: number; sx: number; w: number } {
  const natW = measure(ctx, fontStr(400, REF, RED_FONT.serif.family), txt) / (REF * RED_FONT.serif.cap);
  let cap = cap0;
  let sx = sx0;
  if (natW * cap * sx > maxW) {
    sx = Math.max(sx0 * 0.85, maxW / (natW * cap));
    if (natW * cap * sx > maxW) cap = maxW / (natW * sx);
  }
  return { cap, sx, w: natW * cap * sx };
}

/** Height the serif sizes are a share of: the frame height, at most the width (a tall frame keeps the reference proportions). */
function serifBase(W: number, H: number): number {
  return Math.min(H, W);
}

/** One serif word, centred on (cx, cy = cap middle), filled or outline only. */
function serifText(ctx: Ctx, txt: string, cx: number, cy: number, cap: number, sx: number, colour: string, outline = 0) {
  ctx.save();
  ctx.translate(cx, cy + cap / 2);
  ctx.scale(sx, 1);
  ctx.font = fontStr(400, cap / RED_FONT.serif.cap, RED_FONT.serif.family);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if (outline > 0) {
    ctx.strokeStyle = colour;
    ctx.lineWidth = outline / sx;
    ctx.lineJoin = 'round';
    ctx.strokeText(txt, 0, 0);
  } else {
    ctx.fillStyle = colour;
    ctx.fillText(txt, 0, 0);
  }
  ctx.restore();
}

/** A serif word with its entry (blur + zoom, or a vertical smear from above). */
function serifEntered(ctx: Ctx, H: number, txt: string, cx: number, cy: number, cap: number, sx: number, colour: string, kind: 'blur' | 'smear' | 'cut', dt: number, s: VibeyV1Settings, drop = 1) {
  const sec = kind === 'smear' ? s.serifInSec * 0.8 : s.serifInSec * 0.87;
  const e = vibeySerifEntry(kind, dt, sec);
  ctx.save();
  if (e.scale !== 1) {
    ctx.translate(cx, cy);
    ctx.scale(e.scale, e.scale);
    ctx.translate(-cx, -cy);
  }
  const blur = e.blur * cap;
  if (blur > 0.4 && 'filter' in ctx) ctx.filter = `blur(${blur.toFixed(2)}px)`;
  const y = cy + e.dy * H * drop;
  if (e.smear > 0.005) {
    // a long trail up from the word (many faint copies, softened so they read as one streak with a
    // soft leading edge, as a long shutter would draw it)
    const len = e.smear * H * drop;
    const soft = Math.min(5, len * 0.02);
    if (soft > 0.4 && 'filter' in ctx) ctx.filter = `blur(${soft.toFixed(2)}px)`;
    smear(ctx, 0, len, () => serifText(ctx, txt, cx, y, cap, sx, colour), 40);
    if ('filter' in ctx) ctx.filter = 'none';
  } else serifText(ctx, txt, cx, y, cap, sx, colour);
  if (blur > 0.4 && 'filter' in ctx) ctx.filter = 'none';
  ctx.restore();
}

function letters(txt: string): string[] {
  return Array.from(txt).filter((ch) => /[\p{L}\p{N}]/u.test(ch));
}

/** Big serif word (and the letter stutter: the held last word cuts to parts of itself). */
function drawSerif(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, k: number, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const w = seg.words[k];
  let txt = bigText(w.text, style);
  let since = t - w.start;
  let kind = w.entry ?? 'cut';
  let capK = 1;
  if (seg.effect === 'redStutter') {
    capK = 1.28;
    const b = k === seg.words.length - 1 ? vibeyBeatAt(seg.beats, t) : -1;
    if (b >= 0 && seg.beats) {
      const beat = seg.beats[b];
      const ls = letters(txt);
      if (ls.length) txt = ls.slice(beat.a, beat.b).join('');
      since = t - beat.t;
      kind = b % 2 === 0 ? 'blur' : 'smear';
    }
  }
  const cap0 = Math.min(0.92 * H, (serifBase(W, H) * s.serifSize * capK) / 100);
  const fit = serifFit(ctx, txt, cap0, s.serifWidth / 100, 0.9 * W);
  serifEntered(ctx, H, txt, W / 2, centerY(H, 0.49, s), fit.cap, fit.sx, p.text, kind, since, s);
}

/** The words of a word-by-word / scattered line (caps for a repeated line). */
function wordsTexts(seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig): string[] {
  return seg.words.map((w) => (seg.caps ? clean(w.text, style).toUpperCase() : lineText(w.text, s, style)));
}

/** The size of a word-by-word line: bigger for short lines ("i see"), shrunk to fit 0.9 W. */
function wordsEm(ctx: Ctx, W: number, H: number, texts: string[], s: VibeyV1Settings): { em: number; want: number; wordW: number[]; space: number } {
  const F = RED_FONT.sans;
  const S = vibeyFontPxScale(W, H);
  const font100 = fontStr(F.weight, REF, F.family);
  const wordW = texts.map((x) => measure(ctx, font100, x) / REF);
  const space = measure(ctx, font100, ' ') / REF;
  const chars = texts.join(' ').length;
  const boost = Math.min(2.8, Math.max(1, 14 / Math.max(1, chars)));
  const full = wordW.reduce((a, b) => a + b, 0) + space * Math.max(0, texts.length - 1);
  const want = 0.128 * S * (s.wordsSize / 100) * boost;
  const em = Math.min(want, (0.9 * W) / Math.max(1e-3, full));
  return { em, want, wordW, space };
}

/** Word-by-word line: small bold words landing one by one, centred; flash frames and stretch-snaps. */
function drawWords(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint, c: VibeyColors) {
  const texts = wordsTexts(seg, s, style);
  // a flash frame: the new word as a giant serif word on the other colour, for one frame
  for (let i = 0; i < seg.words.length; i++) {
    const w = seg.words[i];
    if (w.flash && t >= w.start - 1e-9 && t < w.start + VIBEY_FLASH_SEC) {
      const q = paintFor(c, !p.light);
      ctx.fillStyle = q.bg;
      ctx.fillRect(0, 0, W, H);
      const txt = bigText(w.text, style);
      const fit = serifFit(ctx, txt, (serifBase(W, H) * s.serifSize) / 100, s.serifWidth / 100, 0.9 * W);
      serifText(ctx, txt, W / 2, centerY(H, 0.49, s), fit.cap, fit.sx, q.text);
      return;
    }
  }
  const F = RED_FONT.sans;
  const fit = wordsEm(ctx, W, H, texts, s);
  const { wordW, space } = fit;
  let em = fit.em;
  // a narrow (portrait) frame wraps a long line into up to 3 balanced rows rather than shrinking it,
  // and no landed word is ever drawn below the readable minimum (vibeyMinTextPx)
  const minEm = vibeyMinTextPx(W, H) / F.asc;
  let rows: number[][] = [texts.map((_, i) => i)];
  if (fit.em < Math.max(0.62 * fit.want, minEm) && texts.length > 1) {
    const short = texts.map(vibeyIsShortWord);
    let e = Math.max(fit.want, minEm);
    let done = false;
    for (let tries = 0; tries < 30 && e >= minEm - 1e-9; tries++) {
      const r = vibeyWrapRows(wordW.map((w) => w * e), space * e, 0.9 * W, 3, short);
      if (r) {
        rows = r;
        em = e;
        done = true;
        break;
      }
      e *= 0.94;
    }
    if (!done) ({ em, rows } = lineLayout(wordW, space, Math.max(fit.want, minEm), minEm, W, H, short));
  }
  em = Math.max(em, minEm);
  const pitch = 1.2 * em;
  const block = (rows.length - 1) * pitch;
  ctx.save();
  ctx.font = fontStr(F.weight, em, F.family);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.text;
  rows.forEach((r, ri) => {
    // each row is centred on its words that have settled (a stretching word does not move it yet)
    let visW = 0;
    let n = 0;
    r.forEach((i) => {
      const w = seg.words[i];
      if (w.start > t + 1e-9) return;
      if (w.stretch && t < w.start + VIBEY_STRETCH_SEC) return;
      visW += wordW[i] * em + (n ? space * em : 0);
      n++;
    });
    const base = centerY(H, 0.5, s) - block / 2 + ri * pitch + (F.asc * em) / 2;
    let x = W / 2 - visW / 2;
    let first = true;
    r.forEach((i) => {
      const w = seg.words[i];
      if (w.start > t + 1e-9) return;
      if (!first) x += space * em;
      first = false;
      // the line's first word fades in; later words cut in (reference)
      const a = i === 0 ? vibeyWordsAlpha(t - w.start, s.wordsFadeSec) : 1;
      const sy = w.stretch ? vibeyStretchAt(t - w.start) : 1;
      ctx.globalAlpha = a;
      if (sy !== 1) {
        const mid = base - (F.asc * em) / 2;
        ctx.save();
        ctx.translate(0, mid);
        ctx.scale(1, sy);
        ctx.translate(0, -mid);
        ctx.fillText(texts[i], x, base);
        ctx.restore();
      } else ctx.fillText(texts[i], x, base);
      x += wordW[i] * em;
    });
  });
  ctx.restore();
}

/** Scattered words: one small word at a time, where it sits in the line spread over walkSpan of W. */
function drawWalk(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, k: number, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const texts = wordsTexts(seg, s, style);
  const F = RED_FONT.sans;
  const S = vibeyFontPxScale(W, H);
  const font100 = fontStr(F.weight, REF, F.family);
  const wordW = texts.map((x) => measure(ctx, font100, x) / REF);
  const space = measure(ctx, font100, ' ') / REF;
  const full = wordW.reduce((a, b) => a + b, 0) + space * Math.max(0, texts.length - 1);
  let em = 0.128 * S * (s.wordsSize / 100);
  if (wordW[k] * em > 0.9 * W) em = (0.9 * W) / wordW[k];
  // the word's centre in the natural line, mapped onto the span
  let c0 = 0;
  for (let i = 0; i < k; i++) c0 += wordW[i] + space;
  c0 += wordW[k] / 2;
  const span = (s.walkSpan / 100) * W;
  const half = (wordW[k] * em) / 2;
  const cx = Math.min(W - half - 0.03 * W, Math.max(half + 0.03 * W, W / 2 + (c0 / Math.max(1e-3, full) - 0.5) * span));
  const base = centerY(H, 0.5, s) + (F.asc * em) / 2;
  ctx.save();
  ctx.globalAlpha = vibeyWordsAlpha(t - seg.words[k].start, Math.min(0.06, s.wordsFadeSec));
  ctx.font = fontStr(F.weight, em, F.family);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.text;
  ctx.fillText(texts[k], cx, base);
  ctx.restore();
}

/** Outline + filled: outline word on top, filled word under it, later words in a band across the middle. */
function drawRedOutline(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint) {
  const k = vibeyWordAt(seg, t);
  if (k < 0) return;
  const ws = seg.words;
  const kSz = s.serifSize / 70;
  if (ws.length === 1) {
    drawSerif(ctx, W, H, t, seg, 0, s, style, p);
    return;
  }
  const B = serifBase(W, H);
  const cap = Math.min(0.46 * B, 0.353 * B * kSz);
  const gap = 0.007 * B;
  const t0 = bigText(ws[0].text, style);
  const f0 = serifFit(ctx, t0, cap, s.serifWidth / 100, 0.9 * W);
  const t1 = bigText(ws[1].text, style);
  const f1 = serifFit(ctx, t1, cap, s.serifWidth / 100, 0.9 * W);
  // the pair is centred as a block (each word at its fitted height)
  const mid = centerY(H, 0.5, s) + (f0.cap - f1.cap) / 4;
  const cyTop = mid - gap / 2 - f0.cap / 2;
  const cyBot = mid + gap / 2 + f1.cap / 2;
  serifText(ctx, t0, W / 2, cyTop, f0.cap, f0.sx, p.text, Math.max(1, 0.0088 * B));
  if (k >= 1) {
    serifEntered(ctx, H, t1, W / 2, cyBot, f1.cap, f1.sx, p.text, s.serifIn === 'cut' ? 'cut' : 'smear', t - ws[1].start, s, 0.25);
  }
  if (k >= 2 && s.outlineBanner) {
    // the band: rules drawing in from the left, the word sliding in blurred
    const b = vibeyBannerAt(t - ws[k].start);
    // reference band 0.395..0.617 H around a 0.353 H cap pair: 0.63 of a cap tall, centred on the join
    const bandH = 0.63 * Math.max(f0.cap, f1.cap);
    const y0 = mid + 0.022 * B - bandH / 2;
    const y1 = y0 + bandH;
    ctx.save();
    ctx.fillStyle = p.bg;
    ctx.fillRect(0, y0, W, y1 - y0);
    ctx.globalAlpha = 0.7;
    ctx.fillStyle = p.text;
    const rule = Math.max(1, 0.006 * H);
    ctx.fillRect(0, y0 - rule / 2, W * b.rules, rule);
    ctx.fillRect(0, y1 - rule / 2, W * b.rules, rule);
    ctx.restore();
    const F = RED_FONT.sans;
    const S = vibeyFontPxScale(W, H);
    const txt = lineText(ws[k].text, s, style);
    let em = Math.min(0.135 * S, 0.44 * bandH / RED_FONT.sans.asc) * (s.wordsSize / 100);
    const ww = (measure(ctx, fontStr(F.weight, REF, F.family), txt) / REF) * em;
    if (ww > 0.9 * W) em *= (0.9 * W) / ww;
    const base = (y0 + y1) / 2 + (F.asc * em) / 2;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y0, W, y1 - y0);
    ctx.clip();
    ctx.font = fontStr(F.weight, em, F.family);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = p.text;
    const blur = Math.min(8, b.smear * W * 0.08);
    if (blur > 0.5 && 'filter' in ctx) ctx.filter = `blur(${blur.toFixed(2)}px)`;
    smear(ctx, b.smear * W, 0, () => ctx.fillText(txt, W / 2 + b.dx * W, base), 10);
    if (blur > 0.5 && 'filter' in ctx) ctx.filter = 'none';
    ctx.restore();
  }
}

/** Left stack: soft bold serif rows from the top left, the last row big in CAPS, the final word turned in a side panel. */
function drawLeft(ctx: Ctx, W: number, H: number, t: number, seg: VibeySeg, s: VibeyV1Settings, style: LyricStyleConfig, p: Paint, c: VibeyColors) {
  const F = RED_FONT.left;
  const S = vibeyFontPxScale(W, H);
  const hasPanel = seg.words.some((w) => w.panel);
  const raw = seg.words.map((w) => w.text);
  const font100 = fontStr(F.weight, REF, F.family);
  const space = measure(ctx, font100, ' ') / REF;
  const panelW = hasPanel ? 0.178 * W : 0;
  const maxW = W - panelW - 0.075 * W;
  // no landed word below the readable minimum: a long line takes more (narrower) rows first
  const minEm = vibeyMinTextPx(W, H) / F.asc;
  const layout = (maxRows: number) => {
    const rows = vibeyLeftRows(raw, hasPanel, maxRows);
    const last = rows.length - 1;
    const texts = seg.words.map((w, i) => (rows[last]?.includes(i) && rows.length > 1 ? clean(w.text, style).toUpperCase() : lineText(w.text, s, style)));
    const rowEmW = rows.map((r) => r.reduce((a, i, j) => a + measure(ctx, font100, texts[i]) / REF + (j ? space : 0), 0));
    // sizes: rows em 0.275 S, the big row 1.87x; one scale fits the block in the frame
    const bigK = rows.length > 1 ? 1.87 : 1;
    const rowEm = rows.map((_, ri) => (ri === last ? bigK : 1));
    const blockH = (e: number) => rows.reduce((a, _, ri) => a + (ri === 0 ? F.cap * e * rowEm[ri] : ri === last && rows.length > 1 ? F.cap * e * bigK + 0.32 * e : 0.78 * e), 0) + 0.24 * e;
    const widest = Math.max(...rowEmW.map((w, ri) => w * rowEm[ri]));
    const em = Math.min(0.275 * S * (s.leftSize / 100), maxW / Math.max(1e-3, widest), (0.92 * H) / blockH(1));
    return { rows, last, texts, rowEm, blockH, em };
  };
  let L = layout(4);
  for (let maxRows = 5; L.em < minEm && maxRows <= 8; maxRows++) {
    const next = layout(maxRows);
    if (next.em > L.em) L = next;
  }
  const { rows, last, texts, rowEm, blockH } = L;
  const em = Math.max(L.em, minEm);
  const x0 = 0.0375 * W;
  const top = H > W ? Math.max(0.084 * H, (H - blockH(em)) / 2) : 0.084 * H;
  ctx.save();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = p.text;
  let base = top;
  rows.forEach((r, ri) => {
    const e = em * rowEm[ri];
    base += ri === 0 ? F.cap * e : ri === last && rows.length > 1 ? F.cap * e + 0.32 * em : 0.78 * em;
    let x = x0;
    ctx.font = fontStr(F.weight, e, F.family);
    r.forEach((i, j) => {
      if (j) x += space * e;
      const w = seg.words[i];
      const dt = t - w.start;
      const ww = (measure(ctx, font100, texts[i]) / REF) * e;
      if (dt >= -1e-9) {
        const u = Math.min(1, dt / 0.2);
        const rise = j === 0 && ri > 0 ? (1 - smoothstep(dt / 0.18)) * (ri === last ? 0.35 : 0.2) * e : 0;
        const blur = (1 - Math.min(1, dt / 0.16)) * 0.05 * e;
        ctx.save();
        ctx.globalAlpha = ri > 0 && j === 0 ? Math.min(1, 0.35 + u) : smoothstep(u);
        if (blur > 0.5 && 'filter' in ctx) ctx.filter = `blur(${blur.toFixed(2)}px)`;
        ctx.fillText(texts[i], x, base + rise);
        if (blur > 0.5 && 'filter' in ctx) ctx.filter = 'none';
        ctx.restore();
      }
      x += ww;
    });
  });
  ctx.restore();
  if (!hasPanel) return;
  const pw = seg.words[seg.words.length - 1];
  if (t < pw.start - 1e-9) return;
  const q = paintFor(c, !p.light);
  const sl = vibeyPanelAt(t - pw.start);
  const wipe = seg.wipe !== undefined ? vibeyWipeAt(t, seg.wipe) : 0;
  let px = W - panelW + sl.off * panelW;
  px = px + (-0.12 * W - px) * wipe;
  const tail = sl.smear * panelW + wipe * 0.35 * W;
  ctx.save();
  ctx.fillStyle = q.bg;
  ctx.fillRect(px, 0, W - px + 1, H);
  if (tail > 1) {
    // the moving edge smeared (a soft ramp ahead of it)
    const g = ctx.createLinearGradient(px - tail, 0, px, 0);
    g.addColorStop(0, `${q.bg}00`);
    g.addColorStop(1, q.bg);
    ctx.fillStyle = g;
    ctx.fillRect(px - tail, 0, tail, H);
  }
  if (wipe < 0.3) {
    const txt = lineText(pw.text, s, style);
    let e = 0.9 * (0.178 * W);
    const len = (measure(ctx, font100, txt) / REF) * e;
    if (len > 0.86 * H) e *= (0.86 * H) / len;
    const cx = px + panelW / 2;
    ctx.translate(cx, H / 2);
    ctx.rotate(Math.PI / 2);
    ctx.font = fontStr(F.weight, e, F.family);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = q.text;
    ctx.globalAlpha = 1 - wipe / 0.3;
    smear(ctx, 0, -sl.smear * panelW, () => ctx.fillText(txt, 0, (F.asc * e) / 2 - 0.04 * e), 8);
  }
  ctx.restore();
}

function drawOutro(ctx: Ctx, W: number, H: number, t: number, durationSec: number, s: VibeyV1Settings) {
  const k = vibeyOutroAt(t, durationSec, s.outroSec);
  if (k >= 1) return;
  ctx.save();
  ctx.globalAlpha = 1 - k;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, H);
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
  const plan = planFor(Array.isArray(o.lyrics) ? o.lyrics : [], s, o.durationSec, Array.isArray(o.beats) ? o.beats : null);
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
  drawFlicker(ctx, W, H, t, s, p.light, s.combo === 'blood-black' ? c.light : '#FFFFFF');
  const si = vibeySegAt(plan, t);
  if (si >= 0) drawSegment(ctx, W, H, t, plan, si, s, style, c, p);
  if (s.wmShow) drawWatermark(ctx, W, H, s, style, p);
  drawOutro(ctx, W, H, t, o.durationSec, s);
  ctx.restore();
}
