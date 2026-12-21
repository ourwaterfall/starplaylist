import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine } from '../types/studio';
import {
  THUNDER2_DEFAULTS,
  buildT2Plan,
  flipStateAt,
  lineAt,
  stepAt,
  t2BackgroundAt,
  t2LightLevel,
  t2Pieces,
  t2SlamScale,
  t2Drift,
  t2Sway,
  t2Unit,
  t2WmVisible,
  thunder2Settings,
  type Thunder2Settings,
} from './thunder2Style';
import { cloneStyle } from './styleSettings';
import { ANIMATION_STYLES } from '../data/presets';
import { STYLE_FAMILIES } from '../data/styleLibrary';

function timed(text: string, starts: number[], end: number): LyricLine {
  const parts = text.split(' ');
  return {
    id: `l${starts[0]}`,
    text,
    start: starts[0],
    end,
    words: parts.map((w, i) => ({ text: w, start: starts[i], end: i + 1 < parts.length ? starts[i + 1] : end })),
  };
}

const LYRICS: LyricLine[] = [
  timed('Right now, right now', [0.033, 0.367, 1.333, 1.733], 2.45),
  timed("'Cause when the sun goes down", [2.467, 2.667, 2.9, 3.133, 3.533, 3.967], 4.35),
  timed('Imagination', [5.0], 6.4),
  timed('The beast comes out', [7.0, 7.4, 7.8, 8.2], 9.0),
  timed('You might bring the beast out', [9.2, 9.6, 10.0, 10.4, 10.8, 11.2], 12.6),
];

const S = (patch: Partial<Thunder2Settings> = {}): Thunder2Settings => ({ ...THUNDER2_DEFAULTS, wmText: '@me', ...patch });

test('settings: defaults, clamping, blank watermark by default', () => {
  const d = thunder2Settings({});
  assert.equal(d.wmText, '');
  assert.equal(d.reveal, 'syllable');
  assert.equal(d.swayPeriod, 1.53);
  const c = thunder2Settings({ thunder2: { textSize: 9999, reveal: 'nope' as never, sections: 'flip', clips: [{ id: 'a', kind: 'video', name: 'x', dur: 3 }, { bad: 1 } as never] } });
  assert.equal(c.textSize, 220);
  assert.equal(c.reveal, 'syllable');
  assert.equal(c.sections, 'flip');
  assert.equal(c.clips.length, 1);
});

test('cloneStyle copies the nested settings and clip list (own settings per style)', () => {
  const st = { ...ANIMATION_STYLES.find((p) => p.id === 'thunderclouds-v2')!.patch, thunder2: { v: 1, clips: [{ id: 'a', kind: 'video' as const, name: '', dur: 1 }] } };
  const copy = cloneStyle(st as never);
  assert.notEqual(copy.thunder2, st.thunder2);
  assert.notEqual(copy.thunder2!.clips, st.thunder2.clips);
  assert.deepEqual(copy.thunder2, st.thunder2);
});

test('preset + library entry exist and the preset leaves the shared watermark blank', () => {
  const p = ANIMATION_STYLES.find((x) => x.id === 'thunderclouds-v2');
  assert.ok(p);
  assert.equal(p!.patch.watermarkText, '');
  assert.ok(STYLE_FAMILIES.some((f) => f.styles.some((s) => s.id === 'thunderclouds-v2')));
});

test('pieces: syllables with a hyphen, re-centred whole-line text, last piece = full line', () => {
  const steps = t2Pieces(timed('Imagination', [5.0], 6.4), 'syllable');
  assert.ok(steps.length >= 2);
  assert.ok(steps[0].text.endsWith('-'));
  assert.equal(steps[steps.length - 1].text, 'Imagination');
  for (let i = 1; i < steps.length; i++) assert.ok(steps[i].t > steps[i - 1].t);
  const words = t2Pieces(LYRICS[0], 'word');
  assert.deepEqual(
    words.map((s) => s.text),
    ['Right', 'Right now,', 'Right now, right', 'Right now, right now']
  );
  assert.equal(t2Pieces(LYRICS[0], 'line').length, 1);
});

