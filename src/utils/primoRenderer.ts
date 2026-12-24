/**
 * "primo v1" (CD case) frame renderer. Black frame, white condensed lyrics building word by word on
 * the left, the CD case with the user's picture spinning on the disc on the right, a handwritten
 * watermark under the case, the whole frame moving on the measured camera loop (primoStyle.ts).
 *
 * Per frame: three cached bitmaps (case body, disc, sticker) and a handful of fillText calls, so it
 * keeps its frame rate on budget phones. Everything is a function of media time: preview and export
 * match frame for frame. The disc picture is the style's first background photo.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  PRIMO_CASE,
  PRIMO_CASE_CX,
  PRIMO_CASE_CY,
  PRIMO_DISC,
  PRIMO_STICKER,
  PRIMO_SWAP_SEC,
  PRIMO_TEXT_CENTRE_Y,
  PRIMO_WM,
  findPrimoPhrase,
  primoCamera,
  primoDiscAngle,
  primoGlowAmount,
  primoGlowEnvelope,
  primoIntro,
  primoLayout,
  primoRowBaseline,
  primoRows,
  primoSettings,
  primoShiftProgress,
  primoWordReveal,
  primoWords,
  type PrimoCamera,
  type PrimoLayout,
  type PrimoSettings,
} from './primoStyle';
import { PRIMO_STICKER_PAD, getPrimoCaseBody, getPrimoCaseLid, getPrimoDisc, getPrimoSticker, primoArtRes, type PrimoDiscSource } from './primoCase';
import { ARIAL_NARROW_STACK, canvasFontReady } from './fonts';
import { maskCurseWord, shouldBlurLyricWord } from './profanity';
import { applyTextCase } from './lyrics';
import type { PreparedPhoto } from './photoBackdrop';
import { newCanvas, type ScratchCanvas } from './scratchCanvas';
import { finisherDrawText, finisherSymbol, typingFinisherFor, type TypingFinisher } from './wordFinisher';
import { smallBlur } from './ririDraw';
import { getDiscSpecular } from './cdMaterial';
import { cdDefaultSource } from './cdImage';
import { RIRI_GLOW_BLOOM, RIRI_GLOW_LIFT } from './ririRenderer';
import { withResolvedWatermark } from './watermarkCreator';
import { noteTikTokAnchor } from './tiktokWatermark';

export const PRIMO_HAND_STACK = '"Primo Hand", "Cedarville Cursive", "Segoe Script", "Bradley Hand", cursive';

export interface PrimoFrameOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Media time with the project's timing offset applied. */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  backdropPhotos?: PreparedPhoto[] | null;
  durationSec?: number;
  /** Intro / outro (export, and the preview while playing). */
  introOutro?: boolean;
  quality?: 'preview' | 'export';
}

const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

// ---- Phrase layout ---------------------------------------------------------------------------------

interface PlacedWord {
  text: string;
  /** The word as written (word finisher). */
  raw: string;
  start: number;
  end: number;
  /** Sung end (syllable steps follow the voice, not the display hold). */
  sung: number;
  row: number;
  x: number;
  /** Laid-out width (design px). */
  w: number;
}
interface PhraseLayout {
  words: PlacedWord[];
  rows: number;
  rowStart: number[];
}

const phraseCache = new Map<string, PhraseLayout>();

