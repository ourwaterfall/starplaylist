/**
 * DEV-ONLY harness (`vite --mode harness`, open /?harness=inspector&style=primo-v1): mounts the real
 * Style tab (LyricsInspector) for one style with a local project and no-op handlers for everything
 * that needs an account, so the effect switches and their settings can be screenshotted without
 * signing in. Never in production builds.
 */
import React, { useEffect, useRef, useState } from 'react';
import { renderLyricFrame } from '../utils/canvasRenderer';
import { getLivePreview, previewAnchor, previewClock } from '../utils/livePreview';
import type { LyricAnimationStyle, LyricProject, LyricStyleConfig } from '../types/studio';
import { createDemoProject } from '../data/presets';
import { switchProjectStyle } from '../utils/styleSettings';
import { markUsingCurrentStyle } from '../utils/currentStyle';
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
  // &currentStyle=1: show the "current style is on" state (the real app pins it via preferences)
  const [currentStylePinned, setCurrentStylePinned] = useState(() => q.get('currentStyle') === '1');
  // tests read the saved style; &player=1 adds a small live player (it shows a running effect preview)
  (window as unknown as { getStyle: () => LyricStyleConfig }).getStyle = () => project.style;
  const onUpdateStyle = (patch: Partial<LyricStyleConfig>) => setProject((p) => ({ ...p, style: { ...p.style, ...patch } }));
  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="max-w-md mx-auto min-h-dvh bg-[var(--bg-surface)]">
        {q.get('player') === '1' && <HarnessPlayer project={project} />}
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
          currentStylePinned={currentStylePinned}
          onSetCurrentStyle={() => {
            setCurrentStylePinned(true);
            setProject((p) => markUsingCurrentStyle(p));
          }}
          onStopCurrentStyle={() => setCurrentStylePinned(false)}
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

/** A small live player: draws the project at a paused playhead; a running effect preview plays from the first line. */
function HarnessPlayer({ project }: { project: LyricProject }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pRef = useRef(project);
  pRef.current = project;
  useEffect(() => {
    let raf = 0;
    let anchor: { token: number; at: number } | null = null;
    const draw = (now: number) => {
      const cv = ref.current;
      const ctx = cv?.getContext('2d');
      const p = pRef.current;
      if (cv && ctx) {
        const lp = getLivePreview(now);
        if (lp && anchor?.token !== lp.token) anchor = { token: lp.token, at: previewAnchor(p.lyrics, 0.5) };
        const t = lp && anchor ? previewClock(anchor.at, lp, now) : 1.2;
        (window as unknown as { playerT: number }).playerT = t;
        renderLyricFrame({ ctx, width: cv.width, height: cv.height, currentTimeSec: t, durationSec: p.durationSec || 30, title: '', artist: '', lyrics: p.lyrics, style: p.style, timingOffsetMs: 0, beats: null, renderQuality: 'preview', livePreview: true });
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, []);
  const [aw, ah] = String(project.style.aspectRatio || '16:9').split(':').map(Number);
  const r = (aw || 16) / (ah || 9);
  const h = Math.min(200, Math.round(320 / r));
  const w = Math.round(h * r);
  return (
    <div className="sticky top-0 z-30 flex justify-center bg-black py-1" data-testid="harness-player">
      <canvas ref={ref} width={w * 2} height={h * 2} style={{ width: w, height: h }} />
    </div>
  );
}
