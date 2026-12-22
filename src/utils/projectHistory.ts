/**
 * Recent and History in Projects (Dec 2026).
 *
 * The user: "add recent file history up to 1 week can be shown and after that they show to history".
 *
 * A project is Recent for 7 days after it was uploaded (its `createdAt`), then it moves to History
 * by itself (the split is worked out from the clock every time Projects draws, so nothing is moved
 * or rewritten in storage and every existing project lands on the right side by its own date).
 * History is searchable, sortable, reopenable and deletable like Recent.
 */
import type { LyricProject } from '../types/studio';

export const RECENT_DAYS = 7;
export const DAY_MS = 86_400_000;
export const RECENT_WINDOW_MS = RECENT_DAYS * DAY_MS;

export type ProjectSort = 'newest' | 'oldest' | 'updated' | 'title';

export const PROJECT_SORT_LABELS: Record<ProjectSort, string> = {
  newest: 'Newest first',
  oldest: 'Oldest first',
  updated: 'Recently edited',
  title: 'Title (A–Z)',
};

type Dated = Pick<LyricProject, 'createdAt' | 'updatedAt'>;

/** When the project was uploaded (older saves without a date fall back to their last edit). */
export function uploadedAt(p: Dated): number {
  const c = Number(p.createdAt);
  if (Number.isFinite(c) && c > 0) return c;
  const u = Number(p.updatedAt);
  return Number.isFinite(u) && u > 0 ? u : 0;
}

export function isRecent(p: Dated, now: number, windowMs = RECENT_WINDOW_MS): boolean {
  const t = uploadedAt(p);
  // a date in the future (clock skew between devices) counts as recent, a missing date as history
  return t > 0 && now - t < windowMs;
}

/** Splits projects into Recent (last 7 days) and History (older), each newest first. */
export function splitRecentHistory<T extends Dated>(list: readonly T[], now: number, windowMs = RECENT_WINDOW_MS): { recent: T[]; history: T[] } {
  const recent: T[] = [];
  const history: T[] = [];
  for (const p of list) (isRecent(p, now, windowMs) ? recent : history).push(p);
  const newest = (a: T, b: T) => uploadedAt(b) - uploadedAt(a);
  return { recent: recent.sort(newest), history: history.sort(newest) };
}

/** When a Recent project moves to History. */
export function movesToHistoryAt(p: Dated, windowMs = RECENT_WINDOW_MS): number {
  return uploadedAt(p) + windowMs;
}

/** "Moves to History in 3 days" / "in 5 h" (null for history items). */
export function describeTimeLeft(p: Dated, now: number, windowMs = RECENT_WINDOW_MS): string | null {
  const left = movesToHistoryAt(p, windowMs) - now;
  if (left <= 0 || uploadedAt(p) <= 0) return null;
  if (left >= DAY_MS) {
    const d = Math.floor(left / DAY_MS);
    return `${d} ${d === 1 ? 'day' : 'days'} left in Recent`;
  }
  const h = Math.max(1, Math.floor(left / 3_600_000));
  return `${h} h left in Recent`;
}

type Searchable = Dated & Pick<LyricProject, 'title' | 'artist'> & Partial<Pick<LyricProject, 'genre' | 'sourceFileName' | 'album'>>;

export function matchesQuery(p: Searchable, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = [p.title, p.artist, p.album, p.genre, p.sourceFileName].filter(Boolean).join(' ').toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

export function sortProjects<T extends Searchable>(list: readonly T[], sort: ProjectSort): T[] {
  const out = [...list];
  if (sort === 'title') out.sort((a, b) => (a.title || '').localeCompare(b.title || '', undefined, { sensitivity: 'base' }) || uploadedAt(b) - uploadedAt(a));
  else if (sort === 'oldest') out.sort((a, b) => uploadedAt(a) - uploadedAt(b));
  else if (sort === 'updated') out.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  else out.sort((a, b) => uploadedAt(b) - uploadedAt(a));
  return out;
}

export function filterAndSort<T extends Searchable>(list: readonly T[], query: string, sort: ProjectSort): T[] {
  return sortProjects(list.filter((p) => matchesQuery(p, query)), sort);
}

/** History grouped by month ("December 2026"), keeping the given order inside each month. */
export function groupByMonth<T extends Dated>(list: readonly T[], locale?: string): Array<{ key: string; label: string; items: T[] }> {
  const groups: Array<{ key: string; label: string; items: T[] }> = [];
  for (const p of list) {
    const t = uploadedAt(p);
    const d = new Date(t || 0);
    const key = t ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` : 'undated';
    const label = t ? d.toLocaleDateString(locale, { month: 'long', year: 'numeric' }) : 'No date';
    let g = groups.find((x) => x.key === key);
    if (!g) {
      g = { key, label, items: [] };
      groups.push(g);
    }
    g.items.push(p);
  }
  return groups;
}