function phraseLayout(ctx: CanvasRenderingContext2D, line: LyricLine, font: string, widthK: number, ps: PrimoSettings, maxRowW: number, blur: boolean): PhraseLayout {
  const words = primoWords(line);
  const key = `${line.id}|${font}|${widthK}|${ps.textCase}|${ps.maxChars}|${maxRowW.toFixed(0)}|${blur ? 1 : 0}|${words.map((w) => `${w.text}@${w.start.toFixed(3)}`).join(' ')}`;
  const hit = phraseCache.get(key);
  if (hit) return hit;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = font;
  const texts = words.map((w) => {
    const cased = applyTextCase(w.text, ps.textCase);
    return blur && shouldBlurLyricWord(cased, true) ? maskCurseWord(cased) : cased;
  });
  const m = (s: string) => ctx.measureText(s).width * widthK;
  const widths = texts.map(m);
  const spaceW = m(' ');
  ctx.restore();
  const rows = primoRows(texts, widths, spaceW, ps.maxChars, maxRowW);
  const placed: PlacedWord[] = [];
  rows.forEach((idxs, r) => {
    let x = 0;
    idxs.forEach((wi, k) => {
      if (k > 0) x += spaceW;
      placed[wi] = { text: texts[wi], raw: words[wi].text, start: words[wi].start, end: words[wi].end, sung: words[wi].sungEnd ?? words[wi].end, row: r, x, w: widths[wi] };
      x += widths[wi];
    });
  });
  const rowStart = rows.map((idxs) => Math.min(...idxs.map((i) => words[i].start)));
  const out = { words: placed.filter(Boolean), rows: rows.length, rowStart };
  // measurements taken with a fallback face are not cached (they change once the font loads)
  if (canvasFontReady(font)) {
    if (phraseCache.size > 60) phraseCache.delete(phraseCache.keys().next().value as string);
    phraseCache.set(key, out);
  }
  return out;
}

interface TextCtx {
  ctx: CanvasRenderingContext2D;
  ps: PrimoSettings;
  em: number;
  widthK: number;
  left: number;
  pitch: number;
  centre: number;
  /** Lyric glow this frame (0 = none): riri v1's steady halo swelling with the camera glow. */
  glow: number;
  /** Frame px per design px (shadowBlur is in frame px). */
  px: number;
  /** Word finisher ("typing"), null when off. */
  fin: TypingFinisher | null;
  finSym: string;
  /** Profanity mask on (the finisher never undoes a mask). */
  blur: boolean;
}

function drawWord(tc: TextCtx, text: string, x: number, y: number) {
  const { ctx } = tc;
  const wt = tc.ps.weight;
  ctx.save();
  ctx.translate(x, y);
  if (tc.widthK !== 1) ctx.scale(tc.widthK, 1);
  ctx.fillText(text, 0, 0);
  if (wt > 0) {
    ctx.lineWidth = wt;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = ctx.fillStyle;
    ctx.strokeText(text, 0, 0);
  }
  ctx.restore();
}

/**
 * Draws a phrase block at time t (design px, text space). `full` = every word settled (outgoing block).
 * hSmearAll smears the whole block sideways (the swap frame); alpha fades it.
 */
/** First visible row's baseline / visible rows of the last block drawn (TikTok watermark anchor). */
let blockRow0 = Number.NaN;
let blockRows = 0;
/** The visible rows' box of that block (text space). */
let blockBox = { x0: 0, y0: 0, x1: 0, y1: 0 };

