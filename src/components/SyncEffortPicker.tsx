import React from 'react';
import { Crown, Gauge, Zap } from 'lucide-react';
import { estimateSyncSeconds, formatApproxDuration, maxExtraSeconds, powerfulExtraSeconds, SYNC_EFFORT_LABELS, type SyncEffort } from '../utils/syncSettings';

/**
 * The sync effort choice (Dec 2026): "Fastest (normal effort)", "Powerful (3x effort)" or "Ultra Max (10x effort)"; was "Most powerful (3x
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
      hint: known ? `Normal sync · ${formatApproxDuration(estimateSyncSeconds(durationSec, 'fastest'))}` : 'Normal sync pipeline',
    },
    {
      id: 'powerful',
      icon: <Gauge className="w-4 h-4" />,
      hint: extra !== null ? `Every model + deep sync · ${formatApproxDuration(extra)} more` : 'Every model + deep sync · about 3x as long',
    },
    {
      id: 'max',
      icon: <Crown className="w-4 h-4" />,
      hint: known
        ? `Double song check, close-up on every line, 2 deep-sync rounds · ${formatApproxDuration(maxExtraSeconds(durationSec))} more`
        : 'Double song check, close-up on every line, 2 deep-sync rounds · about 10x as long',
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
