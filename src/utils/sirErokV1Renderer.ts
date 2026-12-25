/**
 * sir.erok v1 renderer: black / vignetted white backgrounds swapping per line, a didone line building
 * word by word that always fits its box (re-fit on every word, then a slow-then-faster zoom), the
 * line again ~2x and faint behind it, a red stretching word with a glow, red lines, stretching and
 * tilted lines, hair cracks, slices and grey blocks, and the handle at the end. Rules, timings and
 * measurements live in sirErokV1Style.ts (pure, tested).
 *
 * Everything is a function of the lyric clock (no state carried between frames), so the preview and
 * the export draw the same frame for the same time. Text is drawn from cached sprites
 * (textSpriteCache.ts): per frame there is no text layout and no shadow blur, only a few drawImage
 * calls, one cached vignette and one cached red glow.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { noteTikTokAnchor } from './tiktokWatermark';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { newCanvas, type ScratchCanvas, type ScratchCtx } from './scratchCanvas';
import { withResolvedWatermark } from './watermarkCreator';
import { isFontFamilyAvailable } from './fonts';

import { capOf, hash3, measureAdvance, textSprite, type TextSprite } from './textSpriteCache';
import {
  SIR_WM_FAMILY,
  mixHex,
  planSirErok,
  sirAccentOnLight,
  sirBlocksAt,
  sirColors,
  sirEndAt,
  sirErokV1Settings,
  sirFitLine,
  sirFontFamily,
  sirHoldOf,
  sirLightAt,
  sirMaxSpread,
  sirMaxZoom,
  sirRedHeight,
  sirSegAt,
  sirSegKey,
  sirShownAt,
  sirSlicesAt,
  sirSpread,
  sirSpreadTracking,
  sirStretch,
  sirText,
  sirZoom,
  type SirErokV1Settings,
  type SirPlan,
  type SirSeg,
} from './sirErokV1Style';

/** Bodoni Moda standing in for Vogue: width factor and extra weight (measured on the reference, see README-fonts). */
const SIR_STANDIN_WIDTH = 0.9;
const SIR_STANDIN_WEIGHT = 50;

export interface SirErokV1FrameInput {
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

type Ctx = CanvasRenderingContext2D | ScratchCtx;

// ---- caches ------------------------------------------------------------------------------------------------

let settingsCache: { src: unknown; s: SirErokV1Settings } | null = null;
function settingsFor(style: LyricStyleConfig): SirErokV1Settings {
  if (settingsCache && settingsCache.src === style.sirErokV1 && style.sirErokV1) return settingsCache.s;
  const s = sirErokV1Settings(style);
  settingsCache = { src: style.sirErokV1, s };
  return s;
}

let planCache: { lyrics: LyricLine[]; key: string; plan: SirPlan } | null = null;
function planFor(lyrics: LyricLine[], s: SirErokV1Settings, durationSec: number): SirPlan {
  const key = [s.only, s.redEvery, s.wFit, s.wRedLine, s.wStretch, s.wTilt, s.maxWords, s.flipBy, s.startLight, s.redLinger, s.redCut, s.seed].join('|');
  if (planCache && planCache.lyrics === lyrics && planCache.key === key) return planCache.plan;
  const plan = planSirErok(lyrics, s, durationSec);
  planCache = { lyrics, key, plan };
  return plan;
}

/** Cached full-frame vignette for the light background (radial: centre clear, corners darker). */
let vignetteCache: { key: string; cv: ScratchCanvas | null } | null = null;
function vignette(W: number, H: number, edge: string, amount: number): ScratchCanvas | null {
  const key = `${W}x${H}|${edge}|${amount}`;
  if (vignetteCache && vignetteCache.key === key) return vignetteCache.cv;
  // drawn small and scaled up (a soft gradient needs no resolution)
  const w = 192;
  const h = Math.max(32, Math.round((192 * H) / W));
  const cv = newCanvas(w, h);
  if (cv) {
    const c = cv.getContext('2d') as ScratchCtx | null;
    if (c) {
      const g = c.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.hypot(w, h) / 2);
      const a = Math.min(1, 0.6 * (amount / 100));
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.42, 'rgba(0,0,0,0)');
      g.addColorStop(0.72, hexA(edge, a * 0.45));
      g.addColorStop(1, hexA(edge, a));
      c.fillStyle = g;
      c.fillRect(0, 0, w, h);
    }
  }
  vignetteCache = { key, cv };
  return cv;
}

