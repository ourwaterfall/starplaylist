import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message?: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** 'danger' paints the confirm button red (deletes). */
  tone?: 'default' | 'danger';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * In-app confirmation popup in the studio's own look (used instead of window.confirm).
 * A bottom sheet on phones, a centred card on larger screens. Escape or a tap outside cancels.
 */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'default',
  busy = false,
  onConfirm,
  onCancel,
}) => {
  const titleId = useId();
  const descId = useId();
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    if (!open) return;
    const prevFocus = document.activeElement as HTMLElement | null;
    // Focus the safe choice for deletes, the action otherwise.
    (tone === 'danger' ? cancelRef.current : confirmRef.current)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyRef.current) {
        e.preventDefault();
        onCancelRef.current();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      prevFocus?.focus?.();
    };
    // Only when it opens or closes, so re-renders behind it never move focus.
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  const confirmClass =
    tone === 'danger'
      ? 'bg-[var(--danger)] text-white hover:opacity-90'
      : 'bg-[var(--accent)] text-[var(--accent-ink)] hover:opacity-90';

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
      data-testid="confirm-dialog"
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={message ? descId : undefined}
        className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-5"
      >
        <h2 id={titleId} className="text-sm font-semibold break-words">
          {title}
        </h2>
        {message && (
          <p id={descId} className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
            {message}
          </p>
        )}
        <div className="mt-4 grid grid-cols-2 gap-2">
          <button
            ref={cancelRef}
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="h-11 sm:h-9 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-sm sm:text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] disabled:opacity-40"
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`h-11 sm:h-9 rounded-md text-sm sm:text-xs font-semibold disabled:opacity-50 ${confirmClass}`}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
