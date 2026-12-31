/**
 * Which stored copy of a song a project plays, and when a shared copy may be trusted.
 *
 * A song can be kept in four places on this device: this visit's memory and IndexedDB, each under
 * the project itself or under the shared `media:<id>` cache (the file last uploaded or downloaded
 * under that server media id). Several projects can carry one media id (a duplicated video, a
 * public song opened twice, or a video whose audio was re-attached before media ids were
 * content-checked), so only the project's OWN copy is known to be its song. The lookup order is:
 *
 *   1. this visit's copy kept under the project
 *   2. IndexedDB under the project
 *   3. this visit's copy kept under the media id   (shared: fromMediaAlias)
 *   4. IndexedDB under the media id                 (shared: fromMediaAlias)
 *
 * Before, (3) was checked ahead of (2): once any project with that media id had been downloaded
 * this visit, every other project sharing the id played that same song instead of its own file.
 */

export interface StoredMediaHit {
  blob: Blob;
  mimeType?: string;
  /** Found only under the shared media id cache, so it may hold another project's song. */
  fromMediaAlias: boolean;
}

type Getter = () => Promise<{ blob: Blob; mimeType?: string } | null> | { blob: Blob; mimeType?: string } | null;

export interface StoredMediaSources {
  sessionProject: Getter;
  storedProject: Getter;
  sessionAlias: Getter;
  storedAlias: Getter;
}

const usable = (hit: { blob: Blob } | null | undefined): hit is { blob: Blob; mimeType?: string } =>
  Boolean(hit && hit.blob && hit.blob.size > 0);

/** Reads the sources in order and stops at the first non-empty one (later ones are never read). */
export async function resolveStoredMedia(sources: StoredMediaSources): Promise<StoredMediaHit | null> {
  const order: Array<[Getter, boolean]> = [
    [sources.sessionProject, false],
    [sources.storedProject, false],
    [sources.sessionAlias, true],
    [sources.storedAlias, true],
  ];
  for (const [get, fromMediaAlias] of order) {
    let hit: { blob: Blob; mimeType?: string } | null = null;
    try {
      hit = await get();
    } catch {
      hit = null;
    }
    if (usable(hit)) return { blob: hit.blob, mimeType: hit.mimeType, fromMediaAlias };
  }
  return null;
}

export type AliasDecision = 'attach' | 'download';

/**
 * A copy found only under the shared media id is played straight away unless the server says the
 * id holds different bytes. The check is raced against a short timeout so a slow network never
 * holds Play up: 'unknown' and a timeout keep the local copy (it is re-checked in the background).
 */
export async function decideAliasCopy(
  check: () => Promise<'match' | 'mismatch' | 'unknown'>,
  timeoutMs: number
): Promise<{ decision: AliasDecision; verdict: 'match' | 'mismatch' | 'unknown' | 'timeout' }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), Math.max(0, timeoutMs));
  });
  try {
    const verdict = await Promise.race([check().catch(() => 'unknown' as const), timeout]);
    return { decision: verdict === 'mismatch' ? 'download' : 'attach', verdict };
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
