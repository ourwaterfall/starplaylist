/**
 * Effect pickers with a gear and a live preview per option (2026-12-26, the user: "if I press one of
 * the effects it should show its settings, like add a settings button next to that effect. And before I
 * select an effect, show a preview of that effect"): the gear opens only that row's settings, the
 * switch and the gear are separate, and a "Preview" forces an effect in the live player for a few
 * seconds without changing anything saved.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { drawRound, gearNext, thumbSize, toggleLocked, toggleNext } from './effectPicker';
import { getLivePreview, livePreviewFor, previewAnchor, previewClock, startLivePreview, stopLivePreview, subscribeLivePreview } from './livePreview';
import {
  RAIN_PREVIEW_SCOPE,
  RAIN_SAMPLE_LOOP_SEC,
  RAIN_SAMPLE_LYRICS,
  rainEffectPreview,
  rainEntryPreview,
  rainPreviewApplies,
  rainPreviewPlan,
  rainPreviewSettings,
  rainSampleTime,
  rainSwapPreview,
  rainWmPreview,
} from './rainPreview';
import { RAIN_EFFECTS, RAIN_LYRICS_V1_DEFAULTS, planRain, rainLyricsV1Settings, rainMixEffects, rainMixToggle, type RainLyricsV1Settings } from './rainLyricsV1Style';

test('gear: opens only that row, a second tap closes it, another gear moves it', () => {
  let open: string | null = null;
  open = gearNext(open, 'script');
  assert.equal(open, 'script');
  open = gearNext(open, 'big');
  assert.equal(open, 'big', 'one row open at a time');
  open = gearNext(open, 'big');
  assert.equal(open, null);
});

test('switch vs gear: toggling never opens or closes settings, the gear never toggles', () => {
  const on = ['random', 'big', 'script'];
  const open = gearNext(null, 'script');
  // the switch changes the mix only
  assert.deepEqual(toggleNext('multi', on, 'script', true), ['random', 'big']);
  assert.equal(open, 'script');
  // the gear changes the open row only (on is untouched)
  const open2 = gearNext(open, 'random');
  assert.equal(open2, 'random');
  assert.deepEqual(on, ['random', 'big', 'script']);
});

test('switch: a mix keeps its last effect; single lists pick one', () => {
  assert.equal(toggleNext('multi', ['big'], 'big', true), null);
  assert.equal(toggleLocked('multi', ['big'], 'big', true), true);
  assert.equal(toggleLocked('multi', ['big', 'band'], 'big', true), false);
  assert.deepEqual(toggleNext('multi', ['big'], 'big', false), []);
  assert.deepEqual(toggleNext('multi', ['big'], 'band', true), ['big', 'band']);
  assert.deepEqual(toggleNext('single', ['word'], 'line', false), ['line']);
  assert.equal(toggleNext('single', ['word'], 'word', false), null);
  assert.equal(toggleLocked('single', ['word'], 'word', false), false);
  // the panel's mix switch goes through rainMixToggle, which keeps the last one too
  const s: RainLyricsV1Settings = { ...RAIN_LYRICS_V1_DEFAULTS };
  for (const e of rainMixEffects(s).slice(1)) Object.assign(s, rainMixToggle(s, e));
  assert.equal(rainMixEffects(s).length, 1);
  assert.equal(rainMixToggle(s, rainMixEffects(s)[0]), null);
});

test('thumbnails: sized to the project aspect, small enough for a 360 px row', () => {
  for (const a of ['16:9', '4:3', '1:1', '9:16', undefined]) {
    const { w, h } = thumbSize(a);
    assert.ok(w <= 96 && h <= 64, `${a}: ${w}x${h}`);
  }
  const v = thumbSize('9:16');
  assert.ok(v.h > v.w);
});

test('thumbnail loop: round robin within the frame budget', () => {
  const drawn: number[] = [];
  // each draw costs 3 ms, budget 8 ms: three per tick, then carries on where it stopped
  let cursor = drawRound(7, 0, 8, (i) => (drawn.push(i), 3));
  assert.deepEqual(drawn, [0, 1, 2]);
  cursor = drawRound(7, cursor, 8, (i) => (drawn.push(i), 3));
  assert.deepEqual(drawn, [0, 1, 2, 3, 4, 5]);
  cursor = drawRound(7, cursor, 8, (i) => (drawn.push(i), 3));
  assert.deepEqual(drawn.slice(6), [6, 0, 1]);
  // cheap draws: all of them every tick
  const all: number[] = [];
  drawRound(4, 2, 8, (i) => (all.push(i), 0.5));
  assert.deepEqual(all.sort(), [0, 1, 2, 3]);
  assert.equal(drawRound(0, 5, 8, () => 1), 0);
});

test('thumbnails are a pure function of the clock (looped sample)', () => {
  assert.equal(rainSampleTime(0), 0);
  assert.ok(Math.abs(rainSampleTime(RAIN_SAMPLE_LOOP_SEC * 1000 + 500) - 0.5) < 1e-9);
  assert.equal(rainSampleTime(1234), rainSampleTime(1234));
  const last = RAIN_SAMPLE_LYRICS[RAIN_SAMPLE_LYRICS.length - 1];
  assert.ok(last.end < RAIN_SAMPLE_LOOP_SEC, 'the sample ends before the loop restarts');
});

test('every effect thumbnail draws that effect on every sample line', () => {
  const s = rainLyricsV1Settings({ rainLyricsV1: undefined });
  for (const e of RAIN_EFFECTS) {
    const plan = rainPreviewPlan(RAIN_SAMPLE_LYRICS, s, rainEffectPreview(e));
    assert.ok(plan.segs.length >= 2);
    assert.ok(plan.segs.every((g) => g.effect === e), e);
  }
});

test('big-word entry previews: big words with only that entry on', () => {
  const s = rainLyricsV1Settings({ rainLyricsV1: undefined });
  for (const en of ['pop', 'stretch', 'scaleDown'] as const) {
    const plan = rainPreviewPlan(RAIN_SAMPLE_LYRICS, s, rainEntryPreview(en));
    assert.ok(plan.segs.every((g) => g.effect === 'big' && g.entry === en), en);
  }
});

test('swap and watermark previews lay their option over a copy of the settings', () => {
  const s = rainLyricsV1Settings({ rainLyricsV1: { ...RAIN_LYRICS_V1_DEFAULTS, swapMode: 'word', flipWords: true, wmShow: false, wmMode: 'v1', wmEvery: 3 } });
  const frozen = JSON.stringify(s);
  const line = rainPreviewSettings(s, rainSwapPreview('line'));
  assert.equal(line.swapMode, 'line');
  assert.equal(line.flipWords, false);
  const wm = rainPreviewSettings(s, rainWmPreview('v2'));
  assert.equal(wm.wmShow, true);
  assert.equal(wm.wmMode, 'v2');
  assert.equal(wm.wmEvery, 1);
  assert.notEqual(wm, s);
  assert.equal(JSON.stringify(s), frozen, 'the saved settings are untouched');
  assert.equal(rainPreviewSettings(s, null), s);
  // a swap preview with no effect plans the project's own mix
  assert.deepEqual(
    rainPreviewPlan(RAIN_SAMPLE_LYRICS, s, rainSwapPreview('word')).segs.map((g) => g.effect),
    planRain(RAIN_SAMPLE_LYRICS, s).segs.map((g) => g.effect)
  );
});

test('live player preview: forced for its few seconds, then gone; never persisted', () => {
  const style = { rainLyricsV1: { ...RAIN_LYRICS_V1_DEFAULTS } };
  const savedBefore = JSON.stringify(style);
  let calls = 0;
  const off = subscribeLivePreview(() => calls++);
  const p = startLivePreview(RAIN_PREVIEW_SCOPE, 'effect:circle', rainEffectPreview('circle'), 4000, 1000);
  assert.equal(calls, 1);
  assert.equal(livePreviewFor(RAIN_PREVIEW_SCOPE, 2000)?.key, 'effect:circle');
  assert.equal(livePreviewFor('sir-erok-v1', 2000), null, 'another style ignores it');
  // the player's plan while it runs: every line on Circle; the saved settings are not touched
  const s = rainLyricsV1Settings(style);
  const lp = livePreviewFor<ReturnType<typeof rainEffectPreview>>(RAIN_PREVIEW_SCOPE, 2000)!;
  assert.ok(rainPreviewPlan(RAIN_SAMPLE_LYRICS, s, lp.data).segs.every((g) => g.effect === 'circle'));
  assert.equal(JSON.stringify(style), savedBefore);
  assert.equal(s.only, RAIN_LYRICS_V1_DEFAULTS.only);
  // paused: plays from the line at the playhead, never past its time
  assert.equal(previewClock(10, p, 1000), 10);
  assert.equal(previewClock(10, p, 3000), 12);
  assert.equal(previewClock(10, p, 99999), 14);
  // after its time it is gone
  assert.equal(getLivePreview(5001), null);
  // a new start, then Stop
  startLivePreview(RAIN_PREVIEW_SCOPE, 'swap:line', rainSwapPreview('line'), 4000, 6000);
  assert.ok(getLivePreview(6100));
  stopLivePreview();
  assert.equal(getLivePreview(6100), null);
  assert.ok(calls >= 3);
  off();
});

test('preview is drawn only by the live player: never in an export or a planned harness frame', () => {
  assert.equal(rainPreviewApplies({ livePreview: true }), true);
  assert.equal(rainPreviewApplies({ livePreview: true, exporting: true }), false);
  assert.equal(rainPreviewApplies({ livePreview: true, planOverride: { segs: [] } }), false);
  assert.equal(rainPreviewApplies({}), false);
});

test('paused preview anchor: a beat before the line at the playhead, else the next line', () => {
  const lines = [
    { start: 1, end: 3 },
    { start: 5, end: 7 },
  ];
  assert.equal(previewAnchor(lines, 2), 0.85);
  assert.equal(previewAnchor(lines, 4), 4.85);
  assert.equal(previewAnchor(lines, 9), 0.85);
  assert.equal(previewAnchor([], 4), 4);
});
