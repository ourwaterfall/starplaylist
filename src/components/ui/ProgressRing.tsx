import React from 'react';

export interface ProgressRingProps {
  /** 0..100; omit for a spinning (unknown length) ring */
  value?: number;
  /** finished: the ring closes and turns green */
  done?: boolean;
  failed?: boolean;
  className?: string;
}

/** A thin ice ring that fills with progress (decorative: the caller keeps its own progress text). */
export const ProgressRing: React.FC<ProgressRingProps> = ({ value, done = false, failed = false, className = '' }) => {
  const r = 46;
  const c = 2 * Math.PI * r;
  const pct = done ? 100 : Math.max(0, Math.min(100, value ?? 28));
  const state = done ? 'done' : failed ? 'failed' : value === undefined ? 'spin' : 'run';
  return (
    <svg viewBox="0 0 100 100" className={`progress-ring ${className}`} data-state={state} aria-hidden="true">
      <circle cx="50" cy="50" r={r} className="progress-ring-track" />
      <circle
        cx="50"
        cy="50"
        r={r}
        className="progress-ring-fill"
        strokeDasharray={c.toFixed(2)}
        strokeDashoffset={(c * (1 - pct / 100)).toFixed(2)}
      />
    </svg>
  );
};
