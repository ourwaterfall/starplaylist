import React, { useMemo } from 'react';
import { Layers } from 'lucide-react';
import { summarize } from '../../utils/batchImport/queueModel';
import { useBatchState } from './useBatchQueue';

/** Header button: opens Batch uploads from any screen; a ring shows the whole batch's progress. */
export const BatchQueueButton: React.FC<{ onOpen: () => void; active?: boolean }> = ({ onOpen, active }) => {
  const state = useBatchState();
  const s = useMemo(() => summarize(state.items), [state.items]);
  const working = s.running + s.waiting;
  const label = working
    ? `Batch uploads: ${s.done} of ${s.total} done, ${s.pct}%`
    : s.failed
      ? `Batch uploads: ${s.failed} failed`
      : 'Batch uploads';
  const r = 12;
  const c = 2 * Math.PI * r;
  const badge = working || s.failed;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      title={label}
      aria-current={active ? 'page' : undefined}
      data-testid="batch-queue-button"
      className={`relative mr-1 w-9 h-9 inline-flex items-center justify-center rounded-md hover:bg-[var(--bg-surface-hover)] shrink-0 ${active ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`}
    >
      {working > 0 && (
        <svg className="absolute inset-0 m-auto -rotate-90" width="30" height="30" viewBox="0 0 30 30" aria-hidden="true">
          <circle cx="15" cy="15" r={r} fill="none" stroke="var(--border-subtle)" strokeWidth="2" />
          <circle cx="15" cy="15" r={r} fill="none" stroke="var(--accent)" strokeWidth="2" strokeDasharray={c} strokeDashoffset={c * (1 - s.pct / 100)} strokeLinecap="round" />
        </svg>
      )}
      <Layers className={`w-[18px] h-[18px] ${working ? 'text-[var(--accent)]' : ''}`} />
      {badge > 0 && (
        <span className={`absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full text-[10px] font-semibold leading-4 text-center ${working ? 'bg-[var(--accent)] text-[var(--accent-ink)]' : 'bg-[var(--danger)] text-white'}`}>
          {badge}
        </span>
      )}
    </button>
  );
};
