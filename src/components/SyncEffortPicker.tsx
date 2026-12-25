import React from 'react';
import { Crown, Gauge, Zap } from 'lucide-react';
import { estimateSyncSeconds, formatApproxDuration, maxExtraSeconds, powerfulExtraSeconds, SYNC_EFFORT_LABELS, type SyncEffort } from '../utils/syncSettings';

/**
 * The sync effort choice (Dec 2026; 5x effort 2026-12-24): "Normal (6 AI passes)", "Powerful (12 AI passes + close-up)" or "Ultra Max (24 AI passes · 2 rounds)"; was "Most powerful (3x
 * effort)". Shown when audio is imported and in the sync settings; the choice is remembered on
 * this device. `durationSec` (when known) turns the estimate into real numbers for this clip.
 */
export const SyncEffortPicker: React.FC<{
  value: SyncEffort;
  onChange: (v: SyncEffort) => void;
  durationSec?: number | null;
  disabled?: boolean;
  label?: string;
}> = ({ value, onChange, durationSec, disabled, label = 'Sync effort' }) => {
  const known = typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0;
  const extra = known ? powerfulExtraSeconds(durationSec) : null;
  const opts: Array<{ id: SyncEffort; icon: React.ReactNode; hint: string }> = [
    {
      id: 'fastest',
      icon: <Zap className="w-4 h-4" />,
      hint: known ? `Every model votes + audio re-timing · ${formatApproxDuration(estimateSyncSeconds(durationSec, 'fastest'))}` : 'Every model votes + audio re-timing',
    },
    {
      id: 'powerful',
      icon: <Gauge className="w-4 h-4" />,
      hint: extra !== null ? `Twice the AI passes, close-up on every line · ${formatApproxDuration(extra)} more` : 'Twice the AI passes, close-up on every line · about 2x as long',
    },
    {
      id: 'max',
      icon: <Crown className="w-4 h-4" />,
      hint: known
        ? `Double song check, 4x the AI passes, 2 deep-sync rounds · ${formatApproxDuration(maxExtraSeconds(durationSec))} more`
        : 'Double song check, 4x the AI passes, 2 deep-sync rounds · about 5x as long',
    },
  ];
  return (
    <div>
      <div className="text-xs font-medium text-[var(--text-secondary)] mb-1.5" id="sync-effort-label">
        {label}
      </div>
      <div role="radiogroup" aria-labelledby="sync-effort-label" className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {opts.map((o) => {
          const on = value === o.id;
          const L = SYNC_EFFORT_LABELS[o.id];
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={disabled}
              onClick={() => onChange(o.id)}
              data-effort={o.id}
              className={`relative text-left rounded-xl border px-3 py-2.5 min-h-[44px] transition-[border-color,background-color,box-shadow] disabled:opacity-50 ${
                on
                  ? 'border-[color-mix(in_srgb,var(--accent)_70%,transparent)] bg-[var(--accent-soft)] text-[var(--text-primary)] shadow-[0_0_22px_-10px_var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)]'
              }`}
            >
              <span className="flex items-center gap-1.5 text-[13px] font-semibold">
                <span className={on ? 'text-[var(--accent)]' : ''}>{o.icon}</span>
                {L.title}
              </span>
              <span className="block mt-0.5 text-[11px] font-medium text-[var(--text-secondary)]">({L.sub})</span>
              <span className="block mt-0.5 text-[11px] leading-snug text-[var(--text-muted)]">{o.hint}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
