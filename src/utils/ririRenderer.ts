/**
 * "riri v1" lyric style renderer: a clear CD player with the user's picture on a spinning disc, white
 * ornaments, a vertical watermark and Arial Narrow lyrics typed word by word on the left, all moving
 * as one group on the measured camera loop (ririStyle.ts / data/ririCamera.ts). Pure black frame.
 *
 * Per frame this only composites cached bitmaps (player back, rotated disc, lid, ornament) and a
 * handful of fillText calls; the player, the disc and the tint are drawn once (ririPlayer.ts). Every
 * effect is a function of the media time, so the preview and the export match frame for frame.
 * The disc picture is the style's first background photo (backgroundPhotoIds[0]), so the existing
 * export path (which already passes the prepared photos) needs no change.
 */
import { syllableTimingKey } from './syllableTiming';
import type { LyricLine, LyricStyleConfig, RiriSettings } from '../types/studio';
import {
  RIRI_PIVOT,
  RIRI_SWAP_SEC,
  RIRI_TEXT,
  RIRI_WM,
  RIRI_DEFAULT_TEXT_SIZE,
  buildRiriUnits,
  computeRiriCamera,
  computeRiriIntro,
  ririArtBounds,
  ririPlayerGeometry,
  ririOrnamentFit,
  RIRI_CLASSIC_CENTRE,
  ririFitBlock,
  ririTextZone,
  findRiriPhrase,
  layoutRiriRows,
  lyricWatermarkReveal,
  ririCameraControls,
  ririGlowEnvelope,
  ririDiscAngle,
  ririGlowAmount,
  ririLayout,
  ririMotionBlur,
  ririPlayerWatermarkAnchor,
  ririSettings,
  ririWatermarkOnLine,
  ririWords,
  rowBaseline,
  shiftProgress,
  unitReveal,
  type RiriCamera,
  type RiriLayout,
  type RiriUnit,
} from './ririStyle';
import {
  RIRI_ART_OVERSAMPLE,
  artScale,
  getRiriDisc,
  getRiriDiscGlow,
  getRiriOrnament,
  getRiriPlayerArt,
  getRiriSheen,
  isRealPlayer,
  type RiriDiscSource,
} from './ririPlayer';
import { cdDefaultSource } from './cdImage';
import { DISC_R } from './ririCaseKit';
import { ARIAL_STACK, formatCanvasFontStack } from './fonts';
import { computeTypingState, drawStyleWatermark } from './watermark';
import { drawBlurredTextToken, shouldBlurLyricWord } from './profanity';
import type { PreparedPhoto } from './photoBackdrop';
import { sharedWatermarkText } from './watermarkCreator';
import { noteTikTokAnchor, tiktokHidesOldMarks } from './tiktokWatermark';

export interface RiriFrameOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Media time with the project's timing offset already applied. */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  backdropPhotos?: PreparedPhoto[] | null;
  durationSec?: number;
  /** Intro at the start / reversed intro at the end (export, and preview while playing from 0). */
  introOutro?: boolean;
  /** Export renders take more motion-blur samples than the live preview. */
  quality?: 'preview' | 'export';
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
/** Camera glow calibration vs the reference (sharp lift share, blurred bloom share, per unit amount). */
export const RIRI_GLOW_LIFT = 0.37;
export const RIRI_GLOW_BLOOM = 0.23;
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

function mixHex(a: string, b: string, k: number): string {
  const p = (h: string) => {
    const c = /^#[0-9a-fA-F]{6}$/.test(h) ? h.slice(1) : 'ffffff';
    return [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16));
  };
  const A = p(a);
  const B = p(b);
  return `rgb(${A.map((v, i) => Math.round(lerp(v, B[i], k))).join(',')})`;
}

// ---- Phrase layout cache ---------------------------------------------------------------------

interface PlacedUnit extends RiriUnit {
  row: number;
  /** Design x of the unit's left edge. */
  x: number;
  /** Laid-out width (design px). */
  w: number;
  isProfane: boolean;
}

interface PhraseLayout {
  units: PlacedUnit[];
  rows: number;
  /** First reveal time of each row. */
  rowStart: number[];
  /** Horizontal squeeze for rows that still overflow (1 = none). */
  fit: number;
  /** Widest row at the full em (design px). */
  widest: number;
}

const phraseCache = new Map<string, PhraseLayout>();