test('slam: eased (expo-out in log scale) from 2.85x, lands like the reference (~5 frames), no steps', () => {
  const s = S();
  assert.ok(Math.abs(t2SlamScale(0, s) - 2.85) < 1e-9);
  // monotonic, every frame-to-frame ratio smaller than the one before (a smooth deceleration)
  let prev = t2SlamScale(0, s);
  let prevRatio = Infinity;
  for (let f = 1; f <= 7; f++) {
    const v = t2SlamScale(f / 30, s);
    assert.ok(v <= prev + 1e-12);
    const ratio = prev / v;
    assert.ok(ratio <= prevRatio + 1e-9);
    prevRatio = ratio;
    prev = v;
  }
  assert.ok(t2SlamScale(4 / 30, s) < 1.1, 'within 10 % by frame 4 (the reference lands at frame 4)');
  assert.ok(t2SlamScale(5 / 30, s) < 1.035);
  assert.equal(t2SlamScale(0.25, s), 1);
  assert.equal(t2SlamScale(0, S({ slam: false })), 1);
});

test('drift: a held line floats slowly and continuously, alternating sides per line', () => {
  const s = S();
  assert.deepEqual(t2Drift(0, 0, s), { dx: 0, dy: 0, zoom: 1 });
  const a = t2Drift(1, 0, s);
  const b = t2Drift(1, 1, s);
  assert.ok(a.dx > 0 && b.dx < 0 && a.zoom > 1);
  const c = t2Drift(1 + 1 / 30, 0, s);
  assert.ok(Math.abs(c.dx - a.dx) < 0.001 && c.zoom >= a.zoom);
  assert.deepEqual(t2Drift(1, 0, S({ drift: 0 })), { dx: 0, dy: 0, zoom: 1 });
});

test('sway: measured loop (+-26 px x, +-14.6 px y at 720 p, +-2.8 % zoom), periodic and seeded-free', () => {
  const s = S();
  let mx = 0;
  let my = 0;
  let mz = 0;
  for (let i = 0; i < 200; i++) {
    const w = t2Sway((i / 200) * s.swayPeriod, s);
    mx = Math.max(mx, Math.abs(w.dx * 720));
    my = Math.max(my, Math.abs(w.dy * 720));
    mz = Math.max(mz, Math.abs(w.zoom - 1));
  }
  assert.ok(mx > 24 && mx < 29, `x ${mx}`);
  assert.ok(my > 13.5 && my < 16, `y ${my}`);
  assert.ok(mz > 0.025 && mz < 0.032, `zoom ${mz}`);
  const a = t2Sway(0.3, s);
  const b = t2Sway(0.3 + s.swayPeriod, s);
  assert.ok(Math.abs(a.dx - b.dx) < 1e-9 && Math.abs(a.zoom - b.zoom) < 1e-9);
  // x and y move together (right + down, then left + up)
  const p = t2Sway(0.1, s);
  const q = t2Sway(0.2, s);
  assert.equal(Math.sign(q.dx - p.dx), Math.sign(q.dy - p.dy));
  assert.deepEqual(t2Sway(1, S({ sway: 0, swayZoom: 0 })), { dx: 0, dy: 0, zoom: 1 });
});

test('light background shimmers 228-253 per frame, deterministic per seed', () => {
  const s = S();
  const vals = new Set<number>();
  for (let f = 0; f < 120; f++) {
    const v = t2LightLevel(f / 30 + 0.001, s);
    assert.ok(v >= 227 && v <= 253, `${v}`);
    vals.add(v);
  }
  assert.ok(vals.size > 10);
  assert.equal(t2LightLevel(1.234, s), t2LightLevel(1.234, s));
  assert.equal(t2LightLevel(1.234, S({ shimmer: 0 })), 240);
});

test('sections alternate flip / video lines; flips open light and alternate; text inverse', () => {
  const s = S({ flipLines: 2, videoLines: 2 });
  const plan = buildT2Plan(LYRICS, s);
  assert.deepEqual(
    plan.lines.map((l) => l.mode),
    ['flip', 'flip', 'video', 'video', 'flip']
  );
  assert.equal(plan.sections.length, 3);
  // first piece flips to light, the next to dark
  assert.equal(flipStateAt(plan, 0.1), true);
  assert.equal(flipStateAt(plan, 0.4), false);
  assert.equal(t2BackgroundAt(plan, 0.1, s).kind, 'light');
  assert.equal(t2BackgroundAt(plan, 0.4, s).kind, 'dark');
  // video part: fades in from black over videoFadeSec
  const v0 = t2BackgroundAt(plan, 5.0, s);
  assert.equal(v0.kind, 'video');
  assert.ok(v0.fade < 0.05);
  assert.equal(t2BackgroundAt(plan, 6.0, s).fade, 1);
  // a new flip section opens on light again
  const lastFlipLine = plan.lines[4];
  assert.equal(t2BackgroundAt(plan, lastFlipLine.start + 0.01, s).kind, 'light');
  // flips never come closer than minFlipSec
  for (let i = 1; i < plan.flips.length; i++) assert.ok(plan.flips[i] - plan.flips[i - 1] >= s.minFlipSec - 1e-9);
});

