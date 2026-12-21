/**
 * thunderclouds v2 export: decodes the uploaded background clip on screen frame by frame (one
 * mediabunny decoder per video section), the same timeline the preview plays (thunder2Style.ts).
 */
import type { LyricProject } from '../types/studio';
import { frameTimeSec, type ExportPlan } from './exportPlan';
import { createExportClipFrames, registry, type Drawable, type ExportClipFrames } from './ourplaylistMedia';
import { thunder2ClipAt } from './thunder2Renderer';
import { thunder2Settings } from './thunder2Style';

export interface Thunder2ExportBg {
  /** Decoded frame of the video clip on screen at export time t; undefined when no video clip shows. */
  frameAt(t: number): Promise<Drawable | null | undefined>;
  frames: ExportClipFrames;
}

export async function prepareThunder2Export(project: LyricProject, plan: ExportPlan): Promise<Thunder2ExportBg | null> {
  if (project.style.animationStyle !== 'thunderclouds-v2') return null;
  const s = thunder2Settings(project.style);
  if (!s.clips.length) return null;
  await registry.ready(s.clips);
  const clips = s.clips.map((c) => ({ ...c, dur: c.dur > 0 ? c.dur : registry.durationOf(c.id) }));
  const style = { ...project.style, thunder2: { ...s, clips } };
  const lyricT = (t: number) => Math.max(0, t - (project.timingOffsetMs || 0) / 1000);
  const perSeg = new Map<number, number[]>();
  for (let i = 0; i < plan.totalFrames; i++) {
    const at = thunder2ClipAt(project.lyrics, style, lyricT(frameTimeSec(i, plan.fps)));
    if (!at || clips[at.clipIndex]?.kind !== 'video') continue;
    let arr = perSeg.get(at.section);
    if (!arr) perSeg.set(at.section, (arr = []));
    arr.push(at.clipTime);
  }
  if (!perSeg.size) return null;
  const frames = await createExportClipFrames(plan.width, plan.height, plan.fps, (k) => perSeg.get(k) ?? []);
  return {
    frames,
    async frameAt(t: number) {
      const at = thunder2ClipAt(project.lyrics, style, lyricT(t));
      if (!at) return undefined;
      const clip = clips[at.clipIndex];
      if (!clip || clip.kind !== 'video') return undefined;
      return frames.frameAt(clip, at.clipTime, at.section);
    },
  };
}
