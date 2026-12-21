/**
 * rainlyrics v1 settings (Style tab). Every knob lives in `style.rain` (one Firestore field); text
 * case uses the shared top-level key.
 */
import React from 'react';
import { Shuffle } from 'lucide-react';
import type { LyricStyleConfig, TextCaseMode } from '../types/studio';
import { RAIN_PALETTES, rainColors, rainSettings, type RainSettings } from '../utils/rainStyle';
import { PColor, PSlider, PToggle, PaletteGrid, panelBox, panelBtn, panelH3, panelHint, panelInput } from './styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

export const RainPanel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const s = rainSettings(style);
  const set = (patch: Partial<RainSettings>) => onUpdateStyle({ rain: { ...s, ...patch } });
  const cur = rainColors(s);
  return (
    <div data-testid="rain-section">
      <div className={panelBox}>
        <h3 className={panelH3}>Colours</h3>
        <PaletteGrid
          label="rainlyrics palette"
          items={[...RAIN_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.dark, b: p.light })), { id: 'custom', label: 'Custom', a: cur.dark, b: cur.light }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PColor label="Dark" value={cur.dark} onChange={(v) => set({ ...cur, dark: v, palette: 'custom' })} />
          <PColor label="Light" value={cur.light} onChange={(v) => set({ ...cur, light: v, palette: 'custom' })} />
        </div>
        <PToggle label="Start on the light colour" checked={s.startLight} onChange={(v) => set({ startLight: v })} />
        <p className={panelHint}>The two colours swap on every word.</p>
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Words</h3>
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Line size" value={s.textSize} min={40} max={220} unit="%" onChange={(v) => set({ textSize: v })} />
          <PSlider label="Giant word size" value={s.bigSize} min={40} max={160} unit="%" onChange={(v) => set({ bigSize: v })} />
          <PSlider label="Giant lines up to" value={s.bigMaxWords} min={0} max={8} unit=" words" onChange={(v) => set({ bigMaxWords: Math.round(v) })} />
          <PSlider label="Film texture" value={s.film} min={0} max={100} unit="%" onChange={(v) => set({ film: v })} />
          <PSlider label="Last word giant" value={s.giantTail} min={0} max={100} unit="%" onChange={(v) => set({ giantTail: v })} />
          <PSlider label="Syllable fill" value={s.outline} min={0} max={100} unit="%" onChange={(v) => set({ outline: v })} />
        </div>
        <PToggle label='Word being sung shows as "win~"' checked={s.tilde} onChange={(v) => set({ tilde: v })} />
        <PToggle label="Held giant words stretch (ALLLLL)" checked={s.stretch} onChange={(v) => set({ stretch: v })} />
        <div className="space-y-1">
          <label htmlFor="rain-case" className="text-[11px] text-[var(--text-muted)]">
            Letter case (small lines)
          </label>
          <select
            id="rain-case"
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
        <p className={panelHint}>Write a line in CAPITALS to make it giant, one word per screen.</p>
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Effects</h3>
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Glitch" value={s.glitch} min={0} max={100} unit="%" onChange={(v) => set({ glitch: v })} />
          <PSlider label="Circle reveals" value={s.circles} min={0} max={100} unit="%" onChange={(v) => set({ circles: v })} />
          <PSlider label="Glow" value={s.glow} min={0} max={100} unit="%" onChange={(v) => set({ glow: v })} />
          <PSlider label="Vignette" value={s.vignette} min={0} max={100} unit="%" onChange={(v) => set({ vignette: v })} />
        </div>
        <PToggle label='"♪♪♪" in instrumental gaps' checked={s.notes} onChange={(v) => set({ notes: v })} />
        <PToggle label="Ring of words round the handle in long gaps" checked={s.ring} onChange={(v) => set({ ring: v })} />
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Watermark</h3>
        <input
          type="text"
          aria-label="rainlyrics watermark text"
          maxLength={64}
          value={s.wmText}
          onChange={(e) => set({ wmText: e.target.value })}
          placeholder="@yourhandle"
          className={panelInput}
        />
        <PSlider label="On giant words" value={s.wmChance} min={0} max={100} unit="%" onChange={(v) => set({ wmChance: v })} />
      </div>

      <div className={panelBox}>
        <div className="flex items-center justify-between gap-2">
          <span className={panelH3}>Random choices</span>
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3 h-3" /> Shuffle
          </button>
        </div>
        <p className={panelHint}>Which words get a circle, a glitch, the syllable fill or the handle is random but fixed, so the preview and the export match.</p>
      </div>
    </div>
  );
};
