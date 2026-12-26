/**
 * ilham v5 settings (Style tab). Every knob lives in `style.ilhamV5` (one Firestore field). Ranges
 * come from ILHAM_V5_SPEC so the panel and the clamping agree. Laid out for a 360 px phone (two
 * controls per row at most). The Effects switches (styleEffects.ts) drive the same fields.
 */
import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { ILHAM_V5_COMBOS, ILHAM_V5_FONTS, ILHAM_V5_SPEC, ilhamV5Colors, ilhamV5ResetToReference, ilhamV5Settings, type IlhamV5Case, type IlhamV5NumKey, type IlhamV5Settings, type IlhamV5WarpTarget, type IlhamV5WmPos } from '../utils/ilhamV5Style';
import type { UserFont } from '../utils/fontStore';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBtn, panelHint, WatermarkTextField, PSection, CensorToggle } from './styleControls';
import { FacePicker } from './FacePicker';
import { creatorHandle } from '../utils/watermarkCreator';
import { StyleFxSection } from './StyleFxSection';
import { ILHAM_V5_FX } from '../utils/styleFx/ilhamV5';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

/** Fractal warp (Effects section): lyrics only or the whole video. */
export const IlhamV5WarpOptions: React.FC<{ style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }> = ({ style, onUpdateStyle }) => {
  const s = ilhamV5Settings(style);
  return (
    <PSeg<IlhamV5WarpTarget>
      label="Warp"
      value={s.warpTarget}
      options={[
        ['text', 'Lyrics only'],
        ['video', 'Whole video'],
      ]}
      onChange={(v) => onUpdateStyle({ ilhamV5: { ...s, warpTarget: v } })}
    />
  );
};

