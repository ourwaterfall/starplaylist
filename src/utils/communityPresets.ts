/**
 * Community presets (pure helpers): ids, ownership, filtering and the cloud payload. A community
 * entry is keyed by its uploader + source preset, so uploading the same preset again updates the
 * entry instead of adding a duplicate.
 */
import type { AspectRatio, CommunityPreset, LyricAnimationStyle, SavedStylePreset } from '../types/studio';
import { ANIMATION_STYLES } from '../data/presets';
import { cleanStyleForCloudMap, createSafeId } from './lyrics';
import { knownStyleId, presetDefaults } from './styleSettings';
import { ownerHandle } from './watermarkCreator';

export const COMMUNITY_NOTE_MAX = 140;

function safeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}

/** The community id for one of an account's saved presets (stable: re-uploads overwrite it). */
export function communityIdFor(sourcePresetId: string, uid: string): string {
  const id = safeId(`cp_${uid.slice(0, 40)}_${sourcePresetId}`);
  return id.length > 3 ? id : createSafeId('cp');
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

/** Firestore payload for an upload (validated against firestore.rules: communityPresets). */
export function sanitizeCommunityPresetForCloud(
  source: Pick<SavedStylePreset, 'id' | 'name' | 'styleId' | 'aspectRatio' | 'style'>,
  uid: string,
  extra: { ownerName?: string; description?: string }
) {
  const styleId: LyricAnimationStyle = knownStyleId(source.styleId) ? source.styleId : 'kinetic-flip';
  const ratios: AspectRatio[] = ['16:9', '4:3', '9:16', '1:1'];
  const aspectRatio: AspectRatio = ratios.includes(source.aspectRatio) ? source.aspectRatio : '16:9';
  const style = cleanStyleForCloudMap({ ...presetDefaults(styleId), ...(source.style || {}), animationStyle: styleId });
  const ownerName = String(extra.ownerName || '').trim().slice(0, 80);
  const description = String(extra.description || '').replace(/\s+/g, ' ').trim().slice(0, COMMUNITY_NOTE_MAX);
  const sourcePresetId = safeId(source.id);
  return {
    id: communityIdFor(source.id, uid),
    ownerId: uid,
    name: (source.name || 'Preset').trim().slice(0, 80) || 'Preset',
    styleId,
    aspectRatio,
    style,
    ...(ownerName ? { ownerName } : {}),
    ...(description ? { description } : {}),
    ...(sourcePresetId ? { sourcePresetId } : {}),
  };
}

/**
 * A community preset's style with its uploader as the watermark creator: a blank watermark on a
 * style that came from someone draws '@' + their name instead of the family creator. Keeps the
 * style's own watermarkCreator when the uploader's name gives no usable handle.
 */
export function communityStyleWithCreator(p: Pick<CommunityPreset, 'style' | 'styleId' | 'ownerName'>): CommunityPreset['style'] {
  const handle = ownerHandle(p.ownerName);
  const style = { ...p.style, animationStyle: p.styleId };
  if (handle) style.watermarkCreator = handle;
  return style;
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
    // the copy keeps the uploader as the watermark creator (the style came from them)
    style: communityStyleWithCreator(p),
    createdAt: now,
    updatedAt: now,
  };
}
