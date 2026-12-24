import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricAnimationStyle, LyricStyleConfig } from '../types/studio';
import { presetDefaults, cloneStyle } from './styleSettings';
import {
  TIKTOK_WM_DEFAULTS,
  TIKTOK_WM_SLIDERS,
  TIKTOK_WM_STYLES,
  beginTikTokFrame,
  hasTikTokWatermark,
  noteTikTokAnchor,
  tiktokSweepAt,
  tiktokSweepX,
  TIKTOK_SWEEP_D_PER_SEC,
  TIKTOK_WM_REV,
  tiktokLiveAnchor,
  tiktokLyricBlob,
  tiktokWmHandle,
  tiktokWmSettings,
  tiktokWmState,
  _tiktokAnchor,
} from './tiktokWatermark';
import { _recordTextForTest, resetTrackedText } from './textTrack';

const STYLES: LyricAnimationStyle[] = [
  'editorial',
  'kinetic-flip',
  'primo-v1',
  'kenn-v1',
  'rincvz-v1',
  'natlusmd-v1',
  'evxlyrics-v1',
  'thunderclouds-v1',
  'thunderclouds-v2',
  'ourplaylist-v2',
  'riri-v1',
  'riri-v2',
  'riri-v3',
];

test('the 13 styles have the watermark, on by default; other styles never do', () => {
  assert.deepEqual([...TIKTOK_WM_STYLES].sort(), [...STYLES].sort());
  for (const id of STYLES) {
    assert.equal(hasTikTokWatermark(id), true, id);
    assert.equal(tiktokWmSettings({ animationStyle: id }).enabled, true, id);
    assert.equal(tiktokWmSettings(presetDefaults(id)).enabled, true, `${id} preset`);
  }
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
  assert.equal(bad.show, 'first');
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
  const D = { ...TIKTOK_WM_DEFAULTS, fadeIn: 0, fadeOut: 0 };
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
  const f = tiktokWmState({ ...TIKTOK_WM_DEFAULTS, fadeIn: 0.25 }, 2.1, first).alpha;
  assert.ok(f > 0 && f < 1);
});

test('glint: the reference timing, constant speed, once per appearance, never when switched off', () => {
  const s = { ...TIKTOK_WM_DEFAULTS };
  // reference 1000033482 measured at 30 fps: 0.26 s to the circle, 6.8 diameters / s, 0.32 D wide, 28 deg
  assert.equal(s.sweep, true);
  assert.equal(s.sweepDelay, 0.26);
  assert.equal(s.sweepRate, 100);
  assert.equal(s.sweepWidth, 32);
  assert.equal(s.sweepAngle, 28);
  assert.equal(TIKTOK_SWEEP_D_PER_SEC, 6.8);
  // the centre reaches the circle's left edge after sweepDelay, then moves 6.8 D every second
  assert.ok(Math.abs((tiktokSweepX(s, 2 + 0.26, 2, 5) as number) - 0) < 1e-9);
  const a = tiktokSweepX(s, 2.5, 2, 5) as number;
  const b = tiktokSweepX(s, 2.5 + 1 / 30, 2, 5) as number;
  assert.ok(Math.abs(b - a - 6.8 / 30) < 1e-9, 'constant 0.227 D per frame');
  // sub-frame times give sub-frame positions (no stepping)
  const h = tiktokSweepX(s, 2.5 + 1 / 60, 2, 5) as number;
  assert.ok(h > a && h < b);
  // gone once it has crossed the stamp
  assert.equal(tiktokSweepX(s, 2 + 0.26 + 8 / 6.8, 2, 5), null, 'once per appearance');
  // every appearance gets its own glint
  assert.ok(tiktokSweepX(s, 10.6, 10.3, 5) !== null);
  assert.equal(tiktokSweepX({ ...s, sweep: false }, 2.5, 2, 5), null);
  // repeats while it stays up when asked
  assert.ok(tiktokSweepX({ ...s, sweepEvery: 3 }, 2 + 3 + 0.4, 2, 5) !== null);
  const p = tiktokSweepAt(s, 2.5, 2, 5);
  assert.ok(p !== null && p > 0 && p < 1);
});

test('revision 2: old saves get the measured glint, no float and no fade in; new saves keep theirs', () => {
  const old = tiktokWmSettings({ animationStyle: 'kenn-v1', tiktokWm: { sweepDelay: 0.35, sweepWidth: 30, sweepBright: 70, float: 35, fadeIn: 0.25, fadeOut: 0.3, size: 140 } as never });
  assert.equal(old.sweepDelay, 0.26);
  assert.equal(old.sweepWidth, 32);
  assert.equal(old.float, 0);
  assert.equal(old.fadeIn, 0);
  assert.equal(old.fadeOut, 0.17);
  assert.equal(old.size, 140, 'other settings kept');
  const cur = tiktokWmSettings({ animationStyle: 'kenn-v1', tiktokWm: { rev: TIKTOK_WM_REV, float: 50, sweepWidth: 80 } as never });
  assert.equal(cur.float, 50);
  assert.equal(cur.sweepWidth, 80);
});

test('live anchor: the top row of lyric text as drawn (transform, sprites, rotation), not the style\'s other text', () => {
  const canvas = { width: 400, height: 800 };
  resetTrackedText(canvas);
  const mk = (m: { a: number; b: number; c: number; d: number; e: number; f: number }) => ({
    canvas,
    font: '700 40px Arial',
    getTransform: () => m as DOMMatrix,
    measureText: (t: string) => ({ width: t.length * 20, actualBoundingBoxLeft: 0, actualBoundingBoxRight: t.length * 20, actualBoundingBoxAscent: 29, actualBoundingBoxDescent: 8, alphabeticBaseline: 0 }) as unknown as TextMetrics,
  });
  // a handle above the lyrics (not a lyric word), then two lyric rows; the first row bounced 13 px up
  _recordTextForTest(mk({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }), '@kenn', 50, 100);
  _recordTextForTest(mk({ a: 1, b: 0, c: 0, d: 1, e: 0, f: -13 }), 'in', 60, 300);
  _recordTextForTest(mk({ a: 1, b: 0, c: 0, d: 1, e: 0, f: -13 }), 'the', 110, 300);
  _recordTextForTest(mk({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }), 'sun', 70, 360);
  const blob = tiktokLyricBlob([{ text: 'in the sun', start: 0, end: 3 }], 1);
  const a = tiktokLiveAnchor(canvas, blob);
  assert.ok(a);
  assert.equal(a.fx, 60);
  assert.equal(a.fy, 287);
  assert.ok(Math.abs(a.fcap - 40 * 0.716) < 1e-9);
  assert.equal(a.nextTop, 360 - 29);
  // zoomed and turned: scale and rotation come through
  resetTrackedText(canvas);
  const r = 0.1;
  _recordTextForTest(mk({ a: 2 * Math.cos(r), b: 2 * Math.sin(r), c: -2 * Math.sin(r), d: 2 * Math.cos(r), e: 0, f: 0 }), 'sun', 100, 100);
  const z = tiktokLiveAnchor(canvas, blob);
  assert.ok(z && Math.abs(z.ang - r) < 1e-9 && Math.abs(z.fcap - 2 * 40 * 0.716) < 1e-9);
  resetTrackedText(canvas);
  assert.equal(tiktokLiveAnchor(canvas, blob), null);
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
