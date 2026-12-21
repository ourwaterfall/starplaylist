import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricProject } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { normalizeProjectStyles, presetDefaults, resetActiveStyle, switchProjectStyle } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
import {
  NATLUSMD_DEFAULTS as D,
  NAT_PALETTES,
  NAT_OUT_LEAD,
  natBgDarkAt,
  natColors,
  natEchoOffsets,
  natFlicker,
  natItemAlpha,
  natItemAt,
  natLayout,
  natLineWords,
  natSlideLeft,
  natTimeline,
  natWordAt,
  natWordEntry,
  natlusmdSettings,
  type NatMeasureFn,
} from './natlusmdStyle';

const mk = (id: string, ws: [string, number][], end: number): LyricLine => {
  const words = ws.map(([text, start], i) => ({ text, start, end: ws[i + 1]?.[1] ?? Math.min(end, start + 0.9) }));
  return { id, text: words.map((w) => w.text).join(' '), start: words[0].start, end, words } as LyricLine;
};
// clip 4 (1000032785) word onsets
const V4 = [
  mk('a', [['I', 4.42], ['lost', 4.6], ['my', 4.85], ['mind', 5.15]], 6.5),
  mk('b', [['I', 10.58], ["don't", 10.77], ['mind', 11.3]], 12.5),
  mk('c', [["Where's", 16.5], ['my', 16.78], ['mind?', 17.3]], 18.5),
  mk('d', [["Where's", 21.63], ['my', 22.17], ['mind?', 23.03]], 24.5),
];
// Arial-Narrow-ish fake metrics
const measure: NatMeasureFn = (t, em) => ({ width: t.length * em * 0.42, ascent: em * 0.72, descent: em * 0.2 });

test('preset: exact name, 16:9, Arial Narrow, blank watermark, settings nested in one field', () => {
  const preset = ANIMATION_STYLES.find((p) => p.id === 'natlusmd-v1-hark');
  assert.ok(preset);
  assert.equal(preset.label, 'natlusmd v1 (draft)');
  const d = presetDefaults('natlusmd-v1-hark');
  assert.equal(d.aspectRatio, '16:9');
  assert.equal(d.fontFamily, 'Arial Narrow');
  assert.equal(d.watermarkText, '', 'never a prefilled handle');
  assert.equal(typeof d.natlusmd, 'object');
  const s = natlusmdSettings(d);
  assert.deepEqual(s, D);
  assert.equal(s.entry, 'slide');
  assert.equal(s.fadeInMs, 250);
  assert.equal(s.fadeOutMs, 200);
  assert.equal(s.echoOn, true);
});

test('Firestore: the style map stays within 80 keys, with the nested natlusmd field kept', () => {
  const keys = Object.keys(presetDefaults('natlusmd-v1-hark')).length + 1;
  assert.ok(keys <= 80, `${keys} style fields`);
  let p: LyricProject = { ...createDemoProject(), style: presetDefaults('kinetic-flip'), styleSettings: {} };
  p = switchProjectStyle(p, 'natlusmd-v1-hark');
  p = { ...p, style: { ...p.style, natlusmd: { ...natlusmdSettings(p.style), echoBlur: 20 } } };
  const cloud = sanitizeProjectForCloud(p, 'u1') as unknown as { style: Record<string, unknown> };
  assert.ok(Object.keys(cloud.style).length <= 80);
  assert.equal((cloud.style.natlusmd as { echoBlur: number }).echoBlur, 20);
});

test('each style keeps its own settings; Reset this style only resets natlusmd v1', () => {
  let p: LyricProject = { ...createDemoProject(), aspectRatio: '4:3', style: presetDefaults('ilham-v1'), styleSettings: {} };
  p = { ...p, style: { ...p.style, watermarkText: '@ilham' } };
  p = switchProjectStyle(p, 'natlusmd-v1-hark');
  assert.equal(p.aspectRatio, '16:9');
  assert.equal(p.style.watermarkText, '', 'watermark blank by default, not inherited');
  p = { ...p, style: { ...p.style, natlusmd: { ...natlusmdSettings(p.style), palette: 'navy', textSize: 130 } } };
  p = switchProjectStyle(p, 'ilham-v1');
  assert.equal(p.style.watermarkText, '@ilham');
  p = switchProjectStyle(p, 'natlusmd-v1-hark');
  assert.equal(natlusmdSettings(p.style).textSize, 130, 'kept across switches');
  const n = normalizeProjectStyles(JSON.parse(JSON.stringify(p)));
  assert.equal(natlusmdSettings(n.style).palette, 'navy', 'kept through a reload');
  p = resetActiveStyle(p);
  assert.equal(natlusmdSettings(p.style).textSize, 100);
  assert.equal(natlusmdSettings(p.style).palette, D.palette);
  assert.equal(p.styleSettings?.['ilham-v1']?.watermarkText, '@ilham', 'other style untouched');
});

