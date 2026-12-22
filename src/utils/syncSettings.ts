/**
 * Device-level lyric sync preferences (kept in localStorage, not in the cloud project, so the
 * Firestore style/project schemas stay untouched).
 */
import { DEFAULT_DISPLAY_HOLD, sanitizeDisplayHold, setDisplayHoldSettings } from './displayHold';

export type SyncQuality = 'fast' | 'precise';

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
  /**
   * Run deep sync (the Improve sync pipeline: every timing model, the vocal-focus audio, the
   * official-lyrics check) right after an import. On by default since Dec 2026; a missing key or a
   * failure keeps the normal import result.
   */
  deepSyncOnImport: boolean;
}

export const DEFAULT_SYNC_SETTINGS: SyncSettings = { quality: 'precise', revealLeadMs: 40, audioSnap: false, holdMaxSec: DEFAULT_DISPLAY_HOLD.maxHoldSec, holdThroughEnd: DEFAULT_DISPLAY_HOLD.holdThroughEnd, deepSyncOnImport: true };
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
    deepSyncOnImport: r.deepSyncOnImport !== false,
  };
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
  storage()?.setItem(KEY, JSON.stringify(clean));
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
