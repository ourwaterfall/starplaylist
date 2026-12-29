/**
 * "Watermark v3" (the TikTok stamp) controls for the styles in TIKTOK_WM_STYLES: the glass circle with the TikTok
 * note and "@username" that sticks next to the lyrics on screen (src/utils/tiktokWatermark.ts).
 * Shown INSIDE each style's Watermark section (Style tab > Watermark), the same controls for every
 * style that has it; renders nothing for the other styles. Everything is saved in
 * ONE nested field, `style.tiktokWm`, written whole like the other nested settings (one key of the
 * 80-key style map). Old saves have no `tiktokWm` and open with the defaults (on).
 */
import React from 'react';
import type { LyricStyleConfig } from '../types/studio';
import {
  TIKTOK_WM_DEFAULTS,
  TIKTOK_WM_FOLLOW_OPTIONS,
  TIKTOK_WM_PLACE_OPTIONS,
  TIKTOK_WM_SHOW_OPTIONS,
  TIKTOK_WM_SLIDERS,
  hasTikTokWatermark,
  tiktokWmCanHideOld,
  tiktokWmCanWarp,
  tiktokWmHandle,
  tiktokWmSettings,
  type TikTokWmPlace,
  type TikTokWmSettings,
  type TikTokWmSlider,
} from '../utils/tiktokWatermark';
import { PColor, PGroup, PSeg, PSlider, PToggle, ToggleSection, WatermarkTextField, panelBtn, panelHint } from './styleControls';

type Key = keyof TikTokWmSettings;
const slider = (k: Key) => TIKTOK_WM_SLIDERS.find((s) => s.key === k) as TikTokWmSlider;

type FixedPlace = Exclude<TikTokWmPlace, 'smart' | 'follow'>;
const PLACE_MODE: Array<['smart' | 'follow' | 'fixed', string]> = [
  ['smart', 'Smart random'],
  ['follow', 'Like Watermark v1'],
  ['fixed', 'Fixed spot'],
];
const SHORT: Record<FixedPlace, string> = { 'below-left': 'Below L', 'below-centre': 'Below C', 'below-right': 'Below R', 'above-left': 'Above L', 'above-centre': 'Above C', 'above-right': 'Above R', beside: 'Beside' };
const FIXED: Array<[FixedPlace, string]> = TIKTOK_WM_PLACE_OPTIONS.filter(([v]) => v !== 'smart' && v !== 'follow').map(([v]) => [v as FixedPlace, SHORT[v as FixedPlace]]);

