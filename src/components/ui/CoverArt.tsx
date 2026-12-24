import React from 'react';
import { StarGlyph } from './StarGlyph';

/** Small stable hash of a string (FNV-1a), so a song always gets the same cover. */
export function hashString(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface CoverLook {
  /** 0..100 % positions of the two light pools */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** star rotation, degrees */
  rot: number;
  /** star size, % of the cover's height */
  star: number;
  /** star position, % */
  sx: number;
  sy: number;
}

/** The deterministic layout of a cover for a title (pure, tested). */
export function coverLook(seed: string): CoverLook {
  const h = hashString(seed || '?');
  const n = (shift: number, span: number, min = 0) => min + (((h >>> shift) & 0xff) / 255) * span;
  return {
    ax: n(0, 60, 5),
    ay: n(8, 50, 0),
    bx: n(16, 50, 45),
    by: n(24, 50, 50),
    rot: n(4, 72, -36),
    star: n(12, 30, 62),
    sx: n(20, 30, 55),
    sy: n(2, 30, 30),
  };
}

/** Peaks reduced to `bars` values in 0..1 (max of each bucket). */
export function coverBars(peaks: number[] | undefined, bars: number): number[] {
  if (!peaks || peaks.length === 0) return [];
  const out: number[] = [];
  const per = peaks.length / bars;
  let top = 0;
  for (let i = 0; i < bars; i++) {
    let m = 0;
    const from = Math.floor(i * per);
    const to = Math.max(from + 1, Math.floor((i + 1) * per));
    for (let j = from; j < to && j < peaks.length; j++) m = Math.max(m, Math.abs(peaks[j] || 0));
    out.push(m);
    top = Math.max(top, m);
  }
  return top > 0 ? out.map((v) => v / top) : out;
}

export interface CoverArtProps {
  title: string;
  /** the project's own colours (its style's background / active colour) */
  bg?: string;
  fg?: string;
  peaks?: number[];
  size?: 'card' | 'thumb';
  className?: string;
}

/**
 * A generated cover for a song with no artwork: the song's own colours as two light pools on black,
 * the cut-glass star turned to a per-song angle, and (on cards) its waveform as a glass strip.
 * Interface only; the same title always gives the same cover.
 */
export const CoverArt: React.FC<CoverArtProps> = ({ title, bg = '#0A1A2A', fg = '#BFE6FF', peaks, size = 'card', className = '' }) => {
  const look = React.useMemo(() => coverLook(title), [title]);
  const bars = React.useMemo(() => (size === 'card' ? coverBars(peaks, 48) : []), [peaks, size]);
  const style = {
    '--cv-bg': bg,
    '--cv-fg': fg,
    '--cv-ax': `${look.ax}%`,
    '--cv-ay': `${look.ay}%`,
    '--cv-bx': `${look.bx}%`,
    '--cv-by': `${look.by}%`,
  } as React.CSSProperties;
  return (
    <span className={`cover-art ${className}`} data-size={size} style={style} aria-hidden="true">
      <span
        className="cover-art-star"
        style={{ height: `${look.star}%`, left: `${look.sx}%`, top: `${look.sy}%`, transform: `translate(-50%, -50%) rotate(${look.rot}deg)` }}
      >
        <StarGlyph />
      </span>
      {bars.length > 0 && (
        <span className="cover-art-wave">
          {bars.map((v, i) => (
            <i key={i} style={{ height: `${Math.max(6, v * 100)}%` }} />
          ))}
        </span>
      )}
    </span>
  );
};
