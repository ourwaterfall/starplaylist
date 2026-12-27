import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricStyleConfig } from '../types/studio';
import {
  TIKTOK_WM_SHOW_OPTIONS,
  TIKTOK_WM_STYLES,
  TIKTOK_WM_WARP_STYLES,
  tiktokFollowSpot,
  tiktokOnLine,
  tiktokPlace,
  tiktokWmCanWarp,
  tiktokWmSettings,
  tiktokWmState,
  type TikTokPlaceInput,
} from './tiktokWatermark';
import { effectsFor } from './styleEffects';

const W = 1920;
const H = 1080;
const st = (o: Record<string, unknown>) => o as unknown as LyricStyleConfig;

test('Watermark v3 "Every N lines": offered, saved, clamped on every style that has v3', () => {
  assert.ok(TIKTOK_WM_SHOW_OPTIONS.some(([v]) => v === 'lines'), 'the Shows picker offers Every N lines');
  for (const id of TIKTOK_WM_STYLES) {
    const extra = id === 'rain-lyrics-v1' ? { rainLyricsV1: { wmMode: 'v3' } } : id === 'ourplaylist-v2' ? { ourplaylist2: { wmMode: 'v3' } } : id === 'ilham-v5' ? { ilhamV5: { wmPos: 'lyrics' } } : {};
    // sir.erok v1's stamp is opt-in
    const on = id === 'sir-erok-v1' || id === 'sir-erok-v2' ? { enabled: true } : {};
    const s = tiktokWmSettings(st({ animationStyle: id, ...extra, tiktokWm: { ...on, show: 'lines', everyLines: 3 } }));
    assert.equal(s.enabled, true, id);
    assert.equal(s.show, 'lines', id);
    assert.equal(s.everyLines, 3, id);
  }
  // clamped to 1..8 and whole
  assert.equal(tiktokWmSettings(st({ animationStyle: 'kenn-v1', tiktokWm: { show: 'lines', everyLines: 99 } })).everyLines, 8);
  assert.equal(tiktokWmSettings(st({ animationStyle: 'kenn-v1', tiktokWm: { show: 'lines', everyLines: 0 } })).everyLines, 1);
  assert.equal(tiktokWmSettings(st({ animationStyle: 'kenn-v1', tiktokWm: { show: 'lines', everyLines: 2.6 } })).everyLines, 3);
  // old saves keep their mode
  assert.equal(tiktokWmSettings(st({ animationStyle: 'kenn-v1' })).show, 'every');
});

test('"Every N lines" shows the stamp on lines 0, N, 2N ... only (whole line, fades as set)', () => {
  const s = tiktokWmSettings(st({ animationStyle: 'riri-v3', tiktokWm: { show: 'lines', everyLines: 3, fadeIn: 0, fadeOut: 0 } }));
  const on: number[] = [];
  for (let i = 0; i < 12; i++) {
    const a = { screen: i, start: i * 2, end: i * 2 + 2 };
    if (tiktokWmState(s, i * 2 + 1, a).alpha > 0.5) on.push(i);
  }
  assert.deepEqual(on, [0, 3, 6, 9]);
  // N = 1 is every line; no line on screen = no stamp
  const s1 = { ...s, everyLines: 1 };
  for (let i = 0; i < 6; i++) assert.ok(tiktokWmState(s1, i * 2 + 1, { screen: i, start: i * 2, end: i * 2 + 2 }).alpha > 0.5);
  assert.equal(tiktokWmState(s, 1, null).alpha, 0);
  // an explicit line index (rain lyrics v1's gaps) wins over the screen id
  assert.ok(tiktokOnLine({ screen: 100004, line: 4 }, 2));
  assert.ok(!tiktokOnLine({ screen: 100003, line: 3 }, 2));
  assert.ok(!tiktokOnLine({ screen: -1 }, 1));
});

test('rain lyrics v1: its old "On every Nth line" carries over to v3\'s Every N lines', () => {
  const v3 = (rl: Record<string, unknown>, wm?: Record<string, unknown>) => tiktokWmSettings(st({ animationStyle: 'rain-lyrics-v1', rainLyricsV1: { wmMode: 'v3', ...rl }, tiktokWm: wm }));
  assert.equal(v3({ wmEvery: 3 }).show, 'lines');
  assert.equal(v3({ wmEvery: 3 }).everyLines, 3);
  assert.equal(v3({ wmEvery: 3 }, { show: 'every' }).show, 'lines');
  // once set in the stamp's own controls, the stamp's value wins
  assert.equal(v3({ wmEvery: 3 }, { show: 'lines', everyLines: 5 }).everyLines, 5);
  assert.equal(v3({ wmEvery: 3 }, { show: 'always' }).show, 'always');
  assert.equal(v3({ wmEvery: 1 }).show, 'every');
});

