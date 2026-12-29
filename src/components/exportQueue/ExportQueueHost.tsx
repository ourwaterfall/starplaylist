/**
 * Mounted once at the app root: the export queue drawer, the "video ready" toasts and the thin
 * progress line at the top of the screen. It also starts the queue, so unfinished exports resume
 * as soon as ourstarplaylist opens.
 */
import React, { useEffect, useMemo, useRef } from 'react';
import { AlertCircle, Bell, CheckCircle2, Download, Info, Link2, ListVideo, Share2, X } from 'lucide-react';
import { exportQueue } from '../../utils/exportQueue/browserQueue';
import { formatEta, isActiveStatus, isFinishedStatus, sortJobs, summarize } from '../../utils/exportQueue/queueModel';
import { ExportJobCard } from './ExportJobCard';
import { storageNoteFor } from '../../utils/exportQueue/storageNote';
import { BuildBadge } from '../BuildBadge';
import { useQueueState, useQueueUi } from './useExportQueue';

const Toggle: React.FC<{ id: string; label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }> = ({ id, label, hint, checked, onChange }) => (
  <label htmlFor={id} className="flex items-start justify-between gap-3 py-1.5 cursor-pointer">
    <span className="min-w-0">
      <span className="block text-xs text-[var(--text-primary)]">{label}</span>
      {hint && <span className="block text-[10px] text-[var(--text-muted)] leading-snug">{hint}</span>}
    </span>
    <input id={id} type="checkbox" className="ui-check mt-0.5" checked={checked} onChange={(e) => onChange(e.target.checked)} />
  </label>
);

