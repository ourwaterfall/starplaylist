/**
 * "Motion blur" (Style tab > Effects, every style): frame blending after f0e/blur. Saved in ONE nested
 * field, `style.motionBlur` (src/utils/motionBlur.ts). The export renders sub-frames between output
 * frames and averages them; the live preview shows a light approximation while playing.
 */
import React from 'react';
import type { LyricStyleConfig } from '../types/studio';
import { MOTION_BLUR_QUALITY, MOTION_BLUR_SPEC, MOTION_BLUR_WEIGHTINGS, motionBlurSettings, type MotionBlurSettings } from '../utils/motionBlur';
import { PSection, PSeg, PSlider, PToggle, ToggleSection, panelHint } from './styleControls';

export function MotionBlurSection(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }) {
  const mb = motionBlurSettings(p.style);
  const set = (patch: Partial<MotionBlurSettings>) => p.onUpdateStyle({ motionBlur: { ...mb, ...patch } });
  return (
    <PSection group="effects" title="Motion blur" order={93} testId="motion-blur-section" keywords="motion blur frame blending smear shutter smooth blur.sh f0e">
      <ToggleSection
        label="Motion blur"
        hint="Moving words, camera and particles smear along their path, like a real camera shutter (frame blending, as in blur by f0e)."
        ariaLabel="Enable motion blur"
        checked={mb.enabled}
        onChange={(on) => set({ enabled: on })}
        testId="motion-blur-toggle"
      >
        <div className="space-y-3">
          <PSlider label="Amount (shutter)" value={mb.amount} min={MOTION_BLUR_SPEC.amount.min} max={MOTION_BLUR_SPEC.amount.max} step={MOTION_BLUR_SPEC.amount.step} digits={2} unit=" frame" onChange={(v) => set({ amount: v })} />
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
        </div>
      </ToggleSection>
    </PSection>
  );
}