function phraseLayout(
  ctx: CanvasRenderingContext2D,
  line: LyricLine,
  font: string,
  em: number,
  widthK: number,
  blurProfanity: boolean,
  maxRowW: number = RIRI_TEXT.maxRowW,
  left: number = RIRI_TEXT.left
): PhraseLayout {
  const words = ririWords(line);
  const key = `${line.id}|${font}|${widthK}|${blurProfanity ? 1 : 0}|${maxRowW.toFixed(1)}|${left}|${words.map((w) => `${w.text}@${w.start.toFixed(3)}-${(w.sungEnd ?? w.end).toFixed(3)}`).join(' ')}|${syllableTimingKey()}`;
  const hit = phraseCache.get(key);
  if (hit) return hit;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = font;
  const m = (s: string) => ctx.measureText(s).width * widthK;
  const widths = words.map((w) => m(w.layout ?? w.text));
  const spaceW = m(' ');
  // the row width limit is the clear space beside / under the CD art (bigger text wraps into more rows)
  const maxW = maxRowW;
  const rows = layoutRiriRows(widths, spaceW, maxW);
  const units = buildRiriUnits(words);
  const wordRow: number[] = [];
  const wordX: number[] = [];
  let widest = 0;
  rows.forEach((idxs, r) => {
    let x = 0;
    idxs.forEach((wi, k) => {
      if (k > 0) x += spaceW;
      wordRow[wi] = r;
      wordX[wi] = x;
      x += widths[wi];
    });
    widest = Math.max(widest, x);
  });
  // a block that still overflows (long words, 3 full rows) is scaled down as a whole by the frame
  // (see ririFitBlock), never squeezed into the CD: the layout itself stays at the full em
  const fit = 1;
  const chunkOffset = new Map<number, number>();
  const placed: PlacedUnit[] = units.map((u) => {
    const off = chunkOffset.get(u.word) ?? 0;
    chunkOffset.set(u.word, off + m(u.text));
    const fullWordText = words[u.word]?.text ?? u.text;
    const isProfane =
      shouldBlurLyricWord(fullWordText, blurProfanity) || shouldBlurLyricWord(u.text, blurProfanity);
    return {
      ...u,
      row: wordRow[u.word] ?? 0,
      x: left + (wordX[u.word] + off) * fit,
      w: m(u.text) * fit,
      isProfane,
    };
  });
  const rowStart = rows.map((_, r) => Math.min(...placed.filter((u) => u.row === r).map((u) => u.start)));
  ctx.restore();
  const out = { units: placed, rows: rows.length, rowStart, fit, widest };
  if (phraseCache.size > 80) phraseCache.delete(phraseCache.keys().next().value as string);
  phraseCache.set(key, out);
  return out;
}

// ---- Text drawing ------------------------------------------------------------------------------

interface TextCtx {
  ctx: CanvasRenderingContext2D;
  font: string;
  em: number;
  widthK: number;
  /** Frame px per design px (shadow blur is in device px). */
  px: number;
  active: string;
  inactive: string;
  glow: number;
  /** 0..1 camera glow (bloom that follows the camera's motion). */
  camGlow: number;
  /** 0..1 glow on the lyrics (riri textGlow). */
  textGlow: number;
  /** Left edge of the lyric block (design px, text-local). */
  left: number;
  /** Lyric reveal: 'fade' (eased fade + smear in) or 'type' (each word appears at once). */
  reveal: RiriSettings['reveal'];
}

function drawUnitText(
  tc: TextCtx,
  text: string,
  x: number,
  y: number,
  fit: number,
  strokeW = 0,
  isProfane = false
) {
  const { ctx } = tc;
  const sx = tc.widthK * fit;
  if (isProfane) {
    drawBlurredTextToken(ctx, text, x, y, {
      font: tc.font,
      fontPx: tc.em,
      color: String(ctx.fillStyle),
      textAlign: 'left',
      textBaseline: 'alphabetic',
      scaleX: sx,
      strokeWidth: strokeW,
    });
    return;
  }
  ctx.save();
  ctx.translate(x, y);
  if (sx !== 1) ctx.scale(sx, 1);
  ctx.fillText(text, 0, 0);
  if (strokeW > 0) {
    // fresh text reads a little bolder (the reference's bloom), relaxing back to regular
    ctx.lineWidth = strokeW;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = ctx.fillStyle;
    ctx.strokeText(text, 0, 0);
  }
  ctx.restore();
}

/**
 * Draws a phrase block at time t. `forceFull` shows every unit settled (the outgoing block).
 * Returns the baseline of the lowest visible row (design px, after re-centring) or null.
 */
