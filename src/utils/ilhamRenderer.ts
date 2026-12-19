/**
 * "ilham v1" lyric style renderer.
 *
 * Dark cinematic backdrop (the imported video when there is one, a deep gradient otherwise)
 * with small white condensed lyrics built word by word, each word smearing in sideways,
 * row breaks with a vertical smear + camera pulse, held notes echoing wide, shouted phrases
 * glitch-sliced, the phrase blurring out sideways, and a typewriter "@handle|" watermark.
 *
 * Every effect is a pure function of the media time, so preview and export match frame for frame.
 */
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import {
  ILHAM_DEFAULT_WATERMARK,
  ILHAM_WORD_ENTER_SEC,
  buildIlhamTokens,
  computeIlhamGlitch,
  computeIlhamPulses,
  computeIlhamWatermarkState,
  findIlhamPhrase,
  ilhamHash,
  ilhamDisplayText,
  impulse,
  layoutIlhamRows,
  type IlhamToken,
} from './ilhamStyle';

export const ILHAM_FONT_STACK =
  '"Arial Narrow", "Helvetica Neue Condensed", "HelveticaNeue-Condensed", "Cadence Narrow", "Archivo Narrow", "Nimbus Sans Narrow", "Liberation Sans Narrow", sans-serif';

export interface IlhamFrameOptions {
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  /** Media time with the project's timing offset already applied. */
  timeSec: number;
  lyrics: LyricLine[];
  style: LyricStyleConfig;
  backdropVideo?: HTMLVideoElement | null;
  backdropImage?: HTMLImageElement | HTMLCanvasElement | null;
}

let layerCanvas: HTMLCanvasElement | null = null;

function getLayer(width: number, height: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (!layerCanvas) layerCanvas = document.createElement('canvas');
  if (layerCanvas.width !== width || layerCanvas.height !== height) {
    layerCanvas.width = width;
    layerCanvas.height = height;
  }
  return layerCanvas;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const easeOutCubic = (v: number) => 1 - Math.pow(1 - clamp01(v), 3);
const easeInOut = (v: number) => {
  const c = clamp01(v);
  return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) / 2;
};
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

function videoReady(v?: HTMLVideoElement | null): v is HTMLVideoElement {
  return Boolean(v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0);
}

function drawCover(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  srcW: number,
  srcH: number,
  width: number,
  height: number,
  zoom: number,
  dx: number,
  dy: number
) {
  const scale = Math.max(width / srcW, height / srcH) * zoom;
  const w = srcW * scale;
  const h = srcH * scale;
  ctx.drawImage(src, (width - w) / 2 + dx, (height - h) / 2 + dy, w, h);
}

