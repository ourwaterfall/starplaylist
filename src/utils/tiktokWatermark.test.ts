import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricAnimationStyle, LyricStyleConfig } from '../types/studio';
import { presetDefaults, cloneStyle } from './styleSettings';
import { ourplaylist2Settings } from './ourplaylist2Style';
import {
  TIKTOK_WM_DEFAULTS,
  TIKTOK_WM_SLIDERS,
  TIKTOK_WM_STYLES,
  beginTikTokFrame,
  hasTikTokWatermark,
  noteTikTokAnchor,
  tiktokSweepAt,
  TIKTOK_SWEEP_ANGLE_DEG,
  tiktokWmHandle,
  tiktokWmSettings,
  tiktokWmState,
  _tiktokAnchor,
} from './tiktokWatermark';

const STYLES: LyricAnimationStyle[] = [
  'editorial',
  'kinetic-flip',
  'primo-v1',
  'kenn-v1',
  'rincvz-v1',
  'ezret-v1',
  'natlusmd-v1',
  'evxlyrics-v1',
  'evxlyrics-v2',
  'thunderclouds-v1',
  'thunderclouds-v2',
  'ourplaylist-v2',
  'riri-v1',
  'riri-v2',
  'riri-v3',
  'riri-v4',
  'rain-lyrics-v1',
];

const OPT_IN_STAMP: LyricAnimationStyle[] = ['ilham-v5', 'sir-erok-v1', 'sir-erok-v2'];

test('the 18 styles have Watermark v3 (TikTok stamp), on by default (ourplaylist v2 / rain lyrics v1: when v3 is picked); other styles never do', () => {
  // ilham v5 (Watermark position "Near the lyrics") and sir.erok v1 (switched on) have it opt-in: see lyricStamp.test.ts
  assert.deepEqual([...TIKTOK_WM_STYLES].sort(), [...STYLES, ...OPT_IN_STAMP].sort());
  for (const id of STYLES) {
    assert.equal(hasTikTokWatermark(id), true, id);
    if (id === 'ourplaylist-v2' || id === 'rain-lyrics-v1') continue;
    assert.equal(tiktokWmSettings({ animationStyle: id }).enabled, true, id);
    assert.equal(tiktokWmSettings(presetDefaults(id)).enabled, true, `${id} preset`);
  }
  // ourplaylist v2: Watermark v1 / v2 (its own) or v3 (the stamp), one at a time
  const op2 = presetDefaults('ourplaylist-v2');
  assert.equal(tiktokWmSettings(op2).enabled, false, 'op2 default is its own Watermark v1');
  const op2v3 = { ...op2, ourplaylist2: { ...(op2.ourplaylist2 as object), wmMode: 'v3' } } as LyricStyleConfig;
  assert.equal(tiktokWmSettings(op2v3).enabled, true, 'op2 Watermark v3 = the stamp');
  assert.equal(tiktokWmSettings({ ...op2v3, tiktokWm: { enabled: false } } as LyricStyleConfig).enabled, false, 'its own switch still turns it off');
  // saves made before Watermark v3 (op2 v <= 17) drew the stamp beside their own watermark: they keep it
  const old = { animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 17, wmMode: 'v1', wmText: '@me' } } as unknown as LyricStyleConfig;
  assert.equal(tiktokWmSettings(old).enabled, true, 'old op2 save keeps its stamp');
  assert.equal(ourplaylist2Settings(old).wmMode, 'v1', 'and its own Watermark v1');
  assert.equal(ourplaylist2Settings(old).wmStampToo, true);
  assert.equal(tiktokWmSettings({ ...old, tiktokWm: { enabled: false } } as LyricStyleConfig).enabled, false, 'an old save that had the stamp off keeps it off');
  const oldV2 = { animationStyle: 'ourplaylist-v2', ourplaylist2: { v: 14, wmMode: 'v2' } } as unknown as LyricStyleConfig;
  assert.equal(tiktokWmSettings(oldV2).enabled, true);
  // re-picking a watermark style ends the "stamp too"
  const picked = { ...old, ourplaylist2: { ...ourplaylist2Settings(old), wmMode: 'v1', wmStampToo: false } } as unknown as LyricStyleConfig;
  assert.equal(tiktokWmSettings(picked).enabled, false);
  // a brand-new project (no op2 save yet) starts on Watermark v1 only
  assert.equal(tiktokWmSettings({ animationStyle: 'ourplaylist-v2' } as LyricStyleConfig).enabled, false);
  assert.equal(hasTikTokWatermark('vibeylyrics-v1'), false);
  assert.equal(tiktokWmSettings({ animationStyle: 'vibeylyrics-v1' as LyricAnimationStyle, tiktokWm: { enabled: true } }).enabled, false);
  assert.equal(tiktokWmSettings(null).enabled, false);
});

