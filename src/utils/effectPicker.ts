/**
 * The effect picker rows (components/EffectPicker.tsx), as plain logic so it is tested without a DOM:
 * each row has two separate taps, the on / off switch (or the radio of a pick-one list) and the gear
 * that opens that row's settings. One row's settings are open at a time.
 */

/** The gear of row `id` was tapped: opens its settings (closing any other), or closes them when open. */
export function gearNext(open: string | null, id: string): string | null {
  return open === id ? null : id;
}

/**
 * The switch / radio of row `id` was tapped. Multi (a mix): turns it on or off, but never the last one
 * on when `keepOne`. Single (pick one): picks it. The open settings never change with a toggle.
 * Returns the ids that are on afterwards, or null when nothing changes.
 */
export function toggleNext(mode: 'multi' | 'single', on: readonly string[], id: string, keepOne: boolean): string[] | null {
  if (mode === 'single') return on.length === 1 && on[0] === id ? null : [id];
  if (on.includes(id)) {
    if (keepOne && on.length <= 1) return null;
    return on.filter((x) => x !== id);
  }
  return [...on, id];
}

/** Can the switch of row `id` be turned off? (A mix that keeps one: not its last effect.) */
export const toggleLocked = (mode: 'multi' | 'single', on: readonly string[], id: string, keepOne: boolean) => mode === 'multi' && keepOne && on.length <= 1 && on.includes(id);

/** CSS size of a row's preview thumbnail for a project aspect (fits a 360 px phone row). */
export function thumbSize(aspect: string | undefined): { w: number; h: number } {
  switch (aspect) {
    case '9:16':
      return { w: 36, h: 64 };
    case '1:1':
      return { w: 56, h: 56 };
    case '4:3':
      return { w: 72, h: 54 };
    default:
      return { w: 88, h: 50 };
  }
}

/**
 * Which visible thumbnails one animation tick draws: round robin from `cursor`, stopping once the
 * frame budget is spent (a budget phone draws fewer per tick, each at a lower rate). `cost(i)` draws
 * thumbnail i and returns the ms it took. Returns the next cursor.
 */
export function drawRound(count: number, cursor: number, budgetMs: number, cost: (i: number) => number): number {
  if (count <= 0) return 0;
  let spent = 0;
  for (let k = 0; k < count; k++) {
    const i = (cursor + k) % count;
    spent += cost(i);
    if (spent >= budgetMs) return (i + 1) % count;
  }
  return cursor % count;
}
