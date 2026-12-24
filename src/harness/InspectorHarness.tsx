/**
 * DEV-ONLY harness (`vite --mode harness`, open /?harness=inspector&style=primo-v1): mounts the real
 * Style tab (LyricsInspector) for one style with a local project and no-op handlers for everything
 * that needs an account, so the effect switches and their settings can be screenshotted without
 * signing in. Never in production builds.
 */
import React, { useState } from 'react';
import type { LyricAnimationStyle, LyricProject, LyricStyleConfig } from '../types/studio';
import { createDemoProject } from '../data/presets';
import { switchProjectStyle } from '../utils/styleSettings';
import { LyricsInspector } from '../components/LyricsInspector';
import { lyricSet } from '../../scripts/style-frames/lyrics';

const noop = () => {};

export const InspectorHarness: React.FC = () => {
  const q = new URLSearchParams(location.search);
  const style = (q.get('style') || 'kinetic-flip') as LyricAnimationStyle;
  // &lyrics=<set>: a sample lyric from scripts/style-frames/lyrics.ts (panels that list the lines)
  const lyricName = q.get('lyrics');
  const [project, setProject] = useState<LyricProject>(() => {
    const p = switchProjectStyle(createDemoProject(), style);
    return lyricName ? { ...p, lyrics: lyricSet(lyricName), durationSec: 34 } : p;
  });
  const onUpdateStyle = (patch: Partial<LyricStyleConfig>) => setProject((p) => ({ ...p, style: { ...p.style, ...patch } }));
  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="max-w-md mx-auto min-h-dvh bg-[var(--bg-surface)]">
        <LyricsInspector
          {...({} as Record<string, never>)}
          activeTab="style"
          onTabChange={noop}
          project={project}
          activeLineId={null}
          getCurrentTime={() => 0}
          selectedLineId={null}
          hasLocalMedia={false}
          isRefining={false}
          onSelectLine={noop}
          onUpdateLine={noop}
          onAddLine={noop}
          onClearAllLines={noop}
          onDeleteLine={noop}
          onSplitLine={noop}
          onMergeWithNext={noop}
          onShiftAll={noop}
          onUpdateStyle={onUpdateStyle}
          onSwitchStyle={(id) => setProject((p) => switchProjectStyle(p, id))}
          onResetStyle={noop}
          backgroundPhotos={[]}
          backgroundPhotosVersion={0}
          onAddPhotos={noop}
          onRemovePhoto={noop}
          onMovePhoto={noop}
          userFonts={[]}
          onUploadFont={noop}
          onUpdateMeta={noop}
          onOpenImport={noop}
          onRefineWithAi={noop}
          onCommitHistory={noop}
          stylePresets={[]}
          activePresetId={null}
          presetBusyId={null}
          onSaveNewStylePreset={() => false}
          onUpdateStylePreset={() => false}
          onLoadStylePreset={noop}
          onDeleteStylePreset={noop}
          className="h-auto"
        />
      </div>
    </div>
  );
};
