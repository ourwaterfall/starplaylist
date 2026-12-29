/**
 * sir.erok v1 settings (Style tab). Every knob lives in `style.sirErokV1` (one Firestore field). Ranges
 * come from SIR_EROK_V1_SPEC so the panel and the clamping agree. Every effect switch shows its full
 * settings beneath it when on. Laid out for a 360-390 px phone (two controls per row at most).
 */
import React from 'react';
import { RotateCcw, Shuffle, Upload } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { SIR_EROK_V1_SPEC, SIR_FONTS, SIR_PALETTES, sirColors, sirErokV1Settings, sirResetToReference, type SirBgAlign, type SirCase, type SirErokV1Settings, type SirFlipBy, type SirNumKey, type SirWmPlace } from '../utils/sirErokV1Style';
import { aliasFamilyFor, type UserFont } from '../utils/fontStore';
import { isFontFamilyAvailable } from '../utils/fonts';
import { CensorToggle, PColor, PSection, PSeg, PSlider, PToggle, PaletteGrid, WatermarkTextField, panelBtn, panelHint } from './styleControls';
import { creatorHandle } from '../utils/watermarkCreator';
import { StyleFxSection } from './StyleFxSection';
import { SIR_EROK_FX } from '../utils/styleFx/sirErok';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';
import { FacePicker } from './FacePicker';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

/** An upload from the "Upload Vogue font" button always registers as Vogue, whatever the file is called. */
export function asVogueUpload(file: File): File {
  if (aliasFamilyFor(file.name.replace(/\.(ttf|otf|woff2?)$/i, '')) === 'Vogue') return file;
  return new File([file], `Vogue-${file.name}`, { type: file.type, lastModified: file.lastModified });
}

const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;

