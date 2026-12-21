/**
 * kenn v1 (draft) settings (Style tab). Every knob lives in `style.kennHark` (one Firestore field);
 * the watermark text is the shared top-level `watermarkText` (blank by default). Laid out for a
 * 360 px phone: two controls per row at most, no fixed widths.
 */
import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { KENN_DEFAULTS, kennHarkSettings, type KennAmount, type KennBigMode, type KennMix, type KennSettings } from '../utils/kennHarkStyle';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

const box = 'space-y-3 pt-4 border-t border-[var(--border-subtle)]';
const h3 = 'text-xs font-medium text-[var(--text-secondary)]';
const hint = 'text-[10.5px] leading-snug text-[var(--text-muted)]';
const smallBtn =
  'h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center justify-center gap-1';

function Slider(p: { label: string; value: number; min: number; max: number; step?: number; unit?: string; digits?: number; onChange: (v: number) => void }) {
  return (
    <div className="space-y-1 min-w-0">
      <div className="flex justify-between gap-1 text-[11px]">
        <span className="text-[var(--text-muted)] truncate">{p.label}</span>
        <span className="font-mono-time text-[var(--text-secondary)] shrink-0">
          {p.digits ? p.value.toFixed(p.digits) : Math.round(p.value)}
          {p.unit ?? ''}
        </span>
      </div>
      <input type="range" aria-label={p.label} min={p.min} max={p.max} step={p.step ?? 1} value={p.value} onChange={(e) => p.onChange(Number(e.target.value))} className="w-full studio-slider" />
    </div>
  );
}

function Toggle(p: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--text-secondary)] cursor-pointer">
      <span>{p.label}</span>
      <input type="checkbox" checked={p.checked} onChange={(e) => p.onChange(e.target.checked)} className="accent-[var(--accent)] w-4 h-4 rounded" />
    </label>
  );
}

function Color(p: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] min-w-0">
      <span className="truncate">{p.label}</span>
      <input type="color" value={p.value} onChange={(e) => p.onChange(e.target.value.toUpperCase())} className="w-8 h-7 shrink-0 rounded border border-[var(--border-subtle)] bg-transparent" aria-label={p.label} />
    </label>
  );
}

