/**
 * DEV-ONLY harness (`vite --mode harness`, open /?harness=preview&style=kenn-v1&aspect=9:16):
 * mounts the app's real PreviewCanvas with a project made the way the app makes one (demo project,
 * then the style switch), so the live preview path (font loading, preview resolution, adaptive
 * budget, device pixel ratio) can be screenshotted without signing in. window.previewHarness.seek(t)
 * moves the playhead. Never in production builds.
 */
import React, { useRef, useState } from 'react';
import type { AspectRatio, LyricAnimationStyle, LyricProject } from '../types/studio';
import { createDemoProject } from '../data/presets';
import { normalizeProjectStyles, switchProjectStyle } from '../utils/styleSettings';
import { PreviewCanvas } from '../components/PreviewCanvas';
import { lyricSet } from '../../scripts/style-frames/lyrics';

declare global {
  interface Window {
    previewHarness?: { seek: (t: number) => void; patch: (p: Record<string, unknown>) => void };
  }
}

export const PreviewHarness: React.FC = () => {
  const q = new URLSearchParams(location.search);
  const style = (q.get('style') || 'kenn-v1') as LyricAnimationStyle;
  const [project, setProject] = useState<LyricProject>(() => {
    let p = switchProjectStyle(createDemoProject(), style);
    if (q.get('aspect')) p = { ...p, aspectRatio: q.get('aspect') as AspectRatio };
    p = { ...p, durationSec: 24, lyrics: lyricSet(q.get('lyrics') || undefined) };
    // the round trip a saved project takes (load -> normalize)
    return normalizeProjectStyles(JSON.parse(JSON.stringify(p))) as LyricProject;
  });
  const timeRef = useRef(Number(q.get('t') || 0));
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const exportRef = useRef<HTMLCanvasElement | null>(null);
  window.previewHarness = {
    seek: (t) => {
      timeRef.current = t;
    },
    patch: (patch) => setProject((p) => ({ ...p, style: { ...p.style, ...patch } })),
  };
  const compact = q.get('compact') === '1';
  const box = compact ? { width: '100vw' } : project.aspectRatio === '9:16' ? { width: 420, height: 760 } : { width: 1100, height: 660 };
  return (
    <div style={{ ...box, display: 'flex', background: '#111' }}>
      <PreviewCanvas project={project} currentTimeRef={timeRef} isPlaying={q.get('playing') === '1'} backdropVideoRef={videoRef} canvasExportRef={exportRef} compact={compact} />
    </div>
  );
};
