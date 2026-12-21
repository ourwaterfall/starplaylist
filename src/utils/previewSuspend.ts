/**
 * Lets a full-screen layer (the style library) pause the editor's live preview while it covers it,
 * so the preview's renderer does not compete with scrolling the library on a slow phone. Counted,
 * so nested layers work; the preview redraws as soon as the last layer closes.
 */
let holds = 0;
const listeners = new Set<() => void>();

export function suspendPreview(): () => void {
  holds++;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds = Math.max(0, holds - 1);
    if (holds === 0) for (const l of listeners) l();
  };
}

export function isPreviewSuspended(): boolean {
  return holds > 0;
}

/** Called when the preview becomes visible again (to redraw). Returns an unsubscribe. */
export function onPreviewResume(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}