test('settings are clamped and validated', () => {
  const s = natlusmdSettings({ natlusmd: { textSize: 9999, palette: 'nope' as never, darkColor: 'red', entry: 'zoom' as never, wmEvery: 0, echoOpacity: -5 } });
  assert.equal(s.textSize, 220);
  assert.equal(s.palette, D.palette);
  assert.equal(s.darkColor, D.darkColor);
  assert.equal(s.entry, 'slide');
  assert.equal(s.wmEvery, 1);
  assert.equal(s.echoOpacity, 0);
  assert.deepEqual(natlusmdSettings(null), D);
});

test('palettes: the four measured colour pairs; custom uses the picked colours', () => {
  assert.deepEqual(natColors({ ...D, palette: 'aubergine' }), { dark: '#300730', light: '#D4B682' });
  assert.deepEqual(natColors({ ...D, palette: 'navy' }), { dark: NAT_PALETTES.navy.dark, light: NAT_PALETTES.navy.light });
  assert.deepEqual(natColors({ ...D, palette: 'custom', darkColor: '#000000', lightColor: '#FFFFFF' }), { dark: '#000000', light: '#FFFFFF' });
});

test('timeline (clip 4): intro "..." flipping every 2 beats, then one flip per line, lines held through 3-4 s gaps', () => {
  const tl = natTimeline(V4, D, { bpm: 95 });
  assert.deepEqual(tl.items.map((i) => i.kind), ['dots', 'line', 'line', 'line', 'line'], 'no "..." in 3-4 s gaps (reference keeps the line)');
  // reference: dark 0-1.1, light 1.13-2.47, dark 2.5-4.33, light 4.37-10.5, dark 10.53-16.43, light 16.47-21.57, dark 21.6-
  const want: [number, boolean][] = [[0.5, true], [1.8, false], [3.5, true], [7, false], [14, true], [19, false], [25, true]];
  for (const [t, dark] of want) assert.equal(natBgDarkAt(tl, t), dark, `bg at ${t}s`);
  assert.equal(tl.items[1].end, 10.58, 'line a stays until line b');
  assert.equal(tl.items[4].end, Number.POSITIVE_INFINITY);
  assert.equal(natItemAt(tl, 12), 2);
  assert.equal(natItemAt(tl, 2), 0);
});

test('timeline: "..." only in gaps of the slider length (default 6 s); no flips when gap flips are off', () => {
  const lines = [mk('a', [['one', 1.5]], 2), mk('b', [['two', 10]], 11)];
  const tl = natTimeline(lines, D, { bpm: 120 });
  assert.deepEqual(tl.items.map((i) => i.kind), ['dots', 'line', 'dots', 'line']);
  const off = natTimeline(lines, { ...D, gapFlipBeats: 0 }, { bpm: 120 });
  assert.equal(off.bg.length, 4, 'one background per item');
  const none = natTimeline(lines, { ...D, dotsOn: false }, {});
  assert.deepEqual(none.items.map((i) => i.kind), ['line', 'line']);
});

test('watermark: blank = never in the cloud; a handle is a small extra word on every Nth line', () => {
  assert.ok(natTimeline(V4, D, { wmText: '' }).items.every((i) => i.words.every((w) => !w.wm)));
  const tl = natTimeline(V4, D, { wmText: '@me' });
  const lines = tl.items.filter((i) => i.kind === 'line');
  const withWm = lines.map((l) => l.words.some((w) => w.wm));
  assert.deepEqual(withWm, [true, false, false, true], 'every 3rd line');
  const layout = natLayout(lines[0], 1280, 720, D, measure);
  const wm = layout.find((p) => p.wm)!;
  const others = layout.filter((p) => !p.wm);
  assert.ok(others.every((p) => p.emPx > wm.emPx), 'the handle is the smallest word');
});

test('fade out: linear, ending 2 frames before the next item; fade in 0.25 s', () => {
  const it = { kind: 'line' as const, key: 0, start: 0, end: 5, words: [], italic: false };
  assert.equal(natItemAlpha(it, 4, 200), 1);
  assert.ok(Math.abs(natItemAlpha(it, 5 - NAT_OUT_LEAD - 0.1, 200) - 0.5) < 1e-9);
  assert.equal(natItemAlpha(it, 5 - NAT_OUT_LEAD, 200), 0);
  assert.equal(natWordEntry('slide', 0.125, 250, 1, 1).alpha, 0.5);
  assert.equal(natWordEntry('slide', -0.01, 250, 1, 1).alpha, 0);
  assert.equal(natWordEntry('fade', 1, 250, 1, 1).alpha, 1);
});

test('slide: power ease-out p=1.6 (measured), settled at the end', () => {
  assert.equal(natSlideLeft(0, 2), 1);
  assert.ok(Math.abs(natSlideLeft(1, 2) - 0.5 ** 1.6) < 1e-12);
  assert.equal(natSlideLeft(2, 2), 0);
  assert.equal(natSlideLeft(5, 2), 0);
});