function drawBlock(
  tc: TextCtx,
  L: PhraseLayout,
  t: number,
  opts: { alpha: number; dy: number; vSmear: number; forceFull: boolean; ghost?: boolean }
): number | null {
  const { ctx, em } = tc;
  // rows visible now, and the block's vertical re-centring when a row is added
  let nVis = 0;
  for (let r = 0; r < L.rows; r++) if (opts.forceFull || L.rowStart[r] <= t) nVis = r + 1;
  if (nVis === 0) return null;
  const p = opts.forceFull || nVis === 1 ? 1 : shiftProgress(t, L.rowStart[nVis - 1]);
  const baseOf = (row: number) => lerp(rowBaseline(row, Math.max(1, nVis - 1)), rowBaseline(row, nVis), p);
  const pitchK = em / RIRI_TEXT.em;
  const yOf = (row: number) => RIRI_TEXT.baseline1 + (baseOf(row) - RIRI_TEXT.baseline1) * pitchK + opts.dy;
  const shiftV = opts.forceFull || nVis === 1 ? 0 : (1 - p) * (rowBaseline(0, nVis - 1) - rowBaseline(0, nVis)); // >0 while moving up
  for (const u of L.units) {
    const st = opts.forceFull ? { alpha: 1, offsetEm: 0, smear: 0, bloom: 0 } : unitReveal(t - u.start, tc.reveal);
    if (!st) continue;
    const y = yOf(u.row);
    const x = u.x + st.offsetEm * em;
    const a = opts.alpha * st.alpha;
    if (a <= 0.003) continue;
    ctx.fillStyle = mixHex(tc.inactive, tc.active, clamp01((st.alpha - 0.15) / 0.85));
    // horizontal smear from the right while landing: a fading streak of copies behind the word
    if (st.smear > 0.02 && !opts.ghost) {
      const n = 5;
      for (let i = n; i >= 1; i--) {
        const f = i / n;
        ctx.globalAlpha = a * 0.34 * st.smear * (1 - f) ** 1.4;
        drawUnitText(tc, u.text, x + f * 0.42 * em * st.smear, y, L.fit, 0, u.isProfane);
      }
    }
    // the lyrics glow with the CD: a soft steady halo that swells with every camera glow burst
    ctx.globalAlpha = a;
    if (tc.textGlow > 0 && !opts.ghost) {
      const g = tc.textGlow * (0.45 + 0.9 * tc.camGlow);
      ctx.shadowColor = tc.active;
      ctx.shadowBlur = em * 0.5 * g * (tc.px || 1);
      drawUnitText(tc, u.text, x, y, L.fit, 0, u.isProfane);
      // a second, wider and fainter pass for the bloom
      ctx.globalAlpha = a * 0.5 * g;
      ctx.shadowBlur = em * 1.2 * g * (tc.px || 1);
      drawUnitText(tc, u.text, x, y, L.fit, 0, u.isProfane);
      ctx.shadowBlur = 0;
      ctx.globalAlpha = a;
    }
    drawUnitText(tc, u.text, x, y, L.fit, 0, u.isProfane);
    // vertical smear while the block re-centres or swaps
    const vs = opts.vSmear + Math.abs(shiftV) / (em * 0.6);
    if (vs > 0.02 && !opts.ghost) {
      const dir = opts.vSmear > 0 ? 1 : -1;
      for (let i = 1; i <= 4; i++) {
        ctx.globalAlpha = a * 0.24 * Math.min(1, vs) * (1 - i / 5);
        drawUnitText(tc, u.text, x, y + dir * (i / 4) * 0.3 * em * Math.min(1, vs), L.fit, 0, u.isProfane);
      }
    }
  }
  ctx.globalAlpha = 1;
  lastRow0Baseline = yOf(0);
  lastBlockBox = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const u of L.units) {
    if (u.row >= nVis) continue;
    const y = yOf(u.row);
    lastBlockBox.x0 = Math.min(lastBlockBox.x0, u.x);
    lastBlockBox.x1 = Math.max(lastBlockBox.x1, u.x + u.w);
    lastBlockBox.y0 = Math.min(lastBlockBox.y0, y - em * 0.76);
    lastBlockBox.y1 = Math.max(lastBlockBox.y1, y + em * 0.22);
  }
  return yOf(nVis - 1);
}

/** Baseline of the first row of the last block drawBlock drew (TikTok watermark anchor). */
let lastRow0Baseline = 0;
/** The visible rows' box of that block (text-local design px). */
let lastBlockBox = { x0: 0, y0: 0, x1: 0, y1: 0 };

// ---- Frame ----------------------------------------------------------------------------------------

/** The disc picture: the CD image / first background photo (backdropPhotos[0]), else the default print (cdImage.ts). */
function discSource(photos: PreparedPhoto[] | null | undefined): RiriDiscSource | null {
  const p = (photos ?? []).find(Boolean);
  if (!p || !p.sharp || !p.width) return cdDefaultSource();
  return { id: p.id, image: p.sharp };
}

