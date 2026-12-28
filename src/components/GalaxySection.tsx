/**
 * "Galaxy particles" (Style tab > Effects, every style): the React Bits "Galaxy" starfield (galaxy.ts).
 * One effect-picker row like every style's effect list: a live thumbnail of this style with the
 * galaxy on (tap = play it in the player for a few seconds, nothing saved), the on / off switch, and a
 * gear that opens the essentials with a closed Advanced group under them. Everything is saved in ONE
 * nested field, `style.galaxy`, written whole, so each style keeps its own galaxy and the style map
 * gains a single key. Off by default.
 */
import React, { useMemo, useSyncExternalStore } from 'react';
import type { AspectRatio, GalaxySettings, LyricStyleConfig } from '../types/studio';
import { GALAXY_DEFAULTS, galaxySettings, galaxySlider } from '../utils/galaxy';
import { EffectPicker, type PickerRow } from './EffectPicker';
import { FxAdvanced } from './StyleFxSection';
import { PColor, PSection, PSeg, PSlider, PToggle, panelHint, panelBtn } from './styleControls';
import { thumbSize } from '../utils/effectPicker';
import { fxThumbRenderer } from '../utils/styleFx/thumb';
import { getLivePreview, subscribeLivePreview } from '../utils/livePreview';
import { STYLE_FX_SCOPE, toggleStyleFxPreview } from '../utils/styleFx/preview';

type Key = keyof GalaxySettings;
const PREVIEW_KEY = 'shared:galaxy';
const capCls = 'block text-[11px] text-[var(--text-muted)]';

function usePreviewKey(): string {
  return useSyncExternalStore(
    subscribeLivePreview,
    () => {
      const p = getLivePreview();
      return p && p.scope === STYLE_FX_SCOPE ? p.key : '';
    },
    () => ''
  );
}

/** The style patch a preview / thumbnail draws with: this style's galaxy, switched on. */
export function galaxyPreviewPatch(style: LyricStyleConfig): Partial<LyricStyleConfig> {
  return { galaxy: { ...galaxySettings(style), enabled: true } };
}

