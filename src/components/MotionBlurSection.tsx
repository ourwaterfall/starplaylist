/**
 * "Motion blur" (Style tab > Effects, every style). Saved in ONE nested field, `style.motionBlur`
 * (src/utils/motionBlur.ts). Three versions:
 *  - v1 Frame blend (after f0e/blur): the export renders sub-frames between output frames and averages
 *    them; the live preview shows a light approximation while playing;
 *  - v2 JFA: per-pixel velocity + Jump Flood velocity dilation + the gather of sphynx-owner's
 *    JFA_driven_motion_blur_demo (MIT), on the GPU (src/utils/motionBlurGl.ts);
 *  - v3 CapCut: the same velocity, a directional blur along it (Blur, Blend, Direction, Times, range).
 * v2 and v3 add no frames and look the same in the preview and the export.
 */
import React from 'react';
import type { LyricStyleConfig } from '../types/studio';
import {
  MOTION_BLUR_QUALITY,
  MOTION_BLUR_SPEC,
  MOTION_BLUR_V2_TILES,
  MOTION_BLUR_V3_DIRECTIONS,
  MOTION_BLUR_V3_TIMES,
  MOTION_BLUR_VEL_DETAIL,
  MOTION_BLUR_VERSIONS,
  MOTION_BLUR_WEIGHTINGS,
  jfaMaxDilationRadius,
  motionBlurSettings,
  type MotionBlurSettings,
} from '../utils/motionBlur';
import { isMotionBlurGpuAvailable } from '../utils/motionBlurGl';
import { PGroup, PSection, PSeg, PSlider, PToggle, ToggleSection, panelHint } from './styleControls';

const SP = MOTION_BLUR_SPEC;
const fmt = (sec: number) => `${Math.floor(sec / 60)}:${(sec % 60).toFixed(1).padStart(4, '0')}`;

