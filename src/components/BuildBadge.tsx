/**
 * The app's build (short git commit + build time), so you can tell which version a preview runs.
 * Filled in by vite.config.ts (`__BUILD_INFO__`).
 */
import React from 'react';
import { buildInfo, buildLabel } from '../utils/buildInfo';

export const BuildBadge: React.FC<{ className?: string }> = ({ className = '' }) => {
  const info = buildInfo();
  return (
    <span
      data-testid="build-badge"
      title={`Build ${info.sha}${info.dirty ? ' (with local changes)' : ''}, made ${info.time}`}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-mono tabular-nums text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)] select-all ${className}`}
    >
      {buildLabel(info)}
    </span>
  );
};
