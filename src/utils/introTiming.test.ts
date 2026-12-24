/**
 * The opening intro's timing: minimum display time, skip, reduced motion, the "off" setting, the
 * visible-time clock, and the HTML splash → app handoff (index.html paints it outside #root).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  INTRO_PLANS,
  INTRO_STORAGE_KEY,
  canSkipIntro,
  introExitAt,
  introGoneAt,
  normalizeIntroSetting,
  readIntroSetting,
  resolveIntroPlan,
  writeIntroSetting,
} from './introTiming';
import { createIntroController } from './introController';
import { IntroSettingCard } from '../components/SettingsView';

const mem = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => (m.has(k) ? (m.get(k) as string) : null), setItem: (k: string, v: string) => void m.set(k, v), m };
};

test('full intro stays up 2.5–3 s even when the app is ready at once', () => {
  const plan = resolveIntroPlan('full', false);
  assert.equal(plan.mode, 'full');
  assert.ok(plan.minVisibleMs >= 2500 && plan.minVisibleMs <= 3000);
  const exit = introExitAt(plan, { startedAt: 100, readyAt: 105, skippedAt: null });
  assert.equal(exit, 100 + plan.minVisibleMs);
  const gone = introGoneAt(plan, { startedAt: 100, readyAt: 105, skippedAt: null })!;
  assert.ok(gone - 100 >= 2800 && gone - 100 <= 3300, `total ${gone - 100}ms`);
});

test('a slow start keeps the intro until the app is ready, then exits', () => {
  const plan = INTRO_PLANS.full;
  assert.equal(introExitAt(plan, { startedAt: 0, readyAt: 5200, skippedAt: null }), 5200);
  // never ready: give up at maxWaitMs so a hung start never hides the app forever
  assert.equal(introExitAt(plan, { startedAt: 0, readyAt: null, skippedAt: null }), plan.maxWaitMs);
  assert.equal(introExitAt(plan, { startedAt: 0, readyAt: 60000, skippedAt: null }), plan.maxWaitMs);
});

test('no clock until the page is visible (hidden preview frame / background tab)', () => {
  assert.equal(introExitAt(INTRO_PLANS.full, { startedAt: null, readyAt: 10, skippedAt: null }), null);
  // ready before it was ever visible: still plays its full time from the moment it is seen
  assert.equal(introExitAt(INTRO_PLANS.full, { startedAt: 4000, readyAt: 10, skippedAt: null }), 4000 + INTRO_PLANS.full.minVisibleMs);
});

test('skip: ignored before ~0.8 s, then cuts the minimum short (but still waits for ready)', () => {
  const plan = INTRO_PLANS.full;
  assert.ok(plan.skipAfterMs >= 700 && plan.skipAfterMs <= 1000);
  assert.equal(canSkipIntro(plan, 0, 300), false);
  assert.equal(canSkipIntro(plan, 0, plan.skipAfterMs), true);
  assert.equal(canSkipIntro(plan, null, 5000), false);
  assert.equal(introExitAt(plan, { startedAt: 0, readyAt: 50, skippedAt: 1000 }), 1000);
  assert.equal(introExitAt(plan, { startedAt: 0, readyAt: 1800, skippedAt: 1000 }), 1800);
});

test('reduced motion: short, fade-only plan, whatever the setting', () => {
  assert.equal(resolveIntroPlan('full', true).mode, 'reduced');
  assert.equal(resolveIntroPlan('short', true).mode, 'reduced');
  assert.ok(INTRO_PLANS.reduced.minVisibleMs < INTRO_PLANS.full.minVisibleMs);
  assert.equal(resolveIntroPlan('off', true).mode, 'off');
});

test('setting off: leaves as soon as the app is ready; short is about half', () => {
  const off = resolveIntroPlan('off', false);
  assert.equal(introExitAt(off, { startedAt: 0, readyAt: 120, skippedAt: null }), 120);
  const short = resolveIntroPlan('short', false);
  assert.ok(short.minVisibleMs < INTRO_PLANS.full.minVisibleMs && short.minVisibleMs >= 1000);
});

test('setting is saved per device, defaults to full, ignores junk', () => {
  const s = mem();
  assert.equal(readIntroSetting(s), 'full');
  writeIntroSetting('off', s);
  assert.equal(s.m.get(INTRO_STORAGE_KEY), 'off');
  assert.equal(readIntroSetting(s), 'off');
  assert.equal(readIntroSetting(mem({ [INTRO_STORAGE_KEY]: 'banana' })), 'full');
  assert.equal(normalizeIntroSetting(undefined), 'full');
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
  assert.equal(readIntroSetting(broken), 'full');
  assert.doesNotThrow(() => writeIntroSetting('short', broken));
});

// ---- controller (fake DOM + clock) --------------------------------------------------------------

function harness(opts: { boot?: Record<string, unknown>; visibility?: string } = {}) {
  let t = 0;
  const timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let nextId = 1;
  const classes = new Set<string>();
  const elListeners: Record<string, (ev: { key?: string; preventDefault?: () => void }) => void> = {};
  const docListeners: Record<string, Array<(ev: { key?: string }) => void>> = {};
  let removed = false;
  const el = {
    classList: { add: (...c: string[]) => c.forEach((x) => classes.add(x)), remove: (...c: string[]) => c.forEach((x) => classes.delete(x)), contains: (c: string) => classes.has(c) },
    setAttribute: () => {},
    addEventListener: (k: string, fn: (ev: { key?: string }) => void) => void (elListeners[k] = fn),
    remove: () => void (removed = true),
    style: {} as { pointerEvents?: string },
  };
  const doc = {
    visibilityState: opts.visibility ?? 'visible',
    getElementById: (id: string) => (id === 'cadence-intro' ? el : null),
    addEventListener: (k: string, fn: (ev: { key?: string }) => void) => void (docListeners[k] = [...(docListeners[k] || []), fn]),
  };
  const ctl = createIntroController({
    doc,
    now: () => t,
    setTimeout: (fn, ms) => {
      const id = nextId++;
      timers.push({ at: t + ms, fn, id });
      return id;
    },
    clearTimeout: (id) => {
      const i = timers.findIndex((x) => x.id === id);
      if (i >= 0) timers.splice(i, 1);
    },
    boot: (opts.boot ?? { mode: 'full', startedAt: 0 }) as never,
  });
  const advance = (to: number) => {
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > to) break;
      timers.shift();
      t = next.at;
      next.fn();
    }
    t = to;
  };
  return {
    ctl,
    classes,
    advance,
    removed: () => removed,
    tap: () => elListeners.pointerdown?.({}),
    key: (key: string) => docListeners.keydown?.forEach((f) => f({ key })),
    show: () => {
      doc.visibilityState = 'visible';
      docListeners.visibilitychange?.forEach((f) => f({}));
    },
    now: () => t,
  };
}

test('controller: instant app still gets the whole intro, then a smooth exit and removal', () => {
  const h = harness();
  h.advance(5);
  h.ctl.ready();
  h.advance(2000);
  assert.equal(h.ctl.phase(), 'playing');
  h.advance(INTRO_PLANS.full.minVisibleMs);
  assert.equal(h.ctl.phase(), 'leaving');
  assert.ok(h.classes.has('is-leaving'));
  assert.equal(h.removed(), false);
  h.advance(INTRO_PLANS.full.minVisibleMs + INTRO_PLANS.full.exitMs);
  assert.equal(h.ctl.phase(), 'gone');
  assert.equal(h.removed(), true);
});

test('controller: tap before 0.8 s is ignored, after it skips (once ready)', () => {
  const h = harness();
  h.ctl.ready();
  h.advance(300);
  h.tap();
  assert.equal(h.ctl.clock.skippedAt, null);
  h.advance(900);
  h.tap();
  assert.equal(h.ctl.clock.skippedAt, 900);
  assert.equal(h.ctl.phase(), 'leaving');
  h.advance(900 + INTRO_PLANS.full.exitMs);
  assert.equal(h.ctl.phase(), 'gone');
});

test('controller: Escape skips too; a skip while loading waits for ready', () => {
  const h = harness();
  h.advance(1000);
  h.key('Escape');
  assert.equal(h.ctl.clock.skippedAt, 1000);
  h.advance(4000);
  assert.equal(h.ctl.phase(), 'playing');
  h.ctl.ready();
  assert.equal(h.ctl.phase(), 'leaving');
});

test('controller: hidden at load → clock starts when shown', () => {
  const h = harness({ boot: { mode: 'full', startedAt: null }, visibility: 'hidden' });
  h.ctl.ready();
  h.advance(10000);
  assert.equal(h.ctl.phase(), 'waiting');
  h.show();
  assert.equal(h.ctl.clock.startedAt, 10000);
  assert.ok(h.classes.has('is-playing'));
  h.advance(10000 + INTRO_PLANS.full.minVisibleMs - 1);
  assert.equal(h.ctl.phase(), 'playing');
  h.advance(10000 + INTRO_PLANS.full.minVisibleMs);
  assert.equal(h.ctl.phase(), 'leaving');
});

test('controller: reduced and off modes from index.html', () => {
  const r = harness({ boot: { mode: 'reduced', startedAt: 0 } });
  assert.equal(r.ctl.plan.mode, 'reduced');
  r.ctl.ready();
  r.advance(INTRO_PLANS.reduced.minVisibleMs);
  assert.equal(r.ctl.phase(), 'leaving');
  const o = harness({ boot: { mode: 'off', startedAt: 0 } });
  o.advance(400);
  assert.equal(o.ctl.phase(), 'playing');
  o.ctl.ready();
  assert.equal(o.ctl.phase(), 'leaving');
  o.advance(400 + INTRO_PLANS.off.exitMs);
  assert.equal(o.removed(), true);
});

test('controller: never ready → leaves at maxWaitMs; dismissNow removes at once', () => {
  const h = harness();
  h.advance(INTRO_PLANS.full.maxWaitMs);
  assert.equal(h.ctl.phase(), 'leaving');
  const d = harness();
  d.ctl.dismissNow();
  assert.equal(d.ctl.phase(), 'gone');
  assert.equal(d.removed(), true);
});

// ---- the HTML splash → app handoff ------------------------------------------------------------

test('index.html paints the intro outside #root (React render cannot wipe it) and reads the same key', () => {
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const intro = html.indexOf('id="cadence-intro"');
  const root = html.indexOf('<div id="root"></div>');
  assert.ok(intro > 0 && root > intro, 'intro sits before an empty #root');
  assert.ok(html.includes(`localStorage.getItem('${INTRO_STORAGE_KEY}')`));
  assert.ok(html.includes("visibilityState === 'hidden'"), 'clock waits for visibility');
  assert.ok(/prefers-reduced-motion: reduce/.test(html));
  // background is black from the first paint (no white flash before CSS/JS)
  assert.ok(html.includes('<html lang="en" style="background:#000">'));
  // boot error UI still lives in the intro
  assert.ok(html.includes('id="cadence-boot-label"') && html.includes('id="cadence-boot-reload"'));
});

test('settings card renders the three choices with the saved one checked', () => {
  const g = globalThis as { localStorage?: unknown };
  const had = g.localStorage;
  g.localStorage = mem({ [INTRO_STORAGE_KEY]: 'short' });
  try {
    const html = renderToStaticMarkup(React.createElement(IntroSettingCard));
    assert.ok(html.includes('Opening intro'));
    assert.ok(/data-testid="intro-setting-short"[^>]*aria-checked="true"|aria-checked="true"[^>]*data-testid="intro-setting-short"/.test(html));
    assert.ok(html.includes('intro-setting-off') && html.includes('intro-setting-full'));
  } finally {
    g.localStorage = had;
  }
});
