/**
 * DEV-ONLY harness (built only with `vite build --mode harness` / `vite --mode harness`):
 * renders the Style tab's grouped picker + style library without signing in, for screenshots.
 * Production builds never include it (main.tsx checks import.meta.env.MODE at build time).
 */
import React, { useState } from 'react';
import type { LyricProject } from '../types/studio';
import { createDemoProject } from '../data/presets';
import { switchProjectStyle } from '../utils/styleSettings';
import { GroupedStylePicker } from '../components/styleLibrary/GroupedStylePicker';

export const StyleLibraryHarness: React.FC = () => {
  const [project, setProject] = useState<LyricProject>(() => createDemoProject());
  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="max-w-md mx-auto border-x border-[var(--border-subtle)] min-h-dvh bg-[var(--bg-surface)]">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] text-sm font-semibold">Style</div>
        <div className="p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-[var(--text-secondary)]">Video style</h3>
            <span className="text-[10.5px] text-[var(--text-muted)]">Each style keeps its own settings</span>
          </div>
          <GroupedStylePicker
            activeId={project.style.animationStyle}
            onSwitchStyle={(id) => setProject((p) => switchProjectStyle(p, id))}
          />
          <p data-testid="harness-active" className="text-[11px] text-[var(--text-muted)]">
            Active style id: {project.style.animationStyle} · aspect {project.aspectRatio}
          </p>
        </div>
      </div>
    </div>
  );
};
