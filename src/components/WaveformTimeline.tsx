import React, { useEffect, useRef, useState } from 'react';
import type { LyricLine } from '../types/studio';
import { clamp, formatTimecode } from '../utils/lyrics';

interface WaveformTimelineProps {
  peaks?: number[];
  durationSec: number;
  currentTimeRef: React.MutableRefObject<number>;
  subscribeTime: (cb: (timeSec: number) => void) => () => void;
  lyrics: LyricLine[];
  /** Detected beat times (seconds) of the song: drawn as tick marks on the timeline. */
  beats?: number[] | null;
  selectedLineId: string | null;
  activeLineId: string | null;
  onSeek: (timeSec: number, commitAudio?: boolean) => void;
  onSelectLine: (id: string) => void;
  onUpdateLineTiming?: (id: string, start: number, end: number) => void;
  onCommitTimingChange?: () => void;
}

/**
 * Sleek smooth playback slider with direct-DOM playhead updates (0 React re-renders during playback)
 * and throttled audio seeks while scrubbing so sound never stutters or cuts out.
 */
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

/** Peaks smoothed with a small centred window (kills single-bar spikes, keeps the shape). */
export function smoothBars(bars: number[], radius = 1): number[] {
  if (radius <= 0 || bars.length < 3) return bars.slice();
  const out = new Array<number>(bars.length);
  for (let i = 0; i < bars.length; i++) {
    let sum = 0;
    let wsum = 0;
    for (let k = -radius; k <= radius; k++) {
      const j = i + k;
      if (j < 0 || j >= bars.length) continue;
      const w = radius + 1 - Math.abs(k);
      sum += bars[j] * w;
      wsum += w;
    }
    // keep the peaks honest: blend toward the raw value so loud hits still stand out
    out[i] = 0.55 * (sum / wsum) + 0.45 * bars[i];
  }
  return out;
}

/**
 * Draws the waveform into a canvas sized to its box (interface only): rounded capsule bars,
 * mirrored around the centre with a dimmer lower half (a reflection on glass), drawn at the full
 * device pixel ratio (up to 3) and snapped to device pixels so every bar is crisp.
 * The played layer is lit with the ice gradient running left -> right and a soft glow baked in once.
 */
function drawWave(canvas: HTMLCanvasElement, peaks: number[] | undefined, played: boolean) {
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const W = canvas.width;
  const H = canvas.height;
  // bar pitch: ~3.2 CSS px on phones, bars 2 device px minimum
  const pitch = Math.max(3, Math.round(3.2 * dpr));
  const barW = Math.max(2, Math.round(pitch * 0.58));
  const n = Math.floor(W / pitch);
  const bars = smoothBars(resamplePeaks(peaks, n), 1);
  if (!bars.length) return;
  const cs = getComputedStyle(canvas);
  const c1 = cs.getPropertyValue('--accent-strong').trim() || '#4DB3FF';
  const c2 = cs.getPropertyValue('--accent').trim() || '#7CC8FF';
  const c3 = cs.getPropertyValue('--accent-hover').trim() || '#BFE6FF';
  const mid = Math.round(H * 0.56);
  const upMax = mid - Math.round(dpr);
  const downMax = H - mid - Math.round(dpr);
  const x0 = Math.round((W - n * pitch) / 2);
  const path = (up: boolean) => {
    ctx.beginPath();
    for (let i = 0; i < bars.length; i++) {
      const v = Math.max(0.06, Math.pow(bars[i], 0.75));
      const x = x0 + i * pitch;
      const r = barW / 2;
      if (up) {
        const bh = Math.max(barW, Math.round(v * upMax));
        ctx.roundRect ? ctx.roundRect(x, mid - bh, barW, bh, [r, r, 0, 0]) : ctx.rect(x, mid - bh, barW, bh);
      } else {
        const bh = Math.max(Math.round(barW * 0.6), Math.round(v * downMax * 0.92));
        ctx.roundRect ? ctx.roundRect(x, mid + Math.round(dpr), barW, bh, [0, 0, r, r]) : ctx.rect(x, mid + Math.round(dpr), barW, bh);
      }
    }
  };
  if (played) {
    const gx = ctx.createLinearGradient(0, 0, W, 0);
    gx.addColorStop(0, c1);
    gx.addColorStop(0.55, c2);
    gx.addColorStop(1, c3);
    // glow (baked once, so moving the playhead never re-blurs)
    ctx.save();
    ctx.shadowColor = c2;
    ctx.shadowBlur = 7 * dpr;
    ctx.fillStyle = gx;
    path(true);
    ctx.fill();
    ctx.restore();
    // a bright top on every upper bar (glass catch-light)
    const gy = ctx.createLinearGradient(0, 0, 0, mid);
    gy.addColorStop(0, 'rgba(255,255,255,0.55)');
    gy.addColorStop(0.5, 'rgba(255,255,255,0.08)');
    gy.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gy;
    path(true);
    ctx.fill();
    // reflection
    ctx.globalAlpha = 0.42;
    const gr = ctx.createLinearGradient(0, mid, 0, H);
    gr.addColorStop(0, c2);
    gr.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gr;
    path(false);
    ctx.fill();
  } else {
    const muted = cs.getPropertyValue('--text-muted').trim() || '#7F8C9D';
    ctx.fillStyle = muted;
    ctx.globalAlpha = 0.42;
    path(true);
    ctx.fill();
    ctx.globalAlpha = 0.16;
    path(false);
    ctx.fill();
  }
}

