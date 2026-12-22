/**
 * NOTE: community presets now live in the app's Postgres database (/api/community-presets). This
 * codec is only used to READ uploads older versions of the app stored in Firestore, so each
 * uploader's old entries are copied into the database on their next sign-in.
 *
 * (History) StarDB community presets lived in the app's public media store (`mediaFiles`), which every
 * signed-in account can already read and its owner write under the rules the app was deployed
 * with. So the shared library works for everyone without deploying new Firestore rules.
 *
 * One preset = one public media file with a dedicated MIME type; its bytes are the preset as JSON.
 * Removing a preset re-tags it as removed (the media store never deletes), so it leaves the list.
 */
import type { CommunityPreset } from '../types/studio';

export const COMMUNITY_PRESET_MIME = 'application/vnd.starplaylist.preset+json';
export const COMMUNITY_REMOVED_MIME = 'application/vnd.starplaylist.preset-removed';
export const COMMUNITY_CODEC_V = 1;

type Body = Omit<CommunityPreset, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;

export function encodeCommunityPreset(p: Body): Uint8Array {
  const body = {
    v: COMMUNITY_CODEC_V,
    name: p.name,
    styleId: p.styleId,
    aspectRatio: p.aspectRatio,
    style: p.style,
    ...(p.ownerName ? { ownerName: p.ownerName } : {}),
    ...(p.description ? { description: p.description } : {}),
    ...(p.sourcePresetId ? { sourcePresetId: p.sourcePresetId } : {}),
  };
  return new TextEncoder().encode(JSON.stringify(body));
}

/** Short label kept on the media file itself (<= 240 chars) so a list can show it before the body loads. */
export function communityFileName(p: Pick<Body, 'name' | 'styleId'>): string {
  return `${p.styleId}|${p.name}`.slice(0, 240);
}

export function decodeCommunityPreset(
  bytes: Uint8Array,
  meta: { id: string; ownerId: string; createdAt: number; updatedAt: number }
): CommunityPreset | null {
  try {
    const raw = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || typeof raw.styleId !== 'string' || !raw.style || typeof raw.style !== 'object') {
      return null;
    }
    return {
      id: meta.id,
      ownerId: meta.ownerId,
      name: raw.name.slice(0, 80),
      styleId: raw.styleId as CommunityPreset['styleId'],
      aspectRatio: (typeof raw.aspectRatio === 'string' ? raw.aspectRatio : '16:9') as CommunityPreset['aspectRatio'],
      style: raw.style as CommunityPreset['style'],
      ...(typeof raw.ownerName === 'string' && raw.ownerName ? { ownerName: raw.ownerName.slice(0, 80) } : {}),
      ...(typeof raw.description === 'string' && raw.description ? { description: raw.description.slice(0, 140) } : {}),
      ...(typeof raw.sourcePresetId === 'string' && raw.sourcePresetId ? { sourcePresetId: raw.sourcePresetId } : {}),
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
    };
  } catch {
    return null;
  }
}

/** Merge the media-store library with any legacy `communityPresets` docs (newest wins per id). */
export function mergeCommunityLists(...lists: CommunityPreset[][]): CommunityPreset[] {
  const by = new Map<string, CommunityPreset>();
  for (const list of lists) for (const p of list) {
    const cur = by.get(p.id);
    if (!cur || p.updatedAt > cur.updatedAt) by.set(p.id, p);
  }
  return Array.from(by.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}
