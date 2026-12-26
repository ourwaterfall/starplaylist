import React, { useEffect, useState } from 'react';
import {
  CATEGORY_LABEL,
  FREE_SOURCES,
  isSourceOn,
  moveAsr,
  orderedAsr,
  SOURCE_BY_ID,
  sourceStatus,
  STATUS_LABEL,
  type FreeSourceId,
  type FreeSourcePrefs,
  type SourceStatus,
  type SttCategory,
} from '../utils/sttProviders';
import { loadSttStatus, type SttStatusSnapshot } from '../utils/sttStatus';

export interface FreeModelsListProps {
  prefs: FreeSourcePrefs;
  onChange: (next: FreeSourcePrefs) => void;
  disabled?: boolean;
}

const STATUS_CLASS: Record<SourceStatus, string> = {
  ready: 'text-emerald-400',
  'needs-key': 'text-amber-400',
  'needs-redeploy': 'text-amber-400',
  busy: 'text-sky-400',
  limit: 'text-rose-400',
  off: 'text-[var(--text-muted)]',
};

/**
 * Settings → Transcription → Models (2026-12-26): every free source with its status, a switch,
 * and (speech to text) its order. Collapsed by default; one row per source, sized for a 360 px phone.
 */
export const FreeModelsList: React.FC<FreeModelsListProps> = ({ prefs, onChange, disabled }) => {
  const [open, setOpen] = useState(false);
  const [snap, setSnap] = useState<SttStatusSnapshot | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    loadSttStatus()
      .then((s) => alive && setSnap(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open]);
  const ctx = snap?.ctx || {};
  const asrOrder = orderedAsr(prefs);
  const toggle = (id: FreeSourceId) => onChange({ ...prefs, enabled: { ...prefs.enabled, [id]: !isSourceOn(prefs, id) } });
  const readyCount = FREE_SOURCES.filter((s) => s.category === 'asr' && sourceStatus(s, prefs, ctx) === 'ready').length;
  const groups: SttCategory[] = ['asr', 'separation', 'songid', 'lyrics'];
  return (
    <div className="rounded-lg border border-[var(--border)]" data-testid="free-models-list">
      <button type="button" className="w-full flex items-center justify-between gap-2 px-2 py-1.5 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span className="font-medium">Models</span>
        <span className="text-[var(--text-muted)] truncate">
          {readyCount} speech-to-text ready · {prefs.parallel} listen at once {open ? '▴' : '▾'}
        </span>
      </button>
      {open && (
        <div className="px-2 pb-2 space-y-2">
          <label className="flex items-center justify-between gap-2">
            <span className="text-[var(--text-muted)]">Models that hear each part together</span>
            <select className="ui-field !h-7 text-xs w-16" aria-label="Models at once" value={prefs.parallel} disabled={disabled} onChange={(e) => onChange({ ...prefs, parallel: Number(e.target.value) })}>
              {[1, 2, 3, 4].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {snap?.gemini?.models?.length ? (
            <p className="text-[var(--text-muted)] leading-snug break-words">
              Gemini rotation: {snap.gemini.models.map((m) => `${m.model}${m.status === 'limit' ? ' (limit reached)' : ''}`).join(' → ')}
            </p>
          ) : null}
          {groups.map((g) => {
            const rows = g === 'asr' ? asrOrder.map((id) => SOURCE_BY_ID[id]) : FREE_SOURCES.filter((s) => s.category === g);
            return (
              <div key={g} className="space-y-1">
                <div className="text-[var(--text-muted)] uppercase tracking-wide text-[10px]">{CATEGORY_LABEL[g]}</div>
                <ul className="space-y-1">
                  {rows.map((s, i) => {
                    const st = sourceStatus(s, prefs, ctx);
                    return (
                      <li key={s.id} className="flex items-start gap-1.5 min-w-0" data-testid={`model-row-${s.id}`}>
                        <input type="checkbox" className="mt-0.5 shrink-0" checked={isSourceOn(prefs, s.id)} disabled={disabled} onChange={() => toggle(s.id)} aria-label={s.label} />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline gap-1.5 min-w-0">
                            <span className="truncate">{s.label}</span>
                            <span className={`shrink-0 text-[10px] ${STATUS_CLASS[st]}`}>{STATUS_LABEL[st]}</span>
                          </div>
                          <div className="text-[10px] text-[var(--text-muted)] leading-snug line-clamp-2">{s.detail}</div>
                        </div>
                        {g === 'asr' && (
                          <div className="flex flex-col shrink-0">
                            <button type="button" className="px-1 leading-none disabled:opacity-30" aria-label={`Move ${s.label} up`} disabled={disabled || i === 0} onClick={() => onChange(moveAsr(prefs, s.id as never, -1))}>
                              ▲
                            </button>
                            <button type="button" className="px-1 leading-none disabled:opacity-30" aria-label={`Move ${s.label} down`} disabled={disabled || i === rows.length - 1} onClick={() => onChange(moveAsr(prefs, s.id as never, 1))}>
                              ▼
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
          <p className="text-[10px] text-[var(--text-muted)] leading-snug">
            “needs free key”: add it under Settings → API keys. Hugging Face Spaces use each visitor’s own free GPU minutes, so they can be busy; the next model then steps in.
          </p>
        </div>
      )}
    </div>
  );
};
