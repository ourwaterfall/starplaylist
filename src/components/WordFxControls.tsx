/**
 * Word effects controls (ourplaylist v2, Style tab > Effects): Word Extend, Word Pop and Liquid
 * Drops. Each is a switch with its full settings beneath it when on; all three are off by default.
 * The settings live in the style's own nested field (`set` writes them), ranges from WORD_FX_RANGES.
 */
import React from 'react';
import { WORD_FX_RANGES, type WordExtendDir, type WordExtendMode, type WordFxColorMode, type WordFxSettings, type WordFxTrigger, type WordPopShape } from '../utils/wordFx';
import { PColor, PSection, PSeg, PSlider, PToggle, panelHint } from './styleControls';

type NumKey = keyof typeof WORD_FX_RANGES;
const STEP: Partial<Record<NumKey, number>> = { wxMinSec: 0.05, wxRise: 0.05, wpDuration: 0.05 };
const Grid: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="grid grid-cols-2 gap-3">{children}</div>;
const TRIGGERS = (long: string): Array<[WordFxTrigger, string]> => [
  ['long', long],
  ['big', 'Big words'],
  ['all', 'All words'],
];

export function WordFxControls(p: { s: WordFxSettings; set: (patch: Partial<WordFxSettings>) => void; order?: number }) {
  const { s, set } = p;
  const sl = (k: NumKey, label: string, unit = '', digits?: number) => {
    const [min, max] = WORD_FX_RANGES[k];
    return <PSlider key={k} label={label} value={s[k] as number} min={min} max={max} step={STEP[k] ?? 1} unit={unit} digits={digits} onChange={(v) => set({ [k]: v } as Partial<WordFxSettings>)} />;
  };
  return (
    <PSection group="effects" title="Word effects" order={p.order ?? 19} testId="wordfx-section" keywords="word extend echo stretch pop burst liquid drops drip">
      <PToggle label="Word Extend" hint="A held word stays put while echoes trail out and glide away." checked={s.wxOn} onChange={(v) => set({ wxOn: v })}>
        <PSeg<WordExtendMode> label="Copies of" value={s.wxMode} options={[['echo', 'Whole word'], ['letters', 'Last letter']]} onChange={(v) => set({ wxMode: v })} />
        <PSeg<WordExtendDir> label="Trails to" value={s.wxDirection} options={[['left', 'Left'], ['right', 'Right'], ['both', 'Both']]} onChange={(v) => set({ wxDirection: v })} />
        <PSeg<WordFxTrigger> label="On" value={s.wxTrigger} options={TRIGGERS('Long words')} onChange={(v) => set({ wxTrigger: v })} />
        <Grid>
          {sl('wxOpacity', 'Opacity', '%')}
          {sl('wxCount', 'Copies')}
          {sl('wxSpacing', 'Spacing', '%')}
          {sl('wxSpeed', 'Glide speed', '%')}
          {sl('wxFalloff', 'Fade toward tail', '%')}
          {sl('wxRise', 'Stretch-out time', ' s', 2)}
          {s.wxTrigger === 'long' ? sl('wxMinSec', 'Long = held at least', ' s', 2) : null}
        </Grid>
      </PToggle>
      <PToggle label="Word Pop" hint="Big words pop and burst out of the text." checked={s.wpOn} onChange={(v) => set({ wpOn: v })}>
        <PSeg<WordFxTrigger> label="On" value={s.wpTrigger} options={TRIGGERS('Long words')} onChange={(v) => set({ wpTrigger: v })} />
        <PSeg<WordPopShape> label="Burst" value={s.wpShape} options={[['streaks', 'Streaks'], ['dots', 'Dots'], ['both', 'Both']]} onChange={(v) => set({ wpShape: v })} />
        <Grid>
          {sl('wpStrength', 'Pop strength', '%')}
          {sl('wpCount', 'Particles')}
          {sl('wpSize', 'Burst size', '%')}
          {sl('wpDuration', 'Duration', ' s', 2)}
        </Grid>
        <PToggle label="Shockwave ring" checked={s.wpRing} onChange={(v) => set({ wpRing: v })} />
        <PSeg<WordFxColorMode> label="Burst colour" value={s.wpColorMode} options={[['text', 'Text colour'], ['custom', 'Own colour']]} onChange={(v) => set({ wpColorMode: v })} />
        {s.wpColorMode === 'custom' ? <PColor label="Burst colour" value={s.wpColor} onChange={(v) => set({ wpColor: v })} /> : null}
      </PToggle>
      <PToggle label="Liquid Drops" hint="Drips ooze from the letter bottoms and fall." checked={s.ldOn} onChange={(v) => set({ ldOn: v })}>
        <PSeg<WordFxTrigger> label="On" value={s.ldTrigger} options={TRIGGERS('Long words')} onChange={(v) => set({ ldTrigger: v })} />
        <Grid>
          {sl('ldAmount', 'Amount', '%')}
          {sl('ldLength', 'Drip length', '%')}
          {sl('ldSpeed', 'Speed', '%')}
          {sl('ldGoo', 'Gooeyness', '%')}
          {sl('ldSize', 'Size', '%')}
        </Grid>
        <PToggle label="Drops fall" checked={s.ldFall} onChange={(v) => set({ ldFall: v })} />
        <PSeg<WordFxColorMode> label="Drip colour" value={s.ldColorMode} options={[['text', 'Text colour'], ['custom', 'Own colour']]} onChange={(v) => set({ ldColorMode: v })} />
        {s.ldColorMode === 'custom' ? <PColor label="Drip colour" value={s.ldColor} onChange={(v) => set({ ldColor: v })} /> : null}
        <p className={panelHint}>Drips leave real letter bottoms (stems and round letters) and follow the colour swaps.</p>
      </PToggle>
    </PSection>
  );
}