export const ExportQueueHost: React.FC = () => {
  const q = exportQueue();
  const state = useQueueState();
  const ui = useQueueUi();
  const listRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    q.start();
  }, [q]);

  const storageNote = ui.memoryOnly ? storageNoteFor(ui.storageTrouble ?? 'refused', ui.embedded) : null;
  // The export panel never opens tabs itself (the AI Studio frame strands them), so this copies the
  // app's own address to paste into a new Chrome tab, or shows it when copying is not allowed.
  const [appLink, setAppLink] = React.useState<'idle' | 'copied' | 'show'>('idle');
  const copyAppLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setAppLink('copied');
    } catch {
      setAppLink('show');
    }
  };

  // Back button / Escape closes the drawer.
  useEffect(() => {
    if (!ui.panelOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && q.closePanel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ui.panelOpen, q]);

  useEffect(() => {
    if (!ui.panelOpen || !ui.focusJobId) return;
    const el = listRef.current?.querySelector(`[data-job-id="${ui.focusJobId}"]`);
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [ui.panelOpen, ui.focusJobId, state]);

  const summary = useMemo(() => summarize(state), [state]);
  const jobs = useMemo(() => sortJobs(state.jobs), [state]);
  const waiting = jobs.filter((j) => j.status === 'queued');
  const running = jobs.filter((j) => isActiveStatus(j.status));
  const finished = jobs.filter((j) => isFinishedStatus(j.status)).sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  const readyNotSaved = finished.filter((j) => j.status === 'done' && !j.downloaded);

  const downloadAll = async () => {
    for (const j of readyNotSaved) await q.download(j.id);
  };

  return (
    <>
      {/* thin global progress line while anything renders */}
      {summary.running && (
        <div className="fixed top-0 inset-x-0 h-[2px] z-[70] pointer-events-none bg-transparent" aria-hidden="true">
          <div className="h-full bg-[var(--accent)] transition-all duration-300" style={{ width: `${Math.max(2, summary.running.progressPct)}%` }} />
        </div>
      )}

      {/* one-tap save: shown when the browser blocked the automatic download */}
      {ui.saveReady.length > 0 && (() => {
        const id = ui.saveReady[0];
        const job = state.jobs.find((j) => j.id === id);
        if (!job || job.status !== 'done' || job.downloaded) return null;
        return (
          <div className="fixed z-[85] inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] sm:left-auto sm:w-[380px] rounded-2xl border border-[var(--accent)] bg-[var(--bg-surface-raised)] shadow-[var(--shadow-lg)] p-3 flex items-center gap-3" role="status" aria-live="polite">
            <CheckCircle2 className="w-5 h-5 text-[var(--success)] shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold text-[var(--text-primary)]">Video ready</div>
              <div className="text-[11px] text-[var(--text-secondary)] truncate">{job.projectTitle}</div>
            </div>
            {/* both in this page (no new tab): Download = <a download>, Share = the phone's share sheet */}
            <button type="button" className="ui-btn-primary px-3 py-2 rounded-xl text-sm font-semibold inline-flex items-center gap-1.5" onClick={() => void q.saveNow(id)}>
              <Download className="w-4 h-4" /> Download
            </button>
            {q.isEmbedded() && q.canShareFiles() && (
              <button type="button" className="ui-btn px-3 py-2 rounded-xl text-sm font-semibold inline-flex items-center gap-1.5 border border-[var(--border-strong)]" onClick={() => void q.share(id)}>
                <Share2 className="w-4 h-4" /> Share
              </button>
            )}
            <button type="button" aria-label="Dismiss" className="text-[var(--text-muted)]" onClick={() => q.dismissSave(id)}>
              <X className="w-4 h-4" />
            </button>
          </div>
        );
      })()}

      {/* toasts */}
      {ui.toasts.length > 0 && (
        <div className="fixed z-[80] top-[calc(env(safe-area-inset-top)+3.75rem)] right-3 left-3 sm:left-auto sm:w-[360px] space-y-2" role="status" aria-live="polite">
          {ui.toasts.map((t) => (
            <div key={t.id} className="rounded-lg border shadow-lg p-3 bg-[var(--bg-surface-raised)] border-[var(--border-strong)] flex gap-2.5 items-start">
              {t.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-[var(--success)] shrink-0 mt-0.5" />
              ) : t.tone === 'error' ? (
                <AlertCircle className="w-4 h-4 text-[var(--danger)] shrink-0 mt-0.5" />
              ) : (
                <Info className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-semibold text-[var(--text-primary)]">{t.title}</div>
                <div className="text-[11px] text-[var(--text-secondary)] break-words">{t.body}</div>
                <div className="flex gap-3 mt-1.5">
                  {t.tone === 'success' && (
                    <button type="button" className="text-[11px] font-semibold text-[var(--accent)] inline-flex items-center gap-1" onClick={() => void q.download(t.jobId).then(() => q.dismissToast(t.id))}>
                      <Download className="w-3 h-3" /> Download
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    onClick={() => {
                      q.dismissToast(t.id);
                      q.openPanel(t.jobId);
                    }}
                  >
                    View queue
                  </button>
                </div>
              </div>
              <button type="button" aria-label="Dismiss" className="text-[var(--text-muted)] hover:text-[var(--text-primary)]" onClick={() => q.dismissToast(t.id)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* drawer */}
      {ui.panelOpen && (
        <div className="fixed inset-0 z-[75] flex justify-end items-end sm:items-stretch" role="dialog" aria-modal="true" aria-label="Export queue">
          <button type="button" aria-label="Close export queue" className="absolute inset-0 ui-scrim" onClick={() => q.closePanel()} />
          <section className="ui-drawer-right relative w-full sm:w-[420px] max-h-[88dvh] sm:max-h-none sm:h-full flex flex-col bg-[color-mix(in_srgb,var(--bg-base)_92%,transparent)] backdrop-blur-2xl border-t sm:border-t-0 sm:border-l border-[var(--border-strong)] rounded-t-2xl sm:rounded-none shadow-[var(--shadow-lg)] pb-[env(safe-area-inset-bottom)]">
            <header className="px-4 pt-4 pb-3 border-b border-[var(--border-subtle)] flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-base font-semibold inline-flex items-center gap-2">
                  <ListVideo className="w-4 h-4 text-[var(--accent)]" /> Export queue
                </h2>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5 tabular-nums">
                  {summary.pending
                    ? `${summary.active ? 'Rendering 1' : 'Starting'}${summary.waiting ? ` · ${summary.waiting} waiting` : ''}${summary.overallEtaSec !== null ? ` · all done in about ${formatEta(summary.overallEtaSec)}` : ''}`
                    : summary.total
                      ? `${summary.done} ready${summary.failed ? ` · ${summary.failed} failed` : ''}`
                      : 'Nothing queued yet'}
                </p>
              </div>
              <button type="button" aria-label="Close" className="p-1.5 rounded-md hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)]" onClick={() => q.closePanel()}>
                <X className="w-4 h-4" />
              </button>
            </header>

            <div className="flex-1 min-h-0 overflow-y-auto studio-scroll px-4 py-3 space-y-4">
              {!ui.isRunnerTab && (
                <div className="p-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] text-[var(--text-secondary)]">
                  ourstarplaylist is open in another tab, and that tab is doing the rendering. Progress shows here too.
                </div>
              )}
              {storageNote && (
                <div data-testid="export-storage-note" className="p-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[11px] text-[var(--text-secondary)] leading-relaxed flex items-start gap-2">
                  <Info className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--warning)]" aria-hidden="true" />
                  <span className="min-w-0">
                    {storageNote.text}
                    {storageNote.offerOwnTab && (
                      <span className="block mt-1.5">
                        <button type="button" onClick={() => void copyAppLink()} className="inline-flex items-center gap-1 font-medium text-[var(--accent)] underline-offset-2 hover:underline">
                          <Link2 className="w-3 h-3" aria-hidden="true" /> {appLink === 'copied' ? 'Link copied: paste it into a new Chrome tab' : 'Copy the app link'}
                        </button>
                        {appLink === 'show' && (
                          <input readOnly aria-label="App link" value={window.location.href} onFocus={(e) => e.currentTarget.select()} className="ui-field !h-8 mt-1.5 w-full text-[11px] font-mono" />
                        )}
                      </span>
                    )}
                  </span>
                </div>
              )}

              {jobs.length === 0 ? (
                <div className="text-center py-10 px-4 space-y-2">
                  <ListVideo className="w-8 h-8 mx-auto text-[var(--text-muted)]" />
                  <p className="text-sm text-[var(--text-primary)]">No exports yet</p>
                  <p className="text-xs text-[var(--text-muted)] leading-relaxed">
                    On the Export screen, tap <b>Add to queue</b> (or <b>Add variants</b> for several sizes and styles at once). Each one renders in the background while you keep working.
                  </p>
                </div>
              ) : (
                <ul ref={listRef} className="space-y-2.5">
                  {running.map((j) => (
                    <ExportJobCard key={j.id} job={j} highlight={j.id === ui.focusJobId} />
                  ))}
                  {waiting.map((j, i) => (
                    <ExportJobCard key={j.id} job={j} canMoveUp={i > 0} canMoveDown={i < waiting.length - 1} highlight={j.id === ui.focusJobId} />
                  ))}
                  {finished.length > 0 && (running.length > 0 || waiting.length > 0) && (
                    <li className="pt-1 text-[10px] uppercase tracking-wider text-[var(--text-muted)]" aria-hidden="true">
                      Finished
                    </li>
                  )}
                  {finished.map((j) => (
                    <ExportJobCard key={j.id} job={j} highlight={j.id === ui.focusJobId} />
                  ))}
                </ul>
              )}

              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 divide-y divide-[var(--border-subtle)]">
                <Toggle id="eq-autodl" label="Download each video when it's ready" hint="Saved to your Downloads while ourstarplaylist is on screen; otherwise as soon as you come back." checked={ui.settings.autoDownload} onChange={(v) => q.updateSettings({ autoDownload: v })} />
                <Toggle id="eq-awake" label="Keep the screen on while exporting" hint="A sleeping screen pauses the render." checked={ui.settings.keepAwake} onChange={(v) => q.updateSettings({ keepAwake: v })} />
                <div className="py-1.5">
                  {ui.permission === 'granted' ? (
                    <Toggle id="eq-notify" label="Notify me when a video is ready" hint="Shown when ourstarplaylist is in the background." checked={ui.settings.notify} onChange={(v) => q.updateSettings({ notify: v })} />
                  ) : ui.permission === 'denied' ? (
                    <p className="text-[11px] text-[var(--text-muted)]">Notifications are blocked for this site. Allow them in the browser's site settings to get a "video ready" alert.</p>
                  ) : ui.permission === 'unsupported' ? (
                    <p className="text-[11px] text-[var(--text-muted)]">This browser can't show notifications here; you'll see an in-app message when each video is ready.</p>
                  ) : (
                    <button type="button" onClick={() => void q.enableNotifications()} className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent)]">
                      <Bell className="w-3.5 h-3.5" /> Turn on "video ready" notifications
                    </button>
                  )}
                </div>
              </div>

              <p className="text-[10px] text-[var(--text-muted)] leading-relaxed">
                Exports keep going while you edit, switch projects or leave the Export screen. Keep ourstarplaylist open for the fastest exports; if you close it or the phone puts the tab to sleep, the browser pauses the work, and unfinished exports resume (from the start of that video) when you come back. Finished videos stay here until you remove them.
              </p>
              <p className="text-[10px] text-[var(--text-muted)] flex items-center gap-1.5">
                App version <BuildBadge />
              </p>
            </div>

            {(readyNotSaved.length > 1 || finished.length > 0) && (
              <footer className="px-4 py-3 border-t border-[var(--border-subtle)] flex items-center gap-2">
                {readyNotSaved.length > 1 && (
                  <button type="button" onClick={() => void downloadAll()} className="px-3 py-2 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold inline-flex items-center gap-1.5">
                    <Download className="w-3.5 h-3.5" /> Download all ({readyNotSaved.length})
                  </button>
                )}
                {finished.length > 0 && (
                  <button type="button" onClick={() => q.run({ name: 'clearFinished' })} className="ml-auto px-3 py-2 rounded-md border border-[var(--border-strong)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                    Clear finished
                  </button>
                )}
              </footer>
            )}
          </section>
        </div>
      )}
    </>
  );
};
