import React, { useEffect, useRef, useState } from 'react';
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

  useEffect(() => {
    const applyVisualTime = (t: number) => {
      const pct = clamp((t / safeDuration) * 100, 0, 100);
      if (progressFillRef.current) progressFillRef.current.style.width = `${pct}%`;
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
      className="px-3 lg:px-5 py-1.5 lg:py-2.5 shrink-0 border-t border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--bg-surface)_82%,transparent)] flex items-center gap-3 lg:gap-4 select-none"
    >
      <span
        ref={timeLabelRef}
        className="font-mono-time text-[11px] lg:text-xs text-[var(--text-primary)] tabular-nums w-12 lg:w-14 shrink-0"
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
          className="absolute -top-8 -translate-x-1/2 px-2 py-1 rounded-md bg-[var(--bg-surface-raised)] border border-[var(--border-strong)] font-mono-time text-[11px] text-[var(--text-primary)] pointer-events-none shadow-[var(--shadow-md)] whitespace-nowrap z-30"
        />

        {/* Base smooth track */}
        <div className="w-full h-1.5 rounded-full bg-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] relative origin-center transition-transform duration-200 group-hover:scale-y-[1.35] overflow-hidden">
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
                  isSel ? 'bg-[var(--text-primary)]/20' : 'bg-[var(--text-primary)]/[0.07]'
                }`}
              />
            );
          })}

          {/* Smooth progress fill updated directly via ref */}
          <div
            ref={progressFillRef}
            style={{ width: `${initialPct}%` }}
            className="absolute inset-y-0 left-0 rounded-full bg-[linear-gradient(90deg,color-mix(in_srgb,var(--accent)_55%,transparent),var(--accent))] shadow-[0_0_12px_color-mix(in_srgb,var(--accent)_60%,transparent)]"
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
                  ? 'w-2 h-2 bg-[var(--text-primary)] scale-110 z-10 shadow-[0_0_0_3px_color-mix(in_srgb,var(--text-primary)_15%,transparent)]'
                  : 'w-1.5 h-1.5 bg-[var(--text-muted)]/70 hover:bg-[var(--text-primary)] hover:scale-150'
              }`}
            />
          );
        })}

        {/* Sleek scrubber thumb updated directly via ref */}
        <div
          ref={thumbRef}
          style={{ left: `${initialPct}%` }}
          className={`absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white ring-[3px] ring-[var(--accent)] shadow-[0_0_0_6px_color-mix(in_srgb,var(--accent)_18%,transparent),0_2px_6px_rgba(0,0,0,0.5)] pointer-events-none transition-transform duration-150 z-20 ${
            isDragging ? 'w-5 h-5 lg:w-4 lg:h-4 scale-110' : 'w-4 h-4 lg:w-3 lg:h-3 group-hover:scale-125'
          }`}
        />
      </div>

      <span className="font-mono-time text-[11px] lg:text-xs text-[var(--text-muted)] tabular-nums w-12 lg:w-14 text-right shrink-0">
        {formatTimecode(safeDuration, true)}
      </span>
    </section>
  );
});
