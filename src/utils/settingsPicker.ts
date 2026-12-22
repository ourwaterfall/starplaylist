/**
 * "Show all settings" / "Choose settings" for the Style tab (pure part: storage and visibility).
 *
 * The user (2026-12-22): "hide settings and put them in a selection when turned on it shows the full
 * settings and if off hides those settings and I choose which ones I will be using".
 *
 * - Show all settings ON (the default): every setting shows, exactly as before.
 * - OFF: only the settings she ticked in "Choose settings" show. A hidden setting keeps its value and
 *   still applies to the video; it is only out of sight.
 * - The picks are remembered on this device (localStorage) for every project, one list per video
 *   style (each style has its own settings). The switch itself is one choice for every style.
 *
 * A setting is known by its section and its label (`effects:Strobe::Speed`). A whole section can be
 * picked too (`effects:Strobe::*`), which shows everything in it, the hints and custom controls too.
 * A switch that opens more settings (Strobe, Bottom symbol...) shows when any setting under it is
 * picked, so a picked setting is never stranded under a hidden switch.
 */

export const PICKER_STORAGE_KEY = 'starplaylist.settingsPicker.v1';

export interface PickerPrefs {
  /** true = every setting shows (default); false = only the picked ones. */
  showAll: boolean;
  /** Picked setting keys per video style. */
  picked: Record<string, string[]>;
}

export const PICKER_DEFAULTS: PickerPrefs = { showAll: true, picked: {} };

/** One setting the Style tab has drawn (what the checklist lists). */
export interface PickItem {
  key: string;
  sectionId: string;
  sectionTitle: string;
  /** Sort position of the section in the tab (its CSS order). */
  sectionOrder: number;
  label: string;
  /** Key of the switch this setting sits under, if any. */
  parent: string | null;
  /** Order it was first seen in (keeps the checklist in the panel's own order). */
  seq: number;
  /** The section itself (key `section::*`): listed as "Whole section", not as a setting. */
  whole?: boolean;
}

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function defaultStore(): Store | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function settingKey(sectionId: string, label: string): string {
  return `${sectionId}::${label.trim()}`;
}

export function wholeSectionKey(sectionId: string): string {
  return `${sectionId}::*`;
}

/** Reads the saved choice; anything missing or broken falls back to "show everything". */
export function readPickerPrefs(store: Store | null = defaultStore()): PickerPrefs {
  try {
    const raw = store?.getItem(PICKER_STORAGE_KEY);
    if (!raw) return { ...PICKER_DEFAULTS, picked: {} };
    const v = JSON.parse(raw) as Partial<PickerPrefs> | null;
    const picked: Record<string, string[]> = {};
    if (v && typeof v.picked === 'object' && v.picked) {
      for (const [scope, keys] of Object.entries(v.picked)) {
        if (Array.isArray(keys)) picked[scope] = [...new Set(keys.filter((k): k is string => typeof k === 'string' && k.length > 0))];
      }
    }
    return { showAll: typeof v?.showAll === 'boolean' ? v.showAll : true, picked };
  } catch {
    return { ...PICKER_DEFAULTS, picked: {} };
  }
}

export function writePickerPrefs(p: PickerPrefs, store: Store | null = defaultStore()): void {
  try {
    store?.setItem(PICKER_STORAGE_KEY, JSON.stringify(p));
  } catch {
    /* private mode / full storage: the choice just is not remembered */
  }
}

export function pickedFor(p: PickerPrefs, scope: string): Set<string> {
  return new Set(p.picked[scope] ?? []);
}

/** Ticks / unticks one key for one style (returns a new prefs object). */
export function togglePicked(p: PickerPrefs, scope: string, key: string, on?: boolean): PickerPrefs {
  const cur = new Set(p.picked[scope] ?? []);
  const want = on ?? !cur.has(key);
  if (want) cur.add(key);
  else cur.delete(key);
  return { ...p, picked: { ...p.picked, [scope]: [...cur] } };
}

export function clearPicked(p: PickerPrefs, scope: string): PickerPrefs {
  const picked = { ...p.picked };
  delete picked[scope];
  return { ...p, picked };
}

export function setShowAll(p: PickerPrefs, showAll: boolean): PickerPrefs {
  return { ...p, showAll };
}

/**
 * The settings that show when only the picked ones do: the picked ones, every setting of a section
 * picked whole, and every switch a shown setting sits under (all the way up).
 */
export function visibleKeys(items: Iterable<PickItem>, picked: ReadonlySet<string>): Set<string> {
  const list = [...items];
  const byKey = new Map(list.map((i) => [i.key, i]));
  const out = new Set<string>();
  for (const it of list) {
    if (!picked.has(it.key) && !picked.has(wholeSectionKey(it.sectionId))) continue;
    let k: string | null = it.key;
    const seen = new Set<string>();
    while (k && !seen.has(k)) {
      seen.add(k);
      out.add(k);
      k = byKey.get(k)?.parent ?? null;
    }
  }
  return out;
}

/** Whether a setting shows. */
export function isSettingShown(key: string, showAll: boolean, visible: ReadonlySet<string>): boolean {
  return showAll || visible.has(key);
}

/** Whether a section shows (it holds a shown setting, or it was picked whole). */
export function isSectionShown(sectionId: string, showAll: boolean, items: Iterable<PickItem>, visible: ReadonlySet<string>, picked: ReadonlySet<string>): boolean {
  if (showAll || picked.has(wholeSectionKey(sectionId))) return true;
  let known = false;
  for (const it of items) {
    if (it.sectionId !== sectionId || it.whole) continue;
    known = true;
    if (visible.has(it.key)) return true;
  }
  // before its settings have been listed (first draw), a pick in it is enough
  if (!known) for (const k of picked) if (k.startsWith(`${sectionId}::`)) return true;
  return false;
}

/** The checklist: settings grouped by section, sections in the tab's order, settings in the panel's. */
export function checklistGroups(items: Iterable<PickItem>): Array<{ sectionId: string; title: string; items: PickItem[] }> {
  const groups = new Map<string, { sectionId: string; title: string; order: number; seq: number; items: PickItem[] }>();
  for (const it of items) {
    let g = groups.get(it.sectionId);
    if (!g) {
      g = { sectionId: it.sectionId, title: it.sectionTitle, order: it.sectionOrder, seq: it.seq, items: [] };
      groups.set(it.sectionId, g);
    }
    g.seq = Math.min(g.seq, it.seq);
    if (!it.whole && !g.items.some((x) => x.key === it.key)) g.items.push(it);
  }
  return [...groups.values()]
    .sort((a, b) => a.order - b.order || a.seq - b.seq)
    .map((g) => ({ sectionId: g.sectionId, title: g.title, items: g.items.sort((a, b) => a.seq - b.seq) }));
}

/** How many of the picks are drawn right now (for the "N picked" line). */
export function pickedCount(items: Iterable<PickItem>, picked: ReadonlySet<string>): number {
  let n = 0;
  const seen = new Set<string>();
  for (const it of items) {
    if (seen.has(it.key)) continue;
    seen.add(it.key);
    if (picked.has(it.key)) n++;
  }
  return n;
}
