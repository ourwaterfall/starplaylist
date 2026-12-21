/**
 * thunderclouds v1 export: decodes the user's uploaded background video frame by frame (one
 * mediabunny decoder per loop of the clip), on the same clock the preview plays it (media time
 * with the project's timing offset, looped over the clip).
 */
import type { LyricProject } from '../types/studio';
import { frameTimeSec, type ExportPlan } from './exportPlan';
import { createExportClipFrames, registry, type Drawable, type ExportClipFrames } from './ourplaylistMedia';
import { loopClipTime } from './ourplaylistStyle';
import { thunder1Settings } from './thunder1Style';

export interface Thunder1ExportBg {
  frameAt(t: number): Promise<Drawable | null | undefined>;
  frames: ExportClipFrames;
}

export async function prepareThunder1Export(project: LyricProject, plan: ExportPlan): Promise<Thunder1ExportBg | null> {
  if (project.style.animationStyle !== 'thunderclouds-v1') return null;
  const s = thunder1Settings(project.style);
  const clip0 = s.bgMode === 'video' ? s.clips[0] : undefined;
  if (!clip0 || clip0.kind !== 'video') return null;
  await registry.ready([clip0]);
  const dur = clip0.dur > 0 ? clip0.dur : registry.durationOf(clip0.id);
  if (!(dur > 0)) return null;
  const clip = { ...clip0, dur };
  const lyricT = (t: number) => Math.max(0, t - (project.timingOffsetMs || 0) / 1000);
  const at = (t: number) => {
    const lt = lyricT(t);
    return { seg: Math.floor(lt / dur), ct: loopClipTime(lt, dur) };
  };
  const perSeg = new Map<number, number[]>();
  for (let i = 0; i < plan.totalFrames; i++) {
    const a = at(frameTimeSec(i, plan.fps));
    let arr = perSeg.get(a.seg);
    if (!arr) perSeg.set(a.seg, (arr = []));
    arr.push(a.ct);
  }
  const frames = await createExportClipFrames(plan.width, plan.height, plan.fps, (k) => perSeg.get(k) ?? []);
  return {
    frames,
    async frameAt(t: number) {
      const a = at(t);
      return frames.frameAt(clip, a.ct, a.seg);
    },
  };
}
