/**
 * "Effects" card at the top of every style's settings: one on / off switch per effect the style has
 * (each drives settings the style already has, see styleEffects.ts) and "Reset all effects", which
 * puts the style's whole look back to its reference defaults while keeping the user's own text,
 * photos, CD image, clips and uploaded font.
 */
import React, { useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { LyricStyleConfig } from '../types/studio';
import { effectIsOn, effectPatch, effectsFor, resetStyleLookPatch } from '../utils/styleEffects';

interface Props {
  style: LyricStyleConfig;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
}

/** A large, thumb-friendly on / off switch row. */
export function EffectSwitch(p: { label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={p.checked}
      aria-label={p.label}
      onClick={() => p.onChange(!p.checked)}
      className="w-full min-h-11 py-1.5 flex items-center justify-between gap-3 text-left rounded-md"
    >
      <span className="min-w-0">
        <span className="block text-xs font-medium text-[var(--text-secondary)]">{p.label}</span>
        <span className="block text-[10.5px] leading-snug text-[var(--text-muted)]">{p.hint}</span>
      </span>
      <span
        aria-hidden="true"
        className={`relative shrink-0 w-10 h-6 rounded-full border transition-colors ${
          p.checked ? 'bg-[var(--accent)] border-[var(--accent)]' : 'bg-[var(--bg-input)] border-[var(--border-subtle)]'
        }`}
      >
        <span className={`absolute top-0.5 w-[18px] h-[18px] rounded-full bg-white shadow transition-all ${p.checked ? 'left-[18px]' : 'left-0.5'}`} />
      </span>
    </button>
  );
}

export const StyleEffectsCard: React.FC<Props> = ({ style, onUpdateStyle }) => {
  const [confirm, setConfirm] = useState(false);
  const [open, setOpen] = useState(true);
  const effects = effectsFor(style.animationStyle);
  if (effects.length === 0) return null;
  const onCount = effects.filter((e) => effectIsOn(style, e)).length;
  return (
    <div className="space-y-2 pt-4 border-t border-[var(--border-subtle)]" data-testid="style-effects">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="w-full min-h-9 flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium text-[var(--text-secondary)]">Effects</h3>
        <span className="text-[10.5px] text-[var(--text-muted)]">
          {onCount} of {effects.length} on · {open ? 'Hide' : 'Show'}
        </span>
      </button>
      {open && (
        <>
          <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">Switch effects on or off. Turning one back on brings back its last setting.</p>
          <div className="divide-y divide-[var(--border-subtle)]">
            {effects.map((e) => (
              <EffectSwitch key={e.id} label={e.label} hint={e.hint} checked={effectIsOn(style, e)} onChange={(v) => onUpdateStyle(effectPatch(style, e, v))} />
            ))}
          </div>
          {confirm ? (
            <div className="space-y-1.5">
              <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">
                Every effect, colour, size and motion setting of this style goes back to the reference look. Your lyrics, typed watermark and text, photos, CD image, videos and
                uploaded font stay.
              </p>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setConfirm(false);
                    onUpdateStyle(resetStyleLookPatch(style));
                  }}
                  className="flex-1 h-10 rounded-md bg-[var(--danger)]/15 border border-[var(--danger)]/50 text-xs font-medium text-[var(--danger)]"
                >
                  Reset all effects
                </button>
                <button
                  type="button"
                  onClick={() => setConfirm(false)}
                  className="h-10 px-4 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs text-[var(--text-secondary)]"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirm(true)}
              className="w-full h-10 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Reset all effects
            </button>
          )}
        </>
      )}
    </div>
  );
};