/** Group transform: design -> frame, camera about the pivot. */
function applyGroup(ctx: CanvasRenderingContext2D, lay: RiriLayout, cam: RiriCamera) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.translate(lay.ox, lay.oy);
  ctx.scale(lay.s, lay.s);
  ctx.translate(RIRI_PIVOT.x + cam.dx, RIRI_PIVOT.y + cam.dy);
  ctx.rotate(cam.rot);
  ctx.scale(cam.scale, cam.scale);
  ctx.translate(-RIRI_PIVOT.x, -RIRI_PIVOT.y);
}

/**
 * The flower-lines ornament was traced on a reference frame that is tilted 1.28 deg counter-clockwise
 * (its rules fall 14 px over 628 px); the player art is drawn level. Turning the ornament back about the
 * group pivot makes its rules exactly level when the camera is at rest, like the reference.
 */
export const RIRI_ORNATE_DESKEW = Math.atan2(14, 628);

interface ArtSet {
  orn: ReturnType<typeof getRiriOrnament>;
  /** Clockwise correction of the ornament bitmap (radians, about the pivot). */
  ornRot: number;
  /** Ornament placed around this player (centre + scale). */
  ornFit: { cx: number; cy: number; s: number };
  art: ReturnType<typeof getRiriPlayerArt>;
  disc: ReturnType<typeof getRiriDisc>;
  /** Disc bitmap px per design px. */
  discK: number;
  sheen: ReturnType<typeof getRiriSheen>;
  /** Turn of the light over the disc (radians), set per frame. */
  sheenRot?: number;
}

function loadArt(rs: RiriSettings, photos: PreparedPhoto[] | null | undefined, artK: number): ArtSet {
  const safe = <T,>(f: () => T): T | null => {
    try {
      return f();
    } catch {
      return null; // decoration only: a broken bitmap must never black out the lyrics
    }
  };
  const src = discSource(photos);
  const geo = ririPlayerGeometry(rs.player);
  const real = isRealPlayer(rs.player);
  return {
    orn: safe(() => getRiriOrnament(rs.ornament, artK)),
    ornRot: rs.ornament === 'ornate' ? RIRI_ORNATE_DESKEW : 0,
    ornFit: ririOrnamentFit(rs.player),
    art: safe(() => getRiriPlayerArt(rs.player, rs, artK)),
    disc: safe(() => getRiriDisc(src, rs, artK, rs.player)),
    discK: real ? artScale(artK) * (geo.disc.r / DISC_R.rim) : artScale(artK),
    sheen: safe(() => getRiriSheen(rs.player, rs, Boolean(src), artK)),
  };
}

/** One full draw of the player group (ornament, body, turning disc + clamp, light, glass). */
function drawArt(ctx: CanvasRenderingContext2D, a: ArtSet, angle: number, alpha: number) {
  if (alpha <= 0.002) return;
  ctx.globalAlpha = alpha;
  const { orn, art, disc, sheen } = a;
  if (orn) {
    ctx.save();
    if (a.ornFit.s !== 1 || a.ornFit.cx !== RIRI_CLASSIC_CENTRE.x || a.ornFit.cy !== RIRI_CLASSIC_CENTRE.y) {
      ctx.translate(a.ornFit.cx, a.ornFit.cy);
      ctx.scale(a.ornFit.s, a.ornFit.s);
      ctx.translate(-RIRI_CLASSIC_CENTRE.x, -RIRI_CLASSIC_CENTRE.y);
    }
    if (a.ornRot) {
      ctx.translate(RIRI_PIVOT.x, RIRI_PIVOT.y);
      ctx.rotate(a.ornRot);
      ctx.translate(-RIRI_PIVOT.x, -RIRI_PIVOT.y);
    }
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(orn.canvas, orn.x, orn.y, orn.canvas.width / orn.k, orn.canvas.height / orn.k);
    ctx.restore();
  }
  // while a photographic body is still loading nothing of the player is drawn (no floating disc)
  if (!art) return;
  const { geo } = art;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(art.back, geo.image.x, geo.image.y, geo.image.w, geo.image.h);
  ctx.save();
  ctx.translate(geo.disc.cx, geo.disc.cy);
  if (disc) {
    const d = disc.width / a.discK;
    ctx.save();
    ctx.rotate(angle);
    ctx.drawImage(disc, -d / 2, -d / 2, d, d);
    ctx.restore();
  }
  // the light on the disc turns only slowly while the print spins under it (screened)
  if (sheen) {
    ctx.save();
    ctx.rotate(a.sheenRot ?? 0);
    const op = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = op === 'lighter' ? 'lighter' : 'screen';
    const h = geo.disc.r;
    ctx.drawImage(sheen, -h, -h, 2 * h, 2 * h);
    ctx.globalCompositeOperation = op;
    ctx.restore();
  }
  // the clamp / puck turns with the disc
  if (art.hub && geo.hub) {
    ctx.save();
    ctx.rotate(angle);
    ctx.drawImage(art.hub, geo.hub.x - geo.disc.cx, geo.hub.y - geo.disc.cy, geo.hub.w, geo.hub.h);
    ctx.restore();
  }
  ctx.restore();
  if (art.front) ctx.drawImage(art.front, art.frontBox.x, art.frontBox.y, art.frontBox.w, art.frontBox.h);
}

