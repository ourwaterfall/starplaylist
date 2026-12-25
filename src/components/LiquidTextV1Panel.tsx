/**
 * liquid text v1 settings (Style tab). Every knob lives in `style.liquidTextV1` (one Firestore field);
 * ranges come from LIQUID_V1_SPEC so the panel and the clamping agree. Every effect switch shows its
 * full settings beneath it when on. Laid out for a 360-390 px phone (two controls per row at most).
 */
import React from 'react';
import { RotateCcw, Shuffle } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { LIQUID_V1_DEFAULTS, LIQUID_V1_FONTS, LIQUID_V1_PALETTES, LIQUID_V1_SPEC, liquidTextV1Settings, liquidV1Colors, type LiquidMeltOn, type LiquidTextV1Settings } from '../utils/liquidTextV1Style';
import type { UserFont } from '../utils/fontStore';
import { CensorToggle, PColor, PSection, PSeg, PSlider, PToggle, PaletteGrid, WatermarkTextField, panelBtn, panelHint } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';
import { FacePicker } from './FacePicker';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}
type NumKey = keyof typeof LIQUID_V1_SPEC;
const STEP: Partial<Record<NumKey, number>> = { fontWeight: 100, tracking: 0.01, wordFade: 0.01, zoom: 0.1, echoScale: 0.1, echoDrift: 0.1, meltDelay: 0.05, meltSec: 0.05, smearSec: 0.01, hudEvery: 0.05 };
const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

export const LiquidTextV1Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = liquidTextV1Settings(style);
  const set = (patch: Partial<LiquidTextV1Settings>) => onUpdateStyle({ liquidTextV1: { ...s, ...patch } });
  const cur = liquidV1Colors(s);
  const custom = (patch: Partial<LiquidTextV1Settings>) => set({ ...cur, ...patch, palette: 'custom' });
  const sl = (k: NumKey, label: string, unit = '', digits?: number) => {
    const [min, max] = LIQUID_V1_SPEC[k];
    return <PSlider key={k} label={label} value={s[k] as number} min={min} max={max} step={STEP[k] ?? 1} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<LiquidTextV1Settings>)} />;
  };
  const D = LIQUID_V1_DEFAULTS;
  return (
    <div data-testid="liquidv1-section" className="contents">
      <PSection group="colours" title={`Palettes (${LIQUID_V1_PALETTES.length})`} testId="liquidv1-colours" keywords="palette matrix green hud">
        <PaletteGrid
          label="liquid text v1 palettes"
          items={[...LIQUID_V1_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.bg, b: p.ink, c: p.accent })), { id: 'custom', label: 'Custom', a: cur.bg, b: cur.ink, c: cur.accent }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <Grid>
          <PColor label="Background" value={cur.bg} onChange={(v) => custom({ bg: v })} />
          <PColor label="Text" value={cur.ink} onChange={(v) => custom({ ink: v })} />
          <PColor label="Text echo" value={cur.echo} onChange={(v) => custom({ echo: v })} />
          <PColor label="Accent lines" value={cur.accent} onChange={(v) => custom({ accent: v })} />
          <PColor label="Accent echo" value={cur.accentEcho} onChange={(v) => custom({ accentEcho: v })} />
          <PColor label="HUD" value={cur.hud} onChange={(v) => custom({ hud: v })} />
        </Grid>
        <PToggle label="Lines alternate text / accent" checked={s.alternate} onChange={(v) => set({ alternate: v })}>
          <PToggle label="Start with an accent line" checked={s.startAccent} onChange={(v) => set({ startAccent: v })} />
        </PToggle>
      </PSection>
      <PSection group="text" testId="liquidv1-text" keywords="font serif didone playfair bodoni upload spacing">
        <FacePicker id="liquidv1-font" label="Font" value={s.font} options={LIQUID_V1_FONTS} userFonts={userFonts} onChange={(v) => set({ font: v })} onUploadFont={onUploadFont} hint="The reference is a high-contrast Didone; Playfair Display is the closest free one. Upload yours to use it." />
        <Grid>
          {sl('fontWeight', 'Weight')}
          {sl('textSize', 'Size', '%')}
          {sl('tracking', 'Letter spacing', ' em', 2)}
          {sl('rowWords', 'Words per row')}
          {sl('wordFade', 'Word fade-up', ' s', 2)}
          {sl('zoom', 'Slow zoom', ' %/s', 1)}
        </Grid>
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>
      <PSection group="effects" title="Liquid melt" order={10} testId="liquidv1-melt" keywords="melt liquid drip stretch streak">
        <PToggle label="Liquid melt" checked={s.meltOn !== 'none'} onChange={(v) => set({ meltOn: v ? 'accent' : 'none' })}>
          <PSeg<LiquidMeltOn> label="Melts" value={s.meltOn === 'none' ? 'accent' : s.meltOn} options={[['accent', 'Accent lines'], ['all', 'Every line']]} onChange={(v) => set({ meltOn: v })} />
          <Grid>
            {sl('meltDelay', 'Starts after last word', ' s', 2)}
            {sl('meltSec', 'Melt time', ' s', 2)}
            {sl('meltStretch', 'Stretch', '%')}
            {sl('meltDrip', 'Streak length', '%')}
          </Grid>
        </PToggle>
        <PToggle label="Sheen across accent lines" checked={s.sheenOn} onChange={(v) => set({ sheenOn: v })} />
      </PSection>
      <PSection group="effects" title="Glow & echo" order={11} testId="liquidv1-echo" keywords="glow echo giant faint behind">
        <PToggle label="Glow" checked={s.glow > 0} onChange={(v) => set({ glow: v ? D.glow : 0 })}>
          <Grid>{sl('glow', 'Glow', '%')}</Grid>
        </PToggle>
        <PToggle label="Giant faint line behind" checked={s.echoOn} onChange={(v) => set({ echoOn: v })}>
          <Grid>
            {sl('echoScale', 'Size', '×', 1)}
            {sl('echoOpacity', 'Opacity', '%')}
            {sl('echoDrift', 'Drift', ' %/s', 1)}
          </Grid>
        </PToggle>
        <PToggle label="Sideways smear exit" checked={s.smearOn} onChange={(v) => set({ smearOn: v })}>
          <Grid>{sl('smearSec', 'Smear time', ' s', 2)}</Grid>
        </PToggle>
      </PSection>
      <PSection group="background" testId="liquidv1-hud" keywords="hud matrix digits numbers background">
        <PToggle label="Matrix HUD" checked={s.hudOn} onChange={(v) => set({ hudOn: v })}>
          <Grid>
            {sl('hudOpacity', 'Opacity', '%')}
            {sl('hudEvery', 'Changes every', ' s', 2)}
            {sl('hudGlow', 'Edge glow', '%')}
          </Grid>
          <div className="flex gap-1.5 flex-wrap">
            <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
              <Shuffle className="w-3 h-3" /> New HUD mix
            </button>
            <button type="button" className={panelBtn} onClick={() => set({ hudOpacity: D.hudOpacity, hudEvery: D.hudEvery, hudGlow: D.hudGlow, seed: D.seed })}>
              <RotateCcw className="w-3 h-3" /> Reference HUD
            </button>
          </div>
        </PToggle>
      </PSection>
      <PSection group="watermark" testId="liquidv1-watermark">
        <PToggle label="Show handle" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
          <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="liquid text v1 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
          <Grid>{sl('wmSize', 'Size', '%')}</Grid>
          <p className={panelHint}>Small and spaced at the bottom. The reference shows no handle, so it starts off.</p>
        </PToggle>
      </PSection>
    </div>
  );
};

export default LiquidTextV1Panel;
