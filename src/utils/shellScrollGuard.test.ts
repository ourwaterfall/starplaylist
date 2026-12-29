import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installShellScrollGuard, resetShellScroll } from './shellScrollGuard';

function fakeTarget() {
  const fns = new Map<string, Set<() => void>>();
  return {
    addEventListener(t: string, fn: () => void) {
      if (!fns.has(t)) fns.set(t, new Set());
      fns.get(t)!.add(fn);
    },
    removeEventListener(t: string, fn: () => void) {
      fns.get(t)?.delete(fn);
    },
    fire(t: string) {
      for (const fn of fns.get(t) ?? []) fn();
    },
    count(t: string) {
      return fns.get(t)?.size ?? 0;
    },
  };
}

test('resetShellScroll puts a scrolled shell back and reports it', () => {
  const el = { scrollTop: 1840, scrollLeft: 3 };
  assert.equal(resetShellScroll(el), true);
  assert.deepEqual(el, { scrollTop: 0, scrollLeft: 0 });
  assert.equal(resetShellScroll(el), false);
  assert.equal(resetShellScroll(null), false);
});

test('the guard undoes the shell scroll a focused file input causes', () => {
  const t = fakeTarget();
  const el = Object.assign(t, { scrollTop: 0, scrollLeft: 0 });
  const win = fakeTarget();
  const doc = fakeTarget();
  const off = installShellScrollGuard(el, { win, doc });
  // the browser scrolls the shell to show the hidden input (label tap / back from the picker)
  el.scrollTop = 2210;
  el.fire('scroll');
  assert.equal(el.scrollTop, 0);
  // or no scroll event arrives until the page is shown again
  el.scrollTop = 900;
  doc.fire('visibilitychange');
  assert.equal(el.scrollTop, 0);
  el.scrollTop = 40;
  win.fire('focus');
  assert.equal(el.scrollTop, 0);
  off();
  assert.equal(el.count('scroll'), 0);
  assert.equal(win.count('focus'), 0);
  assert.equal(doc.count('visibilitychange'), 0);
});

test('a shell already stuck when the guard starts is put back at once', () => {
  const el = Object.assign(fakeTarget(), { scrollTop: 600, scrollLeft: 0 });
  installShellScrollGuard(el);
  assert.equal(el.scrollTop, 0);
});

test('CSS: the shell can not scroll and hidden file inputs stay inside their button', () => {
  const css = readFileSync(new URL('../index.css', import.meta.url), 'utf8');
  const shell = css.match(/\n\.app-shell \{([^}]*)\}/);
  assert.ok(shell, '.app-shell rule');
  assert.match(shell![1], /overflow:\s*clip/);
  assert.match(css, /label:has\(input\[type='file'\]\)\s*\{\s*position:\s*relative;/);
});

test('App wires the guard onto the app shell', () => {
  const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  assert.match(app, /installShellScrollGuard\(/);
  assert.match(app, /ref=\{appShellRef\}[^>]*className="app-shell/);
});
