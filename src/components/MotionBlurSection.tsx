/**
 * "Motion blur" (Style tab > Effects, every style). Saved in ONE nested field, `style.motionBlur`
 * (src/utils/motionBlur.ts). Two versions:
 *  - v1 Frame blend (after f0e/blur): the export renders sub-frames between output frames and averages
 *    them; the live preview shows a light approximation while playing;
 *  - v2 Optical flow: optical-flow frame blending / multi-frame ghosting (CapCut-style). The scene is
 *    rendered at real sub-frames along the motion path (Times / Speed, Direction, Intensity), the GPU
 *    (src/utils/motionBlurGl.ts) measures the optical flow between them, synthesises ghost sub-frames
 *    along the flow, stacks everything with shutter weights and gates the blur to moving pixels;
 *    Blend mixes the sharp frame back. The same in the live preview and the export.
 */
import React from 'react';
import type { LyricStyleConfig } from '../types/studio';
import {
  MOTION_BLUR_QUALITY,
  MOTION_BLUR_SPEC,
  MOTION_BLUR_V2_DIRECTIONS,
  MOTION_BLUR_V2_FPS,
  MOTION_BLUR_V2_QUALITIES,
  MOTION_BLUR_V2_TIMES,
  MOTION_BLUR_VERSIONS,
  MOTION_BLUR_WEIGHTINGS,
  motionBlurSettings,
  v2QualitySpec,
  type MotionBlurSettings,
} from '../utils/motionBlur';
import { isMotionBlurGpuAvailable } from '../utils/motionBlurGl';
import { PSection, PSeg, PSlider, PToggle, ToggleSection, panelHint } from './styleControls';

const SP = MOTION_BLUR_SPEC;

export function MotionBlurSection(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void; durationSec?: number }) {
  const mb = motionBlurSettings(p.style);
  const set = (patch: Partial<MotionBlurSettings>) => p.onUpdateStyle({ motionBlur: { ...mb, ...patch } });
  const gpu = mb.enabled && mb.version === 'v2' ? isMotionBlurGpuAvailable() : true;
  const q = v2QualitySpec(mb.v2Quality);
  const shutterSec = (mb.v2Times * mb.v2Intensity) / MOTION_BLUR_V2_FPS;
  return (
    <PSection group="effects" title="Motion blur" order={93} testId="motion-blur-section" keywords="motion blur frame blending smear shutter smooth blur.sh f0e optical flow flow ghosting ghost multi frame times speed direction forward backward both capcut">
      <ToggleSection
        label="Motion blur"
        hint="Moving words, camera and particles blur along their real motion path, like a camera shutter."
        ariaLabel="Enable motion blur"
        checked={mb.enabled}
        onChange={(on) => set({ enabled: on })}
        testId="motion-blur-toggle"
      >
        <div className="space-y-3">
          <PSeg label="Version" value={mb.version} options={MOTION_BLUR_VERSIONS} onChange={(v) => set({ version: v })} />
          {!gpu && (
            <p className={panelHint} data-testid="motion-blur-nogpu">
              This browser has no WebGL2 with float render targets, so v2 blends the real sub-frames on the CPU: still real multi-frame motion blur, without the flow-warped ghosts and the motion gate. v1 works everywhere.
            </p>
          )}
          {mb.version === 'v1' && (
            <>
              <PSlider label="Amount (shutter)" value={mb.amount} min={SP.amount.min} max={SP.amount.max} step={SP.amount.step} digits={2} unit=" frame" onChange={(v) => set({ amount: v })} />
              <PSeg<string>
                label="Quality (sub-frames)"
                value={String(mb.samples)}
                options={MOTION_BLUR_QUALITY.map(([n, l]) => [String(n), l] as [string, string])}
                onChange={(v) => set({ samples: Number(v) })}
              />
              <PSeg label="Blend weighting" value={mb.weighting} options={MOTION_BLUR_WEIGHTINGS} onChange={(v) => set({ weighting: v })} />
              <PToggle label="Preview while playing (approximation)" checked={mb.preview} onChange={(v) => set({ preview: v })} />
              <p className={panelHint} data-testid="motion-blur-hint">
                Export: every frame is {mb.samples} frames rendered across {Math.round(mb.amount * 100)} % of the gap to the previous frame and blended, so the export takes about {mb.samples}x as long to draw. Preview: a light trail while playing (paused frames stay sharp); the export is the real thing. Gaussian keeps the newest moment sharpest with a fading trail; Equal smears evenly.
              </p>
            </>
          )}
          {mb.version === 'v2' && (
            <>
              <PSlider label="Intensity (shutter)" value={mb.v2Intensity} min={SP.v2Intensity.min} max={SP.v2Intensity.max} step={SP.v2Intensity.step} digits={2} onChange={(v) => set({ v2Intensity: v })} />
              <PSlider label="Blend (sharp mixed back)" value={mb.v2Blend} min={SP.v2Blend.min} max={SP.v2Blend.max} step={SP.v2Blend.step} unit=" %" onChange={(v) => set({ v2Blend: v })} />
              <PSeg<string>
                label="Times / Speed"
                value={String(mb.v2Times)}
                options={MOTION_BLUR_V2_TIMES.map(([n, l]) => [String(n), l] as [string, string])}
                onChange={(v) => set({ v2Times: Number(v) })}
              />
              <PSeg label="Direction" value={mb.v2Direction} options={MOTION_BLUR_V2_DIRECTIONS} onChange={(v) => set({ v2Direction: v })} />
              <PSeg label="Quality" value={mb.v2Quality} options={MOTION_BLUR_V2_QUALITIES} onChange={(v) => set({ v2Quality: v })} />
              <PToggle label="Show in the live preview" checked={mb.preview} onChange={(v) => set({ preview: v })} />
              <p className={panelHint} data-testid="motion-blur-hint">
                Optical-flow frame blending: {mb.v2Times} extra sub-frame{mb.v2Times === 1 ? '' : 's'} ({mb.v2Times + 1} real frames, {Math.round(shutterSec * 100) / 100} s of motion), up to {q.kMax} ghost sub-frames synthesised along the optical flow between each pair — as many as the motion needs, so the trail stays continuous. {q.level === 0 ? 'Full-resolution' : q.level === 1 ? 'Half-resolution' : 'Quarter-resolution'} flow; only moving pixels blur (the static background stays sharp) and Blend mixes the sharp frame back. Same result in the live preview and the export; costs {mb.v2Times + 1}x the frame draw time.
              </p>
            </>
          )}
        </div>
      </ToggleSection>
    </PSection>
  );
}