function Seg<T extends string>(p: { value: T; options: Array<[T, string]>; onChange: (v: T) => void; label: string }) {
  return (
    <div className="space-y-1 min-w-0">
      <span className="text-[11px] text-[var(--text-muted)]">{p.label}</span>
      <div className="grid gap-1 p-0.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)]" style={{ gridTemplateColumns: `repeat(${p.options.length}, minmax(0, 1fr))` }} role="radiogroup" aria-label={p.label}>
        {p.options.map(([v, l]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={p.value === v}
            onClick={() => p.onChange(v)}
            className={`h-7 px-1 rounded text-[10.5px] truncate ${p.value === v ? 'bg-[var(--accent)] text-black font-semibold' : 'text-[var(--text-secondary)]'}`}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

const AMOUNT: Array<[KennAmount, string]> = [
  ['off', 'Off'],
  ['some', 'Some'],
  ['all', 'All'],
];

export const KennHarkPanel: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const s = kennHarkSettings(style);
  const set = (patch: Partial<KennSettings>) => onUpdateStyle({ kennHark: { ...s, ...patch } });
  return (
    <div data-testid="kennhark-section">
      <div className={box}>
        <h3 className={h3}>Colours</h3>
        <p className={hint}>Two flat colours. The background flips on every new word and the text is always the other one.</p>
        <div className="grid grid-cols-2 gap-2.5">
          <Color label="Light" value={s.lightColor} onChange={(v) => set({ lightColor: v })} />
          <Color label="Dark" value={s.darkColor} onChange={(v) => set({ darkColor: v })} />
          <Color label="Script red" value={s.accentColor} onChange={(v) => set({ accentColor: v })} />
          <Toggle label="Start light" checked={s.startLight} onChange={(v) => set({ startLight: v })} />
        </div>
        <Seg label="Flip the background" value={s.flip} options={[['word', 'Every word'], ['line', 'Every line'], ['off', 'Never']]} onChange={(v) => set({ flip: v })} />
      </div>

      <div className={box}>
        <h3 className={h3}>Lines</h3>
        <Seg<KennMix>
          label="How lines show"
          value={s.mix}
          options={[['auto', 'Mix'], ['build', 'Build'], ['word', 'Word'], ['karaoke', 'Karaoke'], ['block', 'Block'], ['stack', 'Stack']]}
          onChange={(v) => set({ mix: v })}
        />
        <p className={hint}>Mix = the reference: lines building word by word, one word at a time, outlined karaoke, whole blocks and narrow stacks.</p>
        <div className="grid grid-cols-2 gap-2.5">
          <Slider label="Text size" value={s.textSize} min={50} max={160} unit="%" onChange={(v) => set({ textSize: v })} />
          <Slider label="Tracking" value={s.tracking} min={-10} max={10} step={0.5} digits={1} unit="%" onChange={(v) => set({ tracking: v })} />
          <Slider label="Height" value={s.position} min={20} max={80} step={0.5} digits={1} unit="%" onChange={(v) => set({ position: v })} />
          <Seg label="Stretch-in" value={s.stretchIn} options={AMOUNT} onChange={(v) => set({ stretchIn: v })} />
        </div>
      </div>

      <div className={box}>
        <h3 className={h3}>Giant words</h3>
        <Seg<KennBigMode> label="Giant words" value={s.bigMode} options={[['auto', 'Short lines'], ['off', 'Never'], ['all', 'Every word']]} onChange={(v) => set({ bigMode: v })} />
        <div className="grid grid-cols-2 gap-2.5">
          <Slider label="Max words" value={s.bigMaxWords} min={1} max={3} onChange={(v) => set({ bigMaxWords: v })} />
          <Slider label="Size" value={s.bigSize} min={50} max={120} unit="%" onChange={(v) => set({ bigSize: v })} />
          <Slider label="Letter width" value={s.bigWidth} min={30} max={100} step={0.5} digits={1} unit="%" onChange={(v) => set({ bigWidth: v })} />
          <Toggle label="Build by syllable" checked={s.chunkReveal} onChange={(v) => set({ chunkReveal: v })} />
        </div>
        <div className="grid grid-cols-2 gap-2.5">
          <Seg label="Zoom echo" value={s.echo} options={AMOUNT} onChange={(v) => set({ echo: v })} />
          <Seg label="Split" value={s.split} options={AMOUNT} onChange={(v) => set({ split: v })} />
          <Seg label="Red script" value={s.script} options={AMOUNT} onChange={(v) => set({ script: v })} />
        </div>
      </div>

      <div className={box}>
        <h3 className={h3}>Texture & cuts</h3>
        <div className="grid grid-cols-2 gap-2.5">
          <Slider label="Dust & scratches" value={s.grunge} min={0} max={200} unit="%" onChange={(v) => set({ grunge: v })} />
          <Slider label="Smear" value={s.smear} min={0} max={200} unit="%" onChange={(v) => set({ smear: v })} />
        </div>
        <Toggle label="Circle wipes" checked={s.circleWipe} onChange={(v) => set({ circleWipe: v })} />
      </div>

      <div className={box}>
        <h3 className={h3}>Watermark</h3>
        <p className={hint}>Type your handle in Watermark below. Blank = nothing shows.</p>
        <Seg label="Show it" value={s.wmPlace} options={[['big', 'Under giant words'], ['always', 'Always']]} onChange={(v) => set({ wmPlace: v })} />
      </div>

      <div className="pt-4">
        <button type="button" className={`${smallBtn} w-full h-9`} onClick={() => onUpdateStyle({ kennHark: { ...KENN_DEFAULTS } })} data-testid="kennhark-reset">
          <RotateCcw className="w-3.5 h-3.5" /> Reset kenn v1 (draft) settings
        </button>
      </div>
    </div>
  );
};
