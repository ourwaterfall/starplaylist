/**
 * Song files kept for the life of the page, whatever the browser's storage does.
 *
 * Inside AI Studio's preview the app runs in a cross-site iframe, where IndexedDB can be refused,
 * partitioned, full, or slow. Every song a project gets (an import, a batch song, a cloud download)
 * is also kept here by reference, so the export queue and "Retry" can always find it again during
 * this visit. A Blob from a picked file is backed by that file, and big blobs are paged to disk by
 * the browser, so holding the reference costs little memory. Persistent storage stays a bonus.
 */

const byProject = new Map<string, Blob>();
const byMedia = new Map<string, Blob>();
/** Oldest first; capped so a very long session does not pin every song it ever touched. */
const MAX_ENTRIES = 400;

function trim(map: Map<string, Blob>) {
  while (map.size > MAX_ENTRIES) {
    const first = map.keys().next();
    if (first.done) break;
    map.delete(first.value);
  }
}

export function rememberSessionMedia(projectId: string | null | undefined, blob: Blob | null | undefined, mediaId?: string | null): void {
  if (!blob || blob.size === 0) return;
  if (projectId) {
    byProject.delete(projectId);
    byProject.set(projectId, blob);
    trim(byProject);
  }
  if (mediaId) {
    byMedia.delete(mediaId);
    byMedia.set(mediaId, blob);
    trim(byMedia);
  }
}

export function sessionMedia(projectId: string | null | undefined, mediaId?: string | null): Blob | null {
  return (projectId ? byProject.get(projectId) : undefined) ?? (mediaId ? byMedia.get(mediaId) : undefined) ?? null;
}

/** This visit's copy kept under the project itself (never the shared media id cache). */
export function sessionProjectMedia(projectId: string | null | undefined): Blob | null {
  return (projectId ? byProject.get(projectId) : undefined) ?? null;
}

/** This visit's copy kept under a server media id: whatever was last saved under that id. */
export function sessionAliasMedia(mediaId: string | null | undefined): Blob | null {
  return (mediaId ? byMedia.get(mediaId) : undefined) ?? null;
}

/** True when this visit's copy is kept under the project itself (not the shared `media:<id>` cache). */
export function hasSessionProjectMedia(projectId: string | null | undefined): boolean {
  return Boolean(projectId && byProject.has(projectId));
}

export function forgetSessionMedia(projectId: string): void {
  byProject.delete(projectId);
}

/** Tests only. */
export function clearSessionMedia(): void {
  byProject.clear();
  byMedia.clear();
}