export const IlhamV5Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = ilhamV5Settings(style);
  const set = (patch: Partial<IlhamV5Settings>) => onUpdateStyle({ ilhamV5: { ...s, ...patch } });
  const cur = ilhamV5Colors(s);
  const custom = (patch: Partial<IlhamV5Settings>) => set({ ...cur, ...patch, combo: 'custom' });

  const sl = (k: IlhamV5NumKey, label: string, unit = '', digits?: number) => {
    const sp = ILHAM_V5_SPEC[k];
    return <PSlider key={k} label={label} value={s[k]} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<IlhamV5Settings>)} />;
  };
  const tg = (k: keyof IlhamV5Settings, label: string, children?: React.ReactNode) => (
    <PToggle key={k} label={label} checked={Boolean(s[k])} onChange={(v) => set({ [k]: v } as Partial<IlhamV5Settings>)}>
      {children}
    </PToggle>
  );

  return (
    <div data-testid="ilhamv5-section" className="contents">
      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title={`Colour combos (${ILHAM_V5_COMBOS.length})`} testId="ilhamv5-colours" keywords="palette combo black white text background tint">
        <PaletteGrid
          label="ilham v5 colour combos"
          items={[...ILHAM_V5_COMBOS.map((c) => ({ id: c.id, label: c.label, a: c.bg, b: c.text })), { id: 'custom', label: 'Custom', a: cur.bg, b: cur.text }]}
          value={s.combo}
          onPick={(id) => set({ combo: id })}
        />
        <p className={panelHint}>The words take the text colour. With no video the background is the background colour; with your video it can tint the video (Background tint below).</p>
        <Grid>
          <PColor label="Background" value={cur.bg} onChange={(v) => custom({ bg: v })} />
          <PColor label="Text" value={cur.text} onChange={(v) => custom({ text: v })} />
        </Grid>
      </PSection>

      {/* ---------------- type-in ---------------- */}
      <StyleFxSection adapter={ILHAM_V5_FX} style={style} onUpdateStyle={onUpdateStyle} testId="ilhamv5-fx" />

      {/* ---------------- small then big ---------------- */}

      {/* ---------------- first word stretch ---------------- */}

      {/* ---------------- line change ---------------- */}

      {/* ---------------- auto invert ---------------- */}

      {/* ---------------- text ---------------- */}
      <PSection group="text" testId="ilhamv5-text" keywords="font arial narrow upload case">
        <FacePicker id="ilhamv5-font" label="Font" value={s.font} options={ILHAM_V5_FONTS} userFonts={userFonts} onChange={(v) => set({ font: v })} onUploadFont={onUploadFont} hint="Arial Narrow when this device has it; the bundled Liberation Sans Narrow otherwise. Upload your own Arial Narrow for the exact font." />
        <PSeg<IlhamV5Case>
          label="Letter case"
          value={s.textCase}
          options={[
            ['lower', 'lower case'],
            ['asis', 'As written'],
            ['upper', 'CAPITALS'],
          ]}
          onChange={(v) => set({ textCase: v })}
        />
        <Grid>
          {sl('glow', 'Glow', '%')}
          {sl('glowSize', 'Glow size', '%')}
          {sl('shadow', 'Shadow', '%')}
        </Grid>
        {tg('curlyQuotes', 'Curly apostrophes (i’m, won’t)')}
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      {/* ---------------- layout ---------------- */}
      <PSection group="layout" testId="ilhamv5-layout" keywords="size width spacing rows wrap position">
        <Grid>
          {sl('textSize', 'Text size', '%')}
          {sl('letterWidth', 'Letter width', '%')}
          {sl('letterSpacing', 'Letter spacing', '%')}
          {sl('lineGap', 'Row spacing', '%')}
          {sl('rowWidth', 'Row width before wrap', '%')}
          {sl('maxRows', 'Most rows (1-5)')}
          {sl('maxWords', 'Most words per line')}
          {sl('textX', 'Across', '%')}
          {sl('textY', 'Height on screen', '%')}
        </Grid>
        <p className={panelHint}>Lines wrap into balanced rows ("i hate to / see you cry"). Most rows is a maximum: each line takes only the rows its length needs (a short line stays on one row); past the maximum the rows widen, then the text gets smaller. Longer lines are cut into parts (Most words per line).</p>
      </PSection>

      {/* ---------------- background ---------------- */}
      <PSection group="background" testId="ilhamv5-background" keywords="video photo dim grey desaturate tint blur vignette">
        <Grid>
          {sl('bgDim', 'Darken video', '%')}
          {sl('bgDesat', 'Grey video', '%')}
          {sl('bgTint', 'Background tint', '%')}
          {sl('bgBlur', 'Soften video', ' px', 1)}
          {sl('vignette', 'Vignette', '%')}
        </Grid>
        {tg('clipFade', 'Export fades to black at the end')}
        <p className={panelHint}>Your imported video (or background photo) plays behind the words; without one the background is the combo colour.</p>
        <button type="button" className={panelBtn} onClick={() => set(ilhamV5ResetToReference(s))}>
          <RotateCcw className="w-3 h-3" /> Reset everything to the reference look
        </button>
      </PSection>

      {/* ---------------- watermark ---------------- */}
      <PSection group="watermark" testId="ilhamv5-watermark">
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
          <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="ilham v5 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
          <PSeg<IlhamV5WmPos>
            label="Position"
            value={s.wmPos}
            options={[
              ['bottom', 'Bottom centre'],
              ['lyrics', 'Near the lyrics'],
            ]}
            onChange={(v) => set({ wmPos: v })}
          />
          {s.wmPos === 'bottom' ? (
            <>
              <Grid>
                {sl('wmSize', 'Size', '%')}
                {sl('wmOpacity', 'Opacity', '%')}
                {sl('wmY', 'Height on screen', '%', 1)}
              </Grid>
              <p className={panelHint}>Small, at the bottom centre, in the text colour (the reference).</p>
            </>
          ) : (
            <>
              <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
              <p className={panelHint}>The TikTok glass stamp with your @handle, right next to the line on screen and moving with it. Shows: Always, or Every N lines to put it on every Nth line only.</p>
            </>
          )}
        </PToggle>
      </PSection>
    </div>
  );
};

export default IlhamV5Panel;