function setSpacing(ctx: CanvasRenderingContext2D, value: string) {
  if ('letterSpacing' in ctx) {
    (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = value;
  }
}

/** Held-note pull-back: the whole picture shrinks a little while a stretched note rings out. */
function computePullBack(tokens: IlhamToken[], t: number): number {
  let pull = 0;
  for (const tok of tokens) {
    if (!tok.held || t < tok.start) continue;
    const attack = easeInOut((t - tok.start) / 0.28);
    const release = 1 - easeInOut((t - tok.end) / 0.24);
    pull = Math.max(pull, Math.min(attack, release));
  }
  return clamp01(pull);
}

export function renderIlhamFrame(opts: IlhamFrameOptions) {
  const { ctx, width, height, timeSec: t, lyrics, style } = opts;
  const base = Math.min(width, height);
  const fontPx = Math.max(10, ((style.normalTextSize ?? 66) / 1080) * base * 1.0);
  const fontWeight = style.fontWeight || 400;
  const textColor = style.activeColor && style.activeColor.startsWith('#') ? style.activeColor : '#F4F4F2';
  const font = `${fontWeight} ${Math.round(fontPx * 10) / 10}px ${ILHAM_FONT_STACK}`;

  // ---- Phrase + timing state -------------------------------------------------------------
  const phrase = findIlhamPhrase(lyrics, t);
  const line = phrase.lineIndex >= 0 ? lyrics[phrase.lineIndex] : null;
  const tokens = line && phrase.visible ? buildIlhamTokens(line) : [];

  ctx.save();
  ctx.font = font;
  setSpacing(ctx, '0px');
  const measureCache = new Map<string, number>();
  const measure = (text: string) => {
    const hit = measureCache.get(text);
    if (hit !== undefined) return hit;
    const w = ctx.measureText(text).width;
    measureCache.set(text, w);
    return w;
  };
  const rows = tokens.length ? layoutIlhamRows(tokens, measure, fontPx) : [];
  ctx.restore();

  const pulses =
    line && tokens.length
      ? computeIlhamPulses(tokens, rows, phrase.lineIndex, line.start, t)
      : { beat: 0, rowSmear: 0, seed: 0 };
  const glitch = line && tokens.length ? computeIlhamGlitch(tokens, phrase.lineIndex, t) : 0;
  const pull = computePullBack(tokens, t);

  // ---- Background: dark, slightly desaturated, zoom pulses + camera shake -----------------
  ctx.save();
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, width, height);

  const shakeAmp = base * 0.014 * pulses.beat;
  const shakeX = (ilhamHash(pulses.seed, 1) - 0.5) * 2 * shakeAmp;
  const shakeY = (ilhamHash(pulses.seed, 2) - 0.5) * 2 * shakeAmp * 0.7;
  const drift = 1.04 + 0.012 * Math.sin(t * 0.35);
  const zoom = drift + pulses.beat * 0.045;
  const pullScale = 1 - 0.11 * pull;
  const pullDy = -height * 0.035 * pull;

  const vid = videoReady(opts.backdropVideo) ? opts.backdropVideo : null;
  const img = !vid ? opts.backdropImage ?? null : null;
  const drawSource = (z: number, dx: number, dy: number) => {
    if (vid) drawCover(ctx, vid, vid.videoWidth, vid.videoHeight, width, height, z, dx, dy);
    else if (img) {
      const iw = 'naturalWidth' in img ? img.naturalWidth : img.width;
      const ih = 'naturalHeight' in img ? img.naturalHeight : img.height;
      if (iw > 0 && ih > 0) drawCover(ctx, img, iw, ih, width, height, z, dx, dy);
    } else {
      const g = ctx.createLinearGradient(0, 0, 0, height);
      g.addColorStop(0, style.gradientFrom || '#1c1d21');
      g.addColorStop(1, style.gradientTo || '#060607');
      ctx.fillStyle = g;
      ctx.fillRect(-width * 0.1, -height * 0.1, width * 1.2, height * 1.2);
    }
  };

  ctx.translate(width / 2, height / 2 + pullDy);
  ctx.scale(pullScale, pullScale);
  ctx.translate(-width / 2, -height / 2);
  ctx.beginPath();
  ctx.rect(0, 0, width, height);
  ctx.clip();
  ctx.globalAlpha = 1;
  drawSource(zoom, shakeX, shakeY);

  // Radial zoom blur on beats: stacked, progressively larger, faint copies of the frame.
  if (pulses.beat > 0.08 && (vid || img)) {
    const samples = 4;
    for (let k = 1; k <= samples; k++) {
      ctx.globalAlpha = 0.24 * pulses.beat;
      drawSource(zoom * (1 + k * 0.03 * pulses.beat), shakeX, shakeY);
    }
    ctx.globalAlpha = 1;
  }

  // Cinematic grade: darken, pull saturation down, vignette.
  const dim = Math.max(0, Math.min(0.9, (style.backdropDim ?? 38) / 100));
  ctx.globalAlpha = 1;
  ctx.fillStyle = `rgba(0,0,0,${dim.toFixed(3)})`;
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'saturation';
  ctx.globalAlpha = 0.25;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'source-over';
  ctx.globalAlpha = 1;
  const vg = ctx.createRadialGradient(width / 2, height / 2, base * 0.45, width / 2, height / 2, Math.hypot(width, height) * 0.62);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.4)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  // ---- Lyrics layer ------------------------------------------------------------------------
  if (line && tokens.length && rows.length) {
    const layer = getLayer(width, height);
    const lctx = layer?.getContext('2d') ?? null;
    if (layer && lctx) {
      lctx.save();
      lctx.clearRect(0, 0, width, height);
      lctx.font = font;
      setSpacing(lctx, '0px');
      lctx.textAlign = 'left';
      lctx.textBaseline = 'middle';
      lctx.fillStyle = textColor;

      const spaceW = measure(' ') || fontPx * 0.22;
      const pitch = fontPx * Math.max(1.05, Math.min(1.8, style.lineSpacing || 1.25));
      const centerY = height * (Math.max(20, Math.min(80, style.verticalPosition ?? 50)) / 100);

      const visRows = rows.filter((r) => r.tokenIdx.some((i) => tokens[i].start <= t));
      const nVis = Math.max(1, visRows.length);
      const newestRow = visRows[visRows.length - 1];
      const newestRowAge = newestRow
        ? t - Math.min(...newestRow.tokenIdx.map((i) => tokens[i].start))
        : 1;
      const rowShiftK = visRows.length > 1 ? easeOutCubic(newestRowAge / 0.14) : 1;
      const topNow = centerY - ((nVis - 1) * pitch) / 2;
      const topPrev = centerY - ((Math.max(1, nVis - 1) - 1) * pitch) / 2;
      const top = lerp(topPrev, topNow, rowShiftK);

      let blockTop = height;
      let blockBottom = 0;
      let blockLeft = width;
      let blockRight = 0;
      let mainTop = height;
      let mainBottom = 0;
      const rowBands: Array<{ top: number; bottom: number; whip: number }> = [];

      visRows.forEach((row, rIdx) => {
        const visIdx = row.tokenIdx.filter((i) => tokens[i].start <= t);
        if (visIdx.length === 0) return;
        const widthOf = (ids: number[]) =>
          ids.reduce((acc, i) => acc + measure(ilhamDisplayText(tokens[i], t)), 0) +
          Math.max(0, ids.length - 1) * spaceW;
        const lastIdx = visIdx[visIdx.length - 1];
        const lastAge = t - tokens[lastIdx].start;
        const wNow = widthOf(visIdx);
        const wPrev = visIdx.length > 1 ? widthOf(visIdx.slice(0, -1)) : wNow;
        const rowW = lerp(wPrev, wNow, easeOutCubic(lastAge / 0.12));
        let x = width / 2 - rowW / 2;
        const y = top + rIdx * pitch;
        blockTop = Math.min(blockTop, y - fontPx * 0.7);
        blockBottom = Math.max(blockBottom, y + fontPx * 0.7);
        blockLeft = Math.min(blockLeft, x - fontPx * 0.5);
        blockRight = Math.max(blockRight, x + wNow + fontPx * 0.5);
        if (!row.bracket) {
          mainTop = Math.min(mainTop, y - pitch / 2);
          mainBottom = Math.max(mainBottom, y + pitch / 2);
        }
        let whip = 0;
        for (const i of row.tokenIdx) {
          if (i === row.tokenIdx[0] || row.bracket || ilhamHash(phrase.lineIndex, i, 21) > 0.75) continue;
          if (Math.abs(tokens[i].start - tokens[i - 1].start) < 0.02) continue;
          whip = Math.max(whip, impulse(t, tokens[i].start, 0.05, 0.07));
        }
        rowBands.push({ top: y - pitch / 2, bottom: y + pitch / 2, whip });

        for (const i of visIdx) {
          const tok = tokens[i];
          const text = ilhamDisplayText(tok, t);
          const w = measure(text);
          const cx = x + w / 2;
          const age = t - tok.start;
          const p = easeOutCubic(age / ILHAM_WORD_ENTER_SEC);

          // Held notes: horizontally stretched, faded echoes behind the word.
          if (tok.held) {
            const prog = clamp01(age / Math.max(0.3, tok.end - tok.start));
            for (let k = 1; k <= 3; k++) {
              const sx = 1 + k * 0.09 * (0.5 + prog);
              lctx.save();
              lctx.globalAlpha = (0.2 / k) * (0.4 + 0.6 * p);
              lctx.translate(cx, y);
              lctx.scale(sx, 1 + k * 0.02);
              lctx.fillText(text, -w / 2, 0);
              lctx.restore();
            }
          }

          if (p < 0.999 && !tok.bracket) {
            // Entry: horizontal motion-blur smear that resolves sharp.
            const spread = fontPx * 1.1 * (1 - p);
            const stretch = 1 + 0.6 * (1 - p);
            const samples = 7;
            for (let s = 0; s < samples; s++) {
              const f = s / (samples - 1) - 0.5;
              lctx.save();
              lctx.globalAlpha = 0.2 * (0.35 + 0.65 * p);
              lctx.translate(cx + f * 2 * spread, y);
              lctx.scale(stretch, 1);
              lctx.fillText(text, -w / 2, 0);
              lctx.restore();
            }
            // Short ghost trailing the entry.
            lctx.save();
            lctx.globalAlpha = 0.25 * (1 - p);
            lctx.fillText(text, x + fontPx * 0.35 * (1 - p), y);
            lctx.restore();
          }

          lctx.save();
          lctx.globalAlpha = tok.bracket ? clamp01(age / 0.06) : Math.pow(p, 0.8);
          lctx.shadowColor = 'rgba(0,0,0,0.6)';
          lctx.shadowBlur = fontPx * 0.22;
          lctx.shadowOffsetY = fontPx * 0.03;
          lctx.fillText(text, x, y);
          lctx.restore();

          x += w + spaceW;
        }
      });
      lctx.restore();

      // ---- Composite the lyrics layer with block-level effects ------------------------
      ctx.save();
      const blockCx = width / 2;
      const blockCy = centerY;
      const beatScale = 1 + 0.035 * pulses.beat;
      ctx.translate(blockCx, blockCy);
      ctx.scale(beatScale, beatScale);
      ctx.translate(-blockCx, -blockCy);

      if (phrase.exitT > 0) {
        // Phrase exit: blur out sideways and fade.
        const e = easeInOut(phrase.exitT);
        const spread = width * 0.09 * e;
        const samples = 8;
        for (let s = 0; s < samples; s++) {
          const f = s / (samples - 1);
          ctx.globalAlpha = (1 - e) * (s === 0 ? 0.7 : 0.26);
          ctx.drawImage(layer, -f * spread, 0);
        }
      } else {
        const smear = pulses.rowSmear;
        let mainAlpha = 1;

        if (pulses.beat > 0.25) {
          // Beat zoom blur on the lyrics: faint copies pushed outward from the block centre.
          const zb = (pulses.beat - 0.25) / 0.75;
          for (let k = 1; k <= 4; k++) {
            const z = 1 + k * 0.045 * zb;
            ctx.save();
            ctx.globalAlpha = 0.2 * zb;
            ctx.translate(blockCx, blockCy);
            ctx.scale(z, z);
            ctx.translate(-blockCx, -blockCy);
            ctx.drawImage(layer, 0, 0);
            ctx.restore();
          }
          mainAlpha *= 1 - 0.3 * zb;
        }

        if (smear > 0.05) {
          // Row break: vertical smear of the whole block.
          const spread = fontPx * 0.9 * smear;
          const samples = 8;
          for (let s = 0; s < samples; s++) {
            const f = s / (samples - 1) - 0.5;
            ctx.globalAlpha = 0.2 * smear;
            ctx.drawImage(layer, 0, f * 2 * spread);
          }
          mainAlpha = 1 - 0.55 * smear;
        }
        // Beat whip: the row receiving a word is smeared sideways into a streak for a frame or two.
        const whipRows = rowBands.filter((b) => b.whip > 0.05);
        for (const band of whipRows) {
          const bt = Math.max(0, Math.floor(band.top));
          const bh = Math.max(1, Math.min(height, Math.ceil(band.bottom)) - bt);
          const spread = fontPx * 0.9 * band.whip;
          const samples = 9;
          for (let s = 0; s < samples; s++) {
            const f = s / (samples - 1) - 0.5;
            ctx.globalAlpha = 0.22 * band.whip * mainAlpha;
            ctx.drawImage(layer, 0, bt, width, bh, f * 2 * spread, bt, width, bh);
          }
        }
        if (glitch > 0.05) {
          // Shouted phrase: horizontal slice displacement, duplicated slices, scanline tears.
          const bucket = Math.floor(t / 0.05);
          // Only the shouted (main) rows tear; backing-vocal rows stay intact.
          const bandTop = Math.max(0, Math.floor(mainBottom > mainTop ? mainTop : blockTop));
          const bandBottom = Math.min(height, Math.ceil(mainBottom > mainTop ? mainBottom : blockBottom));
          const bandH = Math.max(4, bandBottom - bandTop);
          ctx.globalAlpha = mainAlpha;
          if (bandTop > 0) ctx.drawImage(layer, 0, 0, width, bandTop, 0, 0, width, bandTop);
          if (bandBottom < height) {
            ctx.drawImage(layer, 0, bandBottom, width, height - bandBottom, 0, bandBottom, width, height - bandBottom);
          }
          let y = bandTop;
          let k = 0;
          ctx.globalAlpha = mainAlpha;
          while (y < bandTop + bandH) {
            const h = Math.max(2, fontPx * (0.06 + ilhamHash(bucket, k, 1) * 0.22));
            const shifted = ilhamHash(bucket, k, 2) < 0.55;
            const dx = shifted ? (ilhamHash(bucket, k, 3) - 0.5) * 2 * fontPx * 0.55 * glitch : 0;
            const sh = Math.min(h, bandTop + bandH - y);
            ctx.drawImage(layer, 0, y, width, sh, dx, y, width, sh);
            if (ilhamHash(bucket, k, 4) < 0.22 * glitch) {
              ctx.globalAlpha = 0.55 * mainAlpha;
              const dx2 = dx + (ilhamHash(bucket, k, 5) - 0.5) * fontPx * 1.4;
              ctx.drawImage(layer, 0, y, width, sh, dx2, y, width, sh);
              ctx.globalAlpha = mainAlpha;
            }
            y += h;
            k++;
          }
          // Scanline tears cutting through the letters.
          ctx.globalAlpha = 0.5 * glitch;
          ctx.fillStyle = '#050505';
          for (let s = 0; s < 3; s++) {
            if (ilhamHash(bucket, s, 6) > 0.5) continue;
            const ly = bandTop + ilhamHash(bucket, s, 7) * bandH;
            ctx.fillRect(blockLeft, ly, blockRight - blockLeft, Math.max(1, fontPx * 0.05));
          }
        } else if (whipRows.length === 0) {
          ctx.globalAlpha = mainAlpha;
          ctx.drawImage(layer, 0, 0);
        } else {
          // Sharp copy per row; whipped rows fade so the streak reads as motion, not a double image.
          for (const band of rowBands) {
            const bt = Math.max(0, Math.floor(band.top));
            const bh = Math.max(1, Math.min(height, Math.ceil(band.bottom)) - bt);
            ctx.globalAlpha = mainAlpha * (1 - 0.85 * band.whip);
            ctx.drawImage(layer, 0, bt, width, bh, 0, bt, width, bh);
          }
        }
      }
      ctx.restore();
    }
  }

  // ---- Typewriter watermark "@handle|" -----------------------------------------------------
  const wmMode = style.watermarkMode ?? 'always';
  const wmText = (style.watermarkText ?? ILHAM_DEFAULT_WATERMARK).trim();
  if (wmMode !== 'off' && wmText) {
    const wmPx = Math.max(8, (style.watermarkSize ?? 22) * (base / 720));
    const opacity = Math.max(0.15, Math.min(1, (style.watermarkOpacity ?? 92) / 100));
    const state = computeIlhamWatermarkState(t, wmText);
    const chars = Array.from(wmText);
    const shown = chars.slice(0, state.visibleChars).join('');
    ctx.save();
    ctx.font = `400 ${Math.round(wmPx * 10) / 10}px ${ILHAM_FONT_STACK}`;
    setSpacing(ctx, '0px');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const fullW = ctx.measureText(wmText).width;
    const left = width / 2 - fullW / 2;
    const y = height * 0.94;
    ctx.globalAlpha = opacity;
    ctx.fillStyle = textColor;
    ctx.shadowColor = 'rgba(0,0,0,0.55)';
    ctx.shadowBlur = wmPx * 0.25;
    if (shown) ctx.fillText(shown, left, y);
    if (state.cursorOn) {
      const shownW = shown ? ctx.measureText(shown).width : 0;
      const cw = Math.max(1, wmPx * 0.1);
      const ch = wmPx * 1.55;
      ctx.fillRect(left + shownW + wmPx * 0.2, y - ch * 0.46, cw, ch);
    }
    ctx.restore();
  }
}
