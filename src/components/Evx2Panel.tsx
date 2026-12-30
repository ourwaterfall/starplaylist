/**
 * evxlyrics v2 settings (Style tab). Every knob lives in `style.evx2` (one Firestore field); letter
 * case uses the shared top-level key. Three lyric faces picked at random per word: Coolvetica Rg,
 * Arial Narrow and the editorial serif italic (Playfair Display Italic).
 */
import React from 'react';
import { Shuffle } from 'lucide-react';
import type { LyricStyleConfig, TextCaseMode } from '../types/studio';
import { EVX2_PALETTES, evx2Colors, evx2Settings, type Evx2Settings } from '../utils/evx2Style';
import { PColor, PSlider, PToggle, PaletteGrid, panelBtn, panelHint, WatermarkTextField, PAdvanced, PSection, CensorToggle } from './styleControls';
import type { UserFont } from '../utils/fontStore';
import { creatorHandle } from '../utils/watermarkCreator';
import { StyleFxSection } from './StyleFxSection';
import { EVX2_FX } from '../utils/styleFx/evx2';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  /** Fonts uploaded on this device (unused by v2; kept for the panel props contract). */
  userFonts?: UserFont[];
  onUploadFont?: (file: File) => void;
}

export const Evx2Panel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const s = evx2Settings(style);
  const set = (patch: Partial<Evx2Settings>) => onUpdateStyle({ evx2: { ...s, ...patch } });
  const cur = evx2Colors(s);
  const setColour = (patch: Partial<Evx2Settings>) => set({ ...cur, ...patch, palette: 'custom' });
  return (
    <div data-testid="evx2-section" className="contents">
      <StyleFxSection adapter={EVX2_FX} style={style} onUpdateStyle={onUpdateStyle} testId="evx2-fx" />
      <PSection group="colours" testId="evx2-colours">
        <PaletteGrid
          label="evxlyrics v2 palette"
          items={[...EVX2_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.bgDark, b: p.bgLight })), { id: 'custom', label: 'Custom', a: cur.bgDark, b: cur.bgLight }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PColor label="Dark background" value={cur.bgDark} onChange={(v) => setColour({ bgDark: v })} />
          <PColor label="Light background" value={cur.bgLight} onChange={(v) => setColour({ bgLight: v })} />
          <PColor label="Text on dark" value={cur.textOnDark} onChange={(v) => setColour({ textOnDark: v })} />
          <PColor label="Text on light" value={cur.textOnLight} onChange={(v) => setColour({ textOnLight: v })} />
        </div>
        <PToggle label="First phrase on the light colour" checked={s.startLight} onChange={(v) => set({ startLight: v })} />
      </PSection>

      <PSection group="text" title="Fonts" testId="evx2-fonts">
        <p className={panelHint}>Each word picks one of the fonts switched on here at random. Turn any of them off to leave it out of the mix; with all three off all three are used.</p>
        <PToggle label="Coolvetica Rg (bold grotesk)" checked={s.fontCoolvetica} onChange={(v) => set({ fontCoolvetica: v })} />
        <PToggle label="Arial Narrow (bold condensed)" checked={s.fontNarrow} onChange={(v) => set({ fontNarrow: v })} />
        <PToggle label="Playfair Display Italic (serif italic)" checked={s.fontSerif} onChange={(v) => set({ fontSerif: v })} />
      </PSection>

      <PSection group="text" testId="evx2-text">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Size" value={s.textSize} min={40} max={200} unit="%" onChange={(v) => set({ textSize: v })} />
          <PSlider label="Word spacing" value={s.spacing} min={40} max={250} unit="%" onChange={(v) => set({ spacing: v })} />
          <PSlider label="Row gap" value={s.rowGap} min={40} max={250} unit="%" onChange={(v) => set({ rowGap: v })} />
          <PSlider label="Row width" value={s.rowWidth} min={40} max={150} unit="%" onChange={(v) => set({ rowWidth: v })} />
        </div>
        <PAdvanced>
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Size mix" value={s.sizeMix} min={0} max={200} unit="%" onChange={(v) => set({ sizeMix: v })} />
            <PSlider label="Position random" value={s.posRandom} min={0} max={200} unit="%" onChange={(v) => set({ posRandom: v })} />
            <PSlider label="Fade in" value={s.fadeMs} min={0} max={1000} unit=" ms" onChange={(v) => set({ fadeMs: v })} />
          </div>
        </PAdvanced>
        <div className="space-y-1">
          <label htmlFor="evx2-case" className="text-[11px] text-[var(--text-muted)]">
            Letter case
          </label>
          <select
            id="evx2-case"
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
        <p className={panelHint}>Words wrap into loose centred rows like the reference; Position random sets how much each row, word and phrase is nudged off centre.</p>
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      <PSection group="watermark" testId="evx2-watermark">
        <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
        <PToggle label="Show watermark" checked={s.wmShow} onChange={(v) => set({ wmShow: v })} />
        <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="evxlyrics v2 watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
        <PToggle label="Watermark flickers" checked={s.wmFlicker} onChange={(v) => set({ wmFlicker: v })} />
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="On phrases" value={s.wmChance} min={0} max={100} unit="%" onChange={(v) => set({ wmChance: v })} />
          <PSlider label="Size" value={s.wmSize} min={40} max={250} unit="%" onChange={(v) => set({ wmSize: v })} />
        </div>
      </PSection>

      <PSection
        group="advanced"
        title="Random layout"
        testId="evx2-random"
        action={
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> Shuffle
          </button>
        }
      >
        <p className={panelHint}>Which font, size, position, entry slide and glide each word gets are random but fixed, so the preview and the export match. Shuffle picks a new random layout.</p>
      </PSection>
    </div>
  );
};
