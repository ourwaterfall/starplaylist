/**
 * Runs the opening intro that index.html paints (#cadence-intro, outside #root). index.html starts
 * it (classes + the visible-time clock in window.__cadenceIntro) before any app code loads; this
 * takes over from the app's entry: tap/key to skip, "the app is ready", and the exit + removal,
 * timed by introTiming.ts. The same element plays from first paint to exit, so nothing is swapped
 * and there is no white or black flash between the HTML splash and the app.
 */
import {
  canSkipIntro,
  introExitAt,
  normalizeIntroSetting,
  readIntroSetting,
  resolveIntroPlan,
  INTRO_PLANS,
  type IntroClock,
  type IntroMode,
  type IntroPlan,
} from './introTiming';

export type IntroPhase = 'waiting' | 'playing' | 'leaving' | 'gone';

/** What index.html leaves on window for the app. */
export interface IntroBootState {
  setting?: string;
  mode?: string;
  startedAt?: number | null;
}

interface ElLike {
  classList: { add(...c: string[]): void; remove(...c: string[]): void; contains(c: string): boolean };
  setAttribute(k: string, v: string): void;
  addEventListener(t: string, fn: (ev: { key?: string; preventDefault?: () => void }) => void): void;
  remove(): void;
  style?: { pointerEvents?: string };
}

interface DocLike {
  getElementById(id: string): ElLike | null;
  visibilityState?: string;
  addEventListener(t: string, fn: (ev: { key?: string; preventDefault?: () => void }) => void): void;
}

export interface IntroControllerDeps {
  doc: DocLike;
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (h: unknown) => void;
  boot?: IntroBootState | null;
  reducedMotion?: boolean;
}

export interface IntroController {
  readonly plan: IntroPlan;
  readonly clock: Readonly<IntroClock>;
  phase(): IntroPhase;
  /** The app has rendered something worth showing. */
  ready(): void;
  /** A tap / key on the intro (ignored before plan.skipAfterMs). Returns whether it was taken. */
  skip(): boolean;
  /** Gone at once, no exit (harness pages). */
  dismissNow(): void;
}

const MODES: IntroMode[] = ['full', 'short', 'reduced', 'off'];

export function createIntroController(deps: IntroControllerDeps): IntroController {
  const { doc, now } = deps;
  const el = doc.getElementById('cadence-intro');
  const boot = deps.boot || {};
  const plan: IntroPlan =
    boot.mode && (MODES as string[]).includes(boot.mode)
      ? INTRO_PLANS[boot.mode as IntroMode]
      : resolveIntroPlan(normalizeIntroSetting(boot.setting ?? readIntroSetting()), !!deps.reducedMotion);
  const clock: IntroClock = {
    startedAt: typeof boot.startedAt === 'number' ? boot.startedAt : null,
    readyAt: null,
    skippedAt: null,
  };
  let phase: IntroPhase = el ? (clock.startedAt == null ? 'waiting' : 'playing') : 'gone';
  let timer: unknown = null;

  const finish = () => {
    if (phase === 'gone') return;
    phase = 'gone';
    try {
      el?.remove();
    } catch {
      // already detached
    }
  };

  const leave = () => {
    if (!el || phase === 'leaving' || phase === 'gone') return;
    phase = 'leaving';
    el.classList.add('is-leaving');
    el.setAttribute('aria-hidden', 'true');
    if (el.style) el.style.pointerEvents = 'none';
    deps.setTimeout(finish, plan.exitMs);
  };

  const schedule = () => {
    if (phase === 'leaving' || phase === 'gone') return;
    if (timer != null) deps.clearTimeout(timer);
    timer = null;
    const at = introExitAt(plan, clock);
    if (at == null) return;
    const wait = at - now();
    if (wait <= 0) leave();
    else timer = deps.setTimeout(leave, wait);
  };

  const start = () => {
    if (clock.startedAt != null || phase === 'gone') return;
    if (doc.visibilityState && doc.visibilityState !== 'visible') return;
    clock.startedAt = now();
    el?.classList.add('is-playing');
    if (phase === 'waiting') phase = 'playing';
    schedule();
  };

  const skip = () => {
    if (phase !== 'playing' || clock.skippedAt != null) return false;
    if (!canSkipIntro(plan, clock.startedAt, now())) return false;
    clock.skippedAt = now();
    el?.classList.add('is-skipped');
    schedule();
    return true;
  };

  if (el) {
    el.addEventListener('pointerdown', () => void skip());
    doc.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' || ev.key === 'Enter' || ev.key === ' ') {
        if (skip()) ev.preventDefault?.();
      }
    });
    if (clock.startedAt == null) {
      doc.addEventListener('visibilitychange', () => start());
      start();
    } else {
      el.classList.add('is-playing');
    }
    schedule();
  }

  return {
    plan,
    clock,
    phase: () => phase,
    ready() {
      if (clock.readyAt != null) return;
      clock.readyAt = now();
      schedule();
    },
    skip,
    dismissNow() {
      if (timer != null) deps.clearTimeout(timer);
      finish();
    },
  };
}

// ---- the app's one intro ----------------------------------------------------------------------

let current: IntroController | null = null;
let readyEarly = false;

/** Take over the intro index.html started. Call once, first thing in the app entry. */
export function installIntro(): IntroController | null {
  if (current || typeof document === 'undefined' || typeof window === 'undefined') return current;
  const w = window as unknown as { __cadenceIntro?: IntroBootState & { ready?: () => void } };
  let reduced = false;
  try {
    reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  } catch {
    reduced = false;
  }
  current = createIntroController({
    doc: document as unknown as DocLike,
    now: () => performance.now(),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (h) => window.clearTimeout(h as number),
    boot: w.__cadenceIntro,
    reducedMotion: reduced,
  });
  if (w.__cadenceIntro) w.__cadenceIntro.ready = () => current?.ready();
  if (readyEarly) current.ready();
  return current;
}

/** The app has drawn its first real screen: the intro may leave once it has played. */
export function signalIntroReady(): void {
  if (current) current.ready();
  else readyEarly = true;
}

/** Remove the intro at once (dev harness pages). */
export function dismissIntroNow(): void {
  if (!current) installIntro();
  current?.dismissNow();
}
