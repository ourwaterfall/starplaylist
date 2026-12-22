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
  'This preview runs inside AI Studio, which blocks downloads, so Download may do nothing here. ' +
  'Use Download link (a real link that downloads in any browser), Share (Save to Files / Gallery), or open Cadence in its own tab and export there.';