export function MotionBlurSection(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void; durationSec?: number }) {
  const mb = motionBlurSettings(p.style);
  const set = (patch: Partial<MotionBlurSettings>) => p.onUpdateStyle({ motionBlur: { ...mb, ...patch } });
  const gpu = mb.enabled && mb.version !== 'v1' ? isMotionBlurGpuAvailable() : true;
  const dur = Math.max(1, Math.ceil(p.durationSec || 0) || 600);
  return (
    <PSection group="effects" title="Motion blur" order={93} testId="motion-blur-section" keywords="motion blur frame blending smear shutter smooth blur.sh f0e jfa jump flood velocity capcut directional streak">
      <ToggleSection
        label="Motion blur"
        hint="Moving words, camera and particles smear along their path, like a real camera shutter."
        ariaLabel="Enable motion blur"
        checked={mb.enabled}
        onChange={(on) => set({ enabled: on })}
        testId="motion-blur-toggle"
      >
        <div className="space-y-3">
          <PSeg label="Version" value={mb.version} options={MOTION_BLUR_VERSIONS} onChange={(v) => set({ version: v })} />
          {!gpu && (
            <p className={panelHint} data-testid="motion-blur-nogpu">
              This browser has no WebGL2 (with float render targets), so {mb.version} is switched off here and frames stay sharp. v1 works everywhere.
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
              <PSlider label="Samples" value={mb.v2Samples} min={SP.v2Samples.min} max={SP.v2Samples.max} step={1} onChange={(v) => set({ v2Samples: v })} />
              <PGroup label="Jump flood dilation">
                <PSlider label="JFA passes" value={mb.v2Passes} min={SP.v2Passes.min} max={SP.v2Passes.max} step={1} onChange={(v) => set({ v2Passes: v })} />
                <PSeg<string> label="Tile size (step multiplier)" value={String(mb.v2TileSize)} options={MOTION_BLUR_V2_TILES.map((n) => [String(n), `${n} px`] as [string, string])} onChange={(v) => set({ v2TileSize: Number(v) })} />
                <PSlider label="Step exponent modifier" value={mb.v2StepExp} min={SP.v2StepExp.min} max={SP.v2StepExp.max} step={SP.v2StepExp.step} digits={1} onChange={(v) => set({ v2StepExp: v })} />
                <PSlider label="Side bleed (perpendicular error)" value={mb.v2Perpen} min={SP.v2Perpen.min} max={SP.v2Perpen.max} step={SP.v2Perpen.step} digits={2} onChange={(v) => set({ v2Perpen: v })} />
                <p className={panelHint} data-testid="motion-blur-v2-radius">
                  Max blur radius: {Math.round(jfaMaxDilationRadius(mb.v2Passes, mb.v2StepExp, mb.v2TileSize))} px ((2 + step modifier)^(passes - 1) x tile size).
                </p>
              </PGroup>
              <PToggle label="Noise jitter (smooth banding)" checked={mb.v2Jitter} onChange={(v) => set({ v2Jitter: v })} />
            </>
          )}
          {mb.version === 'v3' && (
            <>
              <PSlider label="Blur" value={mb.v3Blur} min={SP.v3Blur.min} max={SP.v3Blur.max} step={1} onChange={(v) => set({ v3Blur: v })} />
              <PSlider label="Blend" value={mb.v3Blend} min={SP.v3Blend.min} max={SP.v3Blend.max} step={1} onChange={(v) => set({ v3Blend: v })} />
              <PSeg label="Direction" value={mb.v3Direction} options={MOTION_BLUR_V3_DIRECTIONS} onChange={(v) => set({ v3Direction: v })} />
              <PSeg<string> label="Times" value={String(mb.v3Times)} options={MOTION_BLUR_V3_TIMES.map(([n, l]) => [String(n), l] as [string, string])} onChange={(v) => set({ v3Times: Number(v) })} />
              <ToggleSection label="Only part of the song" hint="Like a motion blur clip on CapCut's timeline: blur only between these times." checked={mb.v3Range} onChange={(v) => set({ v3Range: v })} small testId="motion-blur-v3-range">
                <div className="space-y-3">
                  <PSlider label={`Start ${fmt(mb.v3Start)}`} value={Math.min(mb.v3Start, dur)} min={0} max={dur} step={0.1} digits={1} unit=" s" onChange={(v) => set({ v3Start: v, v3End: Math.max(v, mb.v3End) })} />
                  <PSlider label={`End ${fmt(mb.v3End)}`} value={Math.min(mb.v3End, dur)} min={0} max={dur} step={0.1} digits={1} unit=" s" onChange={(v) => set({ v3End: Math.max(v, mb.v3Start) })} />
                </div>
              </ToggleSection>
            </>
          )}
          {mb.version !== 'v1' && (
            <>
              <PGroup label="Velocity">
                <PSeg<string> label="Velocity detail" value={String(mb.velDetail)} options={MOTION_BLUR_VEL_DETAIL.map(([n, l]) => [String(n), l] as [string, string])} onChange={(v) => set({ velDetail: Number(v) })} />
                <PSlider label="Shutter fps (velocity over 1 / fps s)" value={mb.shutterFps} min={SP.shutterFps.min} max={SP.shutterFps.max} step={1} unit=" fps" onChange={(v) => set({ shutterFps: v })} />
                <PSlider label="Velocity multiplier" value={mb.velScale} min={SP.velScale.min} max={SP.velScale.max} step={SP.velScale.step} digits={2} onChange={(v) => set({ velScale: v })} />
                <PSlider label="Lower speed threshold" value={mb.velLower} min={SP.velLower.min} max={SP.velLower.max} step={SP.velLower.step} digits={1} unit=" px" onChange={(v) => set({ velLower: v })} />
                <PSlider label="Upper speed threshold" value={mb.velUpper} min={SP.velUpper.min} max={SP.velUpper.max} step={SP.velUpper.step} unit=" px" onChange={(v) => set({ velUpper: v })} />
              </PGroup>
              <PToggle label="Show in the live preview" checked={mb.preview} onChange={(v) => set({ preview: v })} />
              <p className={panelHint} data-testid="motion-blur-hint">
                {mb.version === 'v2'
                  ? 'Per-pixel motion blur: the app measures how every pixel moved since the frame 1 / shutter fps earlier, spreads that motion past the edges of moving words with the Jump Flood Algorithm and blurs along it (after sphynx-owner\u2019s JFA driven motion blur, MIT). '
                  : 'CapCut-style: the app measures how every pixel moved, then streaks colours along that motion and mixes the sharp frame back by Blend. Times stacks the blur for a smoother, stronger streak. '}
                Adds no frames, and the preview looks like the export. Speeds are in px of a 1080 px frame per shutter; the upper threshold at or below the lower one cuts hard at the lower one.
              </p>
            </>
          )}
        </div>
      </ToggleSection>
    </PSection>
  );
}
