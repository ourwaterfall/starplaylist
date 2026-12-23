/**
 * "Raindrops on glass" (Style tab, every style): the switch and every setting of the shared rain
 * post effect (raindrops.ts). Everything is saved in ONE nested field, `style.raindrops`, written
 * whole like the other nested settings, so it adds a single key to the 80-key style map.
 */
import React from 'react';
import type { LyricStyleConfig, RaindropSettings } from '../types/studio';
import { RAINDROP_DEFAULTS, RAINDROP_SLIDERS, raindropSettings, type RaindropSlider } from '../utils/raindrops';
import { PColor, PGroup, PSection, PSeg, PSlider, PToggle, ToggleSection, panelBtn, panelHint } from './styleControls';

type Key = keyof RaindropSettings;
const slider = (k: Key) => RAINDROP_SLIDERS.find((s) => s.key === k) as RaindropSlider;

export function RaindropsSection(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }) {
  const rd = raindropSettings(p.style);
  const set = <K extends Key>(key: K, value: RaindropSettings[K]) => p.onUpdateStyle({ raindrops: { ...rd, [key]: value } });
  const S = (k: Key) => {
    const d = slider(k);
    return <PSlider label={d.label} value={rd[k] as number} min={d.min} max={d.max} step={d.step} unit={d.unit} digits={d.digits} onChange={(v) => set(k, v as never)} />;
  };
  return (
    <PSection group="effects" title="Raindrops on glass" order={92} testId="raindrops-section" keywords="rain drops water glass window weather wet storm lightning wiper condensation">
      <ToggleSection
        label="Raindrops on glass"
        hint="Rain running down a window in front of the whole video."
        ariaLabel="Enable raindrops on glass"
        checked={rd.enabled}
        onChange={(v) => set('enabled', v)}
        testId="raindrops-toggle"
      >
        <div className="space-y-3">
          <PGroup label="Rain">
            <div className="grid grid-cols-2 gap-3">
              {S('amount')}
              {S('speed')}
              {S('stick')}
              {S('size')}
              {S('condensation')}
              {S('seed')}
            </div>
          </PGroup>
          <PGroup label="Drops">
            <div className="grid grid-cols-2 gap-3">
              {S('refraction')}
              {S('rim')}
              {S('specular')}
              {S('trailClarity')}
            </div>
          </PGroup>
          <PGroup label="Glass" hint="Blur is sharp through the drops and stronger on the misted glass.">
            <div className="grid grid-cols-2 gap-3">
              {S('blurMin')}
              {S('blurMax')}
              {S('fog')}
            </div>
            <PColor label="Fog tint" value={rd.tint} onChange={(v) => set('tint', v)} />
          </PGroup>
          <PGroup label="Storm">
            <div className="grid grid-cols-2 gap-3">
              {S('lightning')}
              {rd.lightning > 0 && S('lightningRate')}
            </div>
          </PGroup>
          <PToggle label="Auto wipe" checked={rd.autoWipe} onChange={(v) => set('autoWipe', v)}>
            <div className="grid grid-cols-2 gap-3">
              {S('wipeEvery')}
              {S('wipeFade')}
            </div>
          </PToggle>
          <PSeg
            label="Quality"
            value={rd.quality}
            options={[
              ['half', 'Half res (phones)'],
              ['full', 'Full res'],
            ]}
            onChange={(v) => set('quality', v)}
          />
          <p className={panelHint}>The drops are worked out from the video time and the seed, so the export matches the preview.</p>
          <div className="flex justify-end">
            <button type="button" className={panelBtn} onClick={() => p.onUpdateStyle({ raindrops: { ...RAINDROP_DEFAULTS, enabled: true } })}>
              Reset rain
            </button>
          </div>
        </div>
      </ToggleSection>
    </PSection>
  );
}
