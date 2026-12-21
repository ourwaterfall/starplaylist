/**
 * dhan lyrics v1 settings (Style tab). Every knob lives in `style.dhan` (one Firestore field).
 */
import React from 'react';
import { Shuffle } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { DHAN_PALETTES, dhanColors, dhanSettings, type DhanSettings } from '../utils/dhanStyle';
import { PColor, PSlider, PToggle, PaletteGrid, panelBox, panelBtn, panelH3, panelHint } from './styleControls';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

export const DhanPanel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const s = dhanSettings(style);
  const set = (patch: Partial<DhanSettings>) => onUpdateStyle({ dhan: { ...s, ...patch } });
  const cur = dhanColors(s);
  return (
    <div data-testid="dhan-section">
      <div className={panelBox}>
        <h3 className={panelH3}>Colours ({DHAN_PALETTES.length} combos)</h3>
        <PaletteGrid
          label="dhan lyrics colours"
          items={[...DHAN_PALETTES.map((p) => ({ id: p.id, label: p.label, a: p.a, b: p.b })), { id: 'custom', label: 'Custom', a: cur.a, b: cur.b }]}
          value={s.palette}
          onPick={(id) => set({ palette: id })}
        />
        <div className="grid grid-cols-2 gap-3">
          <PColor label="Bright colour" value={cur.a} onChange={(v) => set({ ...cur, a: v, palette: 'custom' })} />
          <PColor label="Dark colour" value={cur.b} onChange={(v) => set({ ...cur, b: v, palette: 'custom' })} />
        </div>
        <PToggle label="First line on the bright colour" checked={s.startBright} onChange={(v) => set({ startBright: v })} />
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Words</h3>
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Line size" value={s.textSize} min={40} max={220} unit="%" onChange={(v) => set({ textSize: v })} />
          <PSlider label="Giant size" value={s.bigSize} min={40} max={140} unit="%" onChange={(v) => set({ bigSize: v })} />
          <PSlider label="Two-word lines giant" value={s.giant} min={0} max={100} unit="%" onChange={(v) => set({ giant: v })} />
          <PSlider label="Outlined pairs" value={s.pair} min={0} max={100} unit="%" onChange={(v) => set({ pair: v })} />
          <PSlider label="Top-left stacks" value={s.stack} min={0} max={100} unit="%" onChange={(v) => set({ stack: v })} />
          <PSlider label="Scattered words" value={s.scatter} min={0} max={100} unit="%" onChange={(v) => set({ scatter: v })} />
        </div>
        <PToggle label="Repeated lines come back in CAPS" checked={s.repeatCaps} onChange={(v) => set({ repeatCaps: v })} />
        <PToggle label="Held giant words play with their letters" checked={s.letterPlay} onChange={(v) => set({ letterPlay: v })} />
      </div>

      <div className={panelBox}>
        <h3 className={panelH3}>Motion and texture</h3>
        <div className="grid grid-cols-2 gap-3">
          <PSlider label="Word blur-in" value={s.blurMs} min={0} max={400} unit=" ms" onChange={(v) => set({ blurMs: v })} />
          <PSlider label="Drop motion blur" value={s.motionBlur} min={0} max={100} unit="%" onChange={(v) => set({ motionBlur: v })} />
          <PSlider label="Slow push in" value={s.push} min={0} max={100} unit="%" onChange={(v) => set({ push: v })} />
          <PSlider label="Tone breathing" value={s.breathe} min={0} max={100} unit="%" onChange={(v) => set({ breathe: v })} />
          <PSlider label="Grain" value={s.grain} min={0} max={100} unit="%" onChange={(v) => set({ grain: v })} />
          <PSlider label="Glow" value={s.glow} min={0} max={100} unit="%" onChange={(v) => set({ glow: v })} />
        </div>
        <PToggle label="Fade to black at the end" checked={s.fadeOut} onChange={(v) => set({ fadeOut: v })} />
        <p className={panelHint}>Nothing flashes: the breathing and grain are slow and soft, and keep every frame alive.</p>
      </div>

      <div className={panelBox}>
        <div className="flex items-center justify-between gap-2">
          <h3 className={panelH3}>Layout picks</h3>
          <button type="button" className={panelBtn} onClick={() => set({ seed: Math.floor(Math.random() * 99999) })}>
            <Shuffle className="w-3.5 h-3.5" /> Shuffle
          </button>
        </div>
        <p className={panelHint}>Shuffle re-picks which lines go giant, stack or scatter.</p>
      </div>
    </div>
  );
};
