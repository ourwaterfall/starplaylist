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
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  RIRI_DESIGN_H,
  RIRI_DESIGN_W,
  RIRI_DISC,
  RIRI_PIVOT,
  RIRI_SWAP_SEC,
  RIRI_TEXT,
  RIRI_WM,
  RIRI_DEFAULT_TEXT_SIZE,
  buildRiriUnits,
  computeRiriCamera,
  computeRiriIntro,
  findRiriPhrase,
  layoutRiriRows,
  ririDiscAngle,
  ririLayout,
  ririSettings,
  ririWords,
  rowBaseline,
  shiftProgress,
  unitReveal,
  type RiriUnit,
} from './ririStyle';
import { RIRI_ART_BOX, getRiriDisc, getRiriOrnament, getRiriPlayerArt, type RiriDiscSource } from './ririPlayer';
import { ARIAL_STACK, formatCanvasFontStack } from './fonts';
import { computeTypingState, drawStyleWatermark } from './watermark';
import type { PreparedPhoto } from './photoBackdrop';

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
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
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
}

interface PhraseLayout {
  units: PlacedUnit[];
  rows: number;
  /** First reveal time of each row. */
  rowStart: number[];
  /** Horizontal squeeze for rows that still overflow (1 = none). */
  fit: number;
}

const phraseCache = new Map<string, PhraseLayout>();

function phraseLayout(ctx: CanvasRenderingContext2D, line: LyricLine, font: string, em: number, widthK: number): PhraseLayout {
  const words = ririWords(line);
  const key = `${line.id}|${font}|${widthK}|${words.map((w) => `${w.text}@${w.start.toFixed(3)}`).join(' ')}`;
  const hit = phraseCache.get(key);
  if (hit) return hit;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = font;
  const m = (s: string) => ctx.measureText(s).width * widthK;
  const widths = words.map((w) => m(w.text));
  const spaceW = m(' ');
  // the row width limit is the space left of the player (fixed; bigger text wraps into more rows)
  const maxW = RIRI_TEXT.maxRowW;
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
  // rows may overflow only by a lot of text in 3 rows: squeeze so the block never runs into the player
  const limit = RIRI_TEXT.maxRowW + 120;
  const fit = widest > limit ? limit / widest : 1;
  const chunkOffset = new Map<number, number>();
  const placed: PlacedUnit[] = units.map((u) => {
    const off = chunkOffset.get(u.word) ?? 0;
    chunkOffset.set(u.word, off + m(u.text));
    return { ...u, row: wordRow[u.word] ?? 0, x: RIRI_TEXT.left + (wordX[u.word] + off) * fit };
  });
  const rowStart = rows.map((_, r) => Math.min(...placed.filter((u) => u.row === r).map((u) => u.start)));
  ctx.restore();
  const out = { units: placed, rows: rows.length, rowStart, fit };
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
}