function drawBlock(tc: TextCtx, L: PhraseLayout, t: number, o: { alpha: number; full: boolean; hSmearAll: number }) {
  const { ctx, ps, em, pitch } = tc;
  const per = Math.max(1, ps.maxRows);
  // the visible page of rows: a phrase longer than maxRows continues on a fresh block
  let lastRow = -1;
  for (let r = 0; r < L.rows; r++) if (o.full || L.rowStart[r] <= t) lastRow = r;
  if (lastRow < 0) return;
  const page = Math.floor(lastRow / per);
  const first = page * per;
  const nVis = lastRow - first + 1;
  const newRowT = L.rowStart[lastRow];
  const p = o.full || nVis === 1 || !ps.recentre ? 1 : primoShiftProgress(t, newRowT);
  const baseOf = (row: number) => {
    const i = row - first;
    if (!ps.recentre) return primoRowBaseline(i, 1, pitch, tc.centre);
    return lerp(primoRowBaseline(i, Math.max(1, nVis - 1), pitch, tc.centre), primoRowBaseline(i, nVis, pitch, tc.centre), p);
  };
  blockRow0 = baseOf(first);
  blockRows = nVis;
  blockBox = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const w of L.words) {
    if (w.row < first || w.row > lastRow) continue;
    const y = baseOf(w.row);
    blockBox.x0 = Math.min(blockBox.x0, tc.left + w.x);
    blockBox.x1 = Math.max(blockBox.x1, tc.left + w.x + w.w);
    blockBox.y0 = Math.min(blockBox.y0, y - em * 0.76);
    blockBox.y1 = Math.max(blockBox.y1, y + em * 0.22);
  }
  const moving = ps.recentre && !o.full && nVis > 1 && p < 1 ? (1 - p) * (pitch / 2) : 0;
  const vs = (ps.vSmear / 100) * Math.min(1, moving / (pitch * 0.25));
  for (const w of L.words) {
    if (w.row < first || w.row > lastRow) continue;
    const st = o.full ? { alpha: 1, smear: 0, offsetEm: 0 } : primoWordReveal(t - w.start, ps);
    if (!st) continue;
    const a = o.alpha * st.alpha;
    if (a <= 0.004) continue;
    const x = tc.left + w.x + st.offsetEm * em;
    const y = baseOf(w.row);
    // word finisher ("typing"): the sung word is drawn in syllable steps ("per-" -> "perfect-" ->
    // "perfection") from its left edge, in the finished word's laid-out slot (rows never re-flow)
    const text = o.full || !tc.fin ? w.text : finisherDrawText(tc.fin, w.raw, w.start, w.sung, t, (r) => { const c = applyTextCase(r, tc.ps.textCase); return tc.blur && shouldBlurLyricWord(c, true) ? maskCurseWord(c) : c; }, tc.finSym) ?? w.text;
    // vertical smear while the block slides up (the reference's motion blur on a new row)
    if (vs > 0.02) {
      // copies trailing below (where the block came from) and a few just above: a long streak
      const n = 8;
      for (let i = -2; i <= n; i++) {
        if (i === 0) continue;
        const f = i / n;
        ctx.globalAlpha = a * 0.42 * vs * (1 - Math.abs(f) * 0.5);
        drawWord(tc, text, x, y + f * moving * 1.1);
      }
    }
    // horizontal smear (a landing word, or the whole outgoing block on the swap frame)
    const hs = Math.max(st.smear, o.hSmearAll);
    if (hs > 0.02) {
      const n = 5;
      for (let i = n; i >= 1; i--) {
        const f = i / n;
        ctx.globalAlpha = a * 0.32 * hs * (1 - f) ** 1.2;
        drawWord(tc, text, x + f * 0.4 * em * hs, y);
        ctx.globalAlpha = a * 0.2 * o.hSmearAll * (1 - f);
        if (o.hSmearAll > 0.02) drawWord(tc, text, x - f * 0.3 * em * hs, y);
      }
    }
    const core = a * (vs > 0.02 ? 1 - 0.7 * vs : 1) * (o.hSmearAll > 0.02 ? 0.55 : 1);
    if (tc.glow > 0.01) {
      // riri v1's lyric glow: a soft halo, then a wider fainter bloom (shadow only, sharp text on top)
      ctx.save();
      ctx.shadowColor = ctx.fillStyle as string;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 0;
      ctx.globalAlpha = core * Math.min(1, tc.glow);
      ctx.shadowBlur = em * 0.5 * tc.glow * tc.px;
      drawWord(tc, text, x, y);
      ctx.globalAlpha = core * 0.5 * Math.min(1, tc.glow);
      ctx.shadowBlur = em * 1.2 * tc.glow * tc.px;
      drawWord(tc, text, x, y);
      ctx.restore();
    }
    ctx.globalAlpha = core;
    drawWord(tc, text, x, y);
  }
  ctx.globalAlpha = 1;
}

// ---- Frame -------------------------------------------------------------------------------------

/** The disc picture: the CD image / first background photo (backdropPhotos[0]), else the default print (cdImage.ts). */
function discSource(photos: PreparedPhoto[] | null | undefined): PrimoDiscSource | null {
  const p = (photos ?? []).find(Boolean);
  if (!p || !p.sharp || !p.width) return cdDefaultSource();
  return { id: p.id, image: p.sharp };
}

