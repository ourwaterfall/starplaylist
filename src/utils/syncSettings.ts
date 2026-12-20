/**
 * Device-level lyric sync preferences (kept in localStorage, not in the cloud project, so the
 * Firestore style/project schemas stay untouched).
 */
export type SyncQuality = 'fast' | 'precise';

export interface SyncSettings {
  /** fast: one AI pass. precise: + LRCLIB human line anchors + chunked, per-word AI timing. */
  quality: SyncQuality;
  /** Show each word this many ms before it is sung (baked into the word times). */
  revealLeadMs: number;
  /** Experimental: pull word starts onto detected vocal onsets (off: it did not beat the AI on our test clips). */
  audioSnap: boolean;
  /** Re-time every line onto the vocals found in the audio (AI / LRCLIB times only as a guide). */
  audioAlign: boolean;
}

export const DEFAULT_SYNC_SETTINGS: SyncSettings = { quality: 'precise', revealLeadMs: 40, audioSnap: false, audioAlign: true };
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
  return {
    quality: r.quality === 'fast' ? 'fast' : r.quality === 'precise' ? 'precise' : DEFAULT_SYNC_SETTINGS.quality,
    revealLeadMs: Number.isFinite(lead) ? Math.round(Math.min(REVEAL_LEAD_MAX_MS, Math.max(0, lead))) : DEFAULT_SYNC_SETTINGS.revealLeadMs,
    audioSnap: r.audioSnap === true,
    audioAlign: r.audioAlign !== false,
  };
}

export function loadSyncSettings(): SyncSettings {
  const s = storage();
  if (!s) return { ...DEFAULT_SYNC_SETTINGS };
  try {
    return sanitizeSyncSettings(JSON.parse(s.getItem(KEY) || '{}'));
  } catch {
    return { ...DEFAULT_SYNC_SETTINGS };
  }
}

export function saveSyncSettings(next: SyncSettings): void {
  storage()?.setItem(KEY, JSON.stringify(sanitizeSyncSettings(next)));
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
