import React, { useEffect, useRef, useState } from 'react';
import type { LyricLine } from '../types/studio';
import { clamp, formatTimecode } from '../utils/lyrics';
import { layoutBars, levelAt, shapeHeight, waveHeights } from '../utils/waveBars';

interface WaveformTimelineProps {
  peaks?: number[];
  durationSec: number;
  currentTimeRef: React.MutableRefObject<number>;
  subscribeTime: (cb: (timeSec: number) => void) => () => void;
  lyrics: LyricLine[];
  selectedLineId: string | null;
  activeLineId: string | null;
  onSeek: (timeSec: number, commitAudio?: boolean) => void;
  onSelectLine: (id: string) => void;
  onUpdateLineTiming?: (id: string, start: number, end: number) => void;
  onCommitTimingChange?: () => void;
}

/** Peaks resampled to `bars` heights in 0..1 (max per bucket, normalised to the loudest). */
export function resamplePeaks(peaks: number[] | undefined, bars: number): number[] {
  if (!peaks || peaks.length === 0 || bars <= 0) return [];
  const out = new Array<number>(bars).fill(0);
  const per = peaks.length / bars;
  let top = 0;
  for (let i = 0; i < bars; i++) {
    const from = Math.floor(i * per);
    const to = Math.max(from + 1, Math.floor((i + 1) * per));
    let m = 0;
    for (let j = from; j < to && j < peaks.length; j++) m = Math.max(m, Math.abs(peaks[j] || 0));
    out[i] = m;
    top = Math.max(top, m);
  }
  return top > 0 ? out.map((v) => v / top) : out;
}

/** Device-pixel ratio for the timeline canvas: full resolution up to 3× (a Pixel 7 is 2.625×). */
const timelineDpr = () => Math.min(3, Math.max(1, window.devicePixelRatio || 1));

interface WaveTheme {
  ice: string;
  sky: string;
  electric: string;
  idle: string;
  idleTop: string;
  line: string;
  lineActive: string;
}

