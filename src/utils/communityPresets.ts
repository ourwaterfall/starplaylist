/**
 * Community presets (pure helpers): ownership, filtering and the Supabase row shape. The library
 * lives in Supabase (table community_presets, see supabase/community_presets.sql). A row is keyed by
 * its uploader + source preset (unique (owner, source_id)), so uploading the same preset again
 * updates the row instead of adding a duplicate.
 */
import type { AspectRatio, CommunityPreset, LyricAnimationStyle, LyricStyleConfig, SavedStylePreset } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import { cleanStyleForCloudMap, createSafeId } from './lyrics';
import { knownStyleId, presetDefaults } from './styleSettings';

export const COMMUNITY_NOTE_MAX = 140;

/** A row of the Supabase table community_presets. */
export interface CommunityPresetRow {
  id: string;
  owner: string;
  style: string;
  name: string;
  note: string;
  author: string;
  source_id: string;
  config: { aspectRatio?: string; style?: Record<string, unknown> } | null;
  created_at: string;
  updated_at: string;
}

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}

export function isCommunityOwner(p: Pick<CommunityPreset, 'ownerId'> | null | undefined, uid: string | null | undefined): boolean {
  return Boolean(p && uid && p.ownerId === uid);
}

/** Search + style filter, newest first. */
export function filterCommunityPresets(list: CommunityPreset[], opts: { styleId?: string | null; query?: string }): CommunityPreset[] {
  const q = (opts.query || '').trim().toLowerCase();
  return list
    .filter((p) => !opts.styleId || p.styleId === opts.styleId)
    .filter((p) => {
      if (!q) return true;
      const label = ANIMATION_STYLES.find((s) => s.id === p.styleId)?.label || p.styleId;
      return [p.name, p.description || '', p.ownerName || '', label].some((x) => x.toLowerCase().includes(q));
    })
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

const RATIOS: AspectRatio[] = ['16:9', '4:3', '9:16', '1:1'];

/** The row to upsert for an upload (owner is the uploader's Supabase user id). */
export function communityRowForUpload(
  source: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'>,
  owner: string,
  extra: { ownerName?: string; description?: string },
  nowIso: string
) {
  const styleId: LyricAnimationStyle = knownStyleId(source.styleId) ? source.styleId : 'kinetic-flip';
  const aspectRatio: AspectRatio = RATIOS.includes(source.aspectRatio) ? source.aspectRatio : '16:9';
  const style = cleanStyleForCloudMap({ ...presetDefaults(styleId), ...(source.style || {}), animationStyle: styleId });
  return {
    owner,
    style: styleId,
    name: (source.name || 'Preset').trim().slice(0, 80) || 'Preset',
    note: String(extra.description || '').replace(/\s+/g, ' ').trim().slice(0, COMMUNITY_NOTE_MAX),
    author: String(extra.ownerName || '').trim().slice(0, 60),
    source_id: safeId(source.id) || createSafeId('preset'),
    config: { aspectRatio, style },
    updated_at: nowIso,
  };
}

/** A Supabase row as the app's CommunityPreset (null when the row is not usable). */
export function rowToCommunityPreset(r: Partial<CommunityPresetRow> | null | undefined): CommunityPreset | null {
  if (!r || typeof r.id !== 'string' || typeof r.owner !== 'string' || typeof r.style !== 'string') return null;
  if (!knownStyleId(r.style)) return null;
  const styleId = r.style as LyricAnimationStyle;
  const cfg = r.config && typeof r.config === 'object' ? r.config : {};
  const aspectRatio = RATIOS.includes(cfg.aspectRatio as AspectRatio) ? (cfg.aspectRatio as AspectRatio) : '16:9';
  const raw = cfg.style && typeof cfg.style === 'object' ? (cfg.style as Partial<LyricStyleConfig>) : {};
  const t = (x: unknown) => {
    const n = typeof x === 'string' ? Date.parse(x) : Number.NaN;
    return Number.isFinite(n) ? n : 0;
  };
  return {
    id: r.id,
    ownerId: r.owner,
    name: String(r.name || 'Preset').slice(0, 80),
    ...(r.author ? { ownerName: String(r.author).slice(0, 60) } : {}),
    ...(r.note ? { description: String(r.note).slice(0, COMMUNITY_NOTE_MAX) } : {}),
    ...(r.source_id ? { sourcePresetId: String(r.source_id) } : {}),
    styleId,
    aspectRatio,
    style: { ...presetDefaults(styleId), ...raw, animationStyle: styleId },
    createdAt: t(r.created_at),
    updatedAt: t(r.updated_at),
  };
}

/** A community preset as one of your own saved presets (for "Save a copy"). */
export function communityToSavedPreset(p: CommunityPreset, uid: string, ownerName: string, now: number): SavedStylePreset {
  return {
    id: createSafeId('preset'),
    ownerId: uid,
    ownerName: ownerName.slice(0, 80),
    name: p.name.slice(0, 80),
    styleId: p.styleId,
    aspectRatio: p.aspectRatio,
    style: { ...p.style, animationStyle: p.styleId },
    createdAt: now,
    updatedAt: now,
  };
}
