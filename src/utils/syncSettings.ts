/**
 * Device-level lyric sync preferences (kept in localStorage, not in the cloud project, so the
 * Firestore style/project schemas stay untouched).
 */
import { DEFAULT_DISPLAY_HOLD, sanitizeDisplayHold, setDisplayHoldSettings } from './displayHold';

export type SyncQuality = 'fast' | 'precise';

/**
 * How hard the sync works when audio is imported (Dec 2026, the user's ask: "fastest (normal effort),
 * or most powerful the 3x effort"):
 *  - 'fastest': the normal sync pipeline only (v3 engine: LRCLIB anchors, chunked + per-line word
 *    timing, verification, official-lyrics reconcile, polish).
 *  - 'powerful': the normal sync, then deep sync on top - the same pipeline as the Improve sync
 *    button (every timing model on the mix and the vocal-focus copy, the official lyrics as a lyric
 *    check, per-word vote, weak-word onset snap). About 3x the work.
 */
/*
 *  - 'max' (Ultra Max, 2026-12-23, the user: "the strongest mode ... 10x effort ... takes its full
 *    time to get everything perfect: the song name, artist, lyrics, timing, syncing, words"):
 *    a longer listen to identify the song plus a second identification on another part when the
 *    first is unsure; the full transcription of every part (never the instant shortcut); up to 8
 *    gap repairs; deep sync WITH the close-up pass on every line; then a second deep-sync round on
 *    its own result, kept only when it is at least as good. 'powerful' is unchanged (renamed
 *    "Powerful").
 */
export type SyncEffort = 'fastest' | 'powerful' | 'max';
export const SYNC_EFFORTS: readonly SyncEffort[] = ['fastest', 'powerful', 'max'];
/*
 * 5x effort (2026-12-24, the user: "improve all of the lyrics generation modes to 5x more effort"):
 * every mode now runs deep sync + precision sync. Gemini word passes in the vote: Normal 6 (was 0),
 * Powerful 12 + close-up on every line (was 3, no close-up on import), Ultra Max 24 x 2 rounds
 * (was 6 x 2). 'fastest' keeps its id (saved settings) and is shown as "Normal".
 */
export const SYNC_EFFORT_LABELS: Record<SyncEffort, { title: string; sub: string }> = {
  fastest: { title: 'Normal', sub: '6 AI passes' },
  powerful: { title: 'Powerful', sub: '12 AI passes + close-up' },
  max: { title: 'Ultra Max', sub: '24 AI passes · 2 rounds' },
};
/** Ultra Max: how much longer than Normal. */
export const SYNC_MAX_FACTOR = 5;
/** Deep sync runs after the normal sync (Powerful and Ultra Max). */
export const effortRunsDeepSync = (e: SyncEffort): boolean => e !== 'fastest';
/** How much longer Powerful takes than Normal. */
export const SYNC_POWERFUL_FACTOR = 2;
/** Normal (with its deep sync + precision since 2026-12-24) vs the old plain sync. */
export const SYNC_NORMAL_FACTOR = 2.2;

export interface SyncSettings {
  /**
   * Always 'precise' since the v3 engine (Dec 2026): every AI lyrics path runs all passes (LRCLIB
   * anchors, chunked + per-line word timing, verification and retry). 'fast' is kept in the type
   * only so old saved settings load; it is read as 'precise'.
   */
  quality: SyncQuality;
  /** Show each word this many ms before it is sung (baked into the word times). */
  revealLeadMs: number;
  /** Experimental: pull word starts onto detected vocal onsets (off: it did not beat the AI on our test clips). */
  audioSnap: boolean;
  /** Display hold: how long a line / its last word stays after it is sung when the next line is further away (s). */
  holdMaxSec: number;
  /** Display hold: the last line stays until the end of the clip. */
  holdThroughEnd: boolean;
  /** Sync effort on import ('powerful' = deep sync after the normal sync). The user's choice is remembered. */
  syncEffort: SyncEffort;
  /**
   * Run deep sync (the Improve sync pipeline) right after an import. Kept in step with
   * `syncEffort` (true exactly when it is 'powerful') so older code and saves keep working; a
   * missing key or a failure keeps the normal import result.
   */
  deepSyncOnImport: boolean;
}