/**
 * The light over the disc shimmers: it swings a little with time, follows the camera's tilt
 * (amplified) and drifts with the spin, so the rainbow slides across the disc as it turns.
 */
export function ririSheenRotation(t: number, camRot: number, discAngle = 0): number {
  return 0.32 * Math.sin(t * 0.55) + 0.12 * Math.sin(t * 1.37 + 1.1) + camRot * 4 + discAngle * 0.18;
}

/**
 * Camera glow (amount 0..2, 1 = the reference). The reference's player brightens by ~90 % on the
 * fastest moves and blooms softly: the sharp art is added back over itself ('lighter') for the lift,
 * then small pre-blurred copies for the bloom (no per-frame filters).
 */
function drawGlow(ctx: CanvasRenderingContext2D, a: ArtSet, angle: number, amount: number) {
  if (amount <= 0.003) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  drawArt(ctx, a, angle, Math.min(1, amount * RIRI_GLOW_LIFT));
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = Math.min(1, amount * RIRI_GLOW_BLOOM);
  ctx.imageSmoothingQuality = 'high';
  if (a.art?.glow) ctx.drawImage(a.art.glow, a.art.geo.image.x, a.art.geo.image.y, a.art.geo.image.w, a.art.geo.image.h);
  const dg = a.disc ? getRiriDiscGlow(a.disc) : null;
  if (dg && a.art) {
    const d = a.disc!.width / a.discK;
    ctx.translate(a.art.geo.disc.cx, a.art.geo.disc.cy);
    ctx.rotate(angle);
    ctx.globalAlpha = Math.min(1, amount * RIRI_GLOW_BLOOM * 0.75);
    ctx.drawImage(dg, -d / 2, -d / 2, d, d);
  }
  ctx.restore();
}

/** Beside-the-player watermark (reference: right of the player, vertical, top to bottom). */
function drawPlayerWatermark(
  ctx: CanvasRenderingContext2D,
  style: LyricStyleConfig,
  rs: RiriSettings,
  wmText: string,
  t: number,
  px: number,
  alpha: number
) {
  const anchor = ririPlayerWatermarkAnchor(rs.wmSide, rs.wmOrient, ririArtBounds(rs));
  let emW = RIRI_WM.em * anchor.emK * ((style.watermarkSize ?? RIRI_WM.defaultSize) / RIRI_WM.defaultSize);
  ctx.save();
  ctx.font = `italic 700 ${emW}px ${ARIAL_STACK}`;
  let fullW = ctx.measureText(wmText).width;
  if (fullW > anchor.maxLen) {
    emW *= anchor.maxLen / fullW;
    ctx.font = `italic 700 ${emW}px ${ARIAL_STACK}`;
    fullW = ctx.measureText(wmText).width;
  }
  let shown = wmText;
  if (style.watermarkTyping) {
    const ts = computeTypingState(t, wmText);
    shown = Array.from(wmText).slice(0, ts.visibleChars).join('');
  }
  ctx.translate(anchor.x, anchor.y);
  ctx.rotate(anchor.rot);
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = alpha * Math.max(0.15, Math.min(1, (style.watermarkOpacity ?? 100) / 100));
  ctx.fillStyle = style.activeColor || '#FFFFFF';
  ctx.shadowBlur = 0; // crisp, no glow while it types in
  void px;
  const x0 = anchor.align === 'left' ? 0 : anchor.align === 'right' ? -fullW : -fullW / 2;
  ctx.fillText(shown, x0, 0);
  ctx.restore();
}

