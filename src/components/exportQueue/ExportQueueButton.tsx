import React, { useMemo } from 'react';
import { ListVideo } from 'lucide-react';
import { exportQueue } from '../../utils/exportQueue/browserQueue';
import { summarize } from '../../utils/exportQueue/queueModel';
import { useQueueState } from './useExportQueue';

/** Header button: opens the export queue from any screen; a ring shows the running export's progress. */
export const ExportQueueButton: React.FC<{ hideWhenIdle?: boolean }> = ({ hideWhenIdle = false }) => {
  const state = useQueueState();
  const s = useMemo(() => summarize(state), [state]);
  const pct = s.running?.progressPct ?? 0;
  const badge = s.pending || s.unseenDone;
  const label = s.pending
    ? `Export queue: ${s.pending} in progress${s.running ? `, ${pct}%` : ''}`
    : s.unseenDone
      ? `Export queue: ${s.unseenDone} ready`
      : 'Export queue';
  if (hideWhenIdle && !s.running && !badge) return null;
  const r = 12;
  const c = 2 * Math.PI * r;
  return (
    <button
      type="button"
      onClick={() => exportQueue().togglePanel()}
      aria-label={label}
      title={label}
      className="relative w-10 h-10 inline-flex items-center justify-center rounded-full hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] shrink-0"
    >
      {s.running && (
        <svg className="absolute inset-0 m-auto -rotate-90" width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
          <circle cx="15" cy="15" r={r} fill="none" stroke="var(--border-subtle)" strokeWidth="2" />
          <circle cx="15" cy="15" r={r} fill="none" stroke="var(--accent)" strokeWidth="2" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} strokeLinecap="round" />
        </svg>
      )}
      <ListVideo className={`w-[18px] h-[18px] ${s.running ? 'text-[var(--accent)]' : ''}`} />
      {badge > 0 && (
        <span
          className={`absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full text-[11px] font-semibold leading-4 text-center ${
            s.pending ? 'bg-[var(--accent)] text-[var(--accent-ink)]' : 'bg-[var(--success)] text-black'
          }`}
        >
          {badge}
        </span>
      )}
    </button>
  );
};
