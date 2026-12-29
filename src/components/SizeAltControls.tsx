/**
 * Text size alternator settings for ourplaylist v2 (the gear of its effect row), drawn from the same
 * control list Primo v2's effect picker uses (sizeAlternator.ts), so both styles offer the same
 * settings. Values are saved in `style.ourplaylist2.sizeAlt`.
 */
import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { PSeg, PSlider, panelHint } from './styleControls';
import { SIZE_ALT_CTLS, SIZE_ALT_NOTE, sizeAltReset, sizeAltWith, type SizeAltCtl, type SizeAltSettings } from '../utils/sizeAlternator';

function Ctl(p: { s: SizeAltSettings; c: SizeAltCtl; onChange: (v: SizeAltSettings) => void }) {
  const { s, c } = p;
  const v = s[c.field];
  const set = (x: unknown) => p.onChange(sizeAltWith(s, c.field, x));
  if (c.t === 'slider') return <PSlider label={c.label} value={Number(v)} min={c.min ?? 0} max={c.max ?? 100} step={c.step} unit={c.unit} digits={c.digits} onChange={set} />;
  return <PSeg<string> label={c.label} value={String(v)} options={c.options ?? []} onChange={set} />;
}

export function SizeAltControls(p: { value: SizeAltSettings; onChange: (v: SizeAltSettings) => void }) {
  const [open, setOpen] = useState(false);
  const s = p.value;
  return (
    <div data-testid="op2-sizealt" className="space-y-3">
      {SIZE_ALT_CTLS.filter((c) => !c.adv).map((c) => (
        <Ctl key={c.field} s={s} c={c} onChange={p.onChange} />
      ))}
      <div data-testid="op2-sizealt-advanced" className="rounded-md border border-[var(--border-subtle)]/70">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-full min-h-9 px-2.5 flex items-center justify-between gap-2 text-left text-[11.5px] text-[var(--text-secondary)]">
          <span>Advanced</span>
          <ChevronDown className={`w-3.5 h-3.5 shrink-0 text-[var(--text-muted)] transition-transform ${open ? '' : '-rotate-90'}`} aria-hidden="true" />
        </button>
        <div hidden={!open} className="px-2.5 pb-2.5 space-y-3">
          {SIZE_ALT_CTLS.filter((c) => c.adv).map((c) => (
            <Ctl key={c.field} s={s} c={c} onChange={p.onChange} />
          ))}
          <button type="button" className="text-[11px] underline text-[var(--text-secondary)]" onClick={() => p.onChange(sizeAltReset(s))}>
            Reset Text size alternator settings
          </button>
          <p className={panelHint}>{SIZE_ALT_NOTE}</p>
        </div>
      </div>
    </div>
  );
}
