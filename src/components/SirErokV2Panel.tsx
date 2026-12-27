/**
 * sir.erok v2 settings (Style tab). Every knob lives in `style.sirErokV2` (one Firestore field). Ranges
 * come from SIR_EROK_V2_SPEC so the panel and the clamping agree. Laid out for a 360-390 px phone.
 */
import React from 'react';
import { RotateCcw, Shuffle } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import {
  EROK2_FONTS,
  SIR_EROK_V2_SPEC,
  erok2ResetToReference,
  sirErokV2Settings,
  type Erok2BgFlip,
  type Erok2Case,
  type SirErokV2Settings,
} from '../utils/sirErokV2Style';
import type { UserFont } from '../utils/fontStore';
import { CensorToggle, PColor, PSection, PSeg, PSlider, PToggle, WatermarkTextField, panelBtn, panelHint } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';
import { StyleFxSection } from './StyleFxSection';
import { SIR_EROK_V2_FX } from '../utils/styleFx/sirErokV2';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';
import { FacePicker } from './FacePicker';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

type NumKey = keyof typeof SIR_EROK_V2_SPEC;

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

export const SirErokV2Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = sirErokV2Settings(style);
  const set = (patch: Partial<SirErokV2Settings>) => onUpdateStyle({ sirErokV2: { ...s, ...patch } });
  const sl = (k: NumKey, label: string, unit = '', digits?: number) => {
    const sp = SIR_EROK_V2_SPEC[k];
    return <PSlider key={k} label={label} value={s[k] as number} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<SirErokV2Settings>)} />;
  };
  const tg = (k: keyof SirErokV2Settings, label: string) => <PToggle key={k} label={label} checked={Boolean(s[k])} onChange={(v) => set({ [k]: v } as Partial<SirErokV2Settings>)} />;
  return (
    <div data-testid="sirerokv2-section" className="contents">
      {/* ---------------- effects (effect picker: utils/styleFx/sirErokV2.ts) ---------------- */}
      <StyleFxSection adapter={SIR_EROK_V2_FX} style={style} onUpdateStyle={onUpdateStyle} testId="sirerokv2-mix">
        <div className="flex gap-1.5 flex-wrap">
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> New mix
          </button>
          <button type="button" className={panelBtn} onClick={() => set(erok2ResetToReference(s))}>
            <RotateCcw className="w-3 h-3" /> Reset all effects to reference
          </button>
        </div>
      </StyleFxSection>

      {/* ---------------- text ---------------- */}
      <PSection group="text" testId="sirerokv2-text" keywords="font arial narrow liberation sans narrow condensed case tracking weight">
        <FacePicker
          id="sirerokv2-font"
          label="Font"
          value={s.font}
          options={EROK2_FONTS}
          userFonts={userFonts}
          onChange={(v) => set({ font: v })}
          onUploadFont={onUploadFont}
          hint="The reference is set in Arial Narrow. Liberation Sans Narrow (bundled) has the same widths and draws until Arial Narrow is installed; you can also upload your licensed Arial Narrow."
        />
        <Grid>
          {sl('fontWeight', 'Weight')}
          {sl('tracking', 'Letter spacing', '%')}
        </Grid>
        <PSeg<Erok2Case>
          label="Letter case"
          value={s.textCase}
          options={[
            ['asis', 'As written'],
            ['upper', 'CAPITALS'],
          ]}
          onChange={(v) => set({ textCase: v })}
        />
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      {/* ---------------- text block ---------------- */}
      <PSection group="layout" title="Text block" testId="sirerokv2-layout" keywords="box size width height centre fit gradient shrink tilt fan wobble jitter letters">
        <p className={panelHint}>Every word that lands re-wraps and re-fits the whole line inside this box: one word alone may be giant, two or more cap at the multi-word size; letters shrink from the left of each row to its right, rows fan out and wobble slowly.</p>
        <Grid>
          {sl('boxWidth', 'Box width', '%')}
          {sl('boxHeight', 'Box height', '%')}
          {sl('boxCenterX', 'Centre across', '%')}
          {sl('boxCenterY', 'Centre down', '%')}
          {sl('maxEm1', 'Single word size', '%')}
          {sl('maxEm', 'Multi-word size', '%')}
          {sl('gradient', 'Left-to-right shrink', '%')}
          {sl('pitch', 'Row spacing', ' em', 2)}
          {sl('tilt', 'Row fan', '°')}
          {sl('wobble', 'Row wobble', '%')}
          {sl('jitter', 'Letter tilt', '°')}
        </Grid>
      </PSection>

      {/* ---------------- camera / CD / transitions ---------------- */}
      <PSection group="motion" title="Camera, CD & transitions" testId="sirerokv2-motion" keywords="camera zoom rotate drift loop spin disc cd morph smear blur intro outro ring iris">
        <PToggle label="Camera loop (zoom, rotate, drift)" checked={s.camOn} onChange={(v) => set({ camOn: v })}>
          <Grid>
            {sl('camAmount', 'Strength', '%')}
            {sl('camSpeed', 'Speed', 'x', 2)}
          </Grid>
        </PToggle>
        <Grid>
          {sl('spin', 'CD spin', '°/s')}
          {sl('introSec', 'Intro / outro', ' s', 2)}
          {sl('morphSec', 'Word morph', ' s', 2)}
          {sl('blur', 'Morph smear', '%')}
        </Grid>
      </PSection>

      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title="Colours" testId="sirerokv2-colours" keywords="colour palette black white red accent text background">
        <Grid>
          <PColor label="Background" value={s.bg} onChange={(v) => set({ bg: v })} />
          <PColor label="Flipped background" value={s.bgAlt} onChange={(v) => set({ bgAlt: v })} />
          <PColor label="Text" value={s.ink} onChange={(v) => set({ ink: v })} />
          <PColor label="Text on flipped" value={s.inkAlt} onChange={(v) => set({ inkAlt: v })} />
          <PColor label="Red accent" value={s.accent} onChange={(v) => set({ accent: v })} />
        </Grid>
        <PSeg<Erok2BgFlip>
          label="Background flips to white"
          value={s.bgFlip}
          options={[
            ['off', 'Never'],
            ['line', 'Every other line'],
            ['beat', 'On the beat'],
          ]}
          onChange={(v) => set({ bgFlip: v })}
        />
      </PSection>

      {/* ---------------- handle, bars, watermark ---------------- */}
      <PSection group="watermark" title="Handle & audio bars" testId="sirerokv2-watermark" keywords="handle sir.erok slab serif watermark audio bars waveform">
        <PToggle label="Show handle" checked={s.handleShow} onChange={(v) => set({ handleShow: v })}>
          <WatermarkTextField value={s.handleText} creator={creatorHandle(style)} ariaLabel="sir.erok v2 handle text" maxLength={64} onChange={(v) => set({ handleText: v })} />
          <Grid>{sl('handleSize', 'Handle size', '%')}</Grid>
          {tg('handleHideAt', 'Without the "@"')}
          <p className={panelHint}>The slab-serif handle above the jewel case; blank uses your creator handle.</p>
        </PToggle>
        <PToggle label="Audio bars under the case" checked={s.waveShow} onChange={(v) => set({ waveShow: v })}>
          <Grid>{sl('waveAmp', 'Bar height', '%')}</Grid>
        </PToggle>
        {/* the shared TikTok stamp (off until switched on) */}
        <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      {/* ---------------- advanced ---------------- */}
      <PSection group="advanced" testId="sirerokv2-advanced" keywords="seed random mix variation" defaultOpen={false}>
        <Grid>{sl('seed', 'Variation seed')}</Grid>
        <p className={panelHint}>The seed picks the letter tilts, row wobble and which words get the extra effects. New mix picks another seed.</p>
      </PSection>
    </div>
  );
};

export default SirErokV2Panel;
