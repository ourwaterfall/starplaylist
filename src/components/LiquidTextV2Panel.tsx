/**
 * liquid text v2 settings (Style tab). Every knob lives in `style.liquidTextV2` (one Firestore field);
 * ranges come from LIQUID_V2_SPEC so the panel and the clamping agree. Every effect switch shows its
 * full settings beneath it when on. Laid out for a 360-390 px phone (two controls per row at most).
 */
import React from 'react';
import { RotateCcw, Shuffle } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { LIQUID_V2_DEFAULTS, LIQUID_V2_FONTS, LIQUID_V2_PALETTES, LIQUID_V2_SPEC, liquidTextV2Settings, liquidV2Colors, type LiquidTextV2Settings } from '../utils/liquidTextV2Style';
import type { UserFont } from '../utils/fontStore';
import { CensorToggle, PColor, PSection, PSlider, PToggle, PaletteGrid, WatermarkTextField, panelBtn, panelHint, panelInput } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';
import { FacePicker } from './FacePicker';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}
type NumKey = keyof typeof LIQUID_V2_SPEC;
const STEP: Partial<Record<NumKey, number>> = { wordFade: 0.01, lineFade: 0.01, dripEvery: 0.05, dripOoze: 0.05 };
const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

export const LiquidTextV2Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = liquidTextV2Settings(style);
  const set = (patch: Partial<LiquidTextV2Settings>) => onUpdateStyle({ liquidTextV2: { ...s, ...patch } });
  const cur = liquidV2Colors(s);
  const custom = (patch: Partial<LiquidTextV2Settings>) => set({ ...cur, ...patch, palette: 'custom' });
  const sl = (k: NumKey, label: string, unit = '', digits?: number) => {
    const [min, max] = LIQUID_V2_SPEC[k];
    return <PSlider key={k} label={label} value={s[k] as number} min={min} max={max} step={STEP[k] ?? 1} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<LiquidTextV2Settings>)} />;
  };
  return (
    <div data-testid="liquidv2-section" className="contents">
      <PSection group="colours" title={`Palettes (${LIQUID_V2_PALETTES.length})`} testId="liquidv2-colours" keywords="palette grey black drip colour">
        <PaletteGrid
          label="liquid text v2 palettes"
          items={[...LIQUID_V2_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.bg, b: p.ink, c: p.sub })), { id: 'custom', label: 'Custom', a: cur.bg, b: cur.ink, c: cur.sub }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <Grid>
          <PColor label="Background" value={cur.bg} onChange={(v) => custom({ bg: v })} />
          <PColor label="Text & drips" value={cur.ink} onChange={(v) => custom({ ink: v })} />
          <PColor label="Caption & handle" value={cur.sub} onChange={(v) => custom({ sub: v })} />
          <PColor label="Drop shine" value={cur.shine} onChange={(v) => custom({ shine: v })} />
        </Grid>
      </PSection>
      <PSection group="text" testId="liquidv2-text" keywords="font gabarito heavy rounded upload size stretch">
        <FacePicker id="liquidv2-font" label="Font" value={s.font} options={LIQUID_V2_FONTS} userFonts={userFonts} onChange={(v) => set({ font: v })} onUploadFont={onUploadFont} hint="The reference face is a heavy rounded grotesk; Gabarito Black is the closest free one. Upload yours to use it." />
        <Grid>
          {sl('textSize', 'Size', '%')}
          {sl('stretch', 'Width', '%')}
          {sl('maxWidth', 'Widest', '%')}
          {sl('rowWords', 'Words per row')}
          {sl('posY', 'Height on screen', '%')}
          {sl('wordFade', 'Word fade-up', ' s', 2)}
          {sl('lineFade', 'Line fade-out', ' s', 2)}
        </Grid>
        <PToggle label="Capitals" checked={s.upper} onChange={(v) => set({ upper: v })} />
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>
      <PSection group="effects" title="Liquid drips" order={10} testId="liquidv2-drips" keywords="drip drop liquid goo melt fall shine">
        <PToggle label="Drips" checked={s.dripOn} onChange={(v) => set({ dripOn: v })}>
          <Grid>
            {sl('dripEvery', 'New drip every', ' s', 2)}
            {sl('dripOoze', 'Ooze time', ' s', 2)}
            {sl('dripLength', 'Length', '%')}
            {sl('dripGoo', 'Gooeyness', '%')}
            {sl('dripWidth', 'Width', '%')}
            {sl('dripsAtOnce', 'Letters at once')}
            {sl('fallSpeed', 'Fall speed', '%')}
          </Grid>
          <PToggle label="Shine in the drops" checked={s.shineOn} onChange={(v) => set({ shineOn: v })} />
          <div className="flex gap-1.5 flex-wrap">
            <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
              <Shuffle className="w-3 h-3" /> New drip lengths
            </button>
            <button
              type="button"
              className={panelBtn}
              onClick={() => set({ dripEvery: LIQUID_V2_DEFAULTS.dripEvery, dripOoze: LIQUID_V2_DEFAULTS.dripOoze, dripLength: LIQUID_V2_DEFAULTS.dripLength, dripGoo: LIQUID_V2_DEFAULTS.dripGoo, dripWidth: LIQUID_V2_DEFAULTS.dripWidth, dripsAtOnce: LIQUID_V2_DEFAULTS.dripsAtOnce, fallSpeed: LIQUID_V2_DEFAULTS.fallSpeed, shineOn: true })}
            >
              <RotateCcw className="w-3 h-3" /> Reference drips
            </button>
          </div>
          <p className={panelHint}>One letter at a time sags, oozes, pinches off and falls; the stub springs back.</p>
        </PToggle>
      </PSection>
      <PSection group="effects" title="Caption" order={20} testId="liquidv2-caption" keywords="caption title top text">
        <PToggle label="Caption on top" checked={s.topOn} onChange={(v) => set({ topOn: v })}>
          <input aria-label="liquid text v2 caption" className={`${panelInput} w-full`} value={s.topText} maxLength={64} onChange={(e) => set({ topText: e.target.value })} />
          <Grid>{sl('topSize', 'Size', '%')}</Grid>
        </PToggle>
      </PSection>
      <PSection group="watermark" testId="liquidv2-watermark">
        <PToggle label="Show handle" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
          <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="liquid text v2 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
          <Grid>{sl('wmSize', 'Size', '%')}</Grid>
          <p className={panelHint}>Below the words, the first word bold (like NOMAD VIKAS).</p>
        </PToggle>
      </PSection>
    </div>
  );
};

export default LiquidTextV2Panel;
