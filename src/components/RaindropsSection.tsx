/**
 * "Raindrops" (Style tab, every style): the switch, the version (Raindrops v1 / v2 / v3) and each
 * version's settings. Everything is saved in ONE nested field, `style.raindrops`, written whole
 * like the other nested settings, so it adds a single key to the 80-key style map. Saves from
 * before versions existed have no `version` and open as Raindrops v1, looking exactly as before.
 */
import React from 'react';
import type { LyricStyleConfig, RaindropSettings, RaindropVersion } from '../types/studio';
import {
  RAINDROP_DEFAULTS,
  RAINDROP_SLIDERS,
  RAINDROP_V2_SLIDERS,
  RAINDROP_V3_SLIDERS,
  RAINDROP_VERSION_HINTS,
  RAINDROP_WATER_SLIDERS,
  raindropSettings,
  raindropVersionLabel,
  type RaindropSlider,
} from '../utils/raindrops';
import { PColor, PGroup, PSection, PSeg, PSlider, PToggle, ToggleSection, panelBtn, panelHint } from './styleControls';

type Key = keyof RaindropSettings;
const ALL = [...RAINDROP_SLIDERS, ...RAINDROP_WATER_SLIDERS, ...RAINDROP_V2_SLIDERS, ...RAINDROP_V3_SLIDERS];
const slider = (k: Key) => ALL.find((s) => s.key === k) as RaindropSlider;

export function RaindropsSection(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }) {
  const rd = raindropSettings(p.style);
  const set = <K extends Key>(key: K, value: RaindropSettings[K]) => p.onUpdateStyle({ raindrops: { ...rd, [key]: value } });
  const S = (k: Key) => {
    const d = slider(k);
    return <PSlider label={d.label} value={rd[k] as number} min={d.min} max={d.max} step={d.step} unit={d.unit} digits={d.digits} onChange={(v) => set(k, v as never)} />;
  };
  // a new version starts with its own lyric default (v1 rains over the text as it always did)
  const setVersion = (v: RaindropVersion) => p.onUpdateStyle({ raindrops: { ...rd, version: v, lyricsSharp: 'auto' } });
  const v = rd.version;
  const misted = rd.glass === 'misted';
  return (
    <PSection group="effects" title="Raindrops" order={92} testId="raindrops-section" keywords="rain raindrops v1 v2 v3 drops water glass window weather wet storm lightning wiper condensation mist drizzle">
      <ToggleSection
        label={raindropVersionLabel(v)}
        hint="Rain running down a window in front of the video."
        ariaLabel="Enable raindrops"
        checked={rd.enabled}
        onChange={(on) => set('enabled', on)}
        testId="raindrops-toggle"
      >
        <div className="space-y-3">
          <PSeg
            label="Version"
            value={v}
            options={[
              ['v1', 'v1'],
              ['v2', 'v2'],
              ['v3', 'v3'],
            ]}
            onChange={setVersion}
          />
          <p className={panelHint} data-testid="raindrops-version-hint">
            {raindropVersionLabel(v)}: {RAINDROP_VERSION_HINTS[v]}
          </p>
          <PSeg
            label="Glass"
            value={rd.glass}
            options={[
              ['clear', 'Clear'],
              ['misted', 'Misted'],
            ]}
            onChange={(g) => set('glass', g)}
          />
          <p className={panelHint}>
            {misted
              ? 'Misted: the original fogged, blurred window; the drops are clear holes in it.'
              : 'Clear: real water drops. Each drop bends what is behind it (lyrics, watermark, video); over a plain colour there is nothing to bend, so it almost disappears.'}
          </p>
          <PGroup label="Water">
            <div className="grid grid-cols-2 gap-3">
              {S('magnify')}
              {S('rimDark')}
              {S('highlight')}
              {S('dropShadow')}
              {S('flatVisible')}
            </div>
          </PGroup>

          {v === 'v1' && (
            <>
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
              <PGroup label="Glass" hint="Misted glass only: blur is sharp through the drops and stronger on the misted glass.">
                <div className="grid grid-cols-2 gap-3">
                  {S('blurMin')}
                  {S('blurMax')}
                  {S('fog')}
                </div>
                <PColor label="Fog tint" value={rd.tint} onChange={(c) => set('tint', c)} />
              </PGroup>
              <PGroup label="Storm">
                <div className="grid grid-cols-2 gap-3">
                  {S('lightning')}
                  {rd.lightning > 0 && S('lightningRate')}
                </div>
              </PGroup>
              <PToggle label="Auto wipe" checked={rd.autoWipe} onChange={(on) => set('autoWipe', on)}>
                <div className="grid grid-cols-2 gap-3">
                  {S('wipeEvery')}
                  {S('wipeFade')}
                </div>
              </PToggle>
            </>
          )}

          {v === 'v2' && (
            <PGroup label="Raindrops v2">
              <div className="grid grid-cols-2 gap-3">
                {S('v2Amount')}
                {S('v2Size')}
                {S('v2Speed')}
                {S('v2Blur')}
                {S('v2Refraction')}
                {S('v2Drizzle')}
                {S('v2Mood')}
                {S('seed')}
              </div>
            </PGroup>
          )}

          {v === 'v3' && (
            <PGroup label="Raindrops v3" hint="raindrop-fx by SardineFish (MIT).">
              <div className="grid grid-cols-2 gap-3">
                {S('v3Amount')}
                {S('v3Size')}
                {S('v3Speed')}
                {S('v3Blur')}
                {S('v3Refraction')}
                {S('v3Mist')}
                {S('v3Droplets')}
                {S('seed')}
              </div>
            </PGroup>
          )}

          <PToggle
            label="Keep lyrics out of the drops"
            hint="Off (default): the drops bend the lyrics like everything else. On: the lyrics are never bent, blurred or covered."
            checked={rd.lyricsSharp === 'on'}
            onChange={(on) => set('lyricsSharp', on ? 'on' : 'auto')}
          />
          <PSeg
            label="Quality"
            value={rd.quality}
            options={[
              ['half', 'Half res (phones)'],
              ['full', 'Full res'],
            ]}
            onChange={(q) => set('quality', q)}
          />
          <p className={panelHint}>The rain is worked out from the video time and the seed, so the export matches the preview.</p>
          <div className="flex justify-end">
            <button
              type="button"
              className={panelBtn}
              onClick={() => p.onUpdateStyle({ raindrops: { ...RAINDROP_DEFAULTS, enabled: true, version: v } })}
            >
              Reset rain
            </button>
          </div>
        </div>
      </ToggleSection>
    </PSection>
  );
}
