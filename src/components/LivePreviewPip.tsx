import React from 'react';
import { Pause, Play, X } from 'lucide-react';

export type PipCorner = 'tl' | 'tr' | 'bl' | 'br';

/** The corner nearest to a point (the floating preview snaps there when you let go). */
export function nearestCorner(x: number, y: number, width: number, height: number): PipCorner {
  const top = y < height / 2;
  const left = x < width / 2;
  return `${top ? 't' : 'b'}${left ? 'l' : 'r'}` as PipCorner;
}

export interface LivePreviewPipProps {
  /** the phone stage element that floats (it holds the one and only preview canvas) */
  stageRef: React.RefObject<HTMLDivElement | null>;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onClose: () => void;
  corner: PipCorner;
  onCorner: (c: PipCorner) => void;
  /** 0 - 1 of the song, read every frame while it floats */
  getProgress: () => number;
}

/**
 * Show preview: on phones, the live video floats in a small window over the settings, so every
 * change to an effect shows up while you make it. Drag it to any corner; tap the video to play or
 * pause. The same preview canvas moves (no second renderer), so it costs nothing extra.
 */
export const LivePreviewPip: React.FC<LivePreviewPipProps> = ({ stageRef, isPlaying, onTogglePlay, onClose, corner, onCorner, getProgress }) => {
  const barRef = React.useRef<HTMLDivElement | null>(null);
  const toggleRef = React.useRef(onTogglePlay);
  toggleRef.current = onTogglePlay;
  const cornerRef = React.useRef(onCorner);
  cornerRef.current = onCorner;
  const progressRef = React.useRef(getProgress);
  progressRef.current = getProgress;

  // progress line: a style var written each frame (no React re-render per frame)
  React.useEffect(() => {
    let raf = 0;
    const tick = () => {
      const p = Math.max(0, Math.min(1, progressRef.current() || 0));
      barRef.current?.style.setProperty('--pip-p', p.toFixed(4));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // drag to any corner; a tap (no real movement) plays / pauses
  React.useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    let start: { x: number; y: number; id: number } | null = null;
    let moved = false;
    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('button')) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      moved = false;
      el.setPointerCapture?.(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 8) return;
      moved = true;
      el.classList.add('is-dragging');
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    };
    const up = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      start = null;
      el.classList.remove('is-dragging');
      el.style.transform = '';
      if (!moved) {
        toggleRef.current();
        return;
      }
      cornerRef.current(nearestCorner(e.clientX, e.clientY, window.innerWidth, window.innerHeight));
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      el.style.transform = '';
      el.classList.remove('is-dragging');
    };
  }, [stageRef]);

  return (
    <div className="pip-keep pip-controls" data-testid="live-preview-controls" data-corner={corner}>
      <button type="button" className="pip-play" aria-label={isPlaying ? 'Pause preview' : 'Play preview'} onClick={onTogglePlay}>
        {isPlaying ? <Pause className="w-4 h-4" fill="currentColor" /> : <Play className="w-4 h-4 translate-x-[1px]" fill="currentColor" />}
      </button>
      <button type="button" aria-label="Hide preview" onClick={onClose}>
        <X className="w-4 h-4" />
      </button>
      <div ref={barRef} className="pip-progress" aria-hidden="true">
        <span />
      </div>
    </div>
  );
};
