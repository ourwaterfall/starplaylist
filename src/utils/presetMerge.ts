import type { AspectRatio, LyricStyleConfig, SavedStylePreset } from '../types/studio';

/**
 * Saved style presets live in a top-level `stylePresets` collection that every signed-in account
 * can read (only the owner can change or delete one). Presets saved before that live under
 * `users/{uid}/stylePresets`; they are still read and merged in so nothing is lost.
 * A shared copy wins over a legacy copy with the same id.
 */
export function mergeStylePresetLists(
  shared: SavedStylePreset[],
  legacy: SavedStylePreset[],
  local: SavedStylePreset[] = []
): SavedStylePreset[] {
  const byId = new Map<string, SavedStylePreset>();
  const put = (list: SavedStylePreset[], source: SavedStylePreset['source']) => {
    for (const p of list) {
      if (!p || typeof p.id !== 'string' || !p.id) continue;
      if (byId.has(p.id) && source !== 'shared') continue;
      byId.set(p.id, { ...p, source });
    }
  };
  put(shared, 'shared');
  put(legacy, 'legacy');
  put(local, 'local');
  return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

/** Only the account that saved a preset can update, rename or delete it. */
export function canEditStylePreset(preset: SavedStylePreset | undefined | null, uid: string | null | undefined): boolean {
  return Boolean(preset && uid && preset.ownerId === uid);
}

/** Legacy presets owned by `uid` that have no shared copy yet (to copy into the shared collection). */
export function legacyPresetsToMigrate(shared: SavedStylePreset[], legacy: SavedStylePreset[], uid: string): SavedStylePreset[] {
  const sharedIds = new Set(shared.map((p) => p.id));
  return legacy.filter((p) => p.ownerId === uid && !sharedIds.has(p.id));
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
}

/**
 * True when the current style (or aspect ratio) differs from what the preset holds, so the
 * "Update preset" button has something to save. Keys the preset never stored are ignored unless
 * the current style sets them to something other than the style default.
 */
export function isStylePresetDirty(
  preset: SavedStylePreset,
  currentStyle: LyricStyleConfig,
  currentAspect: AspectRatio,
  defaults?: Partial<LyricStyleConfig>
): boolean {
  if ((preset.aspectRatio || '16:9') !== currentAspect) return true;
  const saved = (preset.style || {}) as unknown as Record<string, unknown>;
  const curr = (currentStyle || {}) as unknown as Record<string, unknown>;
  const defs = (defaults || {}) as Record<string, unknown>;
  const ignore = new Set(['customBackdropDataUrl', 'styleSettings', 'filmGrain', 'aspectRatio']);
  const keys = new Set([...Object.keys(saved), ...Object.keys(curr)]);
  for (const k of keys) {
    if (ignore.has(k)) continue;
    const a = k in saved ? saved[k] : defs[k];
    const b = k in curr ? curr[k] : defs[k];
    if (a === undefined || b === undefined) continue;
    if (stableStringify(a) !== stableStringify(b)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Offline queue: preset saves, updates and deletes that could not reach the cloud (offline, or
// the request failed) are kept on the device and replayed on the next sign-in or when the
// connection comes back. Until then they are shown on top of the cloud list.
// ---------------------------------------------------------------------------------------------

export type PendingPresetOp =
  | { kind: 'upsert'; preset: SavedStylePreset; queuedAt: number }
  | { kind: 'delete'; id: string; queuedAt: number };

/**
 * Add an op to the queue. The newest op for a preset id replaces older ones. Deleting a preset
 * that only ever existed on this device (never reached the cloud) drops it from the queue entirely.
 */
export function queuePresetOp(queue: PendingPresetOp[], op: PendingPresetOp, existsInCloud = true): PendingPresetOp[] {
  const id = op.kind === 'upsert' ? op.preset.id : op.id;
  const rest = queue.filter((q) => (q.kind === 'upsert' ? q.preset.id : q.id) !== id);
  if (op.kind === 'delete' && !existsInCloud) return rest;
  return [...rest, op];
}

/** Same name, style, aspect ratio and settings: saving it again would only make a duplicate. */
export function isSamePresetContent(a: SavedStylePreset, b: SavedStylePreset): boolean {
  return (
    a.name.trim().toLowerCase() === b.name.trim().toLowerCase() &&
    a.styleId === b.styleId &&
    (a.aspectRatio || '16:9') === (b.aspectRatio || '16:9') &&
    stableStringify(a.style || {}) === stableStringify(b.style || {})
  );
}

export interface PendingPresetPlan {
  /** Presets to write to the cloud (create or overwrite). */
  upload: SavedStylePreset[];
  /** Preset ids to delete from the cloud. */
  remove: string[];
  /** Ops that need no work (already in the cloud, newer in the cloud, or not ours). */
  dropped: PendingPresetOp[];
}

/**
 * Decide what to replay against the cloud list after sign-in. No duplicates: an upsert whose id
 * is already in the cloud with an equal or newer copy is dropped, and so is a new preset whose
 * content matches one this account already has in the cloud. Only the owner's presets are written.
 */
export function planPendingPresetSync(queue: PendingPresetOp[], cloud: SavedStylePreset[], uid: string): PendingPresetPlan {
  const byId = new Map(cloud.map((p) => [p.id, p]));
  const plan: PendingPresetPlan = { upload: [], remove: [], dropped: [] };
  for (const op of queue) {
    if (op.kind === 'delete') {
      const remote = byId.get(op.id);
      if (remote && remote.ownerId === uid) plan.remove.push(op.id);
      else plan.dropped.push(op);
      continue;
    }
    const p = op.preset;
    if (p.ownerId !== uid) {
      plan.dropped.push(op);
      continue;
    }
    const remote = byId.get(p.id);
    if (remote) {
      if (remote.ownerId !== uid || (remote.updatedAt || 0) >= (p.updatedAt || 0) || isSamePresetContent(remote, p)) {
        plan.dropped.push(op);
      } else {
        plan.upload.push(p);
      }
      continue;
    }
    const dup = cloud.some((c) => c.ownerId === uid && isSamePresetContent(c, p));
    const dupInBatch = plan.upload.some((u) => isSamePresetContent(u, p));
    if (dup || dupInBatch) plan.dropped.push(op);
    else plan.upload.push(p);
  }
  return plan;
}

/** The list the user sees: the cloud list with queued (not yet synced) changes applied on top. */
export function applyPendingPresetOps(list: SavedStylePreset[], queue: PendingPresetOp[]): SavedStylePreset[] {
  const byId = new Map(list.map((p) => [p.id, p]));
  for (const op of queue) {
    if (op.kind === 'delete') byId.delete(op.id);
    else byId.set(op.preset.id, { ...op.preset, source: 'local' });
  }
  return Array.from(byId.values()).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}

/** True when a save failed because the device is offline or the network dropped (worth queueing). */
export function isOfflineError(error: unknown, online = true): boolean {
  if (!online) return true;
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const code = (error as { code?: string } | null)?.code || '';
  return /offline|network|unavailable|timed out|timeout|failed to fetch|deadline/i.test(msg) || /unavailable|deadline-exceeded/.test(code);
}

export function parsePendingPresetOps(raw: string | null): PendingPresetOp[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (o): o is PendingPresetOp =>
        o &&
        ((o.kind === 'upsert' && o.preset && typeof o.preset.id === 'string') ||
          (o.kind === 'delete' && typeof o.id === 'string'))
    );
  } catch {
    return [];
  }
}
