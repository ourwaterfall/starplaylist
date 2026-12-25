import type { UserPreferences } from '../types/studio';

/** The export frame rate every new project and export starts on. */
export const DEFAULT_EXPORT_FPS = 60 as const;

/** One-time switch per account: preferences saved while 30 fps was the default move to 60 fps once. */
const FLAG_PREFIX = 'ourstarplaylist:export-fps60-default:';

/**
 * 60 fps became the default export frame rate. Preferences saved before that still say 30 (the old
 * default, almost never a deliberate choice), so move them to 60 exactly once per account; a user
 * who picks 30 again afterwards keeps it.
 */
export function upgradeExportFpsDefault(prefs: UserPreferences, alreadyUpgraded: boolean): UserPreferences {
  if (alreadyUpgraded || prefs.defaultExportFps !== 30) return prefs;
  return { ...prefs, defaultExportFps: DEFAULT_EXPORT_FPS, updatedAt: Date.now() };
}

const upgradedThisSession = new Set<string>();

/** True when the one-time move ran for `uid` in this session (so a cloud copy saved earlier follows it). */
export function exportFpsUpgradedThisSession(uid: string | undefined): boolean {
  return upgradedThisSession.has(uid || 'local');
}

/** Applies upgradeExportFpsDefault once for `uid` on this device and remembers that it ran. */
export function upgradeExportFpsDefaultOnce(prefs: UserPreferences, uid: string | undefined): UserPreferences {
  const key = FLAG_PREFIX + (uid || 'local');
  let done = false;
  try {
    done = localStorage.getItem(key) === '1';
  } catch {
    return prefs;
  }
  const next = upgradeExportFpsDefault(prefs, done);
  if (!done) upgradedThisSession.add(uid || 'local');
  try {
    localStorage.setItem(key, '1');
  } catch {
    // ignore
  }
  return next;
}