function applyCamera(ctx: CanvasRenderingContext2D, lay: PrimoLayout, cam: PrimoCamera) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.translate(lay.ox, lay.oy);
  ctx.scale(lay.s, lay.s);
  ctx.translate(lay.pivotX + cam.dx, lay.pivotY + cam.dy);
  ctx.rotate(cam.rot);
  ctx.scale(cam.scale, cam.scale);
  ctx.translate(-lay.pivotX, -lay.pivotY);
}

function applyCaseGroup(ctx: CanvasRenderingContext2D, lay: PrimoLayout) {
  ctx.translate(PRIMO_CASE_CX + lay.caseDX, PRIMO_CASE_CY + lay.caseDY);
  ctx.scale(lay.caseK, lay.caseK);
  ctx.translate(-PRIMO_CASE_CX, -PRIMO_CASE_CY);
}

function drawCase(ctx: CanvasRenderingContext2D, ps: PrimoSettings, lay: PrimoLayout, src: PrimoDiscSource | null, t: number, res: number, alpha: number, keepComposite = false) {
  ctx.save();
  applyCaseGroup(ctx, lay);
  ctx.globalAlpha = alpha;
  if (!keepComposite) ctx.globalCompositeOperation = 'source-over';
  const body = getPrimoCaseBody(ps, res);
  if (body) ctx.drawImage(body as CanvasImageSource, PRIMO_CASE.x, PRIMO_CASE.y, PRIMO_CASE.w, PRIMO_CASE.h);
  const disc = getPrimoDisc(src, ps, res);
  if (disc) {
    ctx.save();
    ctx.translate(PRIMO_DISC.cx, PRIMO_DISC.cy);
    ctx.rotate(primoDiscAngle(t, ps));
    ctx.drawImage(disc as CanvasImageSource, -PRIMO_DISC.r, -PRIMO_DISC.r, PRIMO_DISC.r * 2, PRIMO_DISC.r * 2);
    ctx.restore();
    // fixed light on the spinning disc (cached, screened)
    const spec = getDiscSpecular(Math.round(PRIMO_DISC.r * res));
    if (spec) {
      const gco = ctx.globalCompositeOperation;
      ctx.globalCompositeOperation = keepComposite ? gco : 'screen';
      ctx.drawImage(spec as CanvasImageSource, PRIMO_DISC.cx - PRIMO_DISC.r, PRIMO_DISC.cy - PRIMO_DISC.r, PRIMO_DISC.r * 2, PRIMO_DISC.r * 2);
      ctx.globalCompositeOperation = gco;
    }
  }
  // the clear lid over the disc (reflections, scratches, prints, dust, bevel)
  const lid = getPrimoCaseLid(ps, res);
  if (lid) ctx.drawImage(lid as CanvasImageSource, PRIMO_CASE.x, PRIMO_CASE.y, PRIMO_CASE.w, PRIMO_CASE.h);
  if (ps.sticker) {
    const st = getPrimoSticker(ps, res);
    const pad = PRIMO_STICKER_PAD;
    if (st) ctx.drawImage(st as CanvasImageSource, PRIMO_STICKER.x - pad, PRIMO_STICKER.y - pad, PRIMO_STICKER.w + pad * 2, PRIMO_STICKER.h + pad * 2);
  }
  ctx.restore();
}

/**
 * Camera glow on the case, riri v1's effect (ririRenderer drawGlow): the case is added back over
 * itself ('lighter') for the lift, then small pre-blurred copies of the body and the spinning disc
 * for the bloom (cached once; no per-frame filters).
 */