export const DEFAULT_SYNC_SETTINGS: SyncSettings = { quality: 'precise', revealLeadMs: 40, audioSnap: false, holdMaxSec: DEFAULT_DISPLAY_HOLD.maxHoldSec, holdThroughEnd: DEFAULT_DISPLAY_HOLD.holdThroughEnd, syncEffort: 'powerful', deepSyncOnImport: true };
export const REVEAL_LEAD_MAX_MS = 150;

const KEY = 'cadence.syncSettings.v1';
const LEAD_KEY = 'cadence.appliedRevealLead.v1';

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function sanitizeSyncSettings(raw: unknown): SyncSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<SyncSettings>;
  const lead = Number(r.revealLeadMs);
  const hold = sanitizeDisplayHold({ maxHoldSec: r.holdMaxSec, holdThroughEnd: r.holdThroughEnd });
  return {
    // v3: maximum quality on every sync, whatever an older save said
    quality: 'precise',
    revealLeadMs: Number.isFinite(lead) ? Math.round(Math.min(REVEAL_LEAD_MAX_MS, Math.max(0, lead))) : DEFAULT_SYNC_SETTINGS.revealLeadMs,
    audioSnap: r.audioSnap === true,
    holdMaxSec: hold.maxHoldSec,
    holdThroughEnd: hold.holdThroughEnd,
    ...effortFields(r),
  };
}

/** The effort from a save: `syncEffort` wins; an older save maps its "Deep sync on import" box (off = fastest). */
function effortFields(r: Partial<SyncSettings>): Pick<SyncSettings, 'syncEffort' | 'deepSyncOnImport'> {
  const effort: SyncEffort = (SYNC_EFFORTS as readonly unknown[]).includes(r.syncEffort)
    ? (r.syncEffort as SyncEffort)
    : r.deepSyncOnImport === false
      ? 'fastest'
      : DEFAULT_SYNC_SETTINGS.syncEffort;
  return { syncEffort: effort, deepSyncOnImport: effortRunsDeepSync(effort) };
}

/** A settings patch that sets the effort (keeps the legacy flag in step). */
export function syncEffortPatch(effort: SyncEffort): Pick<SyncSettings, 'syncEffort' | 'deepSyncOnImport'> {
  return { syncEffort: effort, deepSyncOnImport: effortRunsDeepSync(effort) };
}

/**
 * Rough time a sync takes for a clip of `durationSec` (seconds), from the import's stages: song
 * lookup + upload (~15 s) plus the AI listening at about a third of real time. 'powerful' runs the
 * deep sync on top, about SYNC_POWERFUL_FACTOR x the work in total. An estimate for the picker only;
 * the real time depends on the models and the network.
 */
export function estimateSyncSeconds(durationSec: number, effort: SyncEffort): number {
  const d = Number.isFinite(durationSec) && durationSec > 0 ? Math.min(durationSec, 60 * 60) : 180;
  const normal = (15 + d * 0.35) * SYNC_NORMAL_FACTOR;
  return Math.round(effort === 'max' ? normal * SYNC_MAX_FACTOR : effort === 'powerful' ? normal * SYNC_POWERFUL_FACTOR : normal);
}

/** Extra time Ultra Max adds over Fastest for this clip (s). */
export function maxExtraSeconds(durationSec: number): number {
  return estimateSyncSeconds(durationSec, 'max') - estimateSyncSeconds(durationSec, 'fastest');
}

/** Extra time 'Powerful' adds over 'Fastest' for this clip (s). */
export function powerfulExtraSeconds(durationSec: number): number {
  return estimateSyncSeconds(durationSec, 'powerful') - estimateSyncSeconds(durationSec, 'fastest');
}

/** "about 40 s" / "about 2 min" / "about 1 min 30 s". */
export function formatApproxDuration(sec: number): string {
  const s = Math.max(5, Math.round(sec / 5) * 5);
  if (s < 60) return `about ${s} s`;
  const m = Math.floor(s / 60);
  const rest = Math.round((s - m * 60) / 15) * 15;
  return rest && rest < 60 ? `about ${m} min ${rest} s` : `about ${rest >= 60 ? m + 1 : m} min`;
}