/** "#rrggbb" (or any colour) at `alpha`; non-hex colours are returned as they are. */
export function withAlpha(color: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return color;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

function readTheme(el: Element): WaveTheme {
  const cs = getComputedStyle(el);
  const v = (name: string, fallback: string) => cs.getPropertyValue(name).trim() || fallback;
  return {
    ice: v('--accent-hover', '#BFE6FF'),
    sky: v('--accent', '#7CC8FF'),
    electric: v('--accent-strong', '#4DB3FF'),
    idle: v('--text-muted', '#7F8C9D'),
    idleTop: v('--text-secondary', '#A9B7C8'),
    line: v('--border-strong', 'rgba(170,215,255,0.16)'),
    lineActive: v('--text-primary', '#F2F7FC'),
  };
}

interface WaveLayers {
  w: number;
  h: number;
  dpr: number;
  /** centre line of the bars, device px */
  midPx: number;
  dim: HTMLCanvasElement;
  lit: HTMLCanvasElement;
  glow: HTMLCanvasElement;
  heights: number[];
  /** x of the first bar's left edge and of the last bar's right edge (device px) */
  x0: number;
  x1: number;
  /** small scratch canvas for the playhead glow mask (made on first use) */
  scratch?: HTMLCanvasElement;
}

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/**
 * Builds the three cached bar layers once per size / song / theme: unplayed (muted), played
 * (ice gradient) and a blurred copy of the played bars for the glow around the playhead. Each frame
 * then only composites them (two or three drawImage calls), so playback never re-draws ~300 bars.
 */
function buildLayers(wPx: number, hPx: number, dpr: number, peaks: number[] | undefined, theme: WaveTheme): WaveLayers {
  const lay = layoutBars(wPx, dpr);
  const heights = waveHeights(peaks, lay.count);
  const waveH = hPx - Math.round(7 * dpr); // leave room under the bars for the lyric strip
  const midPx = Math.round(waveH / 2 + 1 * dpr);
  const dim = makeCanvas(wPx, hPx);
  const lit = makeCanvas(wPx, hPx);
  const glow = makeCanvas(wPx, hPx);
  const dctx = dim.getContext('2d');
  const lctx = lit.getContext('2d');
  const x0 = lay.offsetPx;
  const x1 = lay.offsetPx + Math.max(0, lay.count * lay.pitchPx - (lay.pitchPx - lay.barPx));
  if (dctx && lctx && heights.length) {
    const unplayed = dctx.createLinearGradient(0, midPx - waveH / 2, 0, midPx + waveH / 2);
    unplayed.addColorStop(0, theme.idleTop);
    unplayed.addColorStop(0.5, theme.idle);
    unplayed.addColorStop(1, theme.idleTop);
    const played = lctx.createLinearGradient(0, midPx - waveH / 2, 0, midPx + waveH / 2);
    played.addColorStop(0, '#ffffff');
    played.addColorStop(0.28, theme.ice);
    played.addColorStop(0.5, theme.sky);
    played.addColorStop(0.72, theme.ice);
    played.addColorStop(1, theme.electric);
    dctx.fillStyle = unplayed;
    dctx.globalAlpha = 0.42;
    lctx.fillStyle = played;
    const r = lay.barPx / 2;
    const maxH = waveH - 2 * dpr;
    for (let i = 0; i < heights.length; i++) {
      // even heights keep every bar symmetric about the same pixel row
      const bh = Math.max(lay.barPx, Math.round((shapeHeight(heights[i]) * maxH) / 2) * 2);
      const x = lay.offsetPx + i * lay.pitchPx;
      const y = midPx - bh / 2;
      for (const ctx of [dctx, lctx]) {
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, y, lay.barPx, bh, r);
        else ctx.rect(x, y, lay.barPx, bh);
        ctx.fill();
      }
    }
    const gctx = glow.getContext('2d');
    if (gctx) {
      if (typeof (gctx as { filter?: unknown }).filter === 'string') {
        gctx.filter = `blur(${Math.round(3 * dpr)}px)`;
        gctx.drawImage(lit, 0, 0);
        gctx.filter = 'none';
      } else {
        gctx.shadowColor = theme.sky;
        gctx.shadowBlur = 8 * dpr;
        gctx.drawImage(lit, 0, 0);
      }
    }
  }
  return { w: wPx, h: hPx, dpr, midPx, dim, lit, glow, heights, x0, x1 };
}

/**
 * Studio timeline: the song's waveform as rounded bars, the played part lit in an ice gradient with
 * a soft glow that follows the playhead (brighter where the song is louder), and the lyric lines as
 * a strip underneath.
 *
 * Performance: one canvas at full device resolution, redrawn at most once per animation frame and
 * only when the time changes (0 React re-renders during playback). The thumb moves with a GPU
 * transform. Scrubbing draws from the finger's position straight away and throttles the audio
 * seeks, so sound never stutters.
 */
