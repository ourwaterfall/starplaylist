import React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { LeftInspectorTab } from '../types/studio';

export const INSPECTOR_TABS: Array<{ id: LeftInspectorTab; label: string }> = [
  { id: 'lyrics', label: 'Lyrics' },
  { id: 'style', label: 'Style' },
  { id: 'track', label: 'Track' },
  // the on-device AI agent (2026-12-24)
  { id: 'ai', label: 'AI' },
];

/** Any value that is not one of the tabs (an old saved value, a typo) opens Lyrics. */
export function normalizeInspectorTab(tab: unknown): LeftInspectorTab {
  return INSPECTOR_TABS.some((t) => t.id === tab) ? (tab as LeftInspectorTab) : 'lyrics';
}

/**
 * The inspector's Lyrics / Style / Track tabs.
 *
 * The look comes from the design system (.ui-seg, .inspector-tabs in index.css), but the layout is
 * also set inline, so the three tabs are always three separate, tappable buttons even when that CSS
 * is missing or stale (for example a preview that runs a different index.css). Without it the bar
 * used to collapse into one line of plain text, "LyricsStyleTrack", with the settings out of sight.
 */
export function InspectorTabBar({
  activeTab,
  onTabChange,
  preview,
}: {
  activeTab: LeftInspectorTab;
  onTabChange: (tab: LeftInspectorTab) => void;
  /** phones: "Show preview" floats the live video over the settings while you change them */
  preview?: { on: boolean; onToggle: () => void };
}) {
  const current = normalizeInspectorTab(activeTab);
  const index = INSPECTOR_TABS.findIndex((t) => t.id === current);
  // Tell the panel below which way to turn in (CSS: src/styles/motion3d.css): from the right when
  // moving to a later tab, from the left when going back; not at all on first show.
  const barRef = React.useRef<HTMLDivElement | null>(null);
  const prevIndex = React.useRef<number | null>(null);
  React.useLayoutEffect(() => {
    const host = barRef.current?.parentElement;
    if (host && prevIndex.current !== index) {
      host.dataset.tabDir = prevIndex.current === null ? 'none' : index > prevIndex.current ? 'next' : 'prev';
    }
    prevIndex.current = index;
  }, [index]);
  return (
    <div
      ref={barRef}
      role="tablist"
      aria-label="Inspector sections"
      className="inspector-tabs h-[60px] px-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center shrink-0"
      style={{ display: 'flex', alignItems: 'center', minHeight: 60, flexShrink: 0 }}
    >
      <div
        className="ui-seg ui-seg-ind w-full h-10"
        style={
          {
            '--seg-n': INSPECTOR_TABS.length,
            '--seg-i': index,
            display: 'flex',
            alignItems: 'stretch',
            width: '100%',
            minHeight: 40,
            gap: 2,
          } as React.CSSProperties
        }
      >
        <span className="ui-seg-puck" aria-hidden="true" />
        {INSPECTOR_TABS.map((tab, i) => {
          const isActive = current === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`inspector-tab-${tab.id}`}
              aria-selected={isActive}
              data-tab={tab.id}
              onClick={() => onTabChange(tab.id)}
              tabIndex={isActive ? 0 : -1}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                e.preventDefault();
                const next = INSPECTOR_TABS[(i + (e.key === 'ArrowRight' ? 1 : INSPECTOR_TABS.length - 1)) % INSPECTOR_TABS.length];
                onTabChange(next.id);
                (e.currentTarget.parentElement?.querySelectorAll('button')[INSPECTOR_TABS.indexOf(next)] as HTMLElement | undefined)?.focus();
              }}
              className="whitespace-nowrap !text-sm"
              style={{
                flex: '1 1 0',
                minWidth: 0,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0 0.65rem',
                fontWeight: isActive ? 650 : 500,
              }}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      {preview && (
        <button
          type="button"
          className="preview-toggle"
          aria-pressed={preview.on}
          data-testid="show-preview"
          onClick={preview.onToggle}
          title={preview.on ? 'Hide the floating preview' : 'Watch the video while you change settings'}
        >
          {preview.on ? <EyeOff className="w-4 h-4" aria-hidden="true" /> : <Eye className="w-4 h-4" aria-hidden="true" />}
          {preview.on ? 'Hide' : 'Preview'}
        </button>
      )}
    </div>
  );
}
