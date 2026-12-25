/**
 * Watermark near the lyrics for ilham v5 and sir.erok v1: the shared TikTok glass stamp (Watermark v3)
 * beside the line on screen, shown Always or on every Nth line.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { presetDefaults } from './styleSettings';
import { _tiktokAnchor, beginTikTokFrame, tiktokInkColours, hasTikTokWatermark, tiktokOnLine, tiktokWmHandle, tiktokWmSettings, tiktokWmState, TIKTOK_WM_DEFAULTS } from './tiktokWatermark';
import { ilhamV5Settings } from './ilhamV5Style';

const v5 = (ilhamV5: Record<string, unknown>, tiktokWm?: Record<string, unknown>) => ({ ...presetDefaults('ilham-v5'), ilhamV5, ...(tiktokWm ? { tiktokWm } : {}) }) as LyricStyleConfig;
const sir = (tiktokWm?: Record<string, unknown>, sirErokV1: Record<string, unknown> = {}) => ({ ...presetDefaults('sir-erok-v1'), sirErokV1, ...(tiktokWm ? { tiktokWm } : {}) }) as LyricStyleConfig;

test('ilham v5: bottom centre by default (reference); "Near the lyrics" turns the stamp on, its own switch / Show watermark turn it off', () => {
  assert.equal(hasTikTokWatermark('ilham-v5'), true);
  assert.equal(ilhamV5Settings(presetDefaults('ilham-v5')).wmPos, 'bottom');
  assert.equal(ilhamV5Settings(v5({ wmPos: 'sideways' })).wmPos, 'bottom');
  assert.equal(tiktokWmSettings(presetDefaults('ilham-v5')).enabled, false, 'default: the bottom-centre handle, no stamp');
  assert.equal(tiktokWmSettings(v5({ wmPos: 'lyrics' })).enabled, true);
  assert.equal(tiktokWmSettings(v5({ wmPos: 'lyrics', wmShow: false })).enabled, false, 'Show watermark off');
  assert.equal(tiktokWmSettings(v5({ wmPos: 'lyrics' }, { enabled: false })).enabled, false, 'Watermark v3 switch off');
  assert.equal(tiktokWmSettings(v5({ wmPos: 'bottom' }, { enabled: true })).enabled, false, 'bottom position never draws the stamp');
  // the handle: typed in the stamp, else the style's own watermark text
  assert.equal(tiktokWmHandle(tiktokWmSettings(v5({ wmPos: 'lyrics', wmText: '@ilhmzhm' })), v5({ wmPos: 'lyrics', wmText: '@ilhmzhm' })), '@ilhmzhm');
  assert.equal(tiktokWmHandle({ username: 'me' }, v5({ wmText: '@ilhmzhm' })), '@me');
});

test('sir.erok v1: the stamp is opt-in (the style had none), then works like everywhere else', () => {
  assert.equal(hasTikTokWatermark('sir-erok-v1'), true);
  assert.equal(tiktokWmSettings(presetDefaults('sir-erok-v1')).enabled, false, 'off by default: the reference look is unchanged');
  assert.equal(tiktokWmSettings(sir({})).enabled, false);
  assert.equal(tiktokWmSettings(sir({ enabled: true })).enabled, true);
  assert.equal(tiktokWmHandle({ username: '' }, sir({ enabled: true }, { wmText: '@sir.erok' })), '@sir.erok');
});

test('Shows: Always / Every N lines (N 1-8, every Nth lyric line from the first)', () => {
  // the "Every N lines" rule
  const on = (n: number) => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].filter((line) => tiktokOnLine({ screen: line, line }, n));
  assert.deepEqual(on(1), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(on(2), [0, 2, 4, 6, 8, 10]);
  assert.deepEqual(on(3), [0, 3, 6, 9]);
  assert.deepEqual(on(6), [0, 6]);
  assert.deepEqual(on(0), on(1), 'a broken N counts as every line');
  assert.equal(tiktokOnLine({ screen: -1 }, 1), false, 'no line on screen');
  // the stamp's state on a line it is on / off
  const s = { ...TIKTOK_WM_DEFAULTS, show: 'lines' as const, everyLines: 3, fadeIn: 0, fadeOut: 0 };
  const at = (line: number) => tiktokWmState(s, line * 2 + 1, { screen: line, line, start: line * 2, end: line * 2 + 2 }).alpha;
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((l) => at(l) > 0.99), [true, false, false, true, false, false, true]);
  // Always: on through every line (and the gaps)
  const always = { ...TIKTOK_WM_DEFAULTS, show: 'always' as const, fadeIn: 0, fadeOut: 0 };
  for (const line of [0, 1, 2, 5]) assert.ok(tiktokWmState(always, line * 2 + 1, { screen: line, line, start: line * 2, end: line * 2 + 2 }).alpha > 0.99, `always, line ${line}`);
  // the settings keep N for these styles
  assert.equal(tiktokWmSettings(v5({ wmPos: 'lyrics' }, { show: 'lines', everyLines: 4 })).everyLines, 4);
  assert.equal(tiktokWmSettings(sir({ enabled: true, show: 'always' })).show, 'always');
});

test('on a light scene (dark lyrics) the default white stamp takes the lyrics\' colour; light lyrics and picked colours keep theirs', () => {
  const D = { textColor: TIKTOK_WM_DEFAULTS.textColor, logoColor: TIKTOK_WM_DEFAULTS.logoColor };
  assert.deepEqual(tiktokInkColours(D, '#0a0a0a'), { textColor: '#0A0A0A', logoColor: '#0A0A0A' });
  assert.deepEqual(tiktokInkColours(D, '#FFFFFF'), D, 'white lyrics: the reference soft white');
  assert.deepEqual(tiktokInkColours(D, undefined), D);
  assert.deepEqual(tiktokInkColours({ textColor: '#FF0000', logoColor: '#FFFFFF' }, '#000000'), { textColor: '#FF0000', logoColor: '#FFFFFF' }, 'a picked colour stays');
});

const LYRICS: LyricLine[] = ['i hate to see you cry', 'my love is dying inside', 'i can fix all those lies'].map((text, i) => {
  const ws = text.split(' ');
  return { id: `l${i}`, text, start: i * 2, end: i * 2 + 1.9, words: ws.map((w, j) => ({ text: w, start: i * 2 + j * 0.2, end: i * 2 + j * 0.2 + 0.2 })) };
});

test('both styles report the line on screen to the stamp (box inside the frame, the right line, beside the text) (needs @napi-rs/canvas)', async (t) => {
  const req = createRequire(import.meta.url);
  let napi: { createCanvas: (w: number, h: number) => { getContext: (k: '2d') => CanvasRenderingContext2D } };
  try {
    napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
  } catch {
    t.skip('@napi-rs/canvas not installed (set CANVAS_MOD to run)');
    return;
  }
  const { renderLyricFrame } = await import('./canvasRenderer');
  const { setScratchCanvasFactory } = await import('./scratchCanvas');
  setScratchCanvasFactory((w, h) => napi.createCanvas(w, h) as never);
  try {
    for (const [W, H] of [[540, 960], [960, 540]] as const) {
      for (const style of [v5({ wmPos: 'lyrics' }), sir({ enabled: true })]) {
        const ctx = napi.createCanvas(W, H).getContext('2d');
        for (const [time, line] of [[1.5, 0], [3.5, 1], [5.5, 2]] as const) {
          beginTikTokFrame();
          renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: time, lyrics: LYRICS, style, durationSec: 20, title: '', artist: '', timingOffsetMs: 0, renderQuality: 'export' } as never);
          const a = _tiktokAnchor();
          assert.ok(a, `${style.animationStyle} ${W}x${H} t=${time}: reported`);
          assert.equal(a!.line ?? a!.screen, line, `${style.animationStyle} line`);
          const b = a!.fbox!;
          assert.ok(b.x0 >= -1 && b.x1 <= W + 1 && b.y0 >= -1 && b.y1 <= H + 1 && b.x1 > b.x0 && b.y1 > b.y0, `${style.animationStyle} ${W}x${H} box ${JSON.stringify(b)}`);
          assert.ok(a!.fcap > 2 && a!.fcap < H * 0.3, `cap ${a!.fcap}`);
        }
      }
    }
  } finally {
    setScratchCanvasFactory(null);
  }
});
