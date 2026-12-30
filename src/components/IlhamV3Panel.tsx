/**
 * ilham v3 settings (Style tab). Every knob lives in `style.ilhamV3` (one Firestore field). Ranges
 * come from ILHAM_V3_SPEC so the panel and the clamping agree. Laid out for a 360 px phone (two
 * controls per row at most). The Effects switches (styleEffects.ts) drive the same fields.
 */
import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { ILHAM_V3_FONTS, ILHAM_V3_SPEC, ilhamV3ResetToReference, ilhamV3Settings, type IlhamV3Case, type IlhamV3NumKey, type IlhamV3Settings } from '../utils/ilhamV3Style';
import type { UserFont } from '../utils/fontStore';
import { PColor, PSeg, PSlider, PToggle, panelBtn, panelHint, WatermarkTextField, PSection, CensorToggle } from './styleControls';
import { FacePicker } from './FacePicker';
import { StyleFxSection } from './StyleFxSection';
import { ILHAM_V3_FX } from '../utils/styleFx/ilhamV3';
interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}
const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;
export const IlhamV3Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = ilhamV3Settings(style);
  const set = (patch: Partial<IlhamV3Settings>) => onUpdateStyle({ ilhamV3: { ...s, ...patch } });
  const sl = (k: IlhamV3NumKey, label: string, unit = '', digits?: number) => {
    const sp = ILHAM_V3_SPEC[k];
    return <PSlider key={k} label={label} value={s[k]} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<IlhamV3Settings>)} />;
  };
  const tg = (k: keyof IlhamV3Settings, label: string, children?: React.ReactNode) => (
    <PToggle key={k} label={label} checked={Boolean(s[k])} onChange={(v) => set({ [k]: v } as Partial<IlhamV3Settings>)}>
      {children}
    </PToggle>
  );
  return (
    <div data-testid="ilhamv3-section" className="contents">
      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title="Colours" testId="ilhamv3-colours" keywords="cyan active word colour light blue">
        <PColor label="Active word colour" value={s.activeColor} onChange={(v) => set({ activeColor: v })} />
        <p className={panelHint}>The word being sung is this colour (light cyan in the reference), brightens, then turns white. Settled words are always white.</p>
      </PSection>

      {/* ---------------- effects ---------------- */}
      <StyleFxSection adapter={ILHAM_V3_FX} style={style} onUpdateStyle={onUpdateStyle} testId="ilhamv3-fx" />

      {/* ---------------- text ---------------- */}
      <PSection group="text" testId="ilhamv3-text" keywords="font arial narrow upload case glow shadow">
        <FacePicker id="ilhamv3-font" label="Font" value={s.font} options={ILHAM_V3_FONTS} userFonts={userFonts} onChange={(v) => set({ font: v })} onUploadFont={onUploadFont} hint="Arial Narrow when this device has it; the bundled Liberation Sans Narrow otherwise. Upload your own Arial Narrow for the exact font." />
        <PSeg<IlhamV3Case>
          label="Letter case"
          value={s.textCase}
          options={[
            ['asis', 'As written'],
            ['lower', 'lower case'],
            ['upper', 'CAPITALS'],
          ]}
          onChange={(v) => set({ textCase: v })}
        />
        <Grid>
          {sl('glow', 'Glow', '%')}
          {sl('glowSize', 'Glow size', '%')}
          {sl('shadow', 'Shadow', '%')}
        </Grid>
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      {/* ---------------- layout ---------------- */}
      <PSection group="layout" testId="ilhamv3-layout" keywords="size spacing position across height words per line split chunks">
        <Grid>
          {sl('textSize', 'Text size', '%')}
          {sl('letterSpacing', 'Letter spacing', '%')}
          {sl('textX', 'Across', '%')}
          {sl('textY', 'Height on screen', '%')}
          {sl('maxWords', 'Most words per line')}
        </Grid>
        <p className={panelHint}>Long lyric lines are cut into short lines of at most Most words per line (4, like the reference), balanced (5 words become 3 + 2, 6 become 3 + 3) so a line is only as long as it needs to be. One centred line is on screen at a time (it never wraps); a line wider than the frame shrinks to fit.</p>
      </PSection>

      {/* ---------------- background ---------------- */}
      <PSection group="background" testId="ilhamv3-background" keywords="video photo dim grey desaturate tint contrast blur vignette night blue">
        <Grid>
          {sl('bgDim', 'Darken video', '%')}
          {sl('bgDesat', 'Grey video', '%')}
          {sl('bgTint', 'Blue-grey tint', '%')}
          {sl('bgContrast', 'Contrast', '%')}
          {sl('bgBlur', 'Soften video', ' px', 1)}
          {sl('vignette', 'Vignette', '%')}
        </Grid>
        <PColor label="Tint colour" value={s.bgTintColor} onChange={(v) => set({ bgTintColor: v })} />
        {tg('clipFade', 'Export fades from / to black')}
        <p className={panelHint}>Your video (or background photo) plays behind the words as it is: the reference clip is already dark, so no darkening, greyscale, tint, contrast, blur or vignette is applied by default (each is a switch in Effects). Without one the background is a flat blue-black.</p>
        <button type="button" className={panelBtn} onClick={() => set(ilhamV3ResetToReference(s))}>
          <RotateCcw className="w-3 h-3" /> Reset everything to the reference look
        </button>
      </PSection>

      {/* ---------------- watermark ---------------- */}
      <PSection group="watermark" testId="ilhamv3-watermark" keywords="handle watermark @ grey bottom">
        <PToggle label="Show handle watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
          <WatermarkTextField value={s.wmText} creator="" ariaLabel="ilham v3 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
          <Grid>
            {sl('wmSize', 'Size', '%')}
            {sl('wmOpacity', 'Opacity', '%')}
            {sl('wmY', 'Height on screen', '%', 1)}
          </Grid>
          <p className={panelHint}>Small, grey, at the bottom centre. Nothing is drawn until you type your handle.</p>
        </PToggle>
      </PSection>
    </div>
  );
};
export default IlhamV3Panel;
