/**
 * "Paste lyrics" dialog (Manual Lyrics sync): the user pastes the song's full lyrics and the agent
 * times every word to the vocals, verifies them against the singing and completes them. The text
 * stays exactly as pasted (only repeat marks are written out, section headers become labels and
 * LRC timestamps are removed); live stats show what will be timed.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { ClipboardPaste, ShieldCheck, X } from 'lucide-react';
import { parseManualLyrics } from '../utils/manualLyrics';

export interface ManualLyricsModalProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (text: string) => void;
  /** The project has its song loaded in this browser (the lyrics are timed against its vocals). */
  hasMedia: boolean;
  projectTitle?: string;
  /** Lines the project already has: they will be replaced (one undo step puts them back). */
  existingLines?: number;
  /** Start with this text (e.g. the project's current lyrics). */
  initialText?: string;
}

export function ManualLyricsModal({ open, onClose, onSubmit, hasMedia, projectTitle, existingLines = 0, initialText = '' }: ManualLyricsModalProps) {
  const [text, setText] = useState(initialText);
  const [showEmpty, setShowEmpty] = useState(false);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setText(initialText);
    setShowEmpty(false);
    const t = window.setTimeout(() => areaRef.current?.focus(), 30);
    return () => window.clearTimeout(t);
  }, [open, initialText]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const parsed = useMemo(() => parseManualLyrics(text), [text]);
  if (!open) return null;

  const canSubmit = hasMedia && parsed.lines.length > 0;
  const submit = () => {
    if (!parsed.lines.length) {
      setShowEmpty(true);
      areaRef.current?.focus();
      return;
    }
    if (!hasMedia) return;
    onSubmit(text);
  };

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="manual-lyrics-title" className="fixed inset-0 z-50 flex items-end sm:items-center justify-center sm:p-4" data-testid="manual-lyrics-modal">
      <div aria-hidden="true" className="absolute inset-0 ui-scrim" onClick={onClose} />
      <div className="ui-dialog ui-dialog-sheet relative w-full max-w-2xl max-h-[94dvh] sm:max-h-full overflow-y-auto overscroll-contain studio-scroll max-sm:!rounded-b-none text-[var(--text-primary)] pb-[env(safe-area-inset-bottom)]">
        <div className="px-4 sm:px-6 py-3 sm:py-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-4 sticky top-0 z-10 bg-[color-mix(in_srgb,var(--bg-surface)_88%,transparent)] backdrop-blur-xl">
          <div className="min-w-0">
            <div className="ui-grabber sm:hidden !mt-0 !mb-2" aria-hidden="true" />
            <h2 id="manual-lyrics-title" className="font-display text-[24px] sm:text-[28px] leading-[1.05] tracking-[-0.015em]">Paste Lyrics</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
              {projectTitle ? `${projectTitle} — ` : ''}the AI times every word of your lyrics to the vocals and verifies them.
            </p>
          </div>
          <button type="button" aria-label="Close paste lyrics dialog" onClick={onClose} className="ui-icon-btn !rounded-full shrink-0">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-4">
          <div>
            <label htmlFor="manual-lyrics-text" className="text-[11px] text-[var(--text-muted)] block mb-1">
              The song&apos;s full lyrics, one line per line (copy them from anywhere and paste)
            </label>
            <textarea
              id="manual-lyrics-text"
              ref={areaRef}
              data-testid="manual-lyrics-text"
              rows={12}
              value={text}
              spellCheck={false}
              onChange={(e) => {
                setText(e.target.value);
                if (showEmpty && e.target.value.trim()) setShowEmpty(false);
              }}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  submit();
                }
              }}
              placeholder={'Paste the full lyrics here…\n\n[Verse 1]\nFirst line of the song\nSecond line of the song\n\n[Chorus]\n…'}
              className="w-full min-h-[220px] p-3 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[13px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] resize-y font-mono-time"
            />
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]" data-testid="manual-lyrics-stats">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <ClipboardPaste className="w-3.5 h-3.5 text-[var(--accent)]" />
              {parsed.stats.lines} {parsed.stats.lines === 1 ? 'line' : 'lines'} · {parsed.stats.words} {parsed.stats.words === 1 ? 'word' : 'words'}
            </span>
            {parsed.stats.sections ? <span className="text-[var(--text-muted)]">{parsed.stats.sections} {parsed.stats.sections === 1 ? 'section' : 'sections'}</span> : null}
            <span className="text-[var(--text-muted)]">Your words and line breaks stay exactly as pasted.</span>
          </div>
          {parsed.warnings.length ? (
            <ul className="text-[11px] text-[var(--text-muted)] list-disc pl-4 space-y-0.5" data-testid="manual-lyrics-warnings">
              {parsed.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}

          <div className={`rounded-xl px-3 py-2.5 text-[12px] leading-relaxed border ${hasMedia ? 'border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--text-primary)_4%,transparent)] text-[var(--text-secondary)]' : 'border-[#f5b84a]/40 bg-[#f5b84a]/10 text-[#f5b84a]'}`}>
            {hasMedia ? (
              <span className="inline-flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-[var(--accent)]" />
                <span>
                  The AI times every word to the vocals, places every line on the singing, checks that nothing you pasted is missing and that no singing is left without words, re-listens where it is unsure and shows a quality score.
                  {existingLines > 0 ? ` This replaces the ${existingLines} ${existingLines === 1 ? 'line' : 'lines'} in this project; Undo puts them back in one step.` : ''}
                </span>
              </span>
            ) : (
              <span>This project has no song loaded in this browser yet. Import the audio first, then paste the lyrics to time them against its vocals.</span>
            )}
          </div>

          {showEmpty && !parsed.lines.length ? (
            <div role="alert" className="p-3 rounded-md border border-[var(--danger)]/40 bg-[var(--danger)]/10 text-xs text-[var(--danger)]">
              Paste the lyrics first: the text box is empty.
            </div>
          ) : null}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-subtle)]">
            <button type="button" onClick={onClose} className="px-4 py-2 text-xs font-medium rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]" data-testid="manual-lyrics-cancel">
              Cancel
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={!canSubmit}
              className="ui-btn ui-btn-primary !rounded-xl !text-[13px] disabled:opacity-40 disabled:cursor-not-allowed"
              data-testid="manual-lyrics-submit"
              title={hasMedia ? 'Time and verify every word of the pasted lyrics against the vocals' : 'Load the song in this project first'}
            >
              <ShieldCheck className="w-4 h-4" />
              Verify &amp; sync lyrics
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ManualLyricsModal;
