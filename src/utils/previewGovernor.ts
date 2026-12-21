/**
 * Live preview resolution governor: keeps the editor preview responsive on slow phones.
 *
 * The preview canvas is drawn at `scale` x its normal size (1 = unchanged). While frames are slow
 * the scale steps down (to at most MIN_SCALE), while they are cheap it steps back up to 1, so a
 * fast device never changes and a budget phone keeps its frame rate. Right after a style switch the
 * first frames are drawn small (SWITCH_SCALE, when the last style was not already cheap at full
 * size): the new style's first, most expensive frames then cost about a third, so switching never
 * freezes the screen, and the scale climbs back (two quick steps) as soon as the style proves cheap.
 * The settled scale of every style is remembered, so switching back to a style starts right there.
 *
 * Steps are 0.1 and at most one every STEP_MS, so the canvas is not resized every frame (a resize
 * clears it and makes renderers rebuild size-keyed caches). Pure: the caller keeps the state.
 * Only the live preview uses it; the export always renders at full size.
 */
export interface GovernorState {
  scale: number;
  /** Recent frame costs (ms), newest last. */
  costs: number[];
  lastStepAt: number;
  styleId: string;
  /** Settled scale per style seen this session. */
  learned: Record<string, number>;
}

export const MIN_SCALE = 0.5;
export const SWITCH_SCALE = 0.6;
export const STEP_MS = 300;
const SLOW_MS = 40;
const FAST_MS = 16;
const WINDOW = 5;

export function initialGovernor(styleId = ''): GovernorState {
  return { scale: 1, costs: [], lastStepAt: 0, styleId, learned: {} };
}

const q = (x: number) => Math.round(x * 10) / 10;

function average(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

/** Call before drawing a frame: a new style starts at its remembered scale, or small the first time. */
export function governorOnStyle(state: GovernorState, styleId: string, now: number): GovernorState {
  if (state.styleId === styleId) return state;
  if (!state.styleId) return { ...state, styleId };
  const learned = { ...state.learned, [state.styleId]: state.scale };
  const known = learned[styleId];
  return {
    styleId,
    scale: known ?? Math.min(state.scale, SWITCH_SCALE),
    costs: [],
    lastStepAt: now,
    learned,
  };
}

/** Call after drawing a frame with what it cost. Returns the scale for the next frame. */
export function governorAfterFrame(state: GovernorState, costMs: number, now: number, playing: boolean): GovernorState {
  if (!Number.isFinite(costMs) || costMs < 0) return state;
  const costs = [...state.costs, costMs].slice(-WINDOW);
  let next: GovernorState = { ...state, costs };
  if (now - state.lastStepAt < STEP_MS) return next;
  const avg = average(costs);
  // A single slow frame while paused (a seek, a fresh style) is fine; while playing, a slow run is not.
  if (playing && costs.length >= 2 && avg > SLOW_MS && state.scale > MIN_SCALE) {
    next = { ...next, scale: Math.max(MIN_SCALE, q(state.scale - (avg > SLOW_MS * 2.5 ? 0.2 : 0.1))), costs: [], lastStepAt: now };
  } else if (costs.length >= 2 && avg < FAST_MS && state.scale < 1) {
    // clearly cheap: climb fast (0.6 -> 1 in two steps)
    next = { ...next, scale: Math.min(1, q(state.scale + 0.2)), costs: [], lastStepAt: now };
  } else if (costs.length >= 3 && avg < FAST_MS * 1.6 && state.scale < 1) {
    next = { ...next, scale: Math.min(1, q(state.scale + 0.1)), costs: [], lastStepAt: now };
  } else if (!playing && state.scale < 1 && costs.length >= 1 && avg < SLOW_MS * 4) {
    // paused: a still frame can afford a sharper redraw, step back up
    next = { ...next, scale: Math.min(1, q(state.scale + 0.1)), costs: [], lastStepAt: now };
  }
  return next;
}

/** Paused below full size: true when it is time to redraw the still frame one step sharper. */
export function governorWantsSharperStill(state: GovernorState, now: number): boolean {
  if (state.scale >= 1 || now - state.lastStepAt < STEP_MS) return false;
  const last = state.costs[state.costs.length - 1];
  return last === undefined || last < SLOW_MS * 4;
}
