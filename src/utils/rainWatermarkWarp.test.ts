import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricStyleConfig } from '../types/studio';
import { rainLyricsV1Settings, rainWmOnLine, rainWmRandomSpot, rainWmSpot, rainWm2Spot, type RainBox } from './rainLyricsV1Style';
import { tiktokPlace, tiktokWmSettings, type TikTokPlaceInput } from './tiktokWatermark';
import { effectsFor } from './styleEffects';
import { effectSettingsFor } from './effectSettings';

const W = 1920;
const H = 1080;

test('rain lyrics v1 v3 settings: defaults, old v2 saves, Watermark v1 following the text', () => {
  const d = rainLyricsV1Settings({});
  assert.equal(d.v, 7);
  assert.equal(d.wmMode, 'v1');
  assert.equal(d.wmPlace, 'jump');
  assert.equal(d.fxTarget, 'text');
  assert.equal(d.fxWarpWm, true);
  // a v2 save (cloud "Fractal warp" on) keeps its cloud swirl and gets Watermark v1 next to the text
  const old = rainLyricsV1Settings({ rainLyricsV1: { v: 2, warpOn: true, warpStrength: 150, wmShow: true, wmText: '@me' } } as unknown as LyricStyleConfig);
  assert.equal(old.warpOn, true);
  assert.equal(old.warpStrength, 150);
  assert.equal(old.wmMode, 'v1');
  assert.equal(old.wmText, '@me');
  const bad = rainLyricsV1Settings({ rainLyricsV1: { wmMode: 'v9', wmPlace: 'x', fxTarget: 'y', wmEvery: 99 } } as unknown as LyricStyleConfig);
  assert.equal(bad.wmMode, 'v1');
  assert.equal(bad.wmPlace, 'jump');
  assert.equal(bad.fxTarget, 'text');
  assert.equal(bad.wmEvery, 8);
});

test('Watermark v1 spot follows the text box frame by frame and never sits on it', () => {
  const box: RainBox = { x0: 700, y0: 480, x1: 1220, y1: 600 };
  const w = 200;
  const h = 24;
  for (const place of ['jump', 'end', 'centre', 'start', 'random'] as const) {
    for (let i = 0; i < 12; i++) {
      const p = rainWmSpot(place, box, w, h, W, H, i, 1);
      // outside the text vertically, inside the frame
      assert.ok(p.y - h / 2 >= box.y1 || p.y + h / 2 <= box.y0, `${place} ${i} off the text`);
      assert.ok(p.x - w / 2 >= 0 && p.x + w / 2 <= W && p.y >= 0 && p.y <= H, `${place} ${i} in frame`);
      // moving the text moves the watermark by the same amount
      const moved = rainWmSpot(place, { x0: box.x0 + 60, y0: box.y0 - 40, x1: box.x1 + 60, y1: box.y1 - 40 }, w, h, W, H, i, 1);
      assert.ok(Math.abs(moved.x - p.x - 60) < 1e-6 && Math.abs(moved.y - p.y + 40) < 1e-6, `${place} ${i} follows`);
    }
  }
  // jumps: end of one line, start of the next
  assert.equal(rainWmSpot('jump', box, w, h, W, H, 0, 1).spot, 'below-end');
  assert.equal(rainWmSpot('jump', box, w, h, W, H, 1, 1).spot, 'below-start');
  // random never repeats on consecutive lines
  for (let i = 1; i < 40; i++) assert.notEqual(rainWmRandomSpot(i, 3), rainWmRandomSpot(i - 1, 3));
  // a box at the bottom flips the handle above it
  assert.ok(rainWmSpot('end', { x0: 700, y0: 980, x1: 1220, y1: 1070 }, w, h, W, H, 0, 1).spot.startsWith('above'));
  assert.ok(rainWmOnLine(0, 3) && !rainWmOnLine(1, 3) && rainWmOnLine(3, 3));
});

test('Watermark v2 band sits across the letters', () => {
  const box: RainBox = { x0: 400, y0: 300, x1: 1500, y1: 780 };
  for (let i = 0; i < 10; i++) {
    for (const place of ['reference', 'random'] as const) {
      const p = rainWm2Spot(place, box, 260, W, i, 1);
      assert.ok(p.y > box.y0 && p.y < box.y1, 'inside the text height');
      assert.ok(p.x - 130 >= box.x0 - 1 && p.x + 130 <= box.x1 + 1, 'inside the text width');
    }
  }
});