function drawCaseGlow(ctx: CanvasRenderingContext2D, ps: PrimoSettings, lay: PrimoLayout, src: PrimoDiscSource | null, t: number, res: number, amount: number) {
  if (amount <= 0.003) return;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  drawCase(ctx, ps, lay, src, t, res, Math.min(1, amount * RIRI_GLOW_LIFT), true);
  applyCaseGroup(ctx, lay);
  ctx.imageSmoothingQuality = 'high';
  const body = getPrimoCaseBody(ps, res);
  const bg = body ? paddedBlur(body, 0.12) : null;
  if (bg) {
    ctx.globalAlpha = Math.min(1, amount * RIRI_GLOW_BLOOM);
    const px = PRIMO_CASE.w * 0.12;
    const py = PRIMO_CASE.h * 0.12;
    ctx.drawImage(bg as CanvasImageSource, PRIMO_CASE.x - px, PRIMO_CASE.y - py, PRIMO_CASE.w + 2 * px, PRIMO_CASE.h + 2 * py);
  }
  const disc = getPrimoDisc(src, ps, res);
  const dg = disc ? paddedBlur(disc, 0.1) : null;
  if (dg) {
    const R = PRIMO_DISC.r * 1.2;
    ctx.translate(PRIMO_DISC.cx, PRIMO_DISC.cy);
    ctx.rotate(primoDiscAngle(t, ps));
    ctx.globalAlpha = Math.min(1, amount * RIRI_GLOW_BLOOM * 0.75);
    ctx.drawImage(dg as CanvasImageSource, -R, -R, R * 2, R * 2);
  }
  ctx.restore();
}

const blurCache = new WeakMap<object, ScratchCanvas | null>();
/** A soft copy of `src` with `pad` (fraction of its size) of room on every side for the bloom. */
function paddedBlur(src: ScratchCanvas, pad: number): ScratchCanvas | null {
  if (blurCache.has(src)) return blurCache.get(src) ?? null;
  const w = src.width;
  const h = src.height;
  const c = newCanvas(Math.round(w * (1 + 2 * pad)), Math.round(h * (1 + 2 * pad)));
  const cx = c?.getContext('2d') as CanvasRenderingContext2D | null;
  let out: ScratchCanvas | null = null;
  if (c && cx) {
    cx.drawImage(src as CanvasImageSource, w * pad, h * pad, w, h);
    out = (smallBlur(c as never, 8) as ScratchCanvas | null) ?? null;
  }
  blurCache.set(src, out);
  return out;
}

function drawWatermark(ctx: CanvasRenderingContext2D, ps: PrimoSettings, lay: PrimoLayout, alpha: number) {
  const text = ps.wmText.trim();
  if (!text) return;
  ctx.save();
  applyCaseGroup(ctx, lay);
  const em = PRIMO_WM.em * (ps.wmSize / 100);
  ctx.font = ps.wmFont === 'hand' ? `400 ${em}px ${PRIMO_HAND_STACK}` : `400 ${em * 0.82}px ${ARIAL_NARROW_STACK}`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = ps.wmColor;
  ctx.globalAlpha = alpha * (ps.wmOpacity / 100);
  // the handwritten "@" of the reference is as tall as the letters (the font's is small): a leading
  // "@" is drawn 1.3x, lowered onto the baseline
  const hand = ps.wmFont === 'hand';
  const at = hand && text.startsWith('@') && text.length > 1;
  const rest = at ? text.slice(1) : text;
  const restW = ctx.measureText(rest).width;
  const atK = 1.2;
  const atW = at ? ctx.measureText('@').width * atK : 0;
  // the reference hand is wider and more open than the font: stretched 1.18x
  const sx = hand ? 1.18 : 1;
  const w = (restW + atW) * sx;
  // never wider than the case
  const maxW = PRIMO_CASE.w * 0.95;
  ctx.translate(PRIMO_WM.right, PRIMO_WM.baseline);
  if (w > maxW) ctx.scale(maxW / w, maxW / w);
  if (sx !== 1) ctx.scale(sx, 1);
  const pen = (str: string) => {
    ctx.fillText(str, 0, 0);
    if (hand) {
      // the reference pen line is a little heavier than the font's
      ctx.lineWidth = em * 0.012;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = ps.wmColor;
      ctx.strokeText(str, 0, 0);
    }
  };
  pen(rest);
  if (at) {
    // the font's "@" sits high: drop it onto the baseline
    ctx.translate(-restW - em * 0.04, em * 0.13);
    ctx.scale(atK, atK);
    pen('@');
  }
  ctx.restore();
}

