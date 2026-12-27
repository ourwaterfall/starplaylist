/** Which build of the app this is (set at build time by vite.config.ts; "dev" in tests). */
export interface BuildInfo {
  /** Short git commit, or "src-<hash>" of the source when git is not available, or "dev". */
  sha: string;
  /** ISO time the bundle was built. */
  time: string;
  dirty: boolean;
}

declare const __BUILD_INFO__: BuildInfo | undefined;

export function buildInfo(): BuildInfo {
  try {
    if (typeof __BUILD_INFO__ !== 'undefined' && __BUILD_INFO__) return __BUILD_INFO__;
  } catch {
    /* not defined (tests) */
  }
  return { sha: 'dev', time: '', dirty: false };
}

/** "7df8334 · Dec 27 12:51" (build time in the viewer's own time zone). */
export function buildLabel(info: BuildInfo, locale?: string): string {
  const d = info.time ? new Date(info.time) : null;
  const when = d && !Number.isNaN(d.getTime()) ? d.toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '';
  return `${info.sha}${info.dirty ? '+' : ''}${when ? ` · ${when}` : ''}`;
}
