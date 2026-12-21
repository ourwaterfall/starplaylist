import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { LyricLine } from '../types/studio';
import { clamp, formatTimecode } from '../utils/lyrics';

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

/**
 * Sleek smooth playback slider with direct-DOM playhead updates (0 React re-renders during playback)
 * and throttled audio seeks while scrubbing so sound never stutters or cuts out.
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
  const progressFillRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);
  const timeLabelRef = useRef<HTMLSpanElement>(null);
  const hoverBadgeRef = useRef<HTMLDivElement>(null);
  const isDraggingRef = useRef(false);
  const lastAudioSeekMsRef = useRef(0);
  const [isDragging, setIsDragging] = useState(false);

  const safeDuration = Math.max(0.5, durationSec);

  // Mini waveform drawn once per peaks array (one SVG path; the played part is the same path in the
  // accent colour, clipped to the playhead through a CSS variable, so playback costs no re-render).
  const wavePath = useMemo(() => {
    const src = peaks && peaks.length ? peaks : [];
    const n = Math.min(120, Math.max(48, src.length || 72));
    const max = src.reduce((m, v) => Math.max(m, Math.abs(v)), 0) || 1;
    let d = '';
    for (let i = 0; i < n; i++) {
      const v = src.length ? Math.abs(src[Math.floor((i / n) * src.length)]) / max : 0.35;
      const h = Math.max(10, Math.min(100, v * 100));
      const y = (100 - h) / 2;
      d += `M${(i + 0.18).toFixed(2)} ${y.toFixed(1)}h0.64v${h.toFixed(1)}h-0.64z`;
    }
    return { d, n };
  }, [peaks]);

  useEffect(() => {
    const applyVisualTime = (t: number) => {
      const pct = clamp((t / safeDuration) * 100, 0, 100);
      if (progressFillRef.current) progressFillRef.current.style.width = `${pct}%`;
      if (trackRef.current) trackRef.current.style.setProperty('--p', `${pct}%`);
      if (thumbRef.current) thumbRef.current.style.left = `${pct}%`;
      if (timeLabelRef.current) timeLabelRef.current.textContent = formatTimecode(t, true);
      if (trackRef.current) trackRef.current.setAttribute('aria-valuenow', String(Number(t.toFixed(1))));
    };

    applyVisualTime(currentTimeRef.current);
    return subscribeTime(applyVisualTime);
  }, [currentTimeRef, safeDuration, subscribeTime]);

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
      className="timeline-sec px-2 lg:px-4 pt-1.5 pb-0.5 lg:pb-3 lg:pt-0 shrink-0 flex items-center gap-2.5 lg:gap-4 select-none"
    >
      <span
        ref={timeLabelRef}
        className="font-mono-time text-[11.5px] lg:text-xs font-medium text-[var(--text-primary)] tabular-nums w-12 lg:w-14 shrink-0"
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
        style={{ ['--p' as string]: `${initialPct}%` } as React.CSSProperties}
        className="flex-1 min-w-0 h-12 lg:h-11 flex items-center relative cursor-pointer group focus:outline-none touch-none"
      >
        {/* Mini waveform (idle) and its played part */}
        <svg aria-hidden="true" viewBox={`0 0 ${wavePath.n} 100`} preserveAspectRatio="none" className="absolute inset-x-0 top-[5px] bottom-[13px] w-full h-[calc(100%-18px)] pointer-events-none" style={{ fill: 'var(--wave-idle)' }}>
          <path d={wavePath.d} />
        </svg>
        <svg aria-hidden="true" viewBox={`0 0 ${wavePath.n} 100`} preserveAspectRatio="none" className="absolute inset-x-0 top-[5px] bottom-[13px] w-full h-[calc(100%-18px)] pointer-events-none" style={{ fill: 'var(--wave-played)', clipPath: 'inset(0 calc(100% - var(--p, 0%)) 0 0)' }}>
          <path d={wavePath.d} />
        </svg>
        {/* Smooth hover timestamp tooltip updated directly via ref */}
        <div
          ref={hoverBadgeRef}
          style={{ display: 'none' }}
          className="absolute -top-7 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[var(--bg-surface-raised)] border border-[var(--border-strong)] font-mono-time text-[11px] text-[var(--text-primary)] pointer-events-none shadow-md whitespace-nowrap z-30"
        />

        {/* Base smooth track */}
        <div className="absolute inset-x-0 bottom-[4px] h-[4px] rounded-full bg-[var(--border-strong)]/70 overflow-hidden">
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
            className="absolute inset-y-0 left-0 rounded-full bg-[var(--accent)]"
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
              className={`absolute bottom-[6px] -translate-x-1/2 translate-y-1/2 rounded-full transition-transform after:absolute after:-inset-2 after:content-[''] ${
                isSel
                  ? 'w-2.5 h-2.5 bg-[var(--accent)] ring-2 ring-[var(--bg-surface)] z-10'
                  : 'w-1.5 h-1.5 bg-[var(--text-secondary)] hover:bg-[var(--text-primary)] hover:scale-150'
              }`}
            />
          );
        })}

        {/* Sleek scrubber thumb updated directly via ref */}
        <div
          ref={thumbRef}
          style={{ left: `${initialPct}%` }}
          className={`absolute top-[1px] bottom-[1px] -translate-x-1/2 rounded-full bg-[var(--text-primary)] shadow-[0_0_0_2px_var(--accent),0_2px_8px_rgba(0,0,0,0.5)] pointer-events-none transition-[width] duration-100 z-20 ${
            isDragging ? 'w-[5px]' : 'w-[3px] group-hover:w-[4px]'
          }`}
        />
      </div>

      <span className="font-mono-time text-[11.5px] lg:text-xs text-[var(--text-muted)] tabular-nums w-12 lg:w-14 text-right shrink-0">
        {formatTimecode(safeDuration, true)}
      </span>
    </section>
  );
});
