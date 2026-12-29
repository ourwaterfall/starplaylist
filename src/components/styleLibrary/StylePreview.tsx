import React, { useEffect, useRef } from 'react';
import type { AspectRatio, LyricAnimationStyle, LyricLine } from '../../types/studio';
import { createPlayer, loadLibraryMedia, previewPixelSize, scheduler, type PreviewPlayer } from './previewEngine';

interface StylePreviewProps {
  styleId: LyricAnimationStyle;
  aspectRatio: AspectRatio;
  lyrics: LyricLine[];
  durationSec: number;
  kind: 'card' | 'full';
  /** Animate (false = still poster frame). */
  live: boolean;
  /** Full example: paused. */
  paused?: boolean;
  /** Full example: jump to this time when it changes (seek). */
  seekTo?: { t: number; n: number };
  onTime?: (t: number) => void;
  className?: string;
}

/**
 * A canvas drawn by the shared preview loop. A card only draws while it is on screen
 * (IntersectionObserver); its canvas is sized to its box so no pixels are wasted.
 */
export const StylePreview: React.FC<StylePreviewProps> = ({
  styleId,
  aspectRatio,
  lyrics,
  durationSec,
  kind,
  live,
  paused = false,
  seekTo,
  onTime,
  className,
}) => {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const playerRef = useRef<PreviewPlayer | null>(null);
  const onTimeRef = useRef(onTime);
  onTimeRef.current = onTime;

  useEffect(() => {
    const canvas = canvasRef.current;
    const box = boxRef.current;
    if (!canvas || !box) return;
    const player = createPlayer(canvas, styleId, lyrics, durationSec, kind);
    player.live = live;
    player.paused = paused;
    player.onTime = (t) => onTimeRef.current?.(t);
    playerRef.current = player;

    const resize = () => {
      const r = box.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) return;
      const { w, h } = previewPixelSize(aspectRatio, r.width, r.height, kind);
      // CSS size: the style's aspect fitted inside the box (letterboxed on black)
      const cssH = Math.min(r.height, (r.width * h) / w);
      canvas.style.width = `${Math.floor((cssH * w) / h)}px`;
      canvas.style.height = `${Math.floor(cssH)}px`;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        player.dirty = true;
      }
    };
    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(box);

    let io: IntersectionObserver | null = null;
    if (kind === 'full' || typeof IntersectionObserver === 'undefined') {
      player.visible = true;
    } else {
      io = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            player.visible = e.isIntersecting;
            if (e.isIntersecting) player.dirty = true;
          }
        },
        { rootMargin: '120px 0px' }
      );
      io.observe(box);
    }
    scheduler.add(player);
    void loadLibraryMedia(styleId);
    return () => {
      ro?.disconnect();
      io?.disconnect();
      scheduler.remove(player);
      playerRef.current = null;
      // free the backing store right away (Android Chrome otherwise keeps it until GC)
      canvas.width = 1;
      canvas.height = 1;
    };
    // The player is rebuilt only when the style / example changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleId, lyrics, durationSec, kind, aspectRatio]);

  useEffect(() => {
    const p = playerRef.current;
    if (!p) return;
    p.live = live;
    p.paused = paused;
    p.dirty = true;
  }, [live, paused]);

  useEffect(() => {
    const p = playerRef.current;
    if (!p || !seekTo) return;
    p.time = Math.max(0, Math.min(p.durationSec - 0.01, seekTo.t));
    p.dirty = true;
  }, [seekTo]);

  return (
    <div ref={boxRef} className={`relative w-full h-full flex items-center justify-center overflow-hidden ${className ?? ''}`}>
      <canvas ref={canvasRef} className="block max-w-full max-h-full" aria-hidden="true" />
    </div>
  );
};
