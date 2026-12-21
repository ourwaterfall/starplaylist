/**
 * DEV-ONLY harness (`vite build --mode harness`, open /?harness=library-perf): the phone editor
 * column as the app lays it out (live preview on top, the Style tab with its grouped picker and
 * style library below), without signing in, so the style picker can be profiled on a throttled
 * CPU (scripts/style-library-perf/measure.mjs). Never in production builds.
 *
 * window.perfProbe records every animation frame (main-thread frame gaps) and long tasks, so a
 * script can read open time, scroll frame rate and the preview stall when switching styles.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { LeftInspectorTab, LyricAnimationStyle, LyricProject, LyricStyleConfig } from '../types/studio';
import { createDemoProject } from '../data/presets';
import { patchActiveStyle, resetActiveStyle, switchProjectStyle } from '../utils/styleSettings';
import { PreviewCanvas } from '../components/PreviewCanvas';
import { LyricsInspector } from '../components/LyricsInspector';
import { lyricSet } from '../../scripts/style-frames/lyrics';

interface PerfProbe {
  frames: number[];
  longTasks: Array<{ start: number; dur: number }>;
  recording: boolean;
  start: () => void;
  stop: () => { frames: number[]; longTasks: Array<{ start: number; dur: number }> };
  now: () => number;
  /** Resolves on the second animation frame after now (the frame that shows the last change). */
  nextPaint: () => Promise<number>;
  switches: number;
}

declare global {
  interface Window {
    perfProbe?: PerfProbe;
  }
}

function installProbe(): PerfProbe {
  const probe: PerfProbe = {
    frames: [],
    longTasks: [],
    recording: false,
    switches: 0,
    start() {
      probe.frames = [];
      probe.longTasks = [];
      probe.recording = true;
      const loop = (t: number) => {
        if (!probe.recording) return;
        probe.frames.push(t);
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    },
    stop() {
      probe.recording = false;
      return { frames: probe.frames.slice(), longTasks: probe.longTasks.slice() };
    },
    now: () => performance.now(),
    nextPaint: () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame((t) => resolve(t)))),
  };
  try {
    new PerformanceObserver((list) => {
      if (!probe.recording) return;
      for (const e of list.getEntries()) probe.longTasks.push({ start: e.startTime, dur: e.duration });
    }).observe({ type: 'longtask', buffered: false });
  } catch {
    // long tasks are a bonus
  }
  return probe;
}

const noop = () => undefined;
const noopBool = () => true;

export const LibraryPerfHarness: React.FC = () => {
  const [project, setProject] = useState<LyricProject>(() => ({
    ...createDemoProject(),
    durationSec: 24,
    lyrics: lyricSet(undefined),
  }));
  const [tab, setTab] = useState<LeftInspectorTab>('style');
  const timeRef = useRef(1.2);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const exportRef = useRef<HTMLCanvasElement | null>(null);
  const photosRef = useRef([]);

  useEffect(() => {
    window.perfProbe = installProbe();
    // the preview plays like the app's transport does
    let raf = 0;
    let last = performance.now();
    const tick = (t: number) => {
      timeRef.current = (timeRef.current + Math.min(0.1, (t - last) / 1000)) % 22;
      last = t;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const onUpdateStyle = useCallback((patch: Partial<LyricStyleConfig>) => setProject((p) => patchActiveStyle(p, patch)), []);
  const onSwitchStyle = useCallback((id: LyricAnimationStyle) => {
    if (window.perfProbe) window.perfProbe.switches++;
    setProject((p) => switchProjectStyle(p, id));
  }, []);
  const onResetStyle = useCallback(() => setProject((p) => resetActiveStyle(p)), []);
  const getCurrentTime = useCallback(() => timeRef.current, []);

  const props = {
    activeTab: tab,
    onTabChange: setTab,
    project,
    activeLineId: null,
    getCurrentTime,
    selectedLineId: null,
    hasLocalMedia: false,
    isRefining: false,
    onSelectLine: noop,
    onUpdateLine: noop,
    onAddLine: noop,
    onClearAllLines: noop,
    onDeleteLine: noop,
    onSplitLine: noop,
    onMergeWithNext: noop,
    onShiftAll: noop,
    onUpdateStyle,
    onSwitchStyle,
    onResetStyle,
    backgroundPhotos: [],
    backgroundPhotosVersion: 0,
    onAddPhotos: noop,
    onRemovePhoto: noop,
    onMovePhoto: noop,
    userFonts: [],
    onUploadFont: noop,
    onUpdateMeta: noop,
    onOpenImport: noop,
    onRefineWithAi: noop,
    onCommitHistory: noop,
    stylePresets: [],
    activePresetId: null,
    presetBusyId: null,
    onSaveNewStylePreset: noopBool,
    onUpdateStylePreset: noopBool,
    onLoadStylePreset: noop,
    onDeleteStylePreset: noop,
  } as unknown as React.ComponentProps<typeof LyricsInspector>;

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="w-full bg-black" data-testid="perf-preview">
        <PreviewCanvas
          project={project}
          currentTimeRef={timeRef}
          isPlaying
          backdropVideoRef={videoRef}
          backdropPhotosRef={photosRef}
          canvasExportRef={exportRef}
          compact
        />
      </div>
      <LyricsInspector {...props} />
      <p data-testid="harness-active" className="text-[11px] text-[var(--text-muted)] p-2">
        {project.style.animationStyle}
      </p>
    </div>
  );
};