export function GalaxySection(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void; aspectRatio?: AspectRatio }) {
  const { style } = p;
  const g = galaxySettings(style);
  const set = <K extends Key>(key: K, value: GalaxySettings[K]) => p.onUpdateStyle({ galaxy: { ...g, [key]: value } });
  const S = (k: Key) => {
    const d = galaxySlider(k);
    return <PSlider key={k} label={d.label} value={g[k] as number} min={d.min} max={d.max} step={d.step} unit={d.unit} digits={d.digits} onChange={(v) => set(k, v as never)} />;
  };
  const Seg = <K extends Key>(label: string, k: K, options: Array<[string, string]>) => (
    <div className="space-y-1 min-w-0">
      <span className={capCls}>{label}</span>
      <PSeg<string> label={label} value={String(g[k])} options={options} onChange={(v) => set(k, v as GalaxySettings[K])} />
    </div>
  );
  const previewKey = usePreviewKey();
  const aspect = p.aspectRatio ?? (style.aspectRatio as AspectRatio | undefined);
  const thumb = thumbSize(aspect);
  const render = useMemo(
    () => fxThumbRenderer(style, galaxyPreviewPatch(style)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [style.galaxy, style.animationStyle, style.textCase, style.customFontFamily, style.aspectRatio, style.fontFamily, style.activeColor, style.accentColor]
  );
  const palette = g.colorMode === 'palette';

  const settings = () => (
    <>
      <div className="grid grid-cols-2 gap-3">
        {S('density')}
        {S('glow')}
        {S('starSize')}
        {S('twinkle')}
        {S('speed')}
        {S('starSpeed')}
      </div>
      {Seg('Colours', 'colorMode', [
        ['natural', 'Natural'],
        ['palette', 'Palette'],
      ])}
      {palette ? (
        <div className="grid grid-cols-2 gap-3">
          {S('colorCount')}
          <PColor label="Colour 1" value={g.color1} onChange={(c) => set('color1', c)} />
          {g.colorCount >= 2 && <PColor label="Colour 2" value={g.color2} onChange={(c) => set('color2', c)} />}
          {g.colorCount >= 3 && <PColor label="Colour 3" value={g.color3} onChange={(c) => set('color3', c)} />}
          {g.colorCount >= 4 && <PColor label="Colour 4" value={g.color4} onChange={(c) => set('color4', c)} />}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {S('hueShift')}
          {S('saturation')}
        </div>
      )}
      {!palette && g.saturation === 0 && <p className={panelHint}>Saturation 0 = white stars (the original look); raise it to see the hue.</p>}
      <div className="grid grid-cols-2 gap-3">{S('opacity')}</div>
      {Seg('Layer', 'layer', [
        ['behind', 'Behind lyrics'],
        ['over', 'Over everything'],
      ])}
      {g.backdrop === 'solid' || g.light ? null : Seg('Blend', 'blend', [
        ['screen', 'Screen'],
        ['normal', 'Normal'],
        ['add', 'Add'],
        ['lighten', 'Lighten'],
      ])}
      <p className={panelHint}>On a light background white stars barely show: try Light mode (dark stars) or a solid background in Advanced.</p>
      <FxAdvanced testId="galaxy-advanced">
        {Seg('Direction', 'direction', [
          ['forward', 'Forward'],
          ['backward', 'Backward'],
        ])}
        <PToggle label="Animate" checked={g.animate} onChange={(on) => set('animate', on)} />
        <div className="grid grid-cols-2 gap-3">
          {S('flare')}
          {S('layers')}
          {S('rotationSpeed')}
          {S('tilt')}
          {S('focalX')}
          {S('focalY')}
        </div>
        {Seg('Repulsion', 'repel', [
          ['off', 'Off'],
          ['centre', 'Centre'],
          ['orbit', 'Orbit'],
        ])}
        <div className="grid grid-cols-2 gap-3">
          {g.repel !== 'off' && S('repelStrength')}
          {g.repel === 'orbit' && S('orbitSpeed')}
          {g.repel === 'orbit' && S('orbitSize')}
          {g.repel === 'off' && S('sway')}
        </div>
        <p className={panelHint}>A video has no mouse: repulsion pushes the stars away from the centre (Centre) or from a point circling it (Orbit); sway is the slow mouse-follow drift.</p>
        {Seg('Warp bursts', 'warp', [
          ['off', 'Off'],
          ['lines', 'Every line'],
          ['interval', 'Every N s'],
        ])}
        <div className="grid grid-cols-2 gap-3">
          {g.warp === 'interval' && S('warpEvery')}
          {g.warp !== 'off' && S('warpStrength')}
        </div>
        <PToggle label="Warp-in intro" checked={g.intro} onChange={(on) => set('intro', on)}>
          <div className="grid grid-cols-2 gap-3">{S('introSec')}</div>
        </PToggle>
        {Seg('Background', 'backdrop', [
          ['transparent', 'See-through'],
          ['solid', 'Solid colour'],
        ])}
        {g.backdrop === 'solid' && <PColor label="Background colour" value={g.background} onChange={(c) => set('background', c)} />}
        <PToggle label="Light mode (dark stars)" checked={g.light} onChange={(on) => set('light', on)} />
        {Seg('Quality', 'quality', [
          ['low', 'Low'],
          ['medium', 'Medium'],
          ['high', 'High'],
          ['full', 'Full'],
        ])}
        <p className={panelHint}>Quality: Medium suits phones; High / Full are sharper but heavier.</p>
        <button type="button" className={panelBtn} onClick={() => p.onUpdateStyle({ galaxy: { ...GALAXY_DEFAULTS, enabled: g.enabled } })}>
          Reset galaxy settings
        </button>
      </FxAdvanced>
    </>
  );

  const rows: PickerRow[] = [
    {
      id: 'galaxy',
      label: 'Galaxy particles',
      hint: 'A twinkling starfield galaxy you fly through, behind or over the lyrics.',
      on: g.enabled,
      render,
      settings,
      previewing: previewKey === PREVIEW_KEY,
      onPreview: () => toggleStyleFxPreview(previewKey, PREVIEW_KEY, { styleId: style.animationStyle, patch: galaxyPreviewPatch(style) }),
    },
  ];
  return (
    <PSection group="effects" title="Galaxy particles" order={91} testId="galaxy-section" keywords="galaxy particles stars starfield space cosmos twinkle nebula warp flare reactbits">
      <span className={capCls}>Switch = on · gear = settings · tap the preview to play it</span>
      <EffectPicker label="Galaxy particles" testId="galaxy-picker" mode="multi" thumb={thumb} rows={rows} mountClosed={() => true} onToggle={() => set('enabled', !g.enabled)} />
    </PSection>
  );
}

export default GalaxySection;
