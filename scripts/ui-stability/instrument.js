/* eslint-disable */
// Injected before the app loads (Playwright addInitScript). Collects, per "phase" (set by the
// driver through window.__uiPhase):
//   - layout shifts (Layout Instability API) with the shifted nodes
//   - long tasks
//   - React commits and per-component renders / mounts (via a minimal devtools hook)
//   - DOM mutations (attribute / childList) — idle churn shows up here
// Everything lands on window.__ui so the driver can read it.
(() => {
  const ui = (window.__ui = { phase: 'boot', shifts: [], longtasks: [], commits: {}, renders: {}, mounts: {}, mutations: {} });
  Object.defineProperty(window, '__uiPhase', {
    get: () => ui.phase,
    set: (v) => {
      ui.phase = v;
    },
  });
  const bump = (bag, key, n = 1) => {
    const p = (bag[ui.phase] ||= {});
    p[key] = (p[key] || 0) + n;
  };
  const describe = (node) => {
    if (!node || node.nodeType !== 1) return node ? node.nodeName : 'null';
    let s = node.tagName.toLowerCase();
    if (node.id) s += '#' + node.id;
    const cls = typeof node.className === 'string' ? node.className.trim().split(/\s+/).slice(0, 3).join('.') : '';
    if (cls) s += '.' + cls;
    const al = node.getAttribute && node.getAttribute('aria-label');
    if (al) s += `[aria-label="${al}"]`;
    return s;
  };
  // last tap / key in this document: a shift soon after one is a response to the user (the browser's
  // own hadRecentInput misses taps dispatched into a cross-origin frame in headless Chrome)
  ui.lastInput = -1e9;
  for (const t of ['pointerdown', 'keydown', 'touchstart', 'mousedown']) addEventListener(t, (e) => (ui.lastInput = e.timeStamp || performance.now()), { capture: true, passive: true });
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        ui.shifts.push({
          sinceInput: Math.round(e.startTime - ui.lastInput),
          phase: ui.phase,
          t: Math.round(e.startTime),
          value: e.value,
          input: e.hadRecentInput,
          sources: (e.sources || []).map((s) => ({
            node: describe(s.node),
            from: s.previousRect && [s.previousRect.x, s.previousRect.y, s.previousRect.width, s.previousRect.height].map(Math.round),
            to: s.currentRect && [s.currentRect.x, s.currentRect.y, s.currentRect.width, s.currentRect.height].map(Math.round),
          })),
        });
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {}
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) ui.longtasks.push({ phase: ui.phase, t: Math.round(e.startTime), d: Math.round(e.duration) });
    }).observe({ type: 'longtask', buffered: true });
  } catch {}

  // Minimal React devtools hook: counts commits and which components rendered in each.
  const nameOf = (f) => {
    const t = f.type;
    if (!t) return null;
    if (typeof t === 'function') return t.displayName || t.name || 'Anon';
    if (typeof t === 'object') {
      const inner = t.render || t.type;
      if (t.displayName) return t.displayName;
      if (inner) return inner.displayName || inner.name || 'Anon';
    }
    return null;
  };
  const walk = (fiber) => {
    const stack = [fiber];
    while (stack.length) {
      const f = stack.pop();
      if (!f) continue;
      // function (0), class (1), forwardRef (11), memo (14), simple memo (15)
      if (f.tag === 0 || f.tag === 1 || f.tag === 11 || f.tag === 15) {
        const n = nameOf(f);
        if (n && f.flags & 1) {
          if (!f.alternate) bump(ui.mounts, n);
          else bump(ui.renders, n);
        }
      }
      if (f.sibling) stack.push(f.sibling);
      if (f.child) stack.push(f.child);
    }
  };
  let rid = 0;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true,
    renderers: new Map(),
    inject(r) {
      this.renderers.set(++rid, r);
      return rid;
    },
    checkDCE() {},
    onScheduleFiberRoot() {},
    onCommitFiberRoot(_id, root) {
      ui.commits[ui.phase] = (ui.commits[ui.phase] || 0) + 1;
      try {
        walk(root.current);
      } catch {}
    },
    onCommitFiberUnmount() {},
    onPostCommitFiberRoot() {},
  };

  const startMO = () => {
    new MutationObserver((ms) => {
      for (const m of ms) {
        if (m.target && m.target.closest && m.target.closest('#cadence-intro')) continue;
        if (m.type === 'attributes') bump(ui.mutations, `attr:${m.attributeName}`);
        else bump(ui.mutations, 'childList');
      }
    }).observe(document.documentElement, { subtree: true, attributes: true, childList: true });
  };
  if (document.documentElement) startMO();
  else document.addEventListener('readystatechange', startMO, { once: true });
})();