/** On-the-lyrics watermark: small italic credit under the block's last row, typed or faded in. */
function drawLyricWatermark(
  tc: TextCtx,
  style: LyricStyleConfig,
  rs: RiriSettings,
  wmText: string,
  bottomBaseline: number,
  age: number,
  alpha: number
) {
  const k = lyricWatermarkReveal(age);
  if (k <= 0 || alpha <= 0.003) return;
  const { ctx, em } = tc;
  const emW = em * 0.24 * ((style.watermarkSize ?? RIRI_WM.defaultSize) / RIRI_WM.defaultSize);
  const chars = Array.from(wmText);
  let shown = wmText;
  let a = alpha * Math.max(0.15, Math.min(1, (style.watermarkOpacity ?? 100) / 100));
  let dx = 0;
  if (rs.wmAnim === 'type') {
    shown = chars.slice(0, Math.max(1, Math.ceil(k * chars.length))).join('');
  } else {
    a *= k;
    dx = (1 - k) * emW * 0.6;
  }
  ctx.save();
  ctx.font = `italic 700 ${emW}px ${ARIAL_STACK}`;
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = tc.active;
  ctx.globalAlpha = a;
  ctx.shadowBlur = 0; // typed in without a glow
  const x = tc.left + em * 0.03 + dx;
  const y = bottomBaseline + em * 0.2 + emW * 1.05;
  ctx.fillText(shown, x, y);
  if (rs.wmAnim === 'type' && k < 1) {
    const w = ctx.measureText(shown).width;
    ctx.shadowBlur = 0;
    ctx.fillRect(x + w + emW * 0.12, y - emW * 0.95, Math.max(1, emW * 0.09), emW * 1.15);
  }
  ctx.restore();
}

