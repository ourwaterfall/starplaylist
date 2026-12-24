/**
 * How a finished video can reach the phone.
 *
 * Inside Google AI Studio's preview, Cadence runs in a sandboxed iframe without `allow-downloads`:
 * Chrome silently drops every `<a download>` click (no error, no event), so "Download" looked like
 * it worked while no file ever arrived. Reproduced in headless Chromium with the same sandbox
 * (scripts: src/harness/ExportHarness.ts): the render finished, the anchor was clicked, the browser
 * started no download. A page cannot read its frame's sandbox flags, so every embedded frame gets
 * the safe plan: the download is still tried in the same page, the in-page Save bar (Download / Share)
 * stays up, nothing opens a new tab or window, and the job is never marked "saved" on a click that may
 * have done nothing.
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
  'This preview runs inside AI Studio, which may block downloads. If the video did not download, tap Share (Save to Files / Gallery) or Download link and paste the link into Chrome.';

/** What a finished export does by itself, and whether the in-page "Save video" bar stays up. */
export interface AutoSavePlan {
  /** Start the file download right away (an <a download> click on a blob: URL, same page, no new tab). */
  download: boolean;
  /** Keep the "Save video" bar (Download / Share buttons, same page) up: the browser gives no signal
   * when a sandboxed frame drops a download, so inside a frame the user always gets the buttons too. */
  showBar: boolean;
  /** The download counts as saved (only outside a frame). */
  markSaved: boolean;
}

/**
 * Auto save when a video finishes (2026-12-24: never a new window / tab; the old embedded path
 * uploaded the video and window.open()ed the link, a tab the user could not reach in the AI Studio
 * preview on Android).
 */
export function autoSavePlan(env: { embedded: boolean; autoDownload: boolean; visible: boolean }): AutoSavePlan {
  if (!env.autoDownload) return { download: false, showBar: env.embedded, markSaved: false };
  if (!env.visible) return { download: false, showBar: true, markSaved: false };
  return { download: true, showBar: env.embedded, markSaved: !env.embedded };
}

/** Minimal document / URL surface `downloadFile` needs (tests pass fakes). */
export interface DownloadEnv {
  createObjectURL: (b: Blob) => string;
  revokeObjectURL: (u: string) => void;
  createAnchor: () => { href: string; download: string; rel: string; style?: { display: string }; click: () => void };
  append: (a: unknown) => void;
  remove: (a: unknown) => void;
  later: (fn: () => void, ms: number) => void;
}

function browserEnv(): DownloadEnv | null {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) return null;
  return {
    createObjectURL: (b) => URL.createObjectURL(b),
    revokeObjectURL: (u) => URL.revokeObjectURL(u),
    createAnchor: () => document.createElement('a'),
    append: (a) => document.body.appendChild(a as Node),
    remove: (a) => (a as ChildNode).remove(),
    later: (fn, ms) => void setTimeout(fn, ms),
  };
}

/**
 * Downloads a file in this page: a blob: URL on an <a download> clicked programmatically. No target,
 * no window.open: the page stays where it is (Android Chrome saves it to Downloads and shows its
 * download bar). The URL is kept 2 minutes (a slow phone may still be reading it).
 */
export function downloadFile(file: Blob, name: string, env: DownloadEnv | null = browserEnv()): boolean {
  if (!env) return false;
  const url = env.createObjectURL(file);
  const a = env.createAnchor();
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  if (a.style) a.style.display = 'none';
  env.append(a);
  a.click();
  env.remove(a);
  env.later(() => env.revokeObjectURL(url), 120_000);
  return true;
}

/** Downloads an https link in this page (same frame, `download` attribute, no new tab). */
export function downloadUrl(url: string, name: string, env: DownloadEnv | null = browserEnv()): boolean {
  if (!env) return false;
  const a = env.createAnchor();
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  if (a.style) a.style.display = 'none';
  env.append(a);
  a.click();
  env.remove(a);
  return true;
}
