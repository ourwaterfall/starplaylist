/**
 * natlusmd v1 settings (Style tab). Every knob lives in `style.natlus` (one Firestore field); text
 * case uses the shared top-level key, the font the shared custom font (Arial Narrow otherwise).
 */
import React from 'react';
import { Shuffle } from 'lucide-react';
import type { LyricStyleConfig, TextCaseMode } from '../types/studio';
import { NATLUS_PALETTES, natlusColors, natlusSettings, type NatlusPaletteId, type NatlusSettings } from '../utils/natlusStyle';
import { PColor, PSlider, PToggle, PaletteGrid, panelBtn, panelHint, WatermarkTextField, PAdvanced, PSection, CensorToggle, StyleFontPicker } from './styleControls';
import type { UserFont } from '../utils/fontStore';
import { creatorHandle } from '../utils/watermarkCreator';
import { StyleFxSection } from './StyleFxSection';
import { NATLUS_FX } from '../utils/styleFx/natlus';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  /** Fonts uploaded on this device (font override). */
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

export const NatlusPanel: React.FC<Props> = ({ style, onUpdateStyle, userFonts, onUploadFont }) => {
  const s = natlusSettings(style);
  const set = (patch: Partial<NatlusSettings>) => onUpdateStyle({ natlus: { ...s, ...patch } });
  const cur = natlusColors(s);
  // editing a colour turns the palette into a custom one that starts from the current colours
  const setColour = (patch: Partial<NatlusSettings>) => set({ ...cur, ...patch, palette: 'custom' });
  return (
    <div data-testid="natlus-section" className="contents">
      <StyleFxSection adapter={NATLUS_FX} style={style} onUpdateStyle={onUpdateStyle} testId="natlus-fx" />
      <PSection group="colours" testId="natlus-colours">
        <PaletteGrid
          label="natlusmd palette"
          items={[...NATLUS_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.bgDark, b: p.bgLight })), { id: 'custom', label: 'Custom', a: cur.bgDark, b: cur.bgLight }]}
          value={s.palette}
          onPick={(id) => set({ palette: id as NatlusPaletteId })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PColor label="Dark background" value={cur.bgDark} onChange={(v) => setColour({ bgDark: v })} />
          <PColor label="Light background" value={cur.bgLight} onChange={(v) => setColour({ bgLight: v })} />
          <PColor label="Text on dark" value={cur.textOnDark} onChange={(v) => setColour({ textOnDark: v })} />
          <PColor label="Text on light" value={cur.textOnLight} onChange={(v) => setColour({ textOnLight: v })} />
        </div>
        <PToggle label="First phrase on the light colour" checked={s.startLight} onChange={(v) => set({ startLight: v })} />
      </PSection>

      <PSection group="text" testId="natlus-text">
        <StyleFontPicker id="natlus-font" style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} defaultLabel="Arial Narrow" />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Size" value={s.textSize} min={40} max={200} unit="%" onChange={(v) => set({ textSize: v })} />
          <PSlider label="Spread" value={s.spread} min={40} max={200} unit="%" onChange={(v) => set({ spread: v })} />
        </div>
        <PAdvanced>
          <PSlider label="Softness" value={s.softness} min={0} max={100} unit="%" onChange={(v) => set({ softness: v })} />
        </PAdvanced>
        <div className="space-y-1">
          <label htmlFor="natlus-case" className="text-[11px] text-[var(--text-muted)]">
            Letter case
          </label>
          <select
            id="natlus-case"
            value={style.textCase ?? 'none'}
            onChange={(e) => onUpdateStyle({ textCase: e.target.value as TextCaseMode })}
            className="w-full h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
          >
            <option value="none">As written</option>
            <option value="lower">lower case</option>
            <option value="upper">UPPER CASE</option>
            <option value="title">Title Case</option>
          </select>
        </div>
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      <PSection group="watermark" testId="natlus-watermark">
        <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })} />
        <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="natlusmd watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="On phrases" value={s.wmChance} min={0} max={100} unit="%" onChange={(v) => set({ wmChance: v })} />
          <PSlider label="Size" value={s.wmSize} min={40} max={250} unit="%" onChange={(v) => set({ wmSize: v })} />
        </div>
        <p className={panelHint}>The handle sits next to the words at a random spot and fades with them.</p>
      </PSection>

      <PSection group="advanced" title="Random layout" testId="natlus-random" action={
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> Shuffle
          </button>
        }
      >
        <p className={panelHint}>Word sizes and places are random but fixed: the preview and the export match. Shuffle for new clusters.</p>
      </PSection>
    </div>
  );
};
