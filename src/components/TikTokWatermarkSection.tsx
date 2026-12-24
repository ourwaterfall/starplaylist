/**
 * "TikTok stamp" settings for the styles in TIKTOK_WM_STYLES: the glass circle with the TikTok note
 * and "@username" on the first lyric line (src/utils/tiktokWatermark.ts). Not a section of its own:
 * one shared group that each style's own Watermark section (Style tab > Watermark) shows at its end,
 * so every style that has the stamp shows the same controls in the same place. Everything is saved in
 * ONE nested field, `style.tiktokWm`, written whole like the other nested settings (one key of the
 * 80-key style map). Old saves have no `tiktokWm` and open with the defaults (on).
 */
import React from 'react';
import type { LyricStyleConfig } from '../types/studio';
import {
  TIKTOK_WM_DEFAULTS,
  TIKTOK_WM_REV,
  TIKTOK_WM_SHOW_OPTIONS,
  TIKTOK_WM_SLIDERS,
  hasTikTokWatermark,
  tiktokWmHandle,
  tiktokWmSettings,
  type TikTokWmSettings,
  type TikTokWmSlider,
} from '../utils/tiktokWatermark';
import { PColor, PGroup, PSeg, PSlider, PToggle, ToggleSection, WatermarkTextField, panelBtn, panelHint } from './styleControls';

type Key = keyof TikTokWmSettings;
const slider = (k: Key) => TIKTOK_WM_SLIDERS.find((s) => s.key === k) as TikTokWmSlider;

export function TikTokStampGroup(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }) {
  if (!hasTikTokWatermark(p.style.animationStyle)) return null;
  const wm = tiktokWmSettings(p.style);
  const set = <K extends Key>(key: K, value: TikTokWmSettings[K]) => p.onUpdateStyle({ tiktokWm: { ...wm, [key]: value, rev: TIKTOK_WM_REV } });
  const S = (k: Key) => {
    const d = slider(k);
    return <PSlider label={d.label} value={wm[k] as number} min={d.min} max={d.max} step={d.step} unit={d.unit} digits={d.digits} onChange={(v) => set(k, v as never)} />;
  };
  const fallback = tiktokWmHandle({ username: '' }, p.style);
  return (
    <div className="space-y-2 pt-3 mt-1 border-t border-[var(--border-subtle)]" data-testid="tiktok-wm-section">
      <span className="block text-[10.5px] uppercase tracking-wide text-[var(--text-muted)]">TikTok stamp</span>
      <ToggleSection
        label="TikTok stamp"
        hint="The TikTok note in a glass circle and your @username, riding just under the first lyric line wherever it moves."
        ariaLabel="Show the TikTok watermark"
        checked={wm.enabled}
        onChange={(on) => set('enabled', on)}
        testId="tiktok-wm-toggle"
      >
        <div className="space-y-3">
          <WatermarkTextField
            value={wm.username}
            creator={fallback}
            ariaLabel="TikTok username"
            maxLength={40}
            onChange={(v) => set('username', v)}
          />
          <PSeg label="Shows" value={wm.show} options={TIKTOK_WM_SHOW_OPTIONS} onChange={(v) => set('show', v)} />
          <PGroup label="Timing" hint={wm.show === 'first' || wm.show === 'every' ? 'Times count from when the lyric screen appears.' : 'Times count from the start of the video.'}>
            <div className="grid grid-cols-2 gap-3">
              {S('start')}
              {S('duration')}
              {wm.show === 'interval' && S('every')}
              {S('fadeIn')}
              {S('fadeOut')}
            </div>
          </PGroup>
          <PGroup label="Size and place" hint="It follows the first lyric line exactly (bounce, zoom, shake, turns); these move it from there.">
            <div className="grid grid-cols-2 gap-3">
              {S('size')}
              {S('opacity')}
              {S('offsetX')}
              {S('offsetY')}
              {S('float')}
              {S('tracking')}
            </div>
          </PGroup>
          <PGroup label="Glass circle">
            <div className="grid grid-cols-2 gap-3">
              {S('ringOpacity')}
              {S('glass')}
            </div>
          </PGroup>
          <PGroup label="Shadow">
            <div className="grid grid-cols-2 gap-3">
              {S('shadow')}
              {S('shadowOffset')}
              {S('shadowBlur')}
            </div>
          </PGroup>
          <PToggle label="Light sweep" hint="The reference glint: a leaning band of light that runs left to right across the ring, the note and the name every time the stamp appears." checked={wm.sweep} onChange={(on) => set('sweep', on)}>
            <div className="grid grid-cols-2 gap-3">
              {S('sweepDelay')}
              {S('sweepRate')}
              {S('sweepWidth')}
              {S('sweepAngle')}
              {S('sweepBright')}
              {S('sweepEvery')}
            </div>
          </PToggle>
          <PGroup label="Colours">
            <PColor label="Text" value={wm.textColor} onChange={(c) => set('textColor', c)} />
            <PColor label="Logo" value={wm.logoColor} onChange={(c) => set('logoColor', c)} />
            <PToggle label="Cyan / red logo edges" checked={wm.logoGlitch} onChange={(on) => set('logoGlitch', on)} />
          </PGroup>
          <p className={panelHint}>Drawn before the raindrops, so the drops bend it like the lyrics.</p>
          <div className="flex justify-end">
            <button type="button" className={panelBtn} onClick={() => p.onUpdateStyle({ tiktokWm: { ...TIKTOK_WM_DEFAULTS, username: wm.username } })}>
              Reset TikTok stamp
            </button>
          </div>
        </div>
      </ToggleSection>
    </div>
  );
}