/** Cached red light: a soft radial spot of the accent (drawn small, scaled up). */
let glowCache: { key: string; cv: ScratchCanvas | null } | null = null;
function redLight(color: string): ScratchCanvas | null {
  if (glowCache && glowCache.key === color) return glowCache.cv;
  const cv = newCanvas(128, 128);
  if (cv) {
    const c = cv.getContext('2d') as ScratchCtx | null;
    if (c) {
      const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, hexA(color, 0.55));
      g.addColorStop(0.45, hexA(color, 0.22));
      g.addColorStop(1, hexA(color, 0));
      c.fillStyle = g;
      c.fillRect(0, 0, 128, 128);
    }
  }
  glowCache = { key: color, cv };
  return cv;
}

function hexA(hex: string, a: number): string {
  const p = parseInt(hex.slice(1), 16);
  return `rgba(${(p >> 16) & 255},${(p >> 8) & 255},${p & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
}

function clean(text: string, style: LyricStyleConfig): string {
  if (style.blurProfanity === false) return text;
  return text
    .split(' ')
    .map((w) => (shouldBlurLyricWord(w, true) ? maskCurseWord(w) : w))
    .join(' ');
}

// ---- drawing helpers -----------------------------------------------------------------------------------------

/**
 * Draws a sprite with its visual centre (middle of the advance, middle of the cap height) at (cx, cy)
 * in the current transform, at font px `px`, squeezed sx / stretched sy. With `slices`, the sprite is
 * drawn in horizontal strips shifted sideways (the break-up glitch).
 */
function drawCentered(c: Ctx, sp: TextSprite, cx: number, cy: number, px: number, sx: number, sy: number, slices = -1, seed = 0) {
  const k = px / sp.px;
  const kx = k * sx;
  const ky = k * sy;
  const x0 = cx - (sp.adv * kx) / 2 - sp.ox * kx;
  const baseY = cy + (sp.cap * ky) / 2;
  const y0 = baseY - sp.oy * ky;
  const img = sp.canvas as unknown as CanvasImageSource;
  if (slices < 0) {
    c.drawImage(img, x0, y0, sp.w * kx, sp.h * ky);
    return;
  }
  const n = 7;
  for (let i = 0; i < n; i++) {
    const sy0 = (sp.h * i) / n;
    const sh = sp.h / n;
    const r = hash3(seed, slices, i + 3);
    const dx = r < 0.45 ? 0 : (hash3(seed, slices, i + 40) - 0.5) * sp.cap * kx * 0.5;
    c.drawImage(img, 0, sy0, sp.w, sh, x0 + dx, y0 + sy0 * ky, sp.w * kx, sh * ky);
  }
}

/** Hair cracks through the letters: thin curved strokes in the background colour (they read as breaks). */
function drawCracks(c: Ctx, box: { x0: number; x1: number; cy: number; cap: number }, unit: number, bg: string, ink: string, amount: number, seed: number, key: number, step: number) {
  if (amount <= 0) return;
  const n = Math.min(14, Math.round((2 + ((box.x1 - box.x0) / unit) * 4) * (amount / 100)));
  c.save();
  c.lineCap = 'round';
  for (let i = 0; i < n; i++) {
    const h = (j: number) => hash3(seed, key + step * 131 + i * 17, j);
    const x = box.x0 + h(1) * (box.x1 - box.x0);
    const len = box.cap * (0.5 + 0.9 * h(2));
    const y0 = box.cy - box.cap * 0.6 + h(3) * box.cap * 0.4 - len * 0.15;
    const bend = (h(4) - 0.5) * box.cap * 0.3;
    const outside = h(5) < 0.18;
    c.strokeStyle = outside ? ink : bg;
    c.globalAlpha = outside ? 0.55 : 0.9;
    c.lineWidth = Math.max(0.7, unit * (0.0016 + 0.0022 * h(6)));
    c.beginPath();
    c.moveTo(x, y0);
    c.quadraticCurveTo(x + bend, y0 + len * 0.5, x + bend * 0.4 + (h(7) - 0.5) * box.cap * 0.12, y0 + len);
    c.stroke();
  }
  c.restore();
}

/** Small grey blocks flickering (reference: soft grey rectangles near the edges and under the line). */
function drawBlocks(c: Ctx, W: number, H: number, slot: number, s: SirErokV1Settings, bg: string, ink: string) {
  const n = 1 + Math.floor(hash3(s.seed, slot, 43) * 3);
  c.save();
  c.fillStyle = mixHex(bg, ink, 0.28);
  for (let i = 0; i < n; i++) {
    const h = (j: number) => hash3(s.seed, slot * 7 + i, 50 + j);
    const w = (0.015 + 0.05 * h(1)) * W;
    const hh = (0.008 + 0.02 * h(2)) * H;
    const edge = h(3) < 0.6;
    const x = edge ? (h(4) < 0.5 ? h(5) * 0.08 * W : W - w - h(5) * 0.08 * W) : (0.2 + 0.6 * h(5)) * W;
    const y = (0.12 + 0.76 * h(6)) * H;
    c.globalAlpha = 0.55 + 0.35 * h(7);
    c.fillRect(x, y, w, hh);
  }
  c.restore();
}

// ---- frame -------------------------------------------------------------------------------------------------

export function renderSirErokV1Frame(o: SirErokV1FrameInput) {
  const c = o.ctx as Ctx;
  const W = o.width;
  const H = o.height;
  const t = o.timeSec;
  const style = o.style;
  const s = settingsFor(style);
  const col = sirColors(s);
  const lyrics = Array.isArray(o.lyrics) ? o.lyrics : [];
  const plan = planFor(lyrics, s, o.durationSec);
  const endAt = sirEndAt(plan, o.durationSec);
  const ending = s.wmShow && s.wmPlace === 'end' && t >= endAt;
  const si = ending ? -1 : sirSegAt(plan, t);
  const seg: SirSeg | null = si >= 0 ? plan.segs[si] : null;
  // colour of the last line (for gaps that keep it)
  let prevLight = s.startLight;
  if (!seg) {
    for (let i = plan.segs.length - 1; i >= 0; i--) {
      if (plan.segs[i].start <= t) {
        prevLight = plan.segs[i].light;
        break;
      }
    }
  }
  const light = sirLightAt(seg, s, t, prevLight);
  const bg = light ? col.light : col.dark;
  const ink = light ? col.inkLight : col.inkDark;
  const accentInk = light ? sirAccentOnLight(col.accent, col.light) : col.accent;
  const unit = Math.min(W, H * 1.333);

  c.save();
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.globalCompositeOperation = 'source-over';
  c.fillStyle = bg;
  c.fillRect(0, 0, W, H);
  if (light && s.vignette > 0) {
    const v = vignette(W, H, mixHex(col.light, '#000000', 0.62), s.vignette);
    if (v) c.drawImage(v as unknown as CanvasImageSource, 0, 0, W, H);
  }

  if (seg) drawSegment(c, seg, t, W, H, unit, s, style, { bg, ink, accentInk, light, accent: col.accent, inkLight: col.inkLight });

  const blk = sirBlocksAt(s, t);
  if (blk >= 0) drawBlocks(c, W, H, blk, s, bg, ink);

  if (s.wmShow) {
    let txt = withResolvedWatermark(s, style).wmText.trim();
    if (s.wmHideAt) txt = txt.replace(/^@+/, '');
    txt = txt.toUpperCase();
    const show = s.wmPlace === 'always' || ending;
    if (txt && show) {
      const sp = textSprite({ text: txt, family: SIR_WM_FAMILY, weight: 400, px: 0.054 * H * (s.wmSize / 100), color: s.wmPlace === 'always' ? ink : col.inkDark, tracking: 0.01 });
      if (sp) {
        const px = 0.054 * H * (s.wmSize / 100);
        if (s.wmPlace === 'always') {
          c.globalAlpha = 0.85;
          const k = px / sp.px;
          drawCentered(c, sp, W * 0.965 - (sp.adv * k) / 2, H * 0.93, px, 1, 1);
          c.globalAlpha = 1;
        } else drawCentered(c, sp, W / 2, H / 2, px, 1, 1);
      }
    }
  }
  c.restore();
}

interface Inks {
  bg: string;
  ink: string;
  accentInk: string;
  light: boolean;
  accent: string;
  inkLight: string;
}

function drawSegment(c: Ctx, seg: SirSeg, t: number, W: number, H: number, unit: number, s: SirErokV1Settings, style: LyricStyleConfig, k: Inks) {
  const { n, landed } = sirShownAt(seg, t);
  if (n <= 0) return;
  const fam = sirFontFamily(s.font);
  // Vogue is a single-weight display face: drawn at its own weight once it is there (no faux bold).
  // Until then Bodoni Moda stands in, set as Vogue's proportions: 10 % narrower (Vogue is ~0.9x its
  // width at the same cap height) and 50 heavier, so the stems keep Vogue's ~0.17-cap weight.
  const vogueOn = s.font === 'vogue' && isFontFamilyAvailable('Vogue');
  const standIn = s.font === 'vogue' && !vogueOn;
  const wt = vogueOn ? 400 : standIn ? Math.min(900, s.fontWeight + SIR_STANDIN_WEIGHT) : s.fontWeight;
  const nar = standIn ? SIR_STANDIN_WIDTH : 1;
  const tr = s.tracking / 100;
  const capEm = capOf(fam, wt, 0.71);
  const lingering = t >= seg.until; // red word alone after its line
  const isRed = seg.effect === 'red' && n === seg.words.length;
  const isRedLine = seg.effect === 'redLine';
  const text = clean(sirText(seg, n, s.textCase), style);
  const lineInk = isRedLine ? k.accentInk : k.ink;
  const cx = W / 2;
  const cy = (s.textY / 100) * H;

  // ---- fit ----
  const adv1 = measureAdvance(text, fam, wt, 1, tr);
  const deg = seg.effect === 'tilt' ? s.tiltDeg * seg.tiltSign : 0;
  const capScale = isRed ? s.redLineCap / Math.max(1, s.maxCap) : 1;
  const boxScale = deg ? 0.92 : 1;
  // fitted as the narrower face it is drawn as (the squeeze carries the stand-in's narrowing)
  const fitAt = (a1: number) => {
    const f = sirFitLine(a1 * nar, capEm, W, H, s, boxScale, capScale);
    return nar === 1 ? f : { ...f, sx: f.sx * nar };
  };
  let fit = fitAt(adv1);
  if (s.refitSec > 0 && n > 1 && t - landed < s.refitSec) {
    const prevText = clean(sirText(seg, n - 1, s.textCase), style);
    const pf = fitAt(measureAdvance(prevText, fam, wt, 1, tr));
    const u = (t - landed) / s.refitSec;
    const e = 1 - (1 - u) * (1 - u);
    fit = { ...fit, px: pf.px + (fit.px - pf.px) * e, sx: pf.sx + (fit.sx - pf.sx) * e };
  }
  const sy = seg.effect === 'stretch' ? sirStretch((t - seg.start) / Math.max(0.2, seg.until - seg.start), s.stretchTo) : 1;
  const moving = s.zoomOn && seg.effect !== 'stretch';
  // the held-line motion: the letter spacing opens with the cap height fixed (reference), or the
  // whole line zooms (v1 / v2 look). A single letter has no spacing to open, so it zooms.
  const perEm = moving && s.holdMotion === 'spacing' ? (measureAdvance(text, fam, wt, 1, tr + 0.1) - adv1) / 0.1 : 0;
  const spacing = moving && s.holdMotion === 'spacing' && perEm > 0.5;
  let z = 1;
  let dtr = 0;
  if (moving && spacing) {
    let f = sirSpread(t - landed, sirHoldOf(seg, n), s.zoomAmount, s.zoomSec);
    f = Math.min(f, sirMaxSpread(adv1 * fit.px * fit.sx, fit.cap * sy, deg, (s.maxWidth / 100) * W));
    dtr = sirSpreadTracking(adv1, perEm, f);
  } else if (moving) {
    z = sirZoom(t - landed, sirHoldOf(seg, n), s.zoomAmount, s.zoomSec);
    const zMax = sirMaxZoom(adv1 * fit.px * fit.sx, fit.cap * sy * 1.25, deg, (s.maxWidth / 100) * W, 0.86 * H);
    z = Math.min(z, Math.max(zMax, 0.05));
  }
  const px = fit.px * z;
  const trNow = tr + dtr;
  const advNow = dtr > 0 ? adv1 + perEm * dtr : adv1;
  const lineW = advNow * px * fit.sx;
  const lineCap = capEm * px * sy;
  // the canvas may add a spacing after the last letter too: shift right by half of it so the ink stays centred
  const nChars = Array.from(text).length;
  const trailing = perEm > nChars - 0.5 ? 1 : 0;
  const inkShift = (trailing * trNow * px * fit.sx) / 2;

  c.save();
  c.translate(cx, cy);
  if (deg) c.rotate((deg * Math.PI) / 180);

  // ---- background text: the line ~2x, faint, repeated across ----
  if (s.bgTextOn && !lingering) {
    const bpx = px * (s.bgScale / 100);
    // one sprite per line (sized for the end of the zoom), scaled every frame
    const bTop = (spacing ? fit.px : fit.px * (1 + s.zoomAmount / 100)) * (s.bgScale / 100);
    const bSpec = { text, family: fam, weight: wt, px: s.bgSoft ? bTop * 0.45 : bTop, color: isRedLine ? k.accentInk : k.ink, tracking: trNow };
    // while the spacing opens the background line opens with it (redrawn each frame, outside the cache)
    const sp = textSprite(dtr > 0 ? { ...bSpec, transient: 'sir-bg' } : bSpec);
    if (sp) {
      c.globalAlpha = s.bgOpacity / 100;
      const bw = advNow * bpx * fit.sx;
      const gap = 0.45 * bpx;
      const startX = s.bgAlign === 'left' ? -lineW / 2 - 0.02 * W + bw / 2 : 0;
      const reach = (Math.hypot(W, H) / 2) * 1.05;
      const kMax = s.bgRepeat ? Math.ceil(reach / (bw + gap)) + 1 : 0;
      for (let j = -kMax; j <= kMax; j++) {
        const x = startX + j * (bw + gap);
        if (x + bw / 2 < -reach || x - bw / 2 > reach) continue;
        drawCentered(c, sp, x + (inkShift * bpx) / Math.max(1e-6, px), 0, bpx, fit.sx, sy);
      }
      c.globalAlpha = 1;
    }
  }

  // ---- red stretching word (behind the line) ----
  if (isRed || (lingering && seg.effect === 'red')) {
    const last = seg.words[seg.words.length - 1];
    const word = clean(s.textCase === 'upper' ? last.text.toUpperCase() : last.text, style);
    const ra1 = measureAdvance(word, fam, wt, 1, tr * 0.5);
    const redW = (s.redWidth / 100) * W;
    const spx = redW / Math.max(1e-6, ra1); // sprite size where the width is right with no squeeze
    const span = Math.max(0.2, seg.redUntil - last.start);
    const hFrac = Math.min(0.9, sirRedHeight((t - last.start) / span, s.redFrom, s.redTo));
    const capPx = capEm * spx;
    const syR = (hFrac * H) / Math.max(1, capPx);
    const dark = !k.light;
    // red light in the background + the word huge and faint behind (on the dark background)
    if (dark && s.redBgGlow > 0) {
      const g = redLight(k.accent);
      if (g) {
        const u = Math.max(0, Math.min(1, (t - last.start) / span));
        c.globalAlpha = Math.min(1, (0.45 + 0.55 * u) * (s.redBgGlow / 100));
        const gw = W * 1.5;
        const gh = H * 1.25;
        c.drawImage(g as unknown as CanvasImageSource, -gw / 2, -gh / 2, gw, gh);
        c.globalAlpha = 1;
      }
    }
    if (s.redGhost > 0) {
      const gpx = spx * 1.45;
      const gs = textSprite({ text: word, family: fam, weight: wt, px: gpx * 0.45, color: k.accentInk, tracking: tr * 0.5 });
      if (gs) {
        c.globalAlpha = s.redGhost / 100;
        const gw = ra1 * gpx;
        const reach = W * 0.75;
        for (let j = -3; j <= 3; j++) {
          const x = j * (gw + 0.08 * gpx);
          if (x + gw / 2 < -reach || x - gw / 2 > reach) continue;
          drawCentered(c, gs, x, 0, gpx, 1, syR * 1.12);
        }
        c.globalAlpha = 1;
      }
    }
    const glow = dark && s.redGlow > 0 ? { em: 0.16 * (s.redGlow / 100), color: k.accent, strength: 2 } : undefined;
    const rs = textSprite({ text: word, family: fam, weight: wt, px: spx, color: k.accentInk, tracking: tr * 0.5, glow });
    if (rs) drawCentered(c, rs, 0, 0, spx, 1, syR);
  }

  // ---- the line ----
  if (!lingering) {
    const glow = isRedLine && !k.light && s.redGlow > 0 ? { em: 0.14 * (s.redGlow / 100), color: k.accent, strength: 2 } : undefined;
    // zoom: one cached sprite sized for the end of the zoom; opening spacing: drawn at the line's own
    // size every frame (sharp at any spacing), in a reused canvas outside the cache
    const sp =
      dtr > 0
        ? textSprite({ text, family: fam, weight: wt, px, color: lineInk, tracking: trNow, glow, transient: 'sir-line' })
        : textSprite({ text, family: fam, weight: wt, px: spacing ? px : Math.max(px, fit.px * (1 + s.zoomAmount / 100)), color: lineInk, tracking: tr, glow });
    if (sp) {
      const sl = sirSlicesAt(seg, s, t);
      drawCentered(c, sp, inkShift, 0, px, fit.sx, sy, sl, s.seed);
      drawCracks(c, { x0: -lineW / 2, x1: lineW / 2, cy: 0, cap: lineCap }, unit, k.bg, k.ink, s.cracks, s.seed, sirSegKey(seg), n);
    }
    // Watermark v3 (the shared TikTok stamp, opt-in): the line reports where it is, under the
    // centred / tilted transform (the stamp follows it; its Shows setting picks Always / every Nth line).
    // The cap is the unstretched one so the stamp stays the same size while a line stretches tall.
    const cap0 = capEm * px;
    noteTikTokAnchor(c, {
      x: -lineW / 2,
      y: cap0 / 2,
      cap: Math.max(1, cap0),
      screen: seg.index,
      line: seg.index,
      start: seg.start,
      end: seg.until,
      box: { x0: -lineW / 2, y0: -lineCap / 2, x1: lineW / 2, y1: lineCap / 2 + cap0 * 0.2 },
      ink: k.ink,
    });
  }
  c.restore();
}