export function renderRiriFrame(o: RiriFrameOptions) {
  const { ctx, width, height, style } = o;
  const t = Math.max(0, o.timeSec);
  const rs = ririSettings(style);
  const lay = ririLayout(width, height);
  const intro = computeRiriIntro(t, o.durationSec, Boolean(o.introOutro) && rs.intro);

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = /^#[0-9a-fA-F]{6}$/.test(style.solidColor || '') ? style.solidColor : '#000000';
  ctx.fillRect(0, 0, width, height);

  const ctrl = ririCameraControls(rs);
  const cam = computeRiriCamera(t, ctrl);
  const px = lay.s * cam.scale;
  // glow follows the camera: a burst on every move / shake, back to nothing on each hold
  const glowAmt = rs.cameraGlow > 0 ? ririGlowAmount(rs.cameraGlow, ririGlowEnvelope(t, ctrl)) : 0;
  const mb = ririMotionBlur(t, rs.motionBlur / 100, ctrl);
  const nS = Math.min(mb.samples, o.quality === 'export' ? 6 : 3);
  const sampleT = (j: number) => Math.max(0, t - (mb.shutter * j) / nS);
  const sampleCams = Array.from({ length: nS }, (_, j) => computeRiriCamera(sampleT(j + 1), ctrl));

  // typed text, or the creator handle when blank; '' when the watermark is off
  // (riri v1 / v2 with Watermark v3 on: the stamp is the only mark, the old handle steps aside)
  const wmText = tiktokHidesOldMarks(style) ? '' : sharedWatermarkText(style);
  const wmOn = Boolean(wmText);
  const wmPlayerPos = (style.watermarkPosition ?? 'player-right') === 'player-right';

  if (intro.content > 0.001) {
    // bitmaps at >= 2x the output scale (the camera only ever zooms out a little)
    const set = loadArt(rs, o.backdropPhotos, lay.s * RIRI_ART_OVERSAMPLE);
    set.sheenRot = ririSheenRotation(t, cam.rot, ririDiscAngle(t, rs));
    applyGroup(ctx, lay, cam);
    drawArt(ctx, set, ririDiscAngle(t, rs), intro.content);
    // motion blur: average the group over the camera's last `shutter` seconds (disc spin included)
    for (let j = 0; j < nS; j++) {
      applyGroup(ctx, lay, sampleCams[j]);
      drawArt(ctx, set, ririDiscAngle(sampleT(j + 1), rs), intro.content / (j + 2));
    }
    applyGroup(ctx, lay, cam);
    drawGlow(ctx, set, ririDiscAngle(t, rs), glowAmt * intro.content);
    ctx.globalAlpha = intro.content;

    if (wmOn && wmPlayerPos && rs.wmPlace !== 'lyrics') {
      drawPlayerWatermark(ctx, style, rs, wmText, t, px, intro.content);
    }

    // lyrics
    const size = style.normalTextSize ?? style.fontSize ?? RIRI_DEFAULT_TEXT_SIZE;
    const em = RIRI_TEXT.em * (size / RIRI_DEFAULT_TEXT_SIZE);
    const font = `${style.fontWeight ?? 400} ${em}px ${formatCanvasFontStack(style.fontFamily || 'Arial Narrow', style.customFontFamily)}`;
    const widthK = Math.max(0.6, Math.min(1, (style.textWidthPct ?? 100) / 100));
    const tc: TextCtx = {
      ctx,
      font,
      em,
      widthK,
      px,
      active: style.activeColor || '#FFFFFF',
      inactive: style.inactiveColor || '#8A8A8A',
      glow: clamp01((style.glowIntensity ?? 30) / 100),
      camGlow: Math.min(1, glowAmt),
      textGlow: clamp01(rs.textGlow / 100),
      left: RIRI_TEXT.left,
      reveal: rs.reveal,
    };
    // the clear zone the lyrics live in (text-local design px): beside / under the CD art with a gap
    const zoneD = ririTextZone(rs, lay.portrait, wmOn && wmPlayerPos);
    const zone = { x: zoneD.x - lay.textDX, y: zoneD.y - lay.textDY, w: zoneD.w, h: zoneD.h };
    tc.left = zone.x;
    const pitch = RIRI_TEXT.pitch * (em / RIRI_TEXT.em);
    /** Scales + shifts a block so it fits the zone (about its left edge / centre baseline). */
    const fitBlock = (L: PhraseLayout) => {
      const f = ririFitBlock(zone, L.widest, L.rows, em, pitch, RIRI_TEXT.baseline1);
      ctx.translate(zone.x, RIRI_TEXT.baseline1 + f.dy);
      ctx.scale(f.scale, f.scale);
      ctx.translate(-zone.x, -RIRI_TEXT.baseline1);
    };
    const win = findRiriPhrase(o.lyrics, t);
    const lyricWm = wmOn && rs.wmPlace !== 'player';
    const drawLyrics = (alphaMul: number, ghost: boolean) => {
      ctx.save();
      ctx.translate(lay.textDX, lay.textDY);
      ctx.font = font;
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      const contentA = intro.content * alphaMul;
      const phraseStart = (L: PhraseLayout, line: LyricLine) => {
        const starts = L.units.map((u) => u.start).filter(Number.isFinite);
        if (Number.isFinite(line.start)) starts.push(line.start);
        return starts.length > 0 ? Math.min(...starts) : 0;
      };
      const blurProfanity = style.blurProfanity !== false;
      if (win.prevIndex >= 0) {
        const line = o.lyrics[win.prevIndex];
        const L = phraseLayout(ctx, line, font, em, widthK, blurProfanity, zone.w, zone.x);
        const k = clamp01(win.prevExit);
        const a = contentA * (1 - k);
        ctx.save();
        fitBlock(L);
        const bottom = drawBlock(tc, L, t, { alpha: a, dy: k * 0.35 * em, vSmear: 1 - k, forceFull: true, ghost });
        if (lyricWm && !ghost && bottom !== null && ririWatermarkOnLine(win.prevIndex, rs.wmEvery, rs.wmStart)) {
          drawLyricWatermark(tc, style, rs, wmText, bottom, t - phraseStart(L, line), a);
        }
        ctx.restore();
      }
      if (win.lineIndex >= 0) {
        const line = o.lyrics[win.lineIndex];
        const L = phraseLayout(ctx, line, font, em, widthK, blurProfanity, zone.w, zone.x);
        const since = t - phraseStart(L, line);
        ctx.save();
        fitBlock(L);
        const drop = win.prevIndex >= 0 ? 1 - clamp01(since / RIRI_SWAP_SEC) : 0;
        const a = contentA * (1 - clamp01(win.fadeOut));
        const bottom = drawBlock(tc, L, t, {
          alpha: a,
          dy: -drop * 0.3 * em,
          vSmear: drop > 0 ? -drop : win.fadeOut > 0 ? win.fadeOut : 0,
          forceFull: false,
          ghost,
        });
        if (lyricWm && !ghost && bottom !== null && ririWatermarkOnLine(win.lineIndex, rs.wmEvery, rs.wmStart)) {
          drawLyricWatermark(tc, style, rs, wmText, bottom, since, a);
        }
        if (!ghost && bottom !== null) {
          // TikTok watermark: under the first row, on the block's left edge (Arial Narrow cap 0.716 em)
          const next = o.lyrics[win.lineIndex + 1];
          noteTikTokAnchor(ctx, {
            x: zone.x,
            y: lastRow0Baseline,
            cap: em * 0.716,
            screen: win.lineIndex,
            start: phraseStart(L, line),
            end: next && Number.isFinite(next.start) ? next.start : (Number.isFinite(line.end) ? line.end : t) + 2,
            ...(L.rows > 1 ? { nextTop: lastRow0Baseline + pitch - em * 0.716 } : {}),
            ...(lastBlockBox.x1 > lastBlockBox.x0 ? { box: lastBlockBox } : {}),
          });
        }
        ctx.restore();
      } else if (win.dots > 0) {
        ctx.globalAlpha = contentA;
        ctx.fillStyle = tc.active;
        ctx.shadowBlur = 0;
        drawUnitText(tc, '.'.repeat(win.dots), tc.left, RIRI_TEXT.baseline1, 1);
      }
      ctx.restore();
    };
    drawLyrics(1, false);
    for (let j = 0; j < nS; j++) {
      applyGroup(ctx, lay, sampleCams[j]);
      drawLyrics(0.55 / (j + 2), true);
    }
  }
  ctx.restore();

  // watermark at a frame position (any other choice than "beside the player")
  if (wmOn && !wmPlayerPos && intro.content > 0.5) {
    try {
      const L = lay;
      drawStyleWatermark({
        ctx,
        width,
        height,
        timeSec: t,
        style,
        color: style.activeColor || '#FFFFFF',
        fontStack: ARIAL_STACK,
        fontWeight: 700,
        block: {
          left: L.ox + RIRI_TEXT.left * L.s,
          right: L.ox + (RIRI_TEXT.left + Math.min(RIRI_TEXT.maxRowW, ririTextZone(rs, false).w)) * L.s,
          top: L.oy + 380 * L.s,
          bottom: L.oy + 720 * L.s,
          centerX: L.ox + (RIRI_TEXT.left + RIRI_TEXT.maxRowW / 2) * L.s,
          centerY: L.oy + 550 * L.s,
        },
      });
    } catch {
      /* ignore */
    }
  }

  drawIntroOverlay(ctx, width, height, lay, { ...intro, discCy: ririPlayerGeometry(rs.player).disc.cy });
}

