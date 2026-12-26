/**
 * kenn v1 settings (Style tab). Every knob lives in `style.kenn` (one Firestore field); text case
 * uses the shared top-level key.
 */
import React from 'react';
import { Shuffle, Upload } from 'lucide-react';
import type { LyricStyleConfig, TextCaseMode } from '../types/studio';
import { KENN_PALETTES, kennSettings, type KennFlipMode, type KennSettings, type KennWatermarkMode } from '../utils/kennStyle';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBtn, panelHint, WatermarkTextField, PSection, CensorToggle, StyleFontPicker } from './styleControls';
import type { UserFont } from '../utils/fontStore';
import { creatorHandle } from '../utils/watermarkCreator';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';
import { StyleFxSection } from './StyleFxSection';
import { KENN_FX } from '../utils/styleFx/kenn';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  /** Fonts uploaded on this device (font override). */
  userFonts?: UserFont[];
  /** Registers an uploaded font file (the app's shared font upload). */
  onUploadFont?: (file: File) => void;
}

export const KennPanel: React.FC<Props> = ({ style, onUpdateStyle, onUploadFont, userFonts }) => {
  const s = kennSettings(style);
  const set = (patch: Partial<KennSettings>) => onUpdateStyle({ kenn: { ...s, ...patch } });
  return (
    <div data-testid="kenn-section" className="contents">
      <StyleFxSection adapter={KENN_FX} style={style} onUpdateStyle={onUpdateStyle} testId="kenn-fx" />
      <PSection group="colours" testId="kenn-colours">
        <PaletteGrid
          label="kenn palette"
          items={[...KENN_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.dark, b: p.light })), { id: 'custom', label: 'Custom', a: s.dark, b: s.light }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <div className="grid grid-cols-2 gap-3">
          {/* editing a colour turns the palette into a custom one that starts from the current colours */}
          <PColor label="Dark" value={s.dark} onChange={(v) => set({ palette: 'custom', dark: v })} />
          <PColor label="Light" value={s.light} onChange={(v) => set({ palette: 'custom', light: v })} />
        </div>
        <div className="space-y-1">
          <span className="text-[11px] text-[var(--text-muted)]">Background flips</span>
          <PSeg<KennFlipMode>
            label="Background flips"
            value={s.flip}
            options={[
              ['word', 'Every word'],
              ['scene', 'Every line'],
              ['off', 'Never'],
            ]}
            onChange={(v) => set({ flip: v })}
          />
        </div>
        <PToggle label="First word on the light colour" checked={s.startLight} onChange={(v) => set({ startLight: v })} />
      </PSection>

      <PSection group="text" testId="kenn-text">
        <StyleFontPicker id="kenn-font" style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} defaultLabel="Coolvetica Rg / Onest" />
        <div className="flex items-start justify-between gap-2">
          <p className={panelHint}>
            Lines are set in Coolvetica Rg (Typodermic) when this device has it installed or you upload your copy; otherwise in the free
            look-alike Onest. Coolvetica's licence does not allow bundling it in a web app, so it is not included.
          </p>
          {onUploadFont && (
            <label className={`${panelBtn} shrink-0 cursor-pointer`}>
              <Upload className="w-3 h-3" /> Upload
              <input
                type="file"
                accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
                aria-label="Upload Coolvetica Rg"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) onUploadFont(f);
                }}
              />
            </label>
          )}
        </div>
        <PSlider label="Line size" value={s.textSize} min={40} max={200} unit="%" onChange={(v) => set({ textSize: v })} />
        <div className="space-y-1">
          <label htmlFor="kenn-case" className="text-[11px] text-[var(--text-muted)]">
            Letter case (lines)
          </label>
          <select
            id="kenn-case"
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
        <PToggle label="Lines start in lower case" checked={s.lowerFirst} onChange={(v) => set({ lowerFirst: v })} />
        <PToggle label="Giant words follow case" checked={s.giantFollowsCase} onChange={(v) => set({ giantFollowsCase: v })} />
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      <PSection group="watermark" testId="kenn-watermark">
        <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
        <WatermarkTextField value={s.wmText} creator={creatorHandle(style)} ariaLabel="kenn watermark text" maxLength={64} onChange={(v) => set({ wmText: v })} />
        <PSeg<KennWatermarkMode>
          label="Watermark shows"
          value={s.wmMode}
          options={[
            ['giant', 'Under giant words'],
            ['always', 'Always'],
            ['off', 'Off'],
          ]}
          onChange={(v) => set({ wmMode: v })}
        />
        <PSlider label="Watermark size" value={s.wmSize} min={40} max={250} unit="%" onChange={(v) => set({ wmSize: v })} />
      </PSection>

      <PSection group="advanced" title="Random picks (layouts, giant words, flashes)" testId="kenn-random" action={
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> Shuffle
          </button>
        }
      >
        <p className={panelHint}>The same picks show in the preview and the export. Shuffle for a different mix.</p>
      </PSection>
    </div>
  );
};