test('"Like Watermark v1" on every v3 style: a spot from its own watermark, on the box of THIS frame', () => {
  for (const id of TIKTOK_WM_STYLES) {
    const sp = tiktokFollowSpot(st({ animationStyle: id }), 0);
    assert.ok(['below-left', 'below-centre', 'below-right', 'above-left', 'above-centre', 'above-right', 'beside'].includes(sp), `${id} -> ${sp}`);
  }
  // the style's own watermark place drives it
  assert.equal(tiktokFollowSpot(st({ animationStyle: 'ourplaylist-v2', ourplaylist2: { wmPlace: 'left' } }), 0), 'below-left');
  assert.equal(tiktokFollowSpot(st({ animationStyle: 'ourplaylist-v2', ourplaylist2: { wmPlace: 'jump' } }), 0), 'below-right');
  assert.equal(tiktokFollowSpot(st({ animationStyle: 'ourplaylist-v2', ourplaylist2: { wmPlace: 'jump' } }), 1), 'below-left');
  assert.equal(tiktokFollowSpot(st({ animationStyle: 'rincvz-v1', rincvzV1: { wmPlace: 'bottom' } }), 0), 'below-centre');
  assert.equal(tiktokFollowSpot(st({ animationStyle: 'riri-v1', riri: { wmPlace: 'player', wmSide: 'above' } }), 0), 'above-centre');
  assert.equal(tiktokFollowSpot(st({ animationStyle: 'kinetic-flip', watermarkPosition: 'block-above' }), 0), 'above-centre');
  assert.equal(tiktokFollowSpot(st({ animationStyle: 'editorial', watermarkPosition: 'frame-bottom-left' }), 0), 'below-left');
  // the stamp moves exactly with the text box, frame to frame
  for (const id of TIKTOK_WM_STYLES) {
    const followSpot = tiktokFollowSpot(st({ animationStyle: id }), 2);
    const o = (dx: number, dy: number): TikTokPlaceInput => ({ W, H, box: { x0: 700 + dx, y0: 420 + dy, x1: 1200 + dx, y1: 540 + dy }, lineY: 500 + dy, lineCap: 60, sw: 200, r: 18, gap: 9, margin: 30, place: 'follow', screen: 2, followSpot });
    const a = tiktokPlace(o(0, 0));
    for (const [dx, dy] of [
      [40, 0],
      [-35, 22],
      [10, -60],
    ]) {
      const b = tiktokPlace(o(dx, dy));
      assert.equal(b.spot, a.spot, id);
      assert.ok(Math.abs(b.x0 - a.x0 - dx) < 1e-6 && Math.abs(b.cy - a.cy - dy) < 1e-6, `${id} follows the text`);
    }
  }
});

test('"Warp the watermark too" on every style with v3 and a Fractal warp', () => {
  for (const id of TIKTOK_WM_WARP_STYLES) {
    assert.ok(TIKTOK_WM_STYLES.includes(id), `${id} has v3`);
    assert.ok(JSON.stringify(effectsFor(id)).toLowerCase().includes('warp'), `${id} has a Fractal warp`);
    assert.ok(tiktokWmCanWarp(id));
  }
  // every style with v3 and a warp in Effects is in the list
  for (const id of TIKTOK_WM_STYLES) if (/fractal ?warp/i.test(JSON.stringify(effectsFor(id)))) assert.ok(TIKTOK_WM_WARP_STYLES.includes(id), `${id} missing from the warp list`);
  // on by default, off when switched off
  assert.equal(tiktokWmSettings(st({ animationStyle: 'kenn-v1' })).warp, true);
  assert.equal(tiktokWmSettings(st({ animationStyle: 'kenn-v1', tiktokWm: { warp: false } })).warp, false);
  // rain lyrics v1 follows its own switch (shared by its v1 / v2 / v3)
  assert.equal(tiktokWmSettings(st({ animationStyle: 'rain-lyrics-v1', rainLyricsV1: { wmMode: 'v3', fxWarpWm: false } })).warp, false);
  assert.equal(tiktokWmSettings(st({ animationStyle: 'rain-lyrics-v1', rainLyricsV1: { wmMode: 'v3' } })).warp, true);
});