export const WaveformTimeline: React.FC<WaveformTimelineProps> = React.memo(({
  peaks,
  durationSec,
  currentTimeRef,
  subscribeTime,
  lyrics,
  selectedLineId,
  activeLineId,
  onSeek,
  onSelectLine,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const timeLabelRef = useRef<HTMLSpanElement>(null);
  const hoverBadgeRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  const lastAudioSeekMsRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);
  const layersRef = useRef<WaveLayers | null>(null);
  const themeRef = useRef<WaveTheme | null>(null);
  const timeRef = useRef(currentTimeRef.current);
  const rafRef = useRef(0);
  const drawRef = useRef<() => void>(() => undefined);
  const lyricsRef = useRef({ lyrics, selectedLineId, activeLineId });
  lyricsRef.current = { lyrics, selectedLineId, activeLineId };

  const safeDuration = Math.max(0.5, durationSec);
  const durationRef = useRef(safeDuration);
  durationRef.current = safeDuration;
  const hasWave = !!peaks && peaks.length > 1;

  const requestDraw = () => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      drawRef.current();
    });
  };

  // one frame: composite the cached layers around the playhead
  drawRef.current = () => {
    const canvas = canvasRef.current;
    const track = trackRef.current;
    if (!canvas || !track) return;
    const cssW = canvas.clientWidth;
    const cssH = canvas.clientHeight;
    if (!cssW || !cssH) return;
    const dpr = timelineDpr();
    const wPx = Math.round(cssW * dpr);
    const hPx = Math.round(cssH * dpr);
    if (canvas.width !== wPx) canvas.width = wPx;
    if (canvas.height !== hPx) canvas.height = hPx;
    if (!themeRef.current) themeRef.current = readTheme(track);
    const theme = themeRef.current;
    let L = layersRef.current;
    if (!L || L.w !== wPx || L.h !== hPx || L.dpr !== dpr) {
      L = buildLayers(wPx, hPx, dpr, hasWave ? peaks : undefined, theme);
      layersRef.current = L;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const frac = clamp(timeRef.current / durationRef.current, 0, 1);
    const px = frac * wPx;
    ctx.clearRect(0, 0, wPx, hPx);

    // lyric lines: a thin strip under the bars, the current / selected line brighter
    const { lyrics: lines, selectedLineId: sel, activeLineId: act } = lyricsRef.current;
    const stripY = hPx - Math.round(3 * dpr);
    const stripH = Math.max(1, Math.round(2 * dpr));
    for (const line of lines) {
      const a = clamp(line.start / durationRef.current, 0, 1) * wPx;
      const b = clamp(line.end / durationRef.current, 0, 1) * wPx;
      const on = line.id === sel || line.id === act;
      ctx.globalAlpha = on ? 0.9 : line.start <= timeRef.current ? 0.55 : 0.3;
      ctx.fillStyle = on ? theme.lineActive : line.start <= timeRef.current ? theme.sky : theme.idle;
      ctx.beginPath();
      const segW = Math.max(stripH, b - a - 1.5 * dpr);
      if (ctx.roundRect) ctx.roundRect(a, stripY, segW, stripH, stripH / 2);
      else ctx.rect(a, stripY, segW, stripH);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (L.heights.length) {
      // unplayed bars right of the playhead, played bars left of it (a bar can be half lit)
      const cut = Math.round(px);
      if (cut < wPx) ctx.drawImage(L.dim, cut, 0, wPx - cut, hPx, cut, 0, wPx - cut, hPx);
      if (cut > 0) {
        // the played part fades a touch toward the start so the eye goes to the playhead
        ctx.drawImage(L.lit, 0, 0, cut, hPx, 0, 0, cut, hPx);
        const R = Math.round(46 * dpr);
        const from = Math.max(0, cut - R);
        const level = levelAt(L.heights, frac);
        // the glow fades in toward the playhead (masked in a small scratch canvas, no hard edge)
        const sw = cut - from;
        if (sw > 0) {
          const scratch = (L.scratch ||= makeCanvas(R, hPx));
          const sctx = scratch.getContext('2d');
          if (sctx) {
            sctx.globalCompositeOperation = 'copy';
            sctx.drawImage(L.glow, from, 0, sw, hPx, R - sw, 0, sw, hPx);
            sctx.globalCompositeOperation = 'destination-in';
            const fade = sctx.createLinearGradient(0, 0, R, 0);
            fade.addColorStop(0, 'rgba(0,0,0,0)');
            fade.addColorStop(1, 'rgba(0,0,0,1)');
            sctx.fillStyle = fade;
            sctx.fillRect(0, 0, R, hPx);
            ctx.globalCompositeOperation = 'lighter';
            ctx.globalAlpha = 0.4 + level * 0.55;
            ctx.drawImage(scratch, R - sw, 0, sw, hPx, from, 0, sw, hPx);
            ctx.globalAlpha = 1;
          }
        }
        ctx.globalCompositeOperation = 'source-over';
      }
    } else {
      // no waveform yet: a rounded track with the played part in ice
      const th = Math.round(4 * dpr);
      const y = Math.round(L.midPx - th / 2);
      ctx.fillStyle = theme.line;
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(0, y, wPx, th, th / 2);
      else ctx.rect(0, y, wPx, th);
      ctx.fill();
      if (px > 0) {
        const g = ctx.createLinearGradient(0, 0, Math.max(1, px), 0);
        g.addColorStop(0, theme.electric);
        g.addColorStop(1, theme.ice);
        ctx.fillStyle = g;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(0, y, Math.max(th, px), th, th / 2);
        else ctx.rect(0, y, px, th);
        ctx.fill();
      }
    }

    // the playhead: a soft pool of light that swells with the music, and a crisp line
    const level = L.heights.length ? levelAt(L.heights, frac) : 0.5;
    const glowR = (14 + level * 12) * dpr;
    const pool = ctx.createRadialGradient(px, L.midPx, 0, px, L.midPx, glowR);
    pool.addColorStop(0, withAlpha(theme.sky, 0.5));
    pool.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = pool;
    ctx.fillRect(px - glowR, L.midPx - glowR, glowR * 2, glowR * 2);
    const lineW = Math.max(1, Math.round(1.5 * dpr));
    const lineH = Math.round((hPx - 8 * dpr) * 0.92);
    ctx.fillStyle = theme.ice;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(Math.round(px - lineW / 2), Math.round(L.midPx - lineH / 2), lineW, lineH, lineW / 2);
    else ctx.rect(Math.round(px - lineW / 2), Math.round(L.midPx - lineH / 2), lineW, lineH);
    ctx.fill();

    // the knob rides on a GPU transform (no layout)
    if (thumbRef.current) thumbRef.current.style.transform = `translate3d(${(px / dpr).toFixed(2)}px, 0, 0)`;
  };

  useEffect(() => {
    const applyVisualTime = (t: number) => {
      if (isDraggingRef.current) return; // the finger owns the playhead while scrubbing
      timeRef.current = t;
      if (timeLabelRef.current) timeLabelRef.current.textContent = formatTimecode(t, true);
      if (trackRef.current) trackRef.current.setAttribute('aria-valuenow', String(Number(t.toFixed(1))));
      requestDraw();
    };
    applyVisualTime(currentTimeRef.current);
    return subscribeTime(applyVisualTime);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTimeRef, safeDuration, subscribeTime]);

  // new song / new peaks: rebuild the layers; size or theme change: rebuild too
  useEffect(() => {
    layersRef.current = null;
    requestDraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peaks, hasWave]);

  useEffect(() => {
    requestDraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lyrics, selectedLineId, activeLineId, safeDuration]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => requestDraw()) : null;
    ro?.observe(canvas);
    const mo = new MutationObserver(() => {
      themeRef.current = null;
      layersRef.current = null;
      requestDraw();
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    const dprMq = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    const onDpr = () => requestDraw();
    dprMq?.addEventListener?.('change', onDpr);
    return () => {
      ro?.disconnect();
      mo.disconnect();
      dprMq?.removeEventListener?.('change', onDpr);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const computePctFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
  };

  const updateHoverBadge = (pct: number | null) => {
    const el = hoverBadgeRef.current;
    if (!el) return;
    if (pct === null) {
      el.dataset.show = 'false';
    } else {
      el.dataset.show = 'true';
      el.style.left = `${clamp(pct, 4, 96)}%`;
      el.textContent = formatTimecode((pct / 100) * safeDuration, true);
    }
  };

  /** Moves the playhead to the finger at once (the app's time event follows a frame later). */
  const scrubTo = (pct: number) => {
    const t = (pct / 100) * safeDuration;
    timeRef.current = t;
    if (timeLabelRef.current) timeLabelRef.current.textContent = formatTimecode(t, true);
    requestDraw();
    return t;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Synthesized or non-primary pointers may not have an active pointer id
    }
    isDraggingRef.current = true;
    setIsDragging(true);
    const pct = computePctFromClientX(e.clientX);
    if (e.pointerType !== 'mouse') updateHoverBadge(pct);
    const targetTime = scrubTo(pct);
    lastAudioSeekMsRef.current = performance.now();
    onSeek(targetTime, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pct = computePctFromClientX(e.clientX);
    if (e.pointerType === 'mouse' || isDraggingRef.current) updateHoverBadge(pct);
    if (isDraggingRef.current) {
      const targetTime = scrubTo(pct);
      const now = performance.now();
      const shouldCommitAudio = now - lastAudioSeekMsRef.current >= 140;
      if (shouldCommitAudio) lastAudioSeekMsRef.current = now;
      onSeek(targetTime, shouldCommitAudio);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore if pointer capture already released
    }
    // Touch has no hover: drop the time badge once the finger lifts.
    if (e.pointerType !== 'mouse') updateHoverBadge(null);
    if (isDraggingRef.current) {
      const pct = computePctFromClientX(e.clientX);
      const t = scrubTo(pct);
      isDraggingRef.current = false;
      setIsDragging(false);
      onSeek(t, true);
    }
  };

  return (
    <section
      aria-label="Smooth playback timeline scrubber"
      className="wave-timeline px-3 lg:px-5 py-1.5 lg:py-2.5 shrink-0 flex items-center gap-2.5 lg:gap-4 select-none"
    >
      <span
        ref={timeLabelRef}
        className="wave-time font-mono-time text-[10.5px] lg:text-[11px] text-[var(--text-primary)] tabular-nums w-11 lg:w-12 shrink-0"
      >
        {formatTimecode(currentTimeRef.current, true)}
      </span>

      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label="Seek track position"
        aria-valuemin={0}
        aria-valuemax={Number(safeDuration.toFixed(1))}
        aria-valuenow={Number(currentTimeRef.current.toFixed(1))}
        data-dragging={isDragging ? 'true' : 'false'}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            onSeek(clamp(currentTimeRef.current + (e.shiftKey ? 5 : 1), 0, safeDuration), true);
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            onSeek(clamp(currentTimeRef.current - (e.shiftKey ? 5 : 1), 0, safeDuration), true);
          } else if (e.key === 'Home') {
            e.preventDefault();
            onSeek(0, true);
          } else if (e.key === 'End') {
            e.preventDefault();
            onSeek(safeDuration, true);
          }
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onPointerLeave={() => {
          if (!isDraggingRef.current) updateHoverBadge(null);
        }}
        className="wave-track flex-1 min-w-0 h-12 lg:h-10 relative cursor-pointer focus:outline-none touch-none"
      >
        {/* time badge while hovering / scrubbing (updated directly via ref) */}
        <div ref={hoverBadgeRef} data-show="false" className="wave-badge font-mono-time" aria-hidden="true" />

        {/* waveform, played part, playhead glow and lyric strip, all in one canvas */}
        <canvas ref={canvasRef} className="wave-canvas" aria-hidden="true" />

        {/* lyric cue points on the strip under the bars (tap to jump) */}
        {lyrics.map((line) => {
          const left = clamp((line.start / safeDuration) * 100, 0, 100);
          const isSel = line.id === selectedLineId;
          return (
            <button
              key={`dot-${line.id}`}
              type="button"
              title={`${line.text} (${formatTimecode(line.start, true)})`}
              aria-label={`Jump to lyric: ${line.text}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onSelectLine(line.id);
                onSeek(line.start, true);
              }}
              style={{ left: `${left}%` }}
              data-selected={isSel ? 'true' : 'false'}
              className="wave-cue"
            />
          );
        })}

        {/* knob (moved with transform by the draw loop) */}
        <div className="wave-thumb-rail" aria-hidden="true">
          <div ref={thumbRef} className="wave-thumb-pos">
            <span className="wave-thumb" />
          </div>
        </div>
      </div>

      <span className="wave-time font-mono-time text-[10.5px] lg:text-[11px] text-[var(--text-muted)] tabular-nums w-11 lg:w-12 text-right shrink-0">
        {formatTimecode(safeDuration, true)}
      </span>
    </section>
  );
});
