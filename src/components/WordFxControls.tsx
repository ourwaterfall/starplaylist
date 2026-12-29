/**
 * Word explode / Closing bars settings for ourplaylist v2 (the gear of each effect row), drawn from
 * the same control list Primo v2's effect picker uses (wordFx.ts), so both styles offer the same
 * settings. Values are saved in `style.ourplaylist2.wordFx`.
 */
import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { PColor, PSeg, PSlider, PToggle, panelHint } from './styleControls';
import { SPLIT_CTLS, SPLIT_DEFAULTS, VBARS_CTLS, VBARS_DEFAULTS, WORD_EXPLODE_CTLS, WORD_EXPLODE_DEFAULTS, wordFxCtlValue, wordFxSettings, wordFxWith, type WordFxCtl, type WordFxSettings } from '../utils/wordFx';

function Ctl(p: { fx: WordFxSettings; c: WordFxCtl; onChange: (v: WordFxSettings) => void }) {
  const { fx, c } = p;
  if (c.when && !c.when(fx)) return null;
  const v = wordFxCtlValue(fx, c);
  const set = (x: unknown) => p.onChange(wordFxWith(fx, c, x));
  if (c.t === 'slider') return <PSlider label={c.label} value={Number(v)} min={c.min ?? 0} max={c.max ?? 100} step={c.step} unit={c.unit} digits={c.digits} onChange={set} />;
  if (c.t === 'seg') return <PSeg<string> label={c.label} value={String(v)} options={c.options ?? []} onChange={set} />;
  if (c.t === 'color') return <PColor label={c.label} value={String(v)} onChange={set} />;
  return <PToggle label={c.label} checked={Boolean(v)} onChange={set} />;
}

function Advanced(p: { children: React.ReactNode; testId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div data-testid={p.testId} className="rounded-md border border-[var(--border-subtle)]/70">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-full min-h-9 px-2.5 flex items-center justify-between gap-2 text-left text-[11.5px] text-[var(--text-secondary)]">
        <span>Advanced</span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
      </button>
      <div hidden={!open} className="px-2.5 pb-2.5 space-y-3">
        {p.children}
      </div>
    </div>
  );
}

export function WordFxControls(p: { part: 'explode' | 'bars' | 'split'; value: WordFxSettings; onChange: (v: WordFxSettings) => void }) {
  const ctls = p.part === 'explode' ? WORD_EXPLODE_CTLS : p.part === 'split' ? SPLIT_CTLS : VBARS_CTLS;
  const fx = p.value;
  const reset = () =>
    p.onChange(
      wordFxSettings(
        p.part === 'explode'
          ? { ...fx, explode: { ...WORD_EXPLODE_DEFAULTS, on: fx.explode.on } }
          : p.part === 'split'
            ? { ...fx, split: { ...SPLIT_DEFAULTS, on: fx.split.on } }
            : { ...fx, bars: { ...VBARS_DEFAULTS, on: fx.bars.on } }
      )
    );
  return (
    <div data-testid={`op2-wordfx-${p.part}`} className="space-y-3">
      {ctls.filter((c) => !c.adv).map((c) => (
        <Ctl key={`${c.group}.${c.field}`} fx={fx} c={c} onChange={p.onChange} />
      ))}
      <Advanced testId={`op2-wordfx-${p.part}-advanced`}>
        {ctls.filter((c) => c.adv).map((c) => (
          <Ctl key={`${c.group}.${c.field}`} fx={fx} c={c} onChange={p.onChange} />
        ))}
        <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={reset}>
          Reset {p.part === 'explode' ? 'Word explode' : p.part === 'split' ? 'Split big word' : 'Closing bars'} settings
        </button>
        <p className={panelHint}>Symbols come back when both Word explode and Closing bars are off, or when "Hide symbols while these effects are on" is off. Preview = export.</p>
      </Advanced>
    </div>
  );
}
