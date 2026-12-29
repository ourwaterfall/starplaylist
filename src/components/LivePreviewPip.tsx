import React from 'react';
import { Maximize2, Minus, Pause, Play, Plus, X } from 'lucide-react';
import { PIP_PRESETS, nearestPreset, pipAfterPinch, type PipPreset } from '../utils/stageSize';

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
  /** Window width (% of the screen width) and its setter (− / + through S / M / L / XL, pinch). */
  pipW: number;
  onPipW: (w: number) => void;
  onFullscreen: () => void;
}

/**
 * Show preview: on phones, the live video floats in a small window over the settings, so every
 * change to an effect shows up while you make it. Drag it to any corner; tap the video to play or
 * pause; pinch it or tap − / + (S / M / L / XL) to resize it (remembered on this device),
 * or open it full screen. The same preview canvas moves (no second renderer), so it costs nothing extra.
 */
export const LivePreviewPip: React.FC<LivePreviewPipProps> = ({ stageRef, isPlaying, onTogglePlay, onClose, corner, onCorner, getProgress, pipW, onPipW, onFullscreen }) => {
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

  const pipWRef = React.useRef(pipW);
  pipWRef.current = pipW;
  const pipWSetRef = React.useRef(onPipW);
  pipWSetRef.current = onPipW;

  // drag to any corner; a tap (no real movement) plays / pauses; two fingers pinch it bigger / smaller
  React.useEffect(() => {
    const el = stageRef.current;
    if (!el) return undefined;
    let start: { x: number; y: number; id: number } | null = null;
    let moved = false;
    const pts = new Map<number, { x: number; y: number }>();
    let pinch: { dist: number; w: number; last: number } | null = null;
    const dist = () => {
      const [a, b] = [...pts.values()];
      return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    };
    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest('button')) return;
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      el.setPointerCapture?.(e.pointerId);
      if (pts.size === 2) {
        // a second finger: pinch instead of drag
        start = null;
        moved = true;
        el.classList.remove('is-dragging');
        el.style.transform = '';
        pinch = { dist: dist(), w: pipWRef.current, last: pipWRef.current };
        el.classList.add('is-resizing');
        return;
      }
      if (pts.size > 2 || pinch) return;
      start = { x: e.clientX, y: e.clientY, id: e.pointerId };
      moved = false;
    };
    const move = (e: PointerEvent) => {
      if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pinch) {
        if (pts.size < 2) return;
        const w = pipAfterPinch(pinch.w, pinch.dist, dist());
        if (w !== pinch.last) {
          pinch.last = w;
          el.style.setProperty('--pip-w', `${w}vw`);
        }
        return;
      }
      if (!start || e.pointerId !== start.id) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!moved && Math.hypot(dx, dy) < 8) return;
      moved = true;
      el.classList.add('is-dragging');
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    };
    const up = (e: PointerEvent) => {
      pts.delete(e.pointerId);
      if (pinch) {
        if (pts.size === 0) {
          const w = pinch.last;
          pinch = null;
          el.classList.remove('is-resizing');
          pipWSetRef.current(w);
        }
        return;
      }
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
      el.classList.remove('is-dragging', 'is-resizing');
    };
  }, [stageRef]);

  // S / M / L / XL: − and + step to the next size, the letter shows the nearest one
  const order = Object.keys(PIP_PRESETS) as PipPreset[];
  const picked = nearestPreset(PIP_PRESETS, pipW);
  const smaller = [...order].reverse().find((k) => PIP_PRESETS[k] < pipW - 1);
  const bigger = order.find((k) => PIP_PRESETS[k] > pipW + 1);

  return (
    <div className="pip-keep pip-controls" data-testid="live-preview-controls" data-corner={corner}>
      <div className="pip-top">
        <div className="pip-sizes" role="group" aria-label="Floating preview size">
          <button type="button" aria-label="Smaller preview" data-testid="pip-smaller" disabled={!smaller} onClick={() => smaller && onPipW(PIP_PRESETS[smaller])}>
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span data-testid="pip-size-label" aria-live="polite">{picked}</span>
          <button type="button" aria-label="Bigger preview" data-testid="pip-bigger" disabled={!bigger} onClick={() => bigger && onPipW(PIP_PRESETS[bigger])}>
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
        <button type="button" className="pip-full" aria-label="Full screen preview" data-testid="pip-fullscreen" onClick={onFullscreen}>
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className="pip-bottom">
        <button type="button" className="pip-play" aria-label={isPlaying ? 'Pause preview' : 'Play preview'} onClick={onTogglePlay}>
          {isPlaying ? <Pause className="w-4 h-4" fill="currentColor" /> : <Play className="w-4 h-4 translate-x-[1px]" fill="currentColor" />}
        </button>
        <button type="button" aria-label="Hide preview" onClick={onClose}>
          <X className="w-4 h-4" />
        </button>
      </div>
      <div ref={barRef} className="pip-progress" aria-hidden="true">
        <span />
      </div>
    </div>
  );
};