/** Ring / flash / scan bar of the intro and outro (frame space). */
function drawIntroOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  lay: RiriLayout,
  intro: ReturnType<typeof computeRiriIntro> & { discCy: number }
) {
  if (!(intro.ringR > 0 || intro.white > 0 || intro.bar > 0 || intro.edgeGlow > 0)) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const cx = width / 2;
  const cy = height / 2;
  if (intro.ringR > 0) {
    // a soft-edged glowing annulus with a hot core line and a wide faint halo
    const r = intro.ringR * height;
    const lw = Math.max(2.5, r * 0.18);
    ctx.globalCompositeOperation = 'lighter';
    const halo = Math.max(lw * 2.6, 6);
    const r0 = Math.max(0, r - halo);
    const r1 = r + halo;
    const gr = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
    const at = (rr: number) => clamp01((rr - r0) / Math.max(1e-3, r1 - r0));
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(at(r - lw * 1.2), 'rgba(255,255,255,0.14)');
    gr.addColorStop(at(r - lw * 0.5), 'rgba(255,255,255,0.75)');
    gr.addColorStop(at(r), 'rgba(255,255,255,1)');
    gr.addColorStop(at(r + lw * 0.5), 'rgba(255,255,255,0.75)');
    gr.addColorStop(at(r + lw * 1.2), 'rgba(255,255,255,0.14)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.arc(cx, cy, r1, 0, Math.PI * 2);
    ctx.fill();
    // faint inner fill so the centre is not a dead hole while the ring is small
    if (r < height * 0.3) {
      const ig = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      ig.addColorStop(0, 'rgba(255,255,255,0.10)');
      ig.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = ig;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }
  if (intro.edgeGlow > 0) {
    const gr = ctx.createRadialGradient(cx, cy, height * 0.35, cx, cy, Math.hypot(cx, cy));
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.6, `rgba(255,255,255,${0.35 * intro.edgeGlow})`);
    gr.addColorStop(1, `rgba(255,255,255,${0.85 * intro.edgeGlow})`);
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, width, height);
  }
  if (intro.white > 0) {
    // the flash is a touch hotter in the middle
    const w = clamp01(intro.white);
    const gr = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.hypot(cx, cy));
    gr.addColorStop(0, `rgba(255,255,255,${w})`);
    gr.addColorStop(1, `rgba(255,255,255,${w * 0.82})`);
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, width, height);
  }
  if (intro.bar > 0) {
    const bh = intro.barH * height;
    const by = lay.oy + intro.discCy * lay.s;
    const gr = ctx.createLinearGradient(0, by - bh / 2, 0, by + bh / 2);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.3, `rgba(255,255,255,${0.35 * intro.bar})`);
    gr.addColorStop(0.5, `rgba(255,255,255,${0.92 * intro.bar})`);
    gr.addColorStop(0.7, `rgba(255,255,255,${0.35 * intro.bar})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, by - bh / 2, width, bh);
    // hot core line and faint scan lines through the bar
    ctx.fillStyle = `rgba(255,255,255,${intro.bar})`;
    ctx.fillRect(0, by - Math.max(1, height * 0.0016), width, Math.max(2, height * 0.0032));
    ctx.fillStyle = `rgba(0,0,0,${0.12 * intro.bar})`;
    const step = Math.max(3, Math.round(height / 270));
    for (let y = Math.round(by - bh / 2); y < by + bh / 2; y += step) ctx.fillRect(0, y, width, 1);
  }
  ctx.restore();
}
