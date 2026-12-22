import React, { useEffect, useState } from 'react';
import { Ban, ChevronDown, ChevronUp, Copy, Download, ExternalLink, Link2, Loader2, Play, RotateCcw, Share2, Trash2 } from 'lucide-react';
import { useQueueUi } from './useExportQueue';
import { exportQueue } from '../../utils/exportQueue/browserQueue';
import { formatEta, isActiveStatus, statusText, type ExportJob } from '../../utils/exportQueue/queueModel';
import { formatTimecode } from '../../utils/lyrics';
import { EMBEDDED_SAVE_HELP } from '../../utils/exportQueue/saveSupport';

const btn =
  'proj-act-row inline-flex items-center justify-center gap-1.5 h-8 min-w-8 px-2.5 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-raised)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] active:scale-[0.96] transition-[color,border-color,transform] duration-150 disabled:opacity-35 disabled:pointer-events-none';

export const ExportJobCard: React.FC<{
  job: ExportJob;
  canMoveUp?: boolean;
  canMoveDown?: boolean;
  highlight?: boolean;
  /** Hide the project name (cards shown inside that project's Export screen). */
  compact?: boolean;
}> = ({ job, canMoveUp, canMoveDown, highlight, compact }) => {
  const q = exportQueue();
  const [shareError, setShareError] = useState<string | null>(null);
  const embedded = q.isEmbedded();
  const link = useQueueUi().links[job.id];
  const [copied, setCopied] = useState(false);
  const copyLink = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard blocked (embedded): the link is selectable text right there
      setShareError('Copy is blocked here: press and hold the link to copy it.');
    }
  };
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);
  const togglePreview = async () => {
    if (previewUrl) {
      setPreviewUrl(null);
      return;
    }
    const file = await q.getFile(job.id);
    if (!file) {
      setShareError('This video is no longer stored. Tap Retry to render it again.');
      return;
    }
    setPreviewUrl(URL.createObjectURL(file));
  };
  const active = isActiveStatus(job.status);
  const tone =
    job.status === 'done'
      ? 'text-[var(--success)]'
      : job.status === 'failed'
        ? 'text-[var(--danger)]'
        : active
          ? 'text-[var(--accent)]'
          : 'text-[var(--text-muted)]';
  const ratio = job.settings.aspectRatio.split(':').map(Number);
  const thumbW = 56;
  const thumbH = Math.round((thumbW * (ratio[1] || 9)) / (ratio[0] || 16));

  return (
    <li
      data-job-id={job.id}
      className={`ui-fade rounded-2xl border p-3.5 bg-[var(--bg-surface)] shadow-[var(--hl)] transition-colors duration-300 ${highlight ? 'border-[color-mix(in_srgb,var(--accent)_55%,transparent)] shadow-[0_0_0_3px_var(--accent-soft)]' : 'border-[var(--border-subtle)]'}`}
    >
      <div className="flex gap-3">
        <div
          className="shrink-0 rounded-lg overflow-hidden bg-[var(--bg-input)] ring-1 ring-[var(--border-subtle)] self-start"
          style={{ width: thumbW, height: Math.min(100, thumbH) }}
          aria-hidden="true"
        >
          {job.thumbnail ? <img src={job.thumbnail} alt="" className="w-full h-full object-cover" /> : null}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          {!compact && <div className="text-xs font-semibold text-[var(--text-primary)] truncate">{job.projectTitle}</div>}
          <div className="text-[11px] text-[var(--text-secondary)] truncate">{job.label}</div>
          <div className={`text-[11px] font-medium inline-flex items-center gap-1.5 ${tone}`} aria-live="polite">
            {active && <Loader2 className="w-3 h-3 animate-spin" />}
            {statusText(job)}
            {job.status === 'done' && job.result && (
              <span className="text-[var(--text-muted)] font-normal">
                · {(job.result.sizeBytes / 1_048_576).toFixed(1)} MB · {formatTimecode(job.result.durationSec, true)}
                {job.downloaded ? ' · saved' : ''}
              </span>
            )}
          </div>
          {(active || job.status === 'queued') && (
            <div className="space-y-1">
              <div className="h-1.5 rounded-full bg-[color-mix(in_srgb,var(--text-primary)_9%,transparent)] overflow-hidden" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.progressPct}>
                <div className="h-full rounded-full bg-[linear-gradient(90deg,color-mix(in_srgb,var(--accent)_60%,transparent),var(--accent))] shadow-[0_0_10px_color-mix(in_srgb,var(--accent)_60%,transparent)] transition-[width] duration-500 ease-out" style={{ width: `${active ? job.progressPct : 0}%` }} />
              </div>
              {job.status === 'rendering' && (
                <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  {job.progressPct}% · {formatTimecode(job.mediaSec, true)} / {formatTimecode(job.durationSec, true)} · about {formatEta(job.etaSec)} left
                  {job.speed > 0 ? ` · ${job.speed.toFixed(1)}× realtime` : ''}
                </div>
              )}
            </div>
          )}
          {job.status === 'failed' && job.error && <div className="text-[11px] text-[var(--danger)] break-words">{job.error}</div>}
          {job.status === 'done' && job.result?.fallbackNotes?.length ? (
            <div className="text-[11px] text-[var(--text-muted)] break-words" title={job.result.fallbackNotes.join('\n')}>
              Made with a fallback encoder ({job.result.videoEncoder}) after: {job.result.fallbackNotes[0]}
            </div>
          ) : null}
          {shareError && <div className="text-[11px] text-[var(--danger)]">{shareError}</div>}
          {job.status === 'done' && embedded && !job.downloaded && (
            <div className="text-[11px] leading-snug text-[var(--text-secondary)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-2" role="note">
              {EMBEDDED_SAVE_HELP}
            </div>
          )}
        </div>
      </div>
      {job.status === 'done' && link && (
        <div className="mt-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] px-2.5 py-2 space-y-1.5 text-[11px]" role="status">
          {link.state === 'uploading' && (
            <div className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
              <Loader2 className="w-3 h-3 animate-spin" /> Making a download link… {link.pct}%
            </div>
          )}
          {link.state === 'error' && <div className="text-[var(--danger)] break-words">{link.error}</div>}
          {link.state === 'ready' && (
            <>
              <div className="text-[var(--text-secondary)]">Download link (works for 6 hours, in any browser):</div>
              <a href={link.url} target="_blank" rel="noopener" className="block font-mono-time text-[var(--accent)] break-all select-all underline">
                {link.url}
              </a>
              <div className="flex flex-wrap gap-1.5">
                <a href={link.url} target="_blank" rel="noopener" className={`${btn} !border-[var(--accent)] !text-[var(--text-primary)]`}>
                  <Download className="w-3.5 h-3.5" /> Open download
                </a>
                <button type="button" className={btn} onClick={() => void copyLink(link.url)}>
                  <Copy className="w-3.5 h-3.5" /> {copied ? 'Copied' : 'Copy link'}
                </button>
              </div>
              {embedded && <div className="text-[var(--text-muted)]">If nothing downloads, copy the link and paste it into Chrome's address bar.</div>}
            </>
          )}
        </div>
      )}
      {previewUrl && (
        <video src={previewUrl} controls playsInline className="mt-2.5 w-full max-h-72 rounded-xl bg-black" aria-label="Finished video" />
      )}

      <div className="flex flex-wrap items-center gap-1.5 mt-2.5">
        {job.status === 'done' && (
          <>
            <button type="button" className={`${btn} ${embedded ? '' : '!border-[var(--accent)] !text-[var(--text-primary)]'}`} onClick={() => void q.download(job.id)}>
              <Download className="w-3.5 h-3.5" /> Download
            </button>
            <button
              type="button"
              className={`${btn} ${embedded ? '!border-[var(--accent)] !text-[var(--text-primary)]' : ''}`}
              onClick={async () => {
                setShareError(null);
                setShareError(await q.share(job.id));
              }}
            >
              <Share2 className="w-3.5 h-3.5" /> Share
            </button>
            {(!link || link.state === 'error') && (
              <button
                type="button"
                className={`${btn} ${embedded ? '!border-[var(--accent)] !text-[var(--text-primary)]' : ''}`}
                title="Upload the video and get an https download link (for when Download does nothing)"
                onClick={() => {
                  setShareError(null);
                  void q.makeDownloadLink(job.id);
                }}
              >
                <Link2 className="w-3.5 h-3.5" /> Download link
              </button>
            )}
            <button type="button" className={btn} aria-pressed={Boolean(previewUrl)} onClick={() => void togglePreview()}>
              <Play className="w-3.5 h-3.5" /> {previewUrl ? 'Hide' : 'Watch'}
            </button>
            {embedded && (
              <>
                <button
                  type="button"
                  className={btn}
                  title="Open the video in its own tab, then ⋮ → Download"
                  onClick={async () => {
                    setShareError(null);
                    setShareError(await q.openVideo(job.id));
                  }}
                >
                  <ExternalLink className="w-3.5 h-3.5" /> Open video
                </button>
                <button type="button" className={btn} title="Open Cadence in its own tab, where downloads work" onClick={() => setShareError(q.openAppInNewTab())}>
                  <ExternalLink className="w-3.5 h-3.5" /> Open Cadence in new tab
                </button>
              </>
            )}
          </>
        )}
        {job.status === 'queued' && (
          <>
            <button type="button" className={btn} aria-label="Move up" title="Render sooner" disabled={!canMoveUp} onClick={() => q.run({ name: 'move', id: job.id, dir: -1 })}>
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button type="button" className={btn} aria-label="Move down" title="Render later" disabled={!canMoveDown} onClick={() => q.run({ name: 'move', id: job.id, dir: 1 })}>
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </>
        )}
        {(active || job.status === 'queued') && (
          <button type="button" className={btn} onClick={() => q.run({ name: 'cancel', id: job.id })}>
            <Ban className="w-3.5 h-3.5" /> Cancel
          </button>
        )}
        {(job.status === 'failed' || job.status === 'cancelled' || job.status === 'done') && (
          <button type="button" className={btn} onClick={() => q.run({ name: 'retry', id: job.id })} title={job.status === 'done' ? 'Render this video again' : 'Try again'}>
            <RotateCcw className="w-3.5 h-3.5" /> {job.status === 'done' ? 'Render again' : 'Retry'}
          </button>
        )}
        {!active && (
          <button type="button" className={`${btn} ml-auto`} aria-label="Remove from queue" title="Remove (deletes the stored video)" onClick={() => q.run({ name: 'remove', id: job.id })}>
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </li>
  );
};
