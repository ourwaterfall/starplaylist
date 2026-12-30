/**
 * ourplaylist v4 settings (Style tab). Every knob lives in `style.ourplaylist4` (one Firestore
 * field). Ranges come from OURPLAYLIST4_SPEC so the panel and the clamping agree. Laid out for a
 * 360 px phone (two controls per row at most). The Effects switches (styleFx/ourplaylist4.ts) drive
 * the same fields.
 */
import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { OURPLAYLIST4_FONTS, OURPLAYLIST4_SPEC, ourplaylist4ResetToReference, ourplaylist4Settings, type Ourplaylist4Case, type Ourplaylist4NumKey, type Ourplaylist4Settings } from '../utils/ourplaylist4Style';
import type { UserFont } from '../utils/fontStore';
import { PColor, PSeg, PSlider, panelBtn, panelHint, PSection, CensorToggle } from './styleControls';
import { FacePicker } from './FacePicker';
import { StyleFxSection } from './StyleFxSection';
import { OURPLAYLIST4_FX } from '../utils/styleFx/ourplaylist4';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

export const Ourplaylist4Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = ourplaylist4Settings(style);
  const set = (patch: Partial<Ourplaylist4Settings>) => onUpdateStyle({ ourplaylist4: { ...s, ...patch } });

  const sl = (k: Ourplaylist4NumKey, label: string, unit = '', digits?: number) => {
    const sp = OURPLAYLIST4_SPEC[k];
    return <PSlider key={k} label={label} value={s[k]} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<Ourplaylist4Settings>)} />;
  };

  return (
    <div data-testid="ourplaylist4-section" className="contents">
      {/* ---------------- text ---------------- */}
      <PSection group="text" testId="ourplaylist4-text" keywords="font inter arial narrow upload case colour white squeeze">
        <FacePicker id="ourplaylist4-font" label="Font" value={s.font} options={OURPLAYLIST4_FONTS} userFonts={userFonts} onChange={(v) => set({ font: v })} onUploadFont={onUploadFont} hint="Inter Regular is the reference face and is bundled (SIL OFL). Arial and Arial Narrow use this device’s own fonts, or the bundled stand-ins." />
        <PSeg<Ourplaylist4Case>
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
          <PColor label="Text colour" value={s.text} onChange={(v) => set({ text: v })} />
        </Grid>
        <p className={panelHint}>White, squeezed to 55 % width, one centred row (the reference). The words never move or scale: each one simply fades in over 0.32 s. The reference glow comes from the Deep glow effect (on by default).</p>
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      {/* ---------------- effects (word by word, line change, glow, video look, handle) ---------------- */}
      <StyleFxSection adapter={OURPLAYLIST4_FX} style={style} onUpdateStyle={onUpdateStyle} testId="ourplaylist4-fx" />

      {/* ---------------- size & layout ---------------- */}
      <PSection group="layout" testId="ourplaylist4-layout" keywords="size width spacing position centre words per line split chunks">
        <Grid>
          {sl('textSize', 'Text size', '%')}
          {sl('letterWidth', 'Letter width', '%')}
          {sl('letterSpacing', 'Letter spacing', '%')}
          {sl('maxWidth', 'Longest row', '%')}
          {sl('maxWords', 'Most words per line')}
          {sl('textX', 'Across', '%')}
          {sl('textY', 'Height on screen', '%')}
        </Grid>
        <p className={panelHint}>Text size 100 % is the reference (cap height 77.5 px at 720p). Long lyric lines are cut into short lines of at most Most words per line (4, like the reference), balanced (5 words become 3 + 2, 6 become 3 + 3); a line longer than Longest row still shrinks to fit on one row.</p>
      </PSection>

      {/* ---------------- background ---------------- */}
      <PSection group="background" testId="ourplaylist4-background" keywords="video photo black white night dark colour fallback">
        <Grid>
          <PColor label="Background colour" value={s.bg} onChange={(v) => set({ bg: v })} />
        </Grid>
        <p className={panelHint}>Background colour is used when there is no video or photo (the reference without a video is near-black #0A0A0A). Your video is shown as it is except for the black & white switch (on in the reference); darkening, contrast, blur, bloom and vignette are off in the reference and live in the Effects section above.</p>
        <button type="button" className={panelBtn} onClick={() => set(ourplaylist4ResetToReference(s))}>
          <RotateCcw className="w-3 h-3" /> Reset everything to the reference look
        </button>
      </PSection>
    </div>
  );
};

export default Ourplaylist4Panel;