export const SirErokV1Panel: React.FC<Props> = ({ style, onUpdateStyle, userFonts = [], onUploadFont }) => {
  const s = sirErokV1Settings(style);
  const set = (patch: Partial<SirErokV1Settings>) => onUpdateStyle({ sirErokV1: { ...s, ...patch } });
  const cur = sirColors(s);
  const vogueReady = isFontFamilyAvailable('Vogue', userFonts.length);
  const custom = (patch: Partial<SirErokV1Settings>) => set({ ...cur, ...patch, palette: 'custom' });
  const sl = (k: SirNumKey, label: string, unit = '', digits?: number) => {
    const sp = SIR_EROK_V1_SPEC[k];
    return <PSlider key={k} label={label} value={s[k] as number} min={sp.min} max={sp.max} step={sp.step} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<SirErokV1Settings>)} />;
  };
  const tg = (k: keyof SirErokV1Settings, label: string) => <PToggle key={k} label={label} checked={Boolean(s[k])} onChange={(v) => set({ [k]: v } as Partial<SirErokV1Settings>)} />;
  return (
    <div data-testid="sirerokv1-section" className="contents">
      {/* ---------------- colours ---------------- */}
      <PSection group="colours" title={`Palettes (${SIR_PALETTES.length})`} testId="sirerokv1-colours" keywords="palette black white red accent vignette">
        <PaletteGrid
          label="sir.erok v1 palettes"
          items={[...SIR_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.dark, b: p.light, c: p.accent })), { id: 'custom', label: 'Custom', a: cur.dark, b: cur.light, c: cur.accent }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <Grid>
          <PColor label="Dark background" value={cur.dark} onChange={(v) => custom({ dark: v })} />
          <PColor label="Light background" value={cur.light} onChange={(v) => custom({ light: v })} />
          <PColor label="Text on dark" value={cur.inkDark} onChange={(v) => custom({ inkDark: v })} />
          <PColor label="Text on light" value={cur.inkLight} onChange={(v) => custom({ inkLight: v })} />
          <PColor label="Red / accent" value={cur.accent} onChange={(v) => custom({ accent: v })} />
        </Grid>
        <span className="text-[11px] text-[var(--text-muted)]">Background swaps</span>
        <PSeg<SirFlipBy>
          label="Background swaps"
          value={s.flipBy}
          options={[
            ['line', 'Every line'],
            ['word', 'Every word'],
            ['off', 'Never'],
          ]}
          onChange={(v) => set({ flipBy: v })}
        />
        {tg('startLight', 'First line on the light background')}
        {tg('gapDark', 'Black between lines')}
      </PSection>

      {/* ---------------- text ---------------- */}
      <PSection group="text" testId="sirerokv1-text" keywords="font serif vogue bodoni didone playfair upload case tracking">
        <FacePicker
          id="sirerokv1-font"
          label="Font"
          value={s.font}
          options={SIR_FONTS}
          userFonts={userFonts}
          onChange={(v) => set({ font: v })}
          onUploadFont={onUploadFont}
          hint={
            s.font === 'vogue' && vogueReady
              ? 'Vogue is installed or uploaded on this device: the reference face draws.'
              : 'The reference is set in Vogue. Bodoni Moda (free, bundled) is the closest look-alike and draws until you upload Vogue.'
          }
        />
        {s.font === 'vogue' && !vogueReady && (
          <div className="flex items-start justify-between gap-2 rounded-[12px] border border-[var(--border-strong)] bg-[var(--bg-input)] p-2.5" data-testid="sirerokv1-vogue-note">
            <p className={panelHint}>
              Vogue is a paid font, so it can&apos;t be bundled. Upload your licensed copy (.ttf, .otf, .woff or .woff2) and sir.erok v1 uses it straight away; it stays on this device.
            </p>
            {onUploadFont && (
              <label className={`${panelBtn} shrink-0 cursor-pointer`} data-testid="sirerokv1-upload-vogue">
                <Upload className="w-3 h-3" /> Upload Vogue font
                <input
                  type="file"
                  accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
                  aria-label="Upload Vogue font"
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (f) onUploadFont(asVogueUpload(f));
                  }}
                />
              </label>
            )}
          </div>
        )}
        <Grid>
          {sl('fontWeight', 'Weight')}
          {sl('tracking', 'Letter spacing', '%')}
        </Grid>
        <PSeg<SirCase>
          label="Letter case"
          value={s.textCase}
          options={[
            ['upper', 'CAPITALS'],
            ['asis', 'As written'],
          ]}
          onChange={(v) => set({ textCase: v })}
        />
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      {/* ---------------- word type box ---------------- */}
      <PSection group="layout" title="Word type box" testId="sirerokv1-layout" keywords="fit box size width height squeeze">
        <p className={panelHint}>Each new word re-fits the whole line inside this box, so it never leaves it. Lines too long for the smallest size are squeezed instead.</p>
        <Grid>
          {sl('boxWidth', 'Box width', '%')}
          {sl('maxCap', 'Largest letters', '%')}
          {sl('minCap', 'Smallest letters', '%')}
          {sl('minSqueeze', 'Narrowest squeeze', '%')}
          {sl('textY', 'Height on screen', '%')}
          {sl('maxWords', 'Most words per line')}
        </Grid>
      </PSection>


      {/* ---------------- background text ---------------- */}
      <PSection group="background" title="Background text" testId="sirerokv1-bgtext" keywords="giant faint ghost behind opacity transparent">
        <PToggle label="The line giant and faint behind" checked={s.bgTextOn} onChange={(v) => set({ bgTextOn: v })}>
          <Grid>
            {sl('bgScale', 'Size', '%')}
            {sl('bgOpacity', 'Opacity', '%')}
          </Grid>
          {tg('bgRepeat', 'Repeat across the frame')}
          {tg('bgSoft', 'Soft')}
          <PSeg<SirBgAlign>
            label="Background text position"
            value={s.bgAlign}
            options={[
              ['center', 'Centred'],
              ['left', 'From the left'],
            ]}
            onChange={(v) => set({ bgAlign: v })}
          />
        </PToggle>
        <PToggle label="Vignette on the light background" checked={s.vignette > 0} onChange={(v) => set({ vignette: v ? 100 : 0 })}>
          {sl('vignette', 'Amount', '%')}
        </PToggle>
      </PSection>

      {/* ---------------- effects (effect picker: utils/styleFx/sirErok.ts) ---------------- */}
      <StyleFxSection adapter={SIR_EROK_FX} style={style} onUpdateStyle={onUpdateStyle} testId="sirerokv1-mix">
        <div className="flex gap-1.5 flex-wrap">
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> New mix
          </button>
          <button type="button" className={panelBtn} onClick={() => set(sirResetToReference(s))}>
            <RotateCcw className="w-3 h-3" /> Reset all effects to reference
          </button>
        </div>
      </StyleFxSection>


      {/* ---------------- watermark ---------------- */}
      <PSection group="watermark" testId="sirerokv1-watermark">
        <PToggle label="Show handle" checked={s.wmShow} onChange={(v) => set({ wmShow: v })}>
          <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="sir.erok v1 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
          <PSeg<SirWmPlace>
            label="Handle place"
            value={s.wmPlace}
            options={[
              ['end', 'At the end'],
              ['always', 'Always, corner'],
            ]}
            onChange={(v) => set({ wmPlace: v })}
          />
          <Grid>{sl('wmSize', 'Size', '%')}</Grid>
          {tg('wmHideAt', 'Without the "@"')}
          <p className={panelHint}>At the end: alone, small and bold on black after the last line (the last 2.7 s when lines hold to the end).</p>
        </PToggle>
        {/* the shared TikTok stamp (off until switched on): beside the line on screen, following it */}
        <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
        <p className={panelHint}>Watermark v3 sits right next to the line on screen and moves with it (tilts and stretches included). Shows: Always, or Every N lines to put it on every Nth line only.</p>
      </PSection>
    </div>
  );
};

export default SirErokV1Panel;
