/**
 * NOTE: presets are now saved in the app's Postgres database through /api/presets
 * (src/server/presetDb.ts, src/stardb/presetApi.ts). The Firestore save paths described below are
 * no longer used for writing; resolvePresetStyleId, overlayPendingPresets and
 * localPresetsToUpload are still used (reading old Firestore copies once, the "Uploading" overlay,
 * and copying device-only presets into the database on sign-in).
 *
 * (History) Saving a private style preset to the cloud, whatever version of firestore.rules is live.
 *
 * firestore.rules only changes in Firebase when someone deploys it; the repo copy is not deployed
 * automatically. Older deployed rules checked a preset's `styleId` against a hard-coded list of
 * styles that existed back then (the very first preset rules knew 5 styles), so every preset saved
 * on a newer style was refused with "Missing or insufficient permissions" on every path, and the
 * save was dropped. The save now tries, in order:
 *
 *  1. the shared collection `stylePresets/{id}` (current behaviour),
 *  2. the owner-only path `users/{uid}/stylePresets/{id}` with the real styleId,
 *  3. the same owner-only path as a "compat envelope": `styleId` is a style every deployed rules
 *     version accepts, and the real style travels in `style.animationStyle` (which every preset
 *     already carries). Readers take the style from `style.animationStyle` (resolvePresetStyleId),
 *  4. the app server (Admin SDK, owner checked with the Firebase ID token), which writes the same
 *     owner-only doc without depending on any rules.
 *
 * Only when every path refuses is the save reported as refused; the caller keeps it on the device
 * and keeps retrying (StarDB outbox), so nothing is lost.
 */
import type { SavedStylePreset } from '../types/studio';
import { knownStyleId } from './styleSettings';

/** A styleId that every deployed version of the preset rules accepts. */
export const COMPAT_ENVELOPE_STYLE_ID = 'kinetic-flip';

export type PresetSaveTarget = 'shared' | 'legacy';

export interface PresetSaveAttempt {
  name: string;
  target: PresetSaveTarget;
  run: () => Promise<void>;
}

/** True for an error that means "this path will not take the write" (rules, bad data, not deployed). */
export function isRefusalError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const code = String((error as { code?: string } | null)?.code || '');
  return /permission|insufficient|invalid-argument|failed-precondition|not configured|status 40[034]|\b40[034]\b|not-found/i.test(
    `${msg} ${code}`
  );
}

/** Short readable reason (a wrapped Firestore error carries JSON with the original message). */
export function refusalReason(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error ?? '');
  try {
    const j = JSON.parse(msg) as { error?: string };
    if (j && typeof j.error === 'string') return j.error;
  } catch {
    /* not JSON */
  }
  return msg;
}

/**
 * Run the save paths in order. A path that refuses moves on to the next one; any other error
 * (offline, timeout, "Only the account...") stops and is thrown as-is so the caller can retry.
 * When every path refuses, throws one error with code 'permission-denied' naming each reason.
 */
export async function saveThroughFirstAcceptingPath(attempts: PresetSaveAttempt[]): Promise<PresetSaveTarget> {
  const reasons: string[] = [];
  for (const a of attempts) {
    try {
      await a.run();
      return a.target;
    } catch (error) {
      // a passing failure (offline / timeout) or an owner check: stop here; the outbox retries
      if (!isRefusalError(error) || (error instanceof Error && /Only the account/.test(error.message))) throw error;
      reasons.push(`${a.name}: ${refusalReason(error).slice(0, 100)}`);
    }
  }
  throw Object.assign(new Error(`The cloud refused this preset (${reasons.join(' | ')})`), {
    code: 'permission-denied',
  });
}

/** The preset as written on the compat path: same doc, styleId swapped for one every rules version accepts. */
export function toCompatEnvelope<T extends { styleId: string; style: Record<string, unknown> | object }>(payload: T): T {
  const style = { ...(payload.style as Record<string, unknown>) };
  if (!knownStyleId(style.animationStyle)) style.animationStyle = payload.styleId;
  return { ...payload, styleId: COMPAT_ENVELOPE_STYLE_ID, style } as T;
}

/** The preset's real style: `style.animationStyle` when it is a known style, else the stored styleId. */
export function resolvePresetStyleId(data: { styleId?: unknown; style?: unknown }): string {
  const fromStyle = (data.style as { animationStyle?: unknown } | undefined)?.animationStyle;
  if (knownStyleId(fromStyle)) return fromStyle;
  return typeof data.styleId === 'string' ? data.styleId : '';
}

/**
 * Presets saved on this device that have not reached the cloud yet (held in the StarDB outbox),
 * laid over the cloud list: a pending save replaces an older cloud copy with the same id and is
 * marked source 'local' so the UI can say it is still uploading.
 */
export function overlayPendingPresets(merged: SavedStylePreset[], pending: SavedStylePreset[]): SavedStylePreset[] {
  const byId = new Map(merged.map((p) => [p.id, p] as const));
  for (const p of pending) {
    if (!p || typeof p.id !== 'string' || !p.id) continue;
    const cur = byId.get(p.id);
    if (cur && (cur.updatedAt || 0) > (p.updatedAt || 0)) continue;
    byId.set(p.id, { ...p, source: 'local' });
  }
  return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

/**
 * Presets from the old on-device store (before cloud saves) that belong to `uid` and are missing
 * from the cloud: these are uploaded once on sign-in.
 */
export function localPresetsToUpload(local: SavedStylePreset[], cloud: SavedStylePreset[], uid: string): SavedStylePreset[] {
  const inCloud = new Set(cloud.map((p) => p.id));
  return local.filter(
    (p) =>
      p &&
      typeof p.id === 'string' &&
      p.id &&
      !inCloud.has(p.id) &&
      (!p.ownerId || p.ownerId === 'local' || p.ownerId === uid)
  );
}