export const WaveformTimeline: React.FC<WaveformTimelineProps> = React.memo(({
  peaks,
  durationSec,
  currentTimeRef,
  subscribeTime,
  lyrics,
  beats,
  selectedLineId,
  activeLineId,
  onSeek,
  onSelectLine,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const progressFillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const playheadRef = useRef<HTMLSpanElement>(null);
  const timeLabelRef = useRef<HTMLSpanElement>(null);
  const hoverBadgeRef = useRef<HTMLDivElement>(null);
  const waveDimRef = useRef<HTMLCanvasElement>(null);
  const wavePlayedRef = useRef<HTMLCanvasElement>(null);
  const isDraggingRef = useRef(false);
  const lastAudioSeekMsRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);

  const safeDuration = Math.max(0.5, durationSec);

  useEffect(() => {
    const applyVisualTime = (t: number) => {
      const pct = clamp((t / safeDuration) * 100, 0, 100);
      if (progressFillRef.current) progressFillRef.current.style.width = `${pct}%`;
      if (thumbRef.current) thumbRef.current.style.left = `${pct}%`;
      if (playheadRef.current) playheadRef.current.style.left = `${pct}%`;
      if (wavePlayedRef.current) wavePlayedRef.current.style.clipPath = `inset(0 ${(100 - pct).toFixed(3)}% 0 0)`;
      if (timeLabelRef.current) timeLabelRef.current.textContent = formatTimecode(t, true);
      if (trackRef.current) trackRef.current.setAttribute('aria-valuenow', String(Number(t.toFixed(1))));
    };

    applyVisualTime(currentTimeRef.current);
    return subscribeTime(applyVisualTime);
  }, [currentTimeRef, safeDuration, subscribeTime]);

  const hasWave = !!peaks && peaks.length > 1;
  useEffect(() => {
    const dim = waveDimRef.current;
    const lit = wavePlayedRef.current;
    if (!hasWave || !dim || !lit) return undefined;
    const draw = () => {
      drawWave(dim, peaks, false);
      drawWave(lit, peaks, true);
    };
    draw();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(draw);
    ro.observe(dim);
    return () => ro.disconnect();
  }, [hasWave, peaks]);

  const computePctFromClientX = (clientX: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return clamp(((clientX - rect.left) / rect.width) * 100, 0, 100);
  };

  const updateHoverBadge = (pct: number | null) => {
    const el = hoverBadgeRef.current;
    if (!el) return;
    if (pct === null) {
      el.style.display = 'none';
    } else {
      el.style.display = 'block';
      el.style.left = `${clamp(pct, 3, 97)}%`;
      el.textContent = formatTimecode((pct / 100) * safeDuration, true);
    }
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
    const targetTime = (pct / 100) * safeDuration;
    lastAudioSeekMsRef.current = performance.now();
    onSeek(targetTime, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pct = computePctFromClientX(e.clientX);
    updateHoverBadge(pct);
    if (isDraggingRef.current) {
      const targetTime = (pct / 100) * safeDuration;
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
      isDraggingRef.current = false;
      setIsDragging(false);
      const pct = computePctFromClientX(e.clientX);
      onSeek((pct / 100) * safeDuration, true);
    }
  };

  const initialPct = clamp((currentTimeRef.current / safeDuration) * 100, 0, 100);

  return (
    <section
      aria-label="Smooth playback timeline scrubber"
      className="px-3 lg:px-5 py-2 lg:py-3 shrink-0 border-t border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--bg-surface)_92%,transparent)] flex items-center gap-2.5 lg:gap-4 select-none"
    >
      <span
        ref={timeLabelRef}
        className="font-mono-time text-[10px] lg:text-[11px] text-[var(--text-primary)] tabular-nums w-11 lg:w-12 shrink-0"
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
        onPointerLeave={() => {
          if (!isDraggingRef.current) updateHoverBadge(null);
        }}
        className="flex-1 min-w-0 h-11 lg:h-8 flex items-center relative cursor-pointer group focus:outline-none touch-none"
      >
        {/* Smooth hover timestamp tooltip updated directly via ref */}
        <div
          ref={hoverBadgeRef}
          style={{ display: 'none' }}
          className="absolute -top-7 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[var(--bg-surface-raised)] border border-[var(--border-strong)] font-mono-time text-[10px] text-[var(--text-primary)] pointer-events-none shadow-md whitespace-nowrap z-30"
        />

        {/* Waveform of the song (from its peaks): dim, with the played part lit in ice */}
        {hasWave && (
          <div className="wave-box absolute inset-x-0 top-1/2 -translate-y-1/2 h-9 lg:h-8 pointer-events-none" aria-hidden="true">
            <canvas ref={waveDimRef} className="wave-layer" />
            <canvas ref={wavePlayedRef} className="wave-layer wave-played" style={{ clipPath: `inset(0 ${100 - initialPct}% 0 0)` }} />
            {/* the playhead: a thin lit line with a glow pool, moved with the thumb */}
            <span ref={playheadRef} className="wave-playhead" style={{ left: `${initialPct}%` }} />
          </div>
        )}

        {/* Base smooth track */}
        <div className={`w-full ${hasWave ? 'wave-track h-[2px] translate-y-[13px] lg:translate-y-[11px] opacity-90' : 'h-1.5 group-hover:h-2'} rounded-full bg-[var(--border-strong)]/70 relative transition-[height] duration-150 overflow-hidden`}>
          {/* Subtle lyric segment shading */}
          {lyrics.map((line) => {
            const left = clamp((line.start / safeDuration) * 100, 0, 100);
            const width = clamp(((line.end - line.start) / safeDuration) * 100, 0.5, 100 - left);
            const isSel = line.id === selectedLineId || line.id === activeLineId;
            return (
              <span
                key={line.id}
                style={{ left: `${left}%`, width: `${width}%` }}
                className={`absolute top-0 bottom-0 transition-opacity ${
                  isSel ? 'bg-[var(--text-primary)]/20' : 'bg-[var(--text-muted)]/15'
                }`}
              />
            );
          })}

          {/* Smooth progress fill updated directly via ref */}
          <div
            ref={progressFillRef}
            style={{ width: `${initialPct}%` }}
            className="absolute inset-y-0 left-0 rounded-full bg-[linear-gradient(90deg,var(--accent-strong),var(--accent-hover))] shadow-[0_0_12px_var(--accent)]"
          />
        </div>

        {/* Clickable subtle lyric cue dots */}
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
              className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full transition-transform ${
                isSel
                  ? 'w-2 h-2 bg-[var(--text-primary)] scale-110 z-10'
                  : 'w-1.5 h-1.5 bg-[var(--text-muted)]/70 hover:bg-[var(--text-primary)] hover:scale-125'
              }`}
            />
          );
        })}

        {/* Detected beat marks (from the song's audio): every beat a tick, every 4th taller */}
        {beats && beats.length > 0 && (
          <div data-testid="timeline-beat-marks" className="absolute inset-0 pointer-events-none" aria-hidden="true">
            {beats.map((b, i) => {
              const left = clamp((b / safeDuration) * 100, 0, 100);
              const major = i % 4 === 0;
              return (
                <span
                  key={i}
                  data-testid="timeline-beat-mark"
                  data-beat-index={i}
                  data-beat-time={b.toFixed(3)}
                  style={{ left: `${left}%` }}
                  className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-px ${major ? 'h-7 lg:h-6 bg-[var(--accent)]/90' : 'h-4 lg:h-3.5 bg-[var(--text-muted)]/60'}`}
                />
              );
            })}
          </div>
        )}

        {/* Sleek scrubber thumb updated directly via ref */}
        <div
          ref={thumbRef}
          style={{ left: `${initialPct}%` }}
          className={`wave-thumb absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full pointer-events-none z-20 ${hasWave ? 'is-wave' : ''} ${
            isDragging ? 'is-drag w-5 h-5 lg:w-4 lg:h-4' : 'w-4 h-4 lg:w-3 lg:h-3'
          }`}
        />
      </div>

      <span className="font-mono-time text-[10px] lg:text-[11px] text-[var(--text-muted)] tabular-nums w-11 lg:w-12 text-right shrink-0">
        {formatTimecode(safeDuration, true)}
      </span>
    </section>
  );
});