export function loadSyncSettings(): SyncSettings {
  const s = storage();
  let out: SyncSettings = { ...DEFAULT_SYNC_SETTINGS };
  if (s) {
    try {
      out = sanitizeSyncSettings(JSON.parse(s.getItem(KEY) || '{}'));
    } catch {
      out = { ...DEFAULT_SYNC_SETTINGS };
    }
  }
  setDisplayHoldSettings({ maxHoldSec: out.holdMaxSec, holdThroughEnd: out.holdThroughEnd });
  return out;
}

export function saveSyncSettings(next: SyncSettings): void {
  const clean = sanitizeSyncSettings(next);
  setDisplayHoldSettings({ maxHoldSec: clean.holdMaxSec, holdThroughEnd: clean.holdThroughEnd });
  try {
    storage()?.setItem(KEY, JSON.stringify(clean));
  } catch {
    /* storage full or blocked in this frame */
  }
  // other open panels (the import window, the sync settings) pick the change up
  try {
    if (typeof window !== 'undefined' && typeof CustomEvent !== 'undefined') window.dispatchEvent(new CustomEvent(SYNC_SETTINGS_EVENT, { detail: clean }));
  } catch {
    /* no DOM events here (tests / workers) */
  }
}

/** Window event fired with the saved settings whenever they change. */
export const SYNC_SETTINGS_EVENT = 'cadence:syncSettings';

/** Saves just the sync effort (the import window and the Improve sync panel share it). */
export function saveSyncEffort(effort: SyncEffort): SyncSettings {
  const next = { ...loadSyncSettings(), ...syncEffortPatch(effort) };
  saveSyncSettings(next);
  return sanitizeSyncSettings(next);
}

/** Lead (ms) already baked into a project's word times, so a change only shifts the difference. */
export function getAppliedRevealLead(projectId: string): number {
  const s = storage();
  if (!s) return 0;
  try {
    const map = JSON.parse(s.getItem(LEAD_KEY) || '{}') as Record<string, number>;
    const v = Number(map[projectId]);
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

export function setAppliedRevealLead(projectId: string, leadMs: number): void {
  const s = storage();
  if (!s) return;
  try {
    const map = JSON.parse(s.getItem(LEAD_KEY) || '{}') as Record<string, number>;
    map[projectId] = Math.round(leadMs);
    s.setItem(LEAD_KEY, JSON.stringify(map));
  } catch {
    /* storage full or blocked: lead just won't be remembered */
  }
}

/**
 * Improve sync: what to improve (2026-12-24, the user: "make sure I can pick, improve lyrics
 * timing, accuracy, etc."). Every choice keeps locked lines exactly and is one undo step.
 *  - timing: re-time every word (the words stay exactly as they are);
 *  - words: fix misheard / wrong words (the verified official lyrics when the song is known,
 *    otherwise what the models agree they hear), then time the corrected words;
 *  - missing: add sung lines / words that have no lyrics yet;
 *  - all: words, then missing lines, then timing.
 */
export type ImproveTarget = 'timing' | 'words' | 'missing' | 'all';
export const IMPROVE_TARGETS: readonly ImproveTarget[] = ['all', 'timing', 'words', 'missing'];
export const IMPROVE_TARGET_LABELS: Record<ImproveTarget, { title: string; hint: string }> = {
  all: { title: 'All', hint: 'Re-time every word and line; your lyrics text never changes (Accuracy / Missing lines edit words)' },
  timing: { title: 'Timing', hint: 'Re-time every word; the words stay as they are' },
  words: { title: 'Accuracy', hint: 'Fix wrong or misheard words (official lyrics when the song is verified)' },
  missing: { title: 'Missing lines', hint: 'Add sung lines and words that have no lyrics yet' },
};
const IMPROVE_TARGET_KEY = 'cadence_improve_target_v1';
export function loadImproveTarget(): ImproveTarget {
  try {
    const v = localStorage.getItem(IMPROVE_TARGET_KEY);
    return (IMPROVE_TARGETS as readonly string[]).includes(v || '') ? (v as ImproveTarget) : 'all';
  } catch {
    return 'all';
  }
}
export function saveImproveTarget(t: ImproveTarget): void {
  try {
    localStorage.setItem(IMPROVE_TARGET_KEY, t);
  } catch {
    /* private mode */
  }
}