test('long holds flip again (reference: a 0.97 s hold -> 2 parts, 1.27 s -> 3)', () => {
  const s = S({ sections: 'flip', reveal: 'word' });
  const plan = buildT2Plan([timed('one two', [0, 0.97], 2.24), timed('next', [2.24], 2.5)], s);
  // the line holds "one two" from 0.97 to 2.24 (1.27 s) -> 3 parts; "one" 0-0.97 -> 2 parts
  assert.equal(plan.flips.filter((f) => f < 2.24 - 1e-6).length, 5);
});

test('always flip / always video / random are deterministic and seeded', () => {
  assert.ok(buildT2Plan(LYRICS, S({ sections: 'flip' })).lines.every((l) => l.mode === 'flip'));
  assert.ok(buildT2Plan(LYRICS, S({ sections: 'video' })).lines.every((l) => l.mode === 'video'));
  const a = buildT2Plan(LYRICS, S({ sections: 'random', seed: 5 })).lines.map((l) => l.mode).join();
  const b = buildT2Plan(LYRICS, S({ sections: 'random', seed: 5 })).lines.map((l) => l.mode).join();
  assert.equal(a, b);
});

test('lines stay until the next one; steps resolve; watermark only once the line is complete and not on black', () => {
  const s = S();
  const plan = buildT2Plan(LYRICS, s);
  assert.equal(plan.lines[0].end, plan.lines[1].start);
  const L = lineAt(plan, 1.5)!;
  assert.equal(L.idx, 0);
  assert.equal(stepAt(L, 1.5)!.step.text, 'Right now, right');
  assert.equal(t2WmVisible(L, 1.5, s, false), false);
  assert.equal(t2WmVisible(L, 2.0, s, false), true);
  assert.equal(t2WmVisible(L, 2.0, s, true), false);
  assert.equal(t2WmVisible(L, 2.0, S({ wmOnDark: true }), true), true);
  assert.equal(t2WmVisible(L, 2.0, S({ wmText: '' }), false), false);
  assert.equal(t2WmVisible(L, 0.5, S({ wmWhen: 'line' }), false), true);
});

test('watermark spots: random side per line, seeded; re-roll changes them; background chance', () => {
  const many: LyricLine[] = Array.from({ length: 40 }, (_, i) => timed('a b', [i * 2, i * 2 + 0.5], i * 2 + 1.8));
  const p1 = buildT2Plan(many, S({ seed: 1 })).lines.map((l) => l.wm.spot);
  const p1b = buildT2Plan(many, S({ seed: 1 })).lines.map((l) => l.wm.spot);
  const p2 = buildT2Plan(many, S({ seed: 2 })).lines.map((l) => l.wm.spot);
  assert.deepEqual(p1, p1b);
  assert.notDeepEqual(p1, p2);
  assert.ok(p1.includes('right') && p1.includes('left'));
  assert.ok(buildT2Plan(many, S({ wmSpot: 'right' })).lines.every((l) => l.wm.spot === 'right'));
  const bg = buildT2Plan(many, S({ wmBgChance: 100 })).lines;
  assert.ok(bg.every((l) => l.wm.spot === 'bg' && l.wm.bx > 0.1 && l.wm.bx < 0.9 && (l.wm.by < 0.3 || l.wm.by > 0.7)));
});

test('layout unit: 720 at 1280x720, portrait frames use the width', () => {
  assert.equal(t2Unit(1280, 720), 720);
  assert.equal(t2Unit(360, 640), 270);
  assert.ok(t2Unit(2560, 720) <= 720);
});

test('empty / untimed lyrics never throw', () => {
  const s = S();
  const plan = buildT2Plan([], s);
  assert.equal(lineAt(plan, 1), null);
  assert.equal(t2BackgroundAt(plan, 1, s).kind, 'video');
  const untimed = buildT2Plan([{ id: 'x', text: 'hello there world', start: 1, end: 3, words: [] }], s);
  assert.equal(untimed.lines.length, 1);
  assert.equal(untimed.lines[0].full, 'hello there world');
});