test('old saves (no tiktokWm) open with the defaults; bad values are clamped / replaced', () => {
  const s = tiktokWmSettings({ animationStyle: 'riri-v3' });
  assert.deepEqual(s, { ...TIKTOK_WM_DEFAULTS });
  const bad = tiktokWmSettings({
    animationStyle: 'kenn-v1',
    tiktokWm: { show: 'never' as never, size: 1e9, opacity: -5, textColor: 'red', logoColor: '#00ff00', sweep: false, username: 'x'.repeat(99), fadeIn: Number.NaN },
  });
  assert.equal(bad.show, TIKTOK_WM_DEFAULTS.show);
  assert.equal(TIKTOK_WM_DEFAULTS.show, 'every', 'every screen by default, so smart placement moves between screens');
  assert.equal(tiktokWmSettings({ animationStyle: 'kenn-v1', tiktokWm: { show: 'first' } }).show, 'first', 'a saved choice is kept');
  const size = TIKTOK_WM_SLIDERS.find((x) => x.key === 'size')!;
  const op = TIKTOK_WM_SLIDERS.find((x) => x.key === 'opacity')!;
  assert.equal(bad.size, size.max);
  assert.equal(bad.opacity, op.min);
  assert.equal(bad.textColor, TIKTOK_WM_DEFAULTS.textColor);
  assert.equal(bad.logoColor, '#00ff00');
  assert.equal(bad.sweep, false);
  assert.equal(bad.username.length, 40);
  assert.equal(bad.fadeIn, TIKTOK_WM_DEFAULTS.fadeIn);
  // switched off stays off
  assert.equal(tiktokWmSettings({ animationStyle: 'riri-v1', tiktokWm: { enabled: false } }).enabled, false);
  // the nested settings are copied, not shared, when a style is cloned
  const st = { ...presetDefaults('kenn-v1'), tiktokWm: { size: 120 } } as LyricStyleConfig;
  const c = cloneStyle(st);
  assert.notEqual(c.tiktokWm, st.tiktokWm);
  assert.deepEqual(c.tiktokWm, st.tiktokWm);
});

test('username: typed name, else the video watermark text, else the style creator handle', () => {
  const style = { animationStyle: 'riri-v3' as LyricAnimationStyle, watermarkText: '' };
  const fallback = tiktokWmHandle({ username: '' }, style);
  assert.match(fallback, /^@\S+/);
  assert.equal(tiktokWmHandle({ username: '' }, { ...style, watermarkText: 'mypage' }), '@mypage');
  assert.equal(tiktokWmHandle({ username: '  @@sp3d_up ' }, { ...style, watermarkText: 'mypage' }), '@sp3d_up');
});

test('show modes: first screen only, every screen, always, every N seconds', () => {
  const D = { ...TIKTOK_WM_DEFAULTS, show: 'first' as const, fadeIn: 0, fadeOut: 0 };
  const first = { screen: 0, start: 2, end: 6 };
  const second = { screen: 1, start: 6, end: 9 };
  // first
  assert.equal(tiktokWmState(D, 1.9, first).alpha, 0);
  assert.equal(tiktokWmState(D, 3, first).alpha, 1);
  assert.equal(tiktokWmState(D, 3, first).shownAt, 2);
  assert.equal(tiktokWmState(D, 6, first).alpha, 0, 'gone when the screen ends');
  assert.equal(tiktokWmState(D, 7, second).alpha, 0, 'first: not on the second screen');
  assert.equal(tiktokWmState(D, 3, null).alpha, 0);
  // duration cuts it short
  assert.equal(tiktokWmState({ ...D, duration: 1 }, 3.5, first).alpha, 0);
  // every
  const every = { ...D, show: 'every' as const };
  assert.equal(tiktokWmState(every, 7, second).alpha, 1);
  // always
  const always = { ...D, show: 'always' as const, start: 1 };
  assert.equal(tiktokWmState(always, 0.5, null).alpha, 0);
  assert.equal(tiktokWmState(always, 100, null).alpha, 1);
  // interval: 3 s every 8 s
  const iv = { ...D, show: 'interval' as const, every: 8, duration: 3 };
  assert.equal(tiktokWmState(iv, 1, null).alpha, 1);
  assert.equal(tiktokWmState(iv, 4, null).alpha, 0);
  assert.equal(tiktokWmState(iv, 9, null).alpha, 1);
  assert.equal(tiktokWmState(iv, 9, null).shownAt, 8);
  // fades are smooth
  const f = tiktokWmState({ ...TIKTOK_WM_DEFAULTS, show: 'first' }, 2.1, first).alpha;
  assert.ok(f > 0 && f < 1);
});