function drawIntroOverlay(ctx: CanvasRenderingContext2D, width: number, height: number, intro: ReturnType<typeof primoIntro>) {
  if (!(intro.ringR > 0 || intro.white > 0 || intro.bar > 0 || intro.edgeGlow > 0)) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  const cx = width / 2;
  const cy = height / 2;
  if (intro.ringR > 0) {
    // glowing ring: black core, a hot thin line, and a wide soft glow outside (measured: the glow
    // reaches ~2.5 ring radii out)
    const r = intro.ringR * height;
    const lw = Math.max(2, r * 0.12);
    const r0 = Math.max(0, r - lw * 1.6);
    const r1 = r + Math.max(r * 2.6, height * 0.05);
    const at = (rr: number) => clamp01((rr - r0) / Math.max(1e-3, r1 - r0));
    const gr = ctx.createRadialGradient(cx, cy, r0, cx, cy, r1);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(at(r - lw * 0.5), 'rgba(255,255,255,0.85)');
    gr.addColorStop(at(r), 'rgba(255,255,255,1)');
    gr.addColorStop(at(r + lw), 'rgba(255,255,255,0.75)');
    gr.addColorStop(at(r + r * 0.45), 'rgba(255,255,255,0.22)');
    gr.addColorStop(at(r + r * 1.2), 'rgba(255,255,255,0.07)');
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = gr;
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
  }
  if (intro.edgeGlow > 0) {
    // an elliptical white vignette that leaves from the edges right after the flash
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(width / height, 1);
    const R = height * 0.72;
    const gr = ctx.createRadialGradient(0, 0, R * 0.55, 0, 0, R);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.55, `rgba(255,255,255,${0.45 * intro.edgeGlow})`);
    gr.addColorStop(1, `rgba(255,255,255,${0.95 * intro.edgeGlow})`);
    ctx.fillStyle = gr;
    ctx.fillRect(-width, -height, width * 2, height * 2);
    ctx.restore();
  }
  if (intro.white > 0) {
    if (intro.ringR > 0 && intro.white < 0.999) {
      // the outside of the ring floods white while the core stays dark (measured frame 12)
      const r = intro.ringR * height;
      const gr = ctx.createRadialGradient(cx, cy, r * 0.75, cx, cy, r * 1.35);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(1, `rgba(255,255,255,${clamp01(intro.white)})`);
      ctx.fillStyle = gr;
    } else ctx.fillStyle = `rgba(255,255,255,${clamp01(intro.white)})`;
    ctx.fillRect(0, 0, width, height);
  }
  if (intro.bar > 0) {
    const bh = intro.barH * height;
    const by = intro.barY * height;
    const gr = ctx.createLinearGradient(0, by - bh / 2, 0, by + bh / 2);
    gr.addColorStop(0, 'rgba(255,255,255,0)');
    gr.addColorStop(0.35, `rgba(255,255,255,${0.5 * intro.bar})`);
    gr.addColorStop(0.5, `rgba(255,255,255,${0.95 * intro.bar})`);
    gr.addColorStop(0.65, `rgba(255,255,255,${0.5 * intro.bar})`);
    gr.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gr;
    ctx.fillRect(0, by - bh / 2, width, bh);
    ctx.fillStyle = `rgba(0,0,0,${0.12 * intro.bar})`;
    const step = Math.max(3, Math.round(height / 270));
    for (let y = Math.round(by - bh / 2); y < by + bh / 2; y += step) ctx.fillRect(0, y, width, 1);
  }
  ctx.restore();
}

