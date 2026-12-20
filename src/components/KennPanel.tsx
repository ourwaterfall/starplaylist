/**
 * kenn v1 settings (Style tab). Every knob lives in `style.kenn` (one Firestore field); text case
 * uses the shared top-level key.
 */
import React from 'react';
import { Shuffle, RotateCcw } from 'lucide-react';
import type { LyricStyleConfig, TextCaseMode } from '../types/studio';
import { KENN_DEFAULTS, kennSettings, type KennFlipMode, type KennGiantMode, type KennSettings, type KennWatermarkMode } from '../utils/kennStyle';
import { PColor, PSeg, PSlider, PToggle, panelBox, panelBtn, panelH3, panelHint, panelInput } from './styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

export const KennPanel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const s = kennSettings(style);
  const set = (patch: Partial<KennSettings>) => onUpdateStyle({ kenn: { ...s, ...patch } });
  return (
    <div data-testid="kenn-section">
      <div className={panelBox}>
        <h3 className={panelH3}>Colours</h3>
        <div className="grid grid-cols-2 gap-3">
          <PColor label="Dark" value={s.dark} onChange={(v) => set({ dark: v })} />
          <PColor label="Light" value={s.light} onChange={(v) => set({ light: v })} />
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
        <div className="flex gap-2">
          <button type="button" className={panelBtn} onClick={() => set({ dark: KENN_DEFAULTS.dark, light: KENN_DEFAULTS.light })}>
            <RotateCcw className="w-3 h-3" /> Navy / ice blue
          </button>
        </div>
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Text</h3>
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
        <p className={panelHint}>Lines type on word by word; some are spread across the frame, stacked, outlined (sung word filled) or set thin.</p>
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Spread lines" value={s.scatterChance} min={0} max={100} unit="%" onChange={(v) => set({ scatterChance: v })} />
          <PSlider label="Stacked lines" value={s.stackChance} min={0} max={100} unit="%" onChange={(v) => set({ stackChance: v })} />
          <PSlider label="Outline caps" value={s.karaokeChance} min={0} max={100} unit="%" onChange={(v) => set({ karaokeChance: v })} />
          <PSlider label="Thin lines" value={s.thinChance} min={0} max={100} unit="%" onChange={(v) => set({ thinChance: v })} />
        </div>
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Giant words</h3>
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
            {s.split && <PSlider label="Split chance (next line in the gap)" value={s.splitChance} min={0} max={100} unit="%" onChange={(v) => set({ splitChance: v })} />}
          </>
        )}
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Cuts</h3>
        <PToggle label="Smear out (motion blur)" checked={s.smear} onChange={(v) => set({ smear: v })} />
        {s.smear && <PSlider label="Smear length" value={s.smearMs} min={60} max={800} unit=" ms" onChange={(v) => set({ smearMs: v })} />}
        <PToggle label="Circle wipe" checked={s.circle} onChange={(v) => set({ circle: v })} />
        {s.circle && <PSlider label="Circle chance" value={s.circleChance} min={0} max={100} unit="%" onChange={(v) => set({ circleChance: v })} />}
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Rain on glass</h3>
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Rain" value={s.rain} min={0} max={100} unit="%" onChange={(v) => set({ rain: v })} />
          <PSlider label="Wobble" value={s.wobble} min={0} max={100} unit="%" onChange={(v) => set({ wobble: v })} />
        </div>
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Watermark</h3>
        <input
          type="text"
          aria-label="kenn watermark text"
          maxLength={64}
          value={s.wmText}
          onChange={(e) => set({ wmText: e.target.value })}
          placeholder="@yourhandle"
          className={panelInput}
        />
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
      </div>

      <div className={panelBox}>
        <div className="flex items-center justify-between gap-2">
          <span className={panelH3}>Random picks (layouts, giant words, rain)</span>
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> Shuffle
          </button>
        </div>
        <p className={panelHint}>The same picks show in the preview and the export. Shuffle for a different mix.</p>
      </div>
    </div>
  );
};
