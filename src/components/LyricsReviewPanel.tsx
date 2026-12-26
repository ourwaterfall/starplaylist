/**
 * "AI Review & Fix" live panel: the agent's steps, a streaming log of what it finds and fixes, a
 * word-level diff (added in green, fixed in amber with the old word struck through, removed struck
 * through), and the report card with Undo all / undo per fix. Clicking a change jumps the preview to it.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Check, CircleDashed, Loader2, Minus, ShieldCheck, Sparkles, Undo2, X } from 'lucide-react';
import { diffView, fmtClock, fmtTime, type ReviewFix } from '../utils/lyricsReview';
import { fixCounts, pct, reviewStepsFor, type ReviewPanelState } from '../utils/lyricsReviewState';

export interface LyricsReviewPanelProps {
  state: ReviewPanelState;
  onCancel: () => void;
  onClose: () => void;
  onUndoAll: () => void;
  onUndoFix: (fix: ReviewFix) => void;
  onJump: (timeSec: number, lineId?: string) => void;
}

const TONE: Record<string, string> = {
  info: 'text-[var(--text-muted)]',
  found: 'text-[#f5b84a]',
  fix: 'text-[#4ade80]',
  warn: 'text-[#f87171]',
  ok: 'text-[#4ade80]',
};

function StepIcon({ status }: { status: string }) {
  if (status === 'active') return <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" aria-label="working" />;
  if (status === 'done') return <Check className="w-3.5 h-3.5 text-[#4ade80]" aria-label="done" />;
  if (status === 'failed') return <X className="w-3.5 h-3.5 text-[#f87171]" aria-label="failed" />;
  if (status === 'skipped') return <Minus className="w-3.5 h-3.5 text-[var(--text-muted)]" aria-label="skipped" />;
  return <CircleDashed className="w-3.5 h-3.5 text-[var(--text-muted)] opacity-60" aria-label="pending" />;
}

export function LyricsReviewPanel({ state, onCancel, onClose, onUndoAll, onUndoFix, onJump }: LyricsReviewPanelProps) {
  const [tab, setTab] = useState<'live' | 'changes'>('live');
  const logRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [state.log.length]);
  const running = state.status === 'running';
  const liveFixes = state.fixes.filter((f) => !state.undone.includes(f.id));
  const free = state.engine === 'free' || state.report?.engine === 'free';
  const manual = state.engine === 'manual' || state.report?.engine === 'manual';
  // the free / manual review lists its timing fixes too (flashing, cut-off, stray, delayed lines)
  const listed = (f: ReviewFix) => f.kind !== 'retime' || Boolean((free || manual) && f.issue);
  const visibleFixes = liveFixes.filter(listed);
  const q = state.report?.quality;
  const title = manual ? 'Manual Lyrics Sync' : free ? 'Free Review & Fix' : 'AI Review & Fix';
  const diff = useMemo(() => diffView(state.lines, liveFixes).filter((l) => l.tokens.some((t) => t.mark === 'added' || t.mark === 'fixed')), [state.lines, liveFixes]);
  const counts = fixCounts(state.fixes, state.undone);
  const r = state.report;

  return (
    <section
      role="dialog"
      aria-label={title}
      data-testid="lyrics-review-panel"
      className="ui-fade fixed z-[60] right-3 bottom-3 top-auto w-[min(440px,calc(100vw-24px))] max-h-[min(78vh,720px)] flex flex-col rounded-2xl border border-[color-mix(in_srgb,var(--accent)_35%,transparent)] bg-[var(--bg-surface-raised,#12131a)] shadow-[0_24px_64px_rgba(0,0,0,0.55)] text-[var(--text-primary)] overflow-hidden"
    >
      <header className="px-4 pt-3 pb-2 border-b border-[color-mix(in_srgb,var(--text-primary)_10%,transparent)]">
        <div className="flex items-center gap-2">
          <Sparkles className={`w-4 h-4 text-[var(--accent)] ${running ? 'animate-pulse' : ''}`} />
          <h2 className="text-[14px] font-semibold flex-1">
            {title}
            {free ? <span className="ml-1.5 align-middle text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-[#4ade80]/15 text-[#4ade80]" data-testid="review-free-badge">FREE · ON-DEVICE · NO KEY</span> : null}
            {manual ? <span className="ml-1.5 align-middle text-[9px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--accent-soft)] text-[var(--accent)]" data-testid="review-manual-badge">PASTED LYRICS · AI VERIFIED</span> : null}
          </h2>
          <span className={`text-[11px] px-2 py-0.5 rounded-full ${state.status === 'done' ? (r?.ok ? 'bg-[#4ade80]/15 text-[#4ade80]' : 'bg-[#f5b84a]/15 text-[#f5b84a]') : state.status === 'error' ? 'bg-[#f87171]/15 text-[#f87171]' : 'bg-[var(--accent-soft)] text-[var(--accent)]'}`}>
            {state.status === 'running' ? (manual ? 'Syncing…' : free ? 'Reviewing…' : 'Working…') : state.status === 'done' ? (free || manual ? (q?.ready ? 'Ready ✓' : 'Needs a look') : r?.ok ? 'Verified' : 'Needs a look') : state.status === 'error' ? 'Stopped' : 'Cancelled'}
          </span>
          {running ? (
            <button type="button" className="ui-btn ui-btn-secondary !py-1 !px-2 !text-[12px]" onClick={onCancel} data-testid="review-cancel">
              Cancel
            </button>
          ) : (
            <button type="button" aria-label="Close" className="p-1 rounded-lg hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)]" onClick={onClose} data-testid="review-close">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="mt-2 h-1 rounded-full bg-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] overflow-hidden" aria-hidden="true">
          <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500 ease-out" style={{ width: `${Math.max(3, state.progress)}%` }} />
        </div>
        {state.listening && running ? (
          <p className="mt-1.5 text-[11px] text-[var(--text-muted)]" data-testid="review-listening">
            Listening to <span className="font-mono-time text-[var(--text-primary)]">{fmtClock(state.listening.start)}–{fmtClock(state.listening.end)}</span>
          </p>
        ) : null}
      </header>

      {running && (free || manual) && visibleFixes.length ? (
        <p className="px-4 pt-2 text-[12px] text-[#4ade80]" data-testid="review-fixed-count">Fixed {visibleFixes.length} {visibleFixes.length === 1 ? 'issue' : 'issues'} so far…</p>
      ) : null}
      {r && q ? (
        <div className={`mx-4 mt-3 rounded-xl px-3 py-2.5 flex items-center gap-3 ${q.ready ? 'bg-[#4ade80]/12 border border-[#4ade80]/35' : 'bg-[#f5b84a]/10 border border-[#f5b84a]/35'}`} data-testid="review-ready">
          <div className={`text-[22px] font-bold leading-none ${q.ready ? 'text-[#4ade80]' : 'text-[#f5b84a]'}`} data-testid="review-quality">{q.score}</div>
          <div className="flex-1 text-[12px] leading-snug">
            <div className={`font-semibold ${q.ready ? 'text-[#4ade80]' : 'text-[#f5b84a]'}`}>{q.ready ? 'Ready ✓ video prepared' : 'Almost there: needs a look'}</div>
            <div className="text-[var(--text-muted)]">Quality {q.scoreBefore} → {q.score}/100 · fixed {q.fixed} {q.fixed === 1 ? 'issue' : 'issues'}{q.timingIssuesLeft ? ` · ${q.timingIssuesLeft} timing ${q.timingIssuesLeft === 1 ? 'issue' : 'issues'} left` : ''}</div>
          </div>
        </div>
      ) : null}
      {r ? (
        <div className="px-4 py-3 border-b border-[color-mix(in_srgb,var(--text-primary)_10%,transparent)]" data-testid="review-report">
          <div className="grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-[color-mix(in_srgb,var(--text-primary)_5%,transparent)] py-2">
              <div className="text-[18px] font-semibold" data-testid="review-completeness">{pct(r.completeness)}</div>
              <div className="text-[10px] text-[var(--text-muted)]">complete{r.completenessBefore !== null ? ` (was ${pct(r.completenessBefore)})` : ''}</div>
            </div>
            <div className="rounded-xl bg-[color-mix(in_srgb,var(--text-primary)_5%,transparent)] py-2">
              <div className="text-[18px] font-semibold">{pct(r.timingConfidence)}</div>
              <div className="text-[10px] text-[var(--text-muted)]">timing confidence</div>
            </div>
            <div className="rounded-xl bg-[color-mix(in_srgb,var(--text-primary)_5%,transparent)] py-2">
              <div className="text-[18px] font-semibold">{counts.added + counts.fixed}</div>
              <div className="text-[10px] text-[var(--text-muted)]">words added / fixed</div>
            </div>
          </div>
          <p className="mt-2 text-[11px] text-[var(--text-muted)] leading-relaxed">
            {counts.added} added · {counts.fixed} respelled · {counts.retimed} re-timed · {r.rounds} {r.rounds === 1 ? 'round' : 'rounds'} · {r.reference?.usable ? `checked against ${r.reference.source}` : 'no official lyrics: checked against the audio'}
            {counts.fromReference ? ` · ${counts.fromReference} from the official lyrics only (sung softly)` : ''}
          </p>
          {r.ok ? (
            <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-[#4ade80]"><ShieldCheck className="w-3.5 h-3.5" /> {manual ? 'Every word you pasted is timed to the singing, nothing missing, no singing without words, timing clean.' : free ? 'No flashing or cut-off words, every line on the singing, no singing without words.' : 'Every official word present, no singing without words, timing clean.'}</p>
          ) : r.remaining.length ? (
            <ul className="mt-1.5 text-[11px] text-[#f5b84a] list-disc pl-4 space-y-0.5">
              {r.remaining.slice(0, 5).map((x) => (
                <li key={x}>{x}</li>
              ))}
            </ul>
          ) : null}
          <div className="mt-2.5 flex gap-2">
            <button type="button" className="ui-btn ui-btn-secondary flex-1 !text-[12px]" onClick={onUndoAll} disabled={manual ? false : !liveFixes.length} data-testid="review-undo-all">
              <Undo2 className="w-3.5 h-3.5" /> Undo all
            </button>
            <button type="button" className="ui-btn ui-btn-primary flex-1 !text-[12px]" onClick={onClose}>
              Keep changes
            </button>
          </div>
        </div>
      ) : null}

      {state.error ? (
        <div role="alert" className="mx-4 mt-3 rounded-xl border border-[#f87171]/40 bg-[#f87171]/10 px-3 py-2 text-[12px] text-[#fca5a5] flex gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            {state.error.message}
            {state.error.retryAfterSec ? ` Try again in about ${state.error.retryAfterSec} s.` : ''} Your lyrics were not changed.
          </span>
        </div>
      ) : null}

      <div className="px-4 pt-2 flex gap-1 text-[12px]" role="tablist">
        {(['live', 'changes'] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => setTab(t)} className={`px-2.5 py-1 rounded-lg ${tab === t ? 'bg-[var(--accent-soft)] text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}`}>
            {t === 'live' ? 'Live' : `Changes (${visibleFixes.length})`}
          </button>
        ))}
      </div>

      {tab === 'live' ? (
        <div className="flex-1 min-h-0 flex flex-col px-4 pb-3 pt-2 gap-2">
          <ol className="space-y-1" data-testid="review-steps">
            {reviewStepsFor(state.engine).map((s) => {
              const st = state.steps[s.id];
              return (
                <li key={s.id} className="flex items-start gap-2 text-[12px]">
                  <span className="mt-0.5"><StepIcon status={st.status} /></span>
                  <span className={st.status === 'pending' ? 'text-[var(--text-muted)]' : ''}>
                    <span className="font-medium">{s.title}</span>
                    {st.label ? <span className="text-[var(--text-muted)]"> — {st.label}</span> : null}
                  </span>
                </li>
              );
            })}
          </ol>
          <div ref={logRef} className="flex-1 min-h-[120px] max-h-[260px] overflow-y-auto rounded-xl bg-[color-mix(in_srgb,var(--text-primary)_4%,transparent)] px-2.5 py-2 font-mono-time text-[11px] leading-[1.55]" aria-live="polite" data-testid="review-log">
            {state.log.map((e) => {
              const fix = e.fixId ? state.fixes.find((f) => f.id === e.fixId) : undefined;
              return (
                <div key={e.id} className={`${TONE[e.tone]} ${fix && state.activeFixId === fix.id && running ? 'bg-[#4ade80]/10 rounded' : ''} ${fix && state.undone.includes(fix.id) ? 'line-through opacity-50' : ''}`}>
                  {fix ? (
                    <button type="button" className="text-left hover:underline" onClick={() => onJump(fix.at, fix.lineId)}>
                      {e.text}
                    </button>
                  ) : (
                    e.text
                  )}
                </div>
              );
            })}
            {running ? <div className="text-[var(--text-muted)] animate-pulse">…</div> : null}
          </div>
        </div>
      ) : (
        <div className="flex-1 min-h-0 overflow-y-auto px-4 pb-3 pt-2 space-y-3" data-testid="review-changes">
          {diff.length ? (
            <div className="space-y-1.5">
              {diff.map((l) => (
                <button key={l.lineId} type="button" onClick={() => onJump(l.start, l.lineId)} className="block w-full text-left rounded-lg px-2 py-1.5 hover:bg-[color-mix(in_srgb,var(--text-primary)_6%,transparent)]">
                  <span className="font-mono-time text-[10px] text-[var(--text-muted)] mr-2">{fmtTime(l.start)}</span>
                  {l.tokens.map((t, k) => (
                    <span key={k} className="text-[13px]">
                      {t.mark === 'fixed' && t.before ? <s className="text-[#f87171]/80 mr-1">{t.before}</s> : null}
                      <span className={t.mark === 'added' ? 'bg-[#4ade80]/20 text-[#4ade80] rounded px-0.5' : t.mark === 'fixed' ? 'bg-[#f5b84a]/20 text-[#f5b84a] rounded px-0.5' : ''}>{t.text}</span>{' '}
                    </span>
                  ))}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-[var(--text-muted)]">{running ? 'Changes appear here as the agent makes them.' : 'No words were changed.'}</p>
          )}
          {state.fixes.filter(listed).length ? (
            <ul className="space-y-1" data-testid="review-fix-list">
              {state.fixes
                .filter(listed)
                .map((f) => {
                  const off = state.undone.includes(f.id);
                  return (
                    <li key={f.id} className="flex items-center gap-2 text-[12px]">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${f.kind === 'add' ? 'bg-[#4ade80]' : f.kind === 'retime' ? 'bg-[#60a5fa]' : f.kind === 'remove' ? 'bg-[#f87171]' : 'bg-[#f5b84a]'}`} />
                      <button type="button" className={`flex-1 text-left truncate hover:underline ${off ? 'line-through opacity-50' : ''}`} onClick={() => onJump(f.at, f.lineId)} title={f.label}>
                        {f.label}
                      </button>
                      {!running && !off ? (
                        <button type="button" className="ui-btn ui-btn-secondary !py-0.5 !px-1.5 !text-[11px]" onClick={() => onUndoFix(f)} aria-label={`Undo: ${f.label}`}>
                          <Undo2 className="w-3 h-3" />
                        </button>
                      ) : null}
                    </li>
                  );
                })}
            </ul>
          ) : null}
        </div>
      )}
    </section>
  );
}

export default LyricsReviewPanel;
