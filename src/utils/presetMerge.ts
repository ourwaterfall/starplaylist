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
