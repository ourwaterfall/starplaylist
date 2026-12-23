import React from 'react';

export interface StarFacet {
  /** SVG polygon points in a 0..100 box */
  points: string;
  /** the side of an arm facing the light (upper left) */
  lit: boolean;
  /** 0..1, how squarely the facet faces the light */
  light: number;
}

/**
 * Facets of a bevelled star seen from the front: every arm is two triangles (centre, notch, tip)
 * shaded as its lit and its shadow side, which reads as a cut glass star with no 3D work at all.
 */
export function starFacets(points = 5, outer = 48, inner = 21, cx = 50, cy = 52): StarFacet[] {
  const ring: Array<[number, number]> = [];
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    const r = i % 2 === 0 ? outer : inner;
    ring.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  const f = (p: [number, number]) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  const lx = -0.6;
  const ly = -0.8;
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const mx = (a[0] + b[0]) / 2 - cx;
    const my = (a[1] + b[1]) / 2 - cy;
    const len = Math.hypot(mx, my) || 1;
    const light = Math.max(0, Math.min(1, ((mx / len) * lx + (my / len) * ly) * 0.5 + 0.5));
    return { points: `${cx},${cy} ${f(a)} ${f(b)}`, lit: i % 2 === 1, light };
  });
}

let uid = 0;

export interface StarGlyphProps {
  className?: string;
  /** 'ice' = glass on dark; 'ink' = a dark star for light-blue tiles (the brand mark) */
  tone?: 'ice' | 'ink';
  title?: string;
}

/** The brand star as a cut-glass SVG (brand mark, empty states, and the fallback for the 3D star). */
export const StarGlyph: React.FC<StarGlyphProps> = ({ className = '', tone = 'ice', title }) => {
  const id = React.useMemo(() => `sg${++uid}`, []);
  const facets = React.useMemo(() => starFacets(), []);
  const ink = tone === 'ink';
  return (
    <svg viewBox="0 0 100 100" className={className} role={title ? 'img' : undefined} aria-hidden={title ? undefined : true} aria-label={title}>
      <defs>
        <linearGradient id={`${id}l`} x1="0.15" y1="0" x2="0.85" y2="1">
          <stop offset="0" stopColor={ink ? '#02111C' : '#FFFFFF'} stopOpacity={ink ? 0.95 : 1} />
          <stop offset="0.55" stopColor={ink ? '#08304F' : 'var(--accent-hover, #BFE6FF)'} />
          <stop offset="1" stopColor={ink ? '#0B3B60' : 'var(--accent, #7CC8FF)'} />
        </linearGradient>
        <linearGradient id={`${id}s`} x1="0.9" y1="0.1" x2="0.1" y2="0.95">
          <stop offset="0" stopColor={ink ? '#0E4A75' : 'var(--accent, #7CC8FF)'} />
          <stop offset="1" stopColor={ink ? '#02111C' : 'var(--accent-deep, #1E7FD0)'} />
        </linearGradient>
      </defs>
      {facets.map((fc, i) => (
        <polygon key={i} points={fc.points} fill={`url(#${id}${fc.lit ? 'l' : 's'})`} />
      ))}
      {/* light catching each facet: brighter on the arms that face the upper left */}
      {!ink &&
        facets.map((fc, i) => (
          <polygon key={`h${i}`} points={fc.points} fill="#FFFFFF" opacity={(fc.lit ? 0.32 : 0.1) * fc.light} />
        ))}
    </svg>
  );
};