test('glint sweeps once after the delay (default), never when switched off', () => {
  const s = { ...TIKTOK_WM_DEFAULTS };
  assert.equal(tiktokSweepAt(s, 2 + s.sweepDelay - 0.05, 2), null);
  const mid = tiktokSweepAt(s, 2 + s.sweepDelay + s.sweepSpeed / 2, 2);
  assert.ok(mid !== null && mid > 0 && mid < 1);
  assert.equal(tiktokSweepAt(s, 2 + s.sweepDelay + s.sweepSpeed + 1, 2), null, 'once by default');
  assert.equal(tiktokSweepAt({ ...s, sweep: false }, 2 + s.sweepDelay + 0.1, 2), null);
});

test('anchor: the first report of a frame wins and the context transform is applied', () => {
  beginTikTokFrame();
  assert.equal(_tiktokAnchor(), null);
  const m = { a: 2, b: 0, c: 0, d: 2, e: 10, f: 20 } as DOMMatrix;
  noteTikTokAnchor({ getTransform: () => m }, { x: 5, y: 7, cap: 10, screen: 0, start: 0, end: 4 });
  noteTikTokAnchor(null, { x: 99, y: 99, cap: 10, screen: 3, start: 0, end: 4 });
  const a = _tiktokAnchor()!;
  assert.equal(a.fx, 20);
  assert.equal(a.fy, 34);
  assert.equal(a.fcap, 20);
  assert.equal(a.screen, 0);
  beginTikTokFrame();
  noteTikTokAnchor(null, { x: Number.NaN, y: 1, cap: 10, screen: 0, start: 0, end: 1 });
  assert.equal(_tiktokAnchor(), null, 'bad reports are ignored');
});

test('glint plays every time the stamp shows: each screen, each interval, short screens, and new screens in Always mode', () => {
  const s = { ...TIKTOK_WM_DEFAULTS, show: 'every' as const };
  // every screen: each one gets its own glint
  for (const start of [2, 6.5, 11]) {
    const st = tiktokWmState(s, start + 0.5, { screen: 3, start, end: start + 3 });
    assert.equal(st.shownAt, start);
    const mid = tiktokSweepAt(s, start + s.sweepDelay + s.sweepSpeed / 2, st.shownAt, st.until);
    assert.ok(mid !== null && mid > 0.3 && mid < 0.7);
  }
  // a short screen (0.7 s): the glint is squeezed in and finishes before the fade-out
  const short = tiktokWmState(s, 4.1, { screen: 1, start: 4, end: 4.7 });
  let seen = 0;
  let lastP = -1;
  for (let t = 4; t < 4.7; t += 1 / 60) {
    const p = tiktokSweepAt(s, t, short.shownAt, short.until);
    if (p !== null) {
      seen++;
      assert.ok(p >= lastP, 'moves one way, smoothly');
      lastP = p;
      assert.ok(t < 4.7 - 0.05);
    }
  }
  assert.ok(seen > 10 && lastP > 0.9, 'the whole crossing plays');
  // always: replays when the stamp moves to a new lyric screen
  const al = { ...TIKTOK_WM_DEFAULTS, show: 'always' as const };
  const a1 = tiktokWmState(al, 9.2, { screen: 4, start: 9, end: 12 });
  assert.equal(a1.shownAt, 9);
  assert.ok(tiktokSweepAt(al, 9 + al.sweepDelay + 0.2, a1.shownAt, a1.until) !== null);
});

test('old saves with the previous glint timing get the measured timing; the band leans like "/"', () => {
  const st = presetDefaults('riri-v3') as LyricStyleConfig;
  const old = tiktokWmSettings({ ...st, tiktokWm: { ...TIKTOK_WM_DEFAULTS, sweepDelay: 0.35, sweepSpeed: 0.6 } } as LyricStyleConfig);
  assert.equal(old.sweepDelay, TIKTOK_WM_DEFAULTS.sweepDelay);
  assert.equal(old.sweepSpeed, TIKTOK_WM_DEFAULTS.sweepSpeed);
  assert.ok(TIKTOK_SWEEP_ANGLE_DEG > 15 && TIKTOK_SWEEP_ANGLE_DEG < 30);
});