test('flicker entry (clip 1): half, gone / half, full ... then fully shown', () => {
  const seq = [0, 1, 2, 3, 4, 5].map((k) => natWordEntry('flicker', (k + 0.5) / 30, 250, 1, 7).alpha);
  assert.equal(seq[5], 1);
  assert.ok(seq.slice(0, 5).some((a) => a < 1));
});

test('layout: no two words overlap, cluster centred, inside the frame, deterministic for a seed', () => {
  const tl = natTimeline(V4, D, { wmText: '@natlusmd' });
  for (const it of tl.items.filter((i) => i.kind === 'line')) {
    for (const [W, H] of [[1280, 720], [720, 1280], [360, 640]]) {
      const L = natLayout(it, W, H, D, measure);
      assert.equal(L.length, it.words.length);
      const box = L.map((p) => ({ x0: p.x, x1: p.x + p.width, y0: p.y - p.ascent, y1: p.y + p.descent }));
      for (let i = 0; i < box.length; i++)
        for (let j = i + 1; j < box.length; j++) {
          const a = box[i];
          const b = box[j];
          assert.ok(a.x1 <= b.x0 + 0.5 || b.x1 <= a.x0 + 0.5 || a.y1 <= b.y0 + 0.5 || b.y1 <= a.y0 + 0.5, `words ${i},${j} overlap at ${W}x${H}`);
        }
      const x0 = Math.min(...box.map((b) => b.x0));
      const x1 = Math.max(...box.map((b) => b.x1));
      const y0 = Math.min(...box.map((b) => b.y0));
      const y1 = Math.max(...box.map((b) => b.y1));
      assert.ok(x0 >= 0 && x1 <= W && y0 >= 0 && y1 <= H, `inside ${W}x${H}`);
      assert.ok(Math.abs((x0 + x1) / 2 - W / 2) <= 0.011 * W + 1);
      assert.ok(Math.abs((y0 + y1) / 2 - H / 2) <= 0.011 * H + 1);
    }
    assert.deepEqual(natLayout(it, 1280, 720, D, measure), natLayout(it, 1280, 720, D, measure));
  }
});

test('layout: a line of only small words ("la la la") still gets a big word', () => {
  const tl = natTimeline([mk('c', [['La', 11.2], ['la', 11.37], ['la', 11.64]], 12.3)], D, {});
  const L = natLayout(tl.items.find((i) => i.kind === 'line')!, 1280, 720, D, measure);
  assert.ok(Math.max(...L.map((p) => p.emPx)) >= 720 * 0.155 * 1.14);
});

test('slide: every word comes in from the outside of its cluster (never across another word)', () => {
  const tl = natTimeline(V4, D, {});
  for (const it of tl.items.filter((i) => i.kind === 'line')) {
    const L = natLayout(it, 1280, 720, D, measure);
    const cx = (Math.min(...L.map((p) => p.x)) + Math.max(...L.map((p) => p.x + p.width))) / 2;
    const cy = (Math.min(...L.map((p) => p.y - p.ascent)) + Math.max(...L.map((p) => p.y + p.descent))) / 2;
    for (const p of L) {
      const start = natWordAt(p, p.start, D);
      const end = natWordAt(p, p.start + 10, D);
      assert.deepEqual([end.x, end.y], [p.x, p.y], 'settles in place');
      const d0 = Math.hypot(start.x + p.width / 2 - cx, start.y - p.ascent / 2 - cy);
      const d1 = Math.hypot(p.x + p.width / 2 - cx, p.y - p.ascent / 2 - cy);
      assert.ok(d0 >= d1 - 1, `${p.text} starts outside its final place`);
    }
  }
});

test('words: timed words used as is, untimed lines spread evenly', () => {
  assert.deepEqual(natLineWords(V4[1]).map((w) => w.start), [10.58, 10.77, 11.3]);
  const u = natLineWords({ id: 'u', text: 'a b c d', start: 0, end: 4 } as LyricLine);
  assert.deepEqual(u.map((w) => w.start), [0, 1, 2, 3]);
});

test('echo offsets in the measured ranges; flicker +-6 % at 100, none at 0', () => {
  for (let seed = 1; seed < 30; seed++) {
    const e = natEchoOffsets(seed);
    assert.ok(e.a.x > 0.2 && e.a.x < 0.27 && e.a.y > 0.48 && e.a.y < 0.59);
    assert.ok(e.b.x < -0.32 && e.b.x > -0.36 && e.b.y < -0.43 && e.b.y > -0.6);
  }
  for (let t = 0; t < 3; t += 0.03) {
    const f = natFlicker(t, 1, 100);
    assert.ok(f >= 0.94 - 1e-9 && f <= 1.06 + 1e-9);
    assert.equal(natFlicker(t, 1, 0), 1);
  }
});