test('Watermark v3 (TikTok stamp) on rain lyrics v1: only when v3 is picked, placement "Like Watermark v1"', () => {
  const base = { animationStyle: 'rain-lyrics-v1' } as LyricStyleConfig;
  assert.equal(tiktokWmSettings(base).enabled, false);
  const v3 = { ...base, rainLyricsV1: { wmMode: 'v3' } } as unknown as LyricStyleConfig;
  assert.equal(tiktokWmSettings(v3).enabled, true);
  assert.equal(tiktokWmSettings(v3).place, 'follow');
  assert.equal(tiktokWmSettings({ ...v3, rainLyricsV1: { wmMode: 'v3', wmShow: false } } as unknown as LyricStyleConfig).enabled, false);
  assert.equal(tiktokWmSettings({ ...v3, tiktokWm: { place: 'smart' } } as unknown as LyricStyleConfig).place, 'smart');
  // 'follow' takes the spot the style reports for Watermark v1 and moves with the box
  const o = (box: TikTokPlaceInput['box'], followSpot?: TikTokPlaceInput['followSpot']): TikTokPlaceInput => ({ W, H, box, lineY: box.y1, lineCap: 60, sw: 220, r: 20, gap: 10, margin: 20, place: 'follow', screen: 0, followSpot });
  const b = { x0: 600, y0: 400, x1: 1300, y1: 520 };
  const a = tiktokPlace(o(b, 'below-left'));
  assert.equal(a.spot, 'below-left');
  assert.equal(a.x0, b.x0);
  const m = tiktokPlace(o({ x0: 700, y0: 350, x1: 1400, y1: 470 }, 'below-left'));
  assert.equal(m.x0 - a.x0, 100);
  assert.equal(m.cy - a.cy, -50);
  // no v1 spot reported (other styles): under the end of the text
  assert.equal(tiktokPlace(o(b)).spot, 'below-right');
});

test('rain lyrics v1 Effects: the app Fractal warp (with Text only / Whole video), cloud swirl renamed, all 3 watermarks', () => {
  const list = effectsFor('rain-lyrics-v1');
  const warp = list.find((e) => e.id === 'warp');
  assert.ok(warp, 'shared Fractal warp switch');
  assert.equal(warp!.parts[0].path, 'fractalWarpEnabled');
  assert.equal(list.filter((e) => /fractal/i.test(e.label)).length, 1, 'one "Fractal warp" only');
  assert.ok(list.some((e) => e.id === 'cloudSwirl' && e.parts[0].path === 'rainLyricsV1.warpOn'));
  const ws = effectSettingsFor('rain-lyrics-v1', 'warp').map((x) => x.path);
  for (const p of ['rainLyricsV1.fxTarget', 'rainLyricsV1.fxWarpWm', 'fractalWarpMagnitude', 'fractalWarpDetail']) assert.ok(ws.includes(p), p);
  const wm = effectSettingsFor('rain-lyrics-v1', 'watermark');
  const mode = wm.find((x) => x.path === 'rainLyricsV1.wmMode') as { options: Array<[string, string]> } | undefined;
  assert.deepEqual(mode?.options.map((x) => x[0]), ['v1', 'v2', 'v3']);
  // every style that lists the shared Fractal warp switch drives fractalWarpEnabled
  for (const id of ['kinetic-flip', 'editorial', 'boxed-narrow', 'ilham-v1', 'vibey-v1', 'kenn-v1', 'ourplaylist-v2', 'rain-lyrics-v1']) {
    assert.ok(effectsFor(id).some((e) => e.id === 'warp' && e.parts[0].path === 'fractalWarpEnabled'), id);
  }
});

test('rain lyrics v1 Watermark v3 shows the rain handle', async () => {
  const { tiktokWmHandle } = await import('./tiktokWatermark');
  const st = { animationStyle: 'rain-lyrics-v1', rainLyricsV1: { wmMode: 'v3', wmText: '@starplaylist' } } as unknown as LyricStyleConfig;
  assert.equal(tiktokWmHandle({ username: '' }, st), '@starplaylist');
  assert.equal(tiktokWmHandle({ username: 'typed' }, st), '@typed');
});
