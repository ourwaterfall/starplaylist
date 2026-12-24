/**
 * How a finished video can reach the phone.
 *
 * Inside Google AI Studio's preview, Cadence runs in a sandboxed iframe without `allow-downloads`:
 * Chrome silently drops every `<a download>` click (no error, no event), so "Download" looked like
 * it worked while no file ever arrived. Reproduced in headless Chromium with the same sandbox
 * (scripts: src/harness/ExportHarness.ts): the render finished, the anchor was clicked, the browser
 * started no download. A page cannot read its frame's sandbox flags, so every embedded frame gets
 * the safe plan: share sheet, open the video in its own tab, or open Cadence in its own tab (where
 * downloads work), and the job is never marked "saved" on a click that may have done nothing.
 */

/** True when this page is inside a frame (a cross-origin parent throws on access: also embedded). */
export function isEmbeddedFrame(win: { self: unknown; top: unknown } | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  if (!win) return false;
  try {
    return win.self !== win.top;
  } catch {
    return true;
  }
}

/** A download click counts as "saved" only where downloads are known to be allowed. */
export function downloadCountsAsSaved(env: { embedded: boolean }): boolean {
  return !env.embedded;
}

export const EMBEDDED_SAVE_HELP =
  'The video downloads by itself when it is ready. Inside the AI Studio preview the browser may block that: ' +
  'if nothing arrived, tap Download again, Save / Share (Save to Files / Gallery), or Download link.';

/**
 * Starts a download of `blob` IN THIS PAGE: a programmatic <a download> click (appended to the
 * document, no target, no window.open), the object URL revoked a minute later. Never opens a tab
 * (2026-12-24: the old auto save opened the https link in a new tab, which the AI Studio app on
 * Android cannot reach). Returns false when the browser has no `download` attribute (then the
 * caller offers the share sheet).
 */
export function downloadBlobInPage(blob: Blob, fileName: string, doc: Document | undefined = typeof document === 'undefined' ? undefined : document): boolean {
  if (!doc || typeof URL === 'undefined' || !URL.createObjectURL) return false;
  const a = doc.createElement('a');
  if (!('download' in a)) return false;
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  doc.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}

/** Same for an https link of ours (served as an attachment): the page stays where it is. */
export function downloadUrlInPage(url: string, fileName: string, doc: Document | undefined = typeof document === 'undefined' ? undefined : document): boolean {
  if (!doc) return false;
  const a = doc.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  doc.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}

/** Can this browser hand a file to the share sheet (Web Share Level 2)? */
export function canShareFiles(file: File, nav: (Navigator & { canShare?: (d: ShareData) => boolean }) | undefined = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & { canShare?: (d: ShareData) => boolean })): boolean {
  try {
    return Boolean(nav?.share && nav.canShare?.({ files: [file] }));
  } catch {
    return false;
  }
}