/** The TikTok watermark's controls, for the inside of a style's Watermark section. */
export function TikTokWatermarkControls(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }) {
  if (!hasTikTokWatermark(p.style.animationStyle)) return null;
  const wm = tiktokWmSettings(p.style);
  const set = <K extends Key>(key: K, value: TikTokWmSettings[K]) => p.onUpdateStyle({ tiktokWm: { ...wm, [key]: value } });
  const S = (k: Key) => {
    const d = slider(k);
    return <PSlider label={d.label} value={wm[k] as number} min={d.min} max={d.max} step={d.step} unit={d.unit} digits={d.digits} onChange={(v) => set(k, v as never)} />;
  };
  const fallback = tiktokWmHandle({ username: '' }, p.style);
  return (
    <div className="space-y-3 pb-3 mb-1 border-b border-[var(--border-subtle)]" data-testid="tiktok-wm-section" data-keywords="watermark v3 tiktok watermark handle username logo note glass circle ring glint shine sweep stamp placement random">
      <ToggleSection
        label="Watermark v3"
        hint="The TikTok stamp: the note in a glass circle and your @username, stuck right next to the lyrics on screen and moving with them every frame."
        ariaLabel="Show Watermark v3 (TikTok stamp)"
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
          {wm.show === 'lines' && (
            <div data-testid="tiktok-wm-every-lines">
              <PSlider
                label="On every Nth line"
                value={wm.everyLines}
                min={1}
                max={8}
                step={1}
                unit={wm.everyLines === 1 ? ' (every line)' : ''}
                onChange={(v) => set('everyLines', Math.round(v))}
              />
            </div>
          )}
          <PGroup
            label="Placement"
            hint={
              wm.place === 'follow'
                ? 'Takes the same spot as Watermark v1 around the text (jumps / end / centre / start / random, set in this style\'s Watermark v1 place) and moves, grows and glides with the words every frame, exactly like v1.'
                : wm.place === 'smart'
                ? `A new spot right next to the text on every lyric line: a seeded side (above, below or beside, never the same twice in a row) and a seeded slide along that edge, always inside the video and never on the words.${wm.show === 'first' ? ' Pick Every screen or Always to see it move between screens.' : ''}`
                : 'Always at this spot next to the text, moving with it. It flips to the other side when it would leave the video.'
            }
          >
            <PSeg
              label="Placement"
              value={wm.place === 'smart' || wm.place === 'follow' ? wm.place : 'fixed'}
              options={PLACE_MODE}
              onChange={(v) => set('place', v === 'smart' || v === 'follow' ? v : wm.place === 'smart' || wm.place === 'follow' ? 'below-left' : wm.place)}
            />
            {wm.place !== 'smart' && wm.place !== 'follow' && <PSeg label="Spot" value={wm.place as FixedPlace} options={FIXED} onChange={(v) => set('place', v)} />}
          </PGroup>
          <PGroup
            label="Follow"
            hint={
              wm.follow === 'smooth'
                ? 'When its spot moves (a new word, a new line), it glides there with a soft ease. The light sweep plays again every time it lands somewhere new.'
                : 'When its spot moves (a new word, a new line), it jumps straight there. The light sweep plays again every time it lands somewhere new.'
            }
          >
            <div data-testid="tiktok-wm-follow">
              <PSeg label="Follow" value={wm.follow} options={TIKTOK_WM_FOLLOW_OPTIONS} onChange={(v) => set('follow', v)} />
            </div>
            {wm.follow === 'smooth' && S('glide')}
          </PGroup>
          <PGroup label="Timing" hint={wm.show === 'first' || wm.show === 'every' || wm.show === 'lines' ? 'Times count from when the lyric line appears.' : 'Times count from the start of the video.'}>
            <div className="grid grid-cols-2 gap-3">
              {S('start')}
              {S('duration')}
              {wm.show === 'interval' && S('every')}
              {S('fadeIn')}
              {S('fadeOut')}
            </div>
          </PGroup>
          <PGroup label="Size and nudge" hint="It sticks to the lyrics; these nudge it from its spot.">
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
          <PToggle label="Light sweep" hint="A soft glint that runs left to right across the logo and the name, every time the stamp appears or moves to a new word or line." checked={wm.sweep} onChange={(on) => set('sweep', on)}>
            <div className="grid grid-cols-2 gap-3">
              {S('sweepDelay')}
              {S('sweepSpeed')}
              {S('sweepEvery')}
              {S('sweepWidth')}
              {S('sweepBright')}
            </div>
          </PToggle>
          <PGroup label="Colours">
            <PColor label="Text" value={wm.textColor} onChange={(c) => set('textColor', c)} />
            <PColor label="Logo" value={wm.logoColor} onChange={(c) => set('logoColor', c)} />
            <PToggle label="Cyan / red logo edges" checked={wm.logoGlitch} onChange={(on) => set('logoGlitch', on)} />
          </PGroup>
          {tiktokWmCanHideOld(p.style.animationStyle) && (
            <div data-testid="tiktok-wm-hide-old">
              <PToggle
                label="Hide the old text handle"
                hint="While Watermark v3 is on, this style's old text handle is left out so the stamp is the only handle. The bottom symbol has its own switch in Effects."
                checked={wm.hideOld}
                onChange={(on) => set('hideOld', on)}
              />
            </div>
          )}
          {tiktokWmCanWarp(p.style.animationStyle) && p.style.animationStyle !== 'rain-lyrics-v1' && <TikTokWarpToggle style={p.style} onUpdateStyle={p.onUpdateStyle} />}
          <p className={panelHint}>Drawn before the raindrops, so the drops bend it like the lyrics.</p>
          <div className="flex justify-end">
            <button type="button" className={panelBtn} onClick={() => p.onUpdateStyle({ tiktokWm: { ...TIKTOK_WM_DEFAULTS, username: wm.username } })}>
              Reset Watermark v3
            </button>
          </div>
        </div>
      </ToggleSection>
    </div>
  );
}

/**
 * "Warp the watermark too" for Watermark v3 on the styles with a Fractal warp (Primo v1 / v2, kenn v1,
 * ourplaylist v2): on = the stamp bends with the warp (drawn into the warped frame / text
 * layer), off = it stays straight over it. Shown in the stamp's controls and in the style's Fractal warp
 * section. rain lyrics v1 has its own switch (RainWarpOptions) that covers its v1 / v2 / v3.
 */
export function TikTokWarpToggle(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }) {
  if (!hasTikTokWatermark(p.style.animationStyle) || !tiktokWmCanWarp(p.style.animationStyle) || p.style.animationStyle === 'rain-lyrics-v1') return null;
  const wm = tiktokWmSettings(p.style);
  return (
    <div data-testid="tiktok-wm-warp">
      <PToggle
        label="Warp the watermark too"
        hint="Fractal warp bends Watermark v3 (the TikTok stamp) with the lyrics. Off keeps it straight."
        checked={wm.warp}
        onChange={(on) => p.onUpdateStyle({ tiktokWm: { ...wm, warp: on } })}
      />
    </div>
  );
}

/** @deprecated kept for old imports: the controls now live inside each style's Watermark section. */
export const TikTokWatermarkSection = TikTokWatermarkControls;
