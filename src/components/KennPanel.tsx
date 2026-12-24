/**
 * kenn v1 settings (Style tab). Every knob lives in `style.kenn` (one Firestore field); text case
 * uses the shared top-level key.
 */
import React from 'react';
import { Shuffle, Upload } from 'lucide-react';
import type { LyricStyleConfig, TextCaseMode } from '../types/studio';
import { KENN_PALETTES, kennSettings, type KennFlipMode, type KennGiantMode, type KennSettings, type KennWatermarkMode } from '../utils/kennStyle';
import { PColor, PSeg, PSlider, PToggle, PaletteGrid, panelBox, panelBtn, panelH3, panelHint, panelInput, WatermarkTextField, PAdvanced, PSection, CensorToggle, StyleFontPicker } from './styleControls';
import type { UserFont } from '../utils/fontStore';
import { creatorHandle } from '../utils/watermarkCreator';
import { TikTokWatermarkControls } from './TikTokWatermarkSection';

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
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Line size" value={s.textSize} min={40} max={200} unit="%" onChange={(v) => set({ textSize: v })} />
          <PSlider label="Giant size" value={s.giantSize} min={40} max={130} unit="%" onChange={(v) => set({ giantSize: v })} />
        </div>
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
        <p className={panelHint}>Lines type on word by word or show one word at a time (every word, none skipped); some are spread across the frame, stacked, outlined (sung word filled) or set thin.</p>
        <PAdvanced label="Line mix (advanced)">
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Spread lines" value={s.scatterChance} min={0} max={100} unit="%" onChange={(v) => set({ scatterChance: v })} />
            <PSlider label="Stacked lines" value={s.stackChance} min={0} max={100} unit="%" onChange={(v) => set({ stackChance: v })} />
            <PSlider label="Outline caps" value={s.karaokeChance} min={0} max={100} unit="%" onChange={(v) => set({ karaokeChance: v })} />
            <PSlider label="Thin lines" value={s.thinChance} min={0} max={100} unit="%" onChange={(v) => set({ thinChance: v })} />
            <PSlider label="One word at a time" value={s.soloChance} min={0} max={100} unit="%" onChange={(v) => set({ soloChance: v })} />
          </div>
        </PAdvanced>
        <PToggle label="Lines start in lower case" checked={s.lowerFirst} onChange={(v) => set({ lowerFirst: v })} />
        <PToggle label="Giant words follow case" checked={s.giantFollowsCase} onChange={(v) => set({ giantFollowsCase: v })} />
        <PToggle label="Faint giant word behind lines" checked={s.ghost} onChange={(v) => set({ ghost: v })} />
        {s.ghost && (
          <PAdvanced label="Ghost fine-tuning">
            <div className="grid grid-cols-2 gap-3">
              <PSlider label="Ghost lines" value={s.ghostChance} min={0} max={100} unit="%" onChange={(v) => set({ ghostChance: v })} />
              <PSlider label="Ghost strength" value={s.ghostAlpha} min={0} max={60} unit="%" onChange={(v) => set({ ghostAlpha: v })} />
            </div>
          </PAdvanced>
        )}
        <CensorToggle style={style} onUpdateStyle={onUpdateStyle} />
      </PSection>

      <PSection group="effects" title="Giant words" order={20} testId="kenn-giant">
        <PSeg<KennGiantMode>
          label="Giant words"
          value={s.giantMode}
          options={[
            ['auto', 'Auto + list'],
            ['list', 'Only my list'],
            ['off', 'Off'],
          ]}
          onChange={(v) => set({ giantMode: v })}
        />
        {s.giantMode !== 'off' && (
          <>
            <div className="space-y-1">
              <label htmlFor="kenn-giant-words" className="text-[11px] text-[var(--text-muted)]">
                Always giant (comma separated)
              </label>
              <input
                id="kenn-giant-words"
                type="text"
                maxLength={400}
                value={s.giantWords}
                onChange={(e) => set({ giantWords: e.target.value })}
                placeholder="gold, sensitive, dont forget"
                className={panelInput}
              />
            </div>
            {s.giantMode === 'auto' && (
              <PSlider label="Auto giant chance" value={s.giantChance} min={0} max={100} unit="%" onChange={(v) => set({ giantChance: v })} />
            )}
            <p className={panelHint}>Words written in CAPITALS in the lyrics always go giant.</p>
            <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
              <PToggle label="Echo" checked={s.echo} onChange={(v) => set({ echo: v })} />
              <PToggle label="Build" checked={s.build} onChange={(v) => set({ build: v })} />
              <PToggle label="Outline" checked={s.outline} onChange={(v) => set({ outline: v })} />
              <PToggle label="Split" checked={s.split} onChange={(v) => set({ split: v })} />
            </div>
            {s.split && (
              <PAdvanced>
                <PSlider label="Split chance (next line in the gap)" value={s.splitChance} min={0} max={100} unit="%" onChange={(v) => set({ splitChance: v })} />
              </PAdvanced>
            )}
          </>
        )}
      </PSection>

      <PSection group="motion" title="Cuts" testId="kenn-cuts">
        <PToggle label="Circle wipe" checked={s.circle} onChange={(v) => set({ circle: v })} />
        {s.circle && <PSlider label="Circle chance" value={s.circleChance} min={0} max={100} unit="%" onChange={(v) => set({ circleChance: v })} />}
      </PSection>

      <PSection group="effects" title="Texture & glitches" order={30} testId="kenn-texture">
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Wobble" value={s.wobble} min={0} max={100} unit="%" onChange={(v) => set({ wobble: v })} />
          <PSlider label="Grain" value={s.grain} min={0} max={100} unit="%" onChange={(v) => set({ grain: v })} />
        </div>
        <PToggle label="Squeeze flash on some cuts" checked={s.squeeze} onChange={(v) => set({ squeeze: v })} />
        {s.squeeze && (
          <PAdvanced>
            <PSlider label="Squeeze chance" value={s.squeezeChance} min={0} max={100} unit="%" onChange={(v) => set({ squeezeChance: v })} />
          </PAdvanced>
        )}
        <PToggle label="Red script over giant words" checked={s.script} onChange={(v) => set({ script: v })} />
        {s.script && (
          <>
            <div className="grid grid-cols-2 gap-3">
              <PSlider label="Script chance" value={s.scriptChance} min={0} max={100} unit="%" onChange={(v) => set({ scriptChance: v })} />
              <PColor label="Script colour" value={s.scriptColor} onChange={(v) => set({ scriptColor: v })} />
            </div>
            <input
              type="text"
              aria-label="Words that get the script"
              maxLength={400}
              value={s.scriptWords}
              onChange={(e) => set({ scriptWords: e.target.value })}
              placeholder="Only these giant words (comma separated)"
              className={panelInput}
            />
          </>
        )}
        <p className={panelHint}>For a watery distortion, use Fractal warp below.</p>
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