export function renderPrimoFrame(o: PrimoFrameOptions): void {
  const { ctx, width, height } = o;
  const t = Number.isFinite(o.timeSec) ? o.timeSec : 0;
  const ps = withResolvedWatermark(primoSettings(o.style), o.style);
  const lay = primoLayout(width, height, ps);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = ps.bgColor;
  ctx.fillRect(0, 0, width, height);

  const intro = primoIntro(t, o.durationSec, Boolean(o.introOutro) && ps.intro);
  const content = intro.content;
  if (content > 0.003) {
    const src = discSource(o.backdropPhotos);
    const res = primoArtRes(lay.s * lay.caseK * 1.04);
    // motion blur: earlier camera poses drawn faintly behind (export takes more samples)
    const blurN = ps.camera && ps.motionBlur > 0 ? (o.quality === 'export' ? 4 : 2) : 0;
    for (let j = blurN; j >= 0; j--) {
      const dt = j * (ps.motionBlur / 100) * 0.012;
      const cam = primoCamera(t - dt, ps);
      applyCamera(ctx, lay, cam);
      const a = j === 0 ? content : (content * 0.45) / (j + 1);
      drawCase(ctx, ps, lay, src, t - dt, res, a);
    }
    const cam = primoCamera(t, ps);
    applyCamera(ctx, lay, cam);
    // glow follows the camera: a burst on every move, back to nothing on each hold (riri v1)
    const glowAmt = ps.camGlow > 0 ? primoGlowAmount(ps, primoGlowEnvelope(t, ps)) : 0;
    drawCaseGlow(ctx, ps, lay, src, t, res, glowAmt * content);
    drawWatermark(ctx, ps, lay, content);

    // lyrics
    const em = ps.textSize;
    const widthK = ps.textWidth / 100;
    const font = `400 ${em}px ${ARIAL_NARROW_STACK}`;
    ctx.font = font;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = ps.textColor;
    const tc: TextCtx = {
      ctx,
      ps,
      em,
      widthK,
      left: ps.textX + lay.textDX,
      pitch: em * ps.lineSpacing,
      centre: PRIMO_TEXT_CENTRE_Y + lay.textDY,
      glow: ps.textGlow > 0 ? (ps.textGlow / 100) * (0.45 + 0.9 * Math.min(1, glowAmt)) : 0,
      px: lay.s * cam.scale,
      // words that fade in ('fade' reveal) take no finisher
      fin: ps.reveal === 'fade' ? null : typingFinisherFor(o.style),
      finSym: finisherSymbol(o.style),
      blur: o.style.blurProfanity !== false,
    };
    const lines = Array.isArray(o.lyrics) ? o.lyrics : [];
    const win = findPrimoPhrase(lines, t, ps.holdSec);
    const blur = o.style.blurProfanity !== false;
    if (win.prevIndex >= 0 && lines[win.prevIndex]) {
      // the outgoing phrase: one smeared frame, then gone
      const L = phraseLayout(ctx, lines[win.prevIndex], font, widthK, ps, lay.maxRowW, blur);
      drawBlock(tc, L, t, { alpha: content * (1 - win.prevExit), full: true, hSmearAll: ps.hSmear / 100 });
    } else if (win.lineIndex >= 0 && lines[win.lineIndex]) {
      const L = phraseLayout(ctx, lines[win.lineIndex], font, widthK, ps, lay.maxRowW, blur);
      const fading = win.fadeOut > 0;
      blockRow0 = Number.NaN;
      drawBlock(tc, L, t, { alpha: content * (1 - win.fadeOut), full: false, hSmearAll: fading ? (ps.hSmear / 100) * win.fadeOut : 0 });
      if (Number.isFinite(blockRow0)) {
        // TikTok watermark: under the first row, on the lyric block's left edge (camera transform applied)
        const line = lines[win.lineIndex];
        const next = lines[win.lineIndex + 1];
        noteTikTokAnchor(ctx, {
          x: tc.left,
          y: blockRow0,
          cap: em * 0.716,
          screen: win.lineIndex,
          start: Math.min(line.start, L.rowStart[0] ?? line.start),
          end: next && Number.isFinite(next.start) ? next.start : (Number.isFinite(line.end) ? line.end : t) + ps.holdSec,
          ...(blockRows > 1 ? { nextTop: blockRow0 + tc.pitch - em * 0.716 } : {}),
          ...(blockBox.x1 > blockBox.x0 ? { box: blockBox } : {}),
        });
      }
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  drawIntroOverlay(ctx, width, height, intro);
  ctx.restore();
}

/** Seconds of one swap smear (exported for tests / harness). */
export const PRIMO_SWAP = PRIMO_SWAP_SEC;