function drawUnitText(tc: TextCtx, text: string, x: number, y: number, fit: number, strokeW = 0) {
  const { ctx } = tc;
  const sx = tc.widthK * fit;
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

/** Draws a phrase block at time t. `forceFull` shows every unit settled (the outgoing block). */
function drawBlock(
  tc: TextCtx,
  L: PhraseLayout,
  t: number,
  opts: { alpha: number; dy: number; vSmear: number; forceFull: boolean }
) {
  const { ctx, em } = tc;
  // rows visible now, and the block's vertical re-centring when a row is added
  let nVis = 0;
  for (let r = 0; r < L.rows; r++) if (opts.forceFull || L.rowStart[r] <= t) nVis = r + 1;
  if (nVis === 0) return;
  const p = opts.forceFull || nVis === 1 ? 1 : shiftProgress(t, L.rowStart[nVis - 1]);
  const baseOf = (row: number) => lerp(rowBaseline(row, Math.max(1, nVis - 1)), rowBaseline(row, nVis), p);
  const pitchK = em / RIRI_TEXT.em;
  const shiftV = opts.forceFull || nVis === 1 ? 0 : (1 - p) * (rowBaseline(0, nVis - 1) - rowBaseline(0, nVis)); // >0 while moving up
  for (const u of L.units) {
    const st = opts.forceFull ? { alpha: 1, offsetEm: 0, smear: 0, bloom: 0 } : unitReveal(t - u.start);
    if (!st) continue;
    const y = RIRI_TEXT.baseline1 + (baseOf(u.row) - RIRI_TEXT.baseline1) * pitchK + opts.dy;
    const x = u.x + st.offsetEm * em;
    const a = opts.alpha * st.alpha;
    if (a <= 0.003) continue;
    ctx.fillStyle = mixHex(tc.inactive, tc.active, clamp01((st.alpha - 0.15) / 0.85));
    // fresh text glows a little brighter, relaxing over ~0.35 s
    const glow = Math.max(st.bloom * 0.9, tc.glow * 0.22);
    if (glow > 0.01) {
      ctx.shadowColor = `rgba(255,255,255,${(0.75 * glow).toFixed(3)})`;
      ctx.shadowBlur = em * 0.16 * glow * tc.px;
    } else {
      ctx.shadowBlur = 0;
    }
    ctx.globalAlpha = a;
    drawUnitText(tc, u.text, x, y, L.fit, st.bloom > 0.02 ? em * 0.035 * st.bloom : 0);
    ctx.shadowBlur = 0;
    // horizontal smear from the right while landing
    if (st.smear > 0.02) {
      for (let i = 1; i <= 3; i++) {
        ctx.globalAlpha = a * 0.28 * st.smear * (1 - i / 4);
        drawUnitText(tc, u.text, x + (i / 3) * 0.32 * em * st.smear, y, L.fit);
      }
    }
    // vertical smear while the block re-centres or swaps
    const vs = opts.vSmear + Math.abs(shiftV) / (em * 0.6);
    if (vs > 0.02) {
      const dir = opts.vSmear > 0 ? 1 : -1;
      for (let i = 1; i <= 3; i++) {
        ctx.globalAlpha = a * 0.22 * Math.min(1, vs) * (1 - i / 4);
        drawUnitText(tc, u.text, x, y + dir * (i / 3) * 0.28 * em * Math.min(1, vs), L.fit);
      }
    }
  }
  ctx.globalAlpha = 1;
}

// ---- Frame ----------------------------------------------------------------------------------------

function discSource(photos: PreparedPhoto[] | null | undefined): RiriDiscSource | null {
  const p = (photos ?? []).find(Boolean);
  if (!p || !p.sharp || !p.width) return null;
  return { id: p.id, image: p.sharp };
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

  const cam = computeRiriCamera(t, rs.cameraMotion / 100);
  const px = lay.s * cam.scale;
  const artK = lay.s; // bitmaps at the layout scale (the camera only ever zooms out a little)

  if (intro.content > 0.001) {
    // group transform: design -> frame, camera about the pivot
    ctx.translate(lay.ox, lay.oy);
    ctx.scale(lay.s, lay.s);
    ctx.translate(RIRI_PIVOT.x + cam.dx, RIRI_PIVOT.y + cam.dy);
    ctx.rotate(cam.rot);
    ctx.scale(cam.scale, cam.scale);
    ctx.translate(-RIRI_PIVOT.x, -RIRI_PIVOT.y);
    ctx.globalAlpha = intro.content;

    try {
      const orn = getRiriOrnament(rs.ornament, artK);
      if (orn) ctx.drawImage(orn.canvas, orn.x, orn.y, orn.canvas.width / orn.k, orn.canvas.height / orn.k);
    } catch {
      /* ornament is decoration only */
    }
    try {
      const art = getRiriPlayerArt(rs.player, rs, artK);
      const disc = getRiriDisc(discSource(o.backdropPhotos), rs, artK);
      if (art) ctx.drawImage(art.back, RIRI_ART_BOX.x, RIRI_ART_BOX.y, RIRI_ART_BOX.w, RIRI_ART_BOX.h);
      if (disc) {
        const d = disc.width / art!.k;
        ctx.save();
        ctx.translate(RIRI_DISC.cx, RIRI_DISC.cy);
        ctx.rotate(ririDiscAngle(t, rs));
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(disc, -d / 2, -d / 2, d, d);
        ctx.restore();
      }
      if (art) ctx.drawImage(art.front, RIRI_ART_BOX.x, RIRI_ART_BOX.y, RIRI_ART_BOX.w, RIRI_ART_BOX.h);
    } catch {
      /* a broken bitmap must never black out the lyrics */
    }

    // vertical watermark right of the player (reads top to bottom)
    const wmText = (style.watermarkText ?? '').trim();
    const wmOn = wmText && (style.watermarkMode ?? 'always') !== 'off';
    if (wmOn && (style.watermarkPosition ?? 'player-right') === 'player-right') {
      const emW = RIRI_WM.em * ((style.watermarkSize ?? RIRI_WM.defaultSize) / RIRI_WM.defaultSize);
      let shown = wmText;
      if (style.watermarkTyping) {
        const ts = computeTypingState(t, wmText);
        shown = Array.from(wmText).slice(0, ts.visibleChars).join('');
      }
      ctx.save();
      ctx.translate(RIRI_WM.cx, RIRI_WM.cy);
      ctx.rotate(Math.PI / 2);
      ctx.font = `italic 700 ${emW}px ${ARIAL_STACK}`;
      ctx.textBaseline = 'middle';
      const fullW = ctx.measureText(wmText).width;
      ctx.globalAlpha = intro.content * Math.max(0.15, Math.min(1, (style.watermarkOpacity ?? 100) / 100));
      ctx.fillStyle = style.activeColor || '#FFFFFF';
      ctx.shadowColor = 'rgba(255,255,255,0.45)';
      ctx.shadowBlur = emW * 0.12 * px;
      ctx.fillText(shown, -fullW / 2, 0);
      ctx.restore();
      ctx.globalAlpha = intro.content;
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
    };
    ctx.save();
    ctx.translate(lay.textDX, lay.textDY);
    ctx.font = font;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const win = findRiriPhrase(o.lyrics, t);
    const contentA = intro.content;
    if (win.prevIndex >= 0) {
      const L = phraseLayout(ctx, o.lyrics[win.prevIndex], font, em, widthK);
      const k = clamp01(win.prevExit);
      drawBlock(tc, L, t, { alpha: contentA * (1 - k), dy: k * 0.35 * em, vSmear: 1 - k, forceFull: true });
    }
    if (win.lineIndex >= 0) {
      const line = o.lyrics[win.lineIndex];
      const L = phraseLayout(ctx, line, font, em, widthK);
      const since = t - Math.min(...L.units.map((u) => u.start), line.start);
      const drop = win.prevIndex >= 0 ? 1 - clamp01(since / RIRI_SWAP_SEC) : 0;
      drawBlock(tc, L, t, {
        alpha: contentA * (1 - clamp01(win.fadeOut)),
        dy: -drop * 0.3 * em,
        vSmear: drop > 0 ? -drop : win.fadeOut > 0 ? win.fadeOut : 0,
        forceFull: false,
      });
    } else if (win.dots > 0) {
      ctx.globalAlpha = contentA;
      ctx.fillStyle = tc.active;
      ctx.shadowColor = 'rgba(255,255,255,0.4)';
      ctx.shadowBlur = em * 0.08 * px;
      drawUnitText(tc, '.'.repeat(win.dots), RIRI_TEXT.left, RIRI_TEXT.baseline1, 1);
      ctx.shadowBlur = 0;
    }
    ctx.restore();
  }
  ctx.restore();

  // watermark at a frame position (any other choice than "beside the player")
  const wmText = (style.watermarkText ?? '').trim();
  if (wmText && (style.watermarkPosition ?? 'player-right') !== 'player-right' && intro.content > 0.5) {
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
          right: L.ox + (RIRI_TEXT.left + RIRI_TEXT.maxRowW) * L.s,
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

  // intro / outro overlays (frame space)
  if (intro.ringR > 0 || intro.white > 0 || intro.bar > 0 || intro.edgeGlow > 0) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const cx = width / 2;
    const cy = height / 2;
    if (intro.ringR > 0) {
      const r = intro.ringR * height;
      const lw = Math.max(2, r * 0.18);
      ctx.globalCompositeOperation = 'lighter';
      for (const [k, a] of [
        [2.6, 0.18],
        [1.6, 0.35],
        [1, 1],
      ] as Array<[number, number]>) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255,255,255,${a})`;
        ctx.lineWidth = lw * k;
        ctx.stroke();
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    if (intro.edgeGlow > 0) {
      const gr = ctx.createRadialGradient(cx, cy, height * 0.35, cx, cy, Math.hypot(cx, cy));
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(1, `rgba(255,255,255,${0.8 * intro.edgeGlow})`);
      ctx.fillStyle = gr;
      ctx.fillRect(0, 0, width, height);
    }
    if (intro.white > 0) {
      ctx.fillStyle = `rgba(255,255,255,${clamp01(intro.white)})`;
      ctx.fillRect(0, 0, width, height);
    }
    if (intro.bar > 0) {
      const bh = intro.barH * height;
      const by = lay.oy + (RIRI_DISC.cy + 0) * lay.s;
      const gr = ctx.createLinearGradient(0, by - bh / 2, 0, by + bh / 2);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(0.5, `rgba(255,255,255,${0.9 * intro.bar})`);
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = gr;
      ctx.fillRect(0, by - bh / 2, width, bh);
    }
    ctx.restore();
  }
  void RIRI_DESIGN_W;
  void RIRI_DESIGN_H;
}
