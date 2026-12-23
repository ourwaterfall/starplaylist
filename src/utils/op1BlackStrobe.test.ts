/**
 * ourplaylist v1 black flash v7: a real, continuous hard-cut black strobe (not a dim at line ends).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  OURPLAYLIST_DEFAULTS,
  OURPLAYLIST_VERSION,
  ourEndFadeAlpha,
  ourFrameIndex,
  ourStrobeAlpha,
  ourStrobeCatchUp,
  ourStrobeEnd,
  ourStrobeEvents,
  ourStrobePlan,
  ourplaylistSettings,
  type OurplaylistSettings,
} from './ourplaylistStyle';
import { styleNeedsBeats } from './beatStore';

const mk = (id: string, words: Array<[string, number]>, end: number): LyricLine => {
  const ws = words.map(([text, start], i) => ({ text, start, end: words[i + 1]?.[1] ?? end }));
  return { id, text: ws.map((w) => w.text).join(' '), start: ws[0].start, end, words: ws };
};
const LINES: LyricLine[] = [
  mk('a', [['let', 1], ['me', 1.5], ['show', 2]], 2.5),
  mk('b', [['break', 3], ['that', 3.5], ['back', 4]], 4.5),
  mk('c', [['all', 6], ['night', 6.6]], 11.5),
];
const DUR = 14;
const ON: OurplaylistSettings = { ...OURPLAYLIST_DEFAULTS, blackOn: true };
const FPS = [24, 30, 60];

function frames(s: OurplaylistSettings, fps: number, dur = DUR, beats: number[] | null = null, shift = 0): number[] {
  const plan = ourStrobePlan(ourStrobeEvents(LINES, s, dur, beats), s, fps, shift);
  const out: number[] = [];
  for (let f = 0; f < Math.round(dur * fps); f++) out.push(ourStrobeAlpha(plan, f / fps - shift));
  return out;
}
/** Flash runs: [first frame, length]. */
function runs(a: number[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (let f = 0; f < a.length; f++) {
    if (a[f] > 0 && (f === 0 || a[f - 1] === 0)) out.push([f, 1]);
    else if (a[f] > 0) out[out.length - 1][1]++;
  }
  return out;
}

test('defaults: off; switching it on gives Continuous, ~3 flashes/s, 2 frames, pure black, lyrics kept visible', () => {
  const d = ourplaylistSettings({});
  assert.equal(OURPLAYLIST_VERSION, 7);
  assert.deepEqual(
    [d.blackOn, d.blackWhen, d.blackRate, d.blackSync, d.blackFrames, d.blackIntensity, d.blackKeepText],
    [false, 'continuous', 3, false, 2, 100, true]
  );
  assert.ok(frames(d, 30).every((a) => a === 0), 'off = no black frame anywhere');
});

test('continuous: flashes keep firing the whole song; flashes per second = Speed at 24/30/60 fps', () => {
  for (const fps of FPS) {
    for (const rate of [2, 3, 4, 8]) {
      const s = { ...ON, blackRate: rate, endFadeSec: 0 };
      const r = runs(frames(s, fps));
      // whole song (anchored on the first line at 1 s, back to 0 s): exactly rate flashes in every full second
      for (let sec = 1; sec < DUR - 1; sec++) {
        const n = r.filter(([f]) => f >= sec * fps && f < (sec + 1) * fps).length;
        assert.equal(n, rate, `${rate}/s @${fps}fps second ${sec}: ${n}`);
      }
      assert.ok(r[0][0] === 0, 'it already fires before the first line');
      assert.ok(r[r.length - 1][0] >= (DUR - 1) * fps, 'and keeps firing to the end (end fade off)');
    }
  }
});

test('hard cut: every frame is exactly 0 or the intensity (no fade, no ramp), each flash is Flash length frames', () => {
  for (const fps of FPS) {
    for (const blackFrames of [1, 2, 3, 6]) {
      for (const blackIntensity of [100, 65]) {
        const s = { ...ON, blackFrames, blackIntensity, blackRate: 2 };
        const a = frames(s, fps);
        assert.ok(a.every((x) => x === 0 || x === blackIntensity / 100), 'only 0 / intensity');
        const r = runs(a);
        assert.ok(r.length > 10);
        assert.ok(r.every(([, n]) => n === blackFrames), `${fps}fps ${blackFrames}f: lengths ${[...new Set(r.map((x) => x[1]))]}`);
      }
    }
  }
  // 100 % = pure black
  assert.ok(frames(ON, 30).some((x) => x === 1));
});

test('a strobe faster than its flash length never merges into solid black (one clear frame between flashes)', () => {
  const s = { ...ON, blackRate: 15, blackFrames: 6, endFadeSec: 0 };
  const a = frames(s, 24);
  const r = runs(a);
  // 15/s cannot fit on a 24 fps grid with a clear frame between flashes; it still strobes hard
  assert.ok(r.length >= 9 * (DUR - 1), `${r.length} flashes`);
  for (let i = 1; i < r.length; i++) assert.ok(r[i][0] > r[i - 1][0] + r[i - 1][1] - 1 + 1, 'gap of at least one frame');
});

test('max speed 15/s: at 30 fps every flash lands (1 frame on, 1 off)', () => {
  const s = { ...ON, blackRate: 15, blackFrames: 1, endFadeSec: 0 };
  const r = runs(frames(s, 30));
  assert.ok(r.length >= 15 * (DUR - 1) - 2, `${r.length} flashes`);
  assert.ok(r.every(([, n]) => n === 1));
});

test('export determinism: same frames every run, and the flashes land at the same times at 24/30/60 fps', () => {
  const s = { ...ON, blackRate: 3 };
  assert.deepEqual(frames(s, 30), frames(s, 30));
  const starts = FPS.map((fps) => runs(frames(s, fps)).map(([f]) => f / fps));
  assert.equal(starts[0].length, starts[1].length);
  assert.equal(starts[1].length, starts[2].length);
  for (let i = 0; i < starts[0].length; i++) {
    assert.ok(Math.abs(starts[0][i] - starts[2][i]) < 1 / 24 + 1e-9, `flash ${i}: ${starts[0][i]} vs ${starts[2][i]}`);
    assert.ok(Math.abs(starts[1][i] - starts[2][i]) < 1 / 30 + 1e-9);
  }
  // timing offset: frames follow the video clock (lyric time + offset)
  const shifted = frames(s, 30, DUR, null, 0.037);
  assert.equal(runs(shifted).length, runs(frames(s, 30)).length);
  assert.ok(runs(shifted).every(([, n]) => n === s.blackFrames));
});

test('kept apart from the end fade: the strobe stops where the end fade starts; the fade is its own ramp', () => {
  const s = { ...ON, endFadeSec: 0.52 };
  const stop = ourStrobeEnd(LINES, s, DUR);
  assert.equal(stop, 11.5 + 0.3);
  const a = frames(s, 30);
  const lastOn = a.lastIndexOf(1);
  assert.ok(lastOn / 30 < stop + 2 / 30, 'no flashes during the end fade');
  assert.ok(Math.abs(ourEndFadeAlpha(LINES, stop + 0.26, s) - 0.5) < 1e-9, 'end fade ramps (not part of the flash)');
  assert.equal(ourEndFadeAlpha(LINES, 5, s), 0);
});

test('On beat: one flash per beat (tracked beats); fallback fixed grid when the song has no beats', () => {
  const beats = Array.from({ length: 28 }, (_, i) => 0.25 + i * 0.47);
  const s = { ...ON, blackWhen: 'beat' as const, endFadeSec: 0 };
  const ev = ourStrobeEvents(LINES, s, DUR, beats);
  assert.deepEqual(ev.map((e) => e.t), beats.filter((b) => b < DUR));
  const r = runs(frames(s, 30, DUR, beats));
  assert.equal(r.length, beats.filter((b) => b < DUR).length);
  for (const [f] of r) assert.ok(beats.some((b) => Math.ceil(b * 30 - 1e-6) === f), 'on the beat frame');
  const grid = ourStrobeEvents(LINES, s, DUR, null);
  assert.equal(grid.length, DUR / 0.5);
  assert.ok(grid.every((e, i) => Math.abs(e.t - i * 0.5) < 1e-6));
});

test('Continuous + Sync to beat: every beat flashes, split into ~Speed flashes per second', () => {
  const beats = Array.from({ length: 27 }, (_, i) => 0.25 + i * 0.5);
  const s = { ...ON, blackSync: true, blackRate: 4, endFadeSec: 0 };
  const ev = ourStrobeEvents(LINES, s, DUR, beats).map((e) => e.t);
  for (const b of beats.filter((x) => x < DUR)) assert.ok(ev.some((t) => Math.abs(t - b) < 1e-9), `beat ${b}`);
  assert.equal(ev.length, beats.filter((x) => x < DUR).length * 2, '0.5 s beats at 4/s = 2 per beat');
  assert.ok(styleNeedsBeats({ animationStyle: 'ourplaylist-v1', ourplaylist: { v: 7, blackOn: true, blackSync: true } } as never));
  assert.ok(styleNeedsBeats({ animationStyle: 'ourplaylist-v1', ourplaylist: { v: 7, blackOn: true, blackWhen: 'beat' } } as never));
  assert.ok(!styleNeedsBeats({ animationStyle: 'ourplaylist-v1', ourplaylist: { v: 7, blackOn: true } } as never));
  assert.ok(!styleNeedsBeats({ animationStyle: 'ourplaylist-v1', ourplaylist: { v: 7, blackOn: false, blackWhen: 'beat' } } as never));
});

test('between lines / each word / on white flash: hard frames at the right frames', () => {
  const at = (s: OurplaylistSettings, fps = 30) => runs(frames({ ...s, endFadeSec: 0 }, fps));
  // lines: the frames right before line 2 and 3 land (not the first line)
  assert.deepEqual(at({ ...ON, blackWhen: 'lines', blackFrames: 2 }), [[88, 2], [178, 2]]);
  // words: before every word except the song's first
  assert.equal(at({ ...ON, blackWhen: 'words', blackFrames: 1 }).length, 7);
  // white: straight after each wash (66.6 ms = 2 frames at 30 fps); plain first line at its start
  assert.deepEqual(at({ ...ON, blackWhen: 'white', blackFrames: 1 }), [[30, 1], [92, 1], [182, 1]]);
});

test('preview catch-up: a 1-frame flash is never skipped on a slow phone drawing at 9-14 fps', () => {
  const s = { ...ON, blackFrames: 1, blackRate: 3, endFadeSec: 0 };
  const plan = ourStrobePlan(ourStrobeEvents(LINES, s, DUR), s, 30);
  const memo = { lastT: Number.NEGATIVE_INFINITY, shown: Number.NaN };
  let shown = 0;
  let t = 0;
  let k = 0;
  while (t < 10) {
    if (ourStrobeCatchUp(plan, t, true, memo) > 0) shown++;
    t += [1 / 9, 1 / 14, 1 / 11][k++ % 3];
  }
  const expected = plan.starts.filter((f) => f / 30 < t - 0.15).length;
  assert.ok(shown >= expected - 1 && shown <= expected + 1, `shown ${shown} of ${expected}`);
  // paused: no catch-up, the paused frame shows exactly what the export would
  const m2 = { lastT: 0, shown: Number.NaN };
  assert.equal(ourStrobeCatchUp(plan, 0.2, false, m2), ourStrobeAlpha(plan, 0.2));
  assert.equal(ourFrameIndex(1 / 30, 30), 1);
});

test('migration v6 -> v7: enabled saves keep their When and get the hard-cut look; off saves move to Continuous', () => {
  const lines = ourplaylistSettings({ ourplaylist: { v: 6, blackOn: true, blackWhen: 'lines', blackMs: 50, blackIntensity: 90 } } as never);
  assert.deepEqual([lines.blackOn, lines.blackWhen, lines.blackFrames, lines.blackIntensity], [true, 'lines', 2, 100]);
  const words = ourplaylistSettings({ ourplaylist: { v: 6, blackOn: true, blackWhen: 'words', blackMs: 200, blackIntensity: 40 } } as never);
  assert.deepEqual([words.blackWhen, words.blackFrames, words.blackIntensity], ['words', 6, 40]);
  const off = ourplaylistSettings({ ourplaylist: { v: 6, blackOn: false, blackWhen: 'lines' } } as never);
  assert.deepEqual([off.blackOn, off.blackWhen], [false, 'continuous']);
  const fresh = ourplaylistSettings({ ourplaylist: { v: 6 } } as never);
  assert.equal(fresh.blackWhen, 'continuous');
  assert.equal(ourplaylistSettings({ ourplaylist: { v: 7, blackWhen: 'beat', blackFrames: 9 } } as never).blackFrames, 6);
});
