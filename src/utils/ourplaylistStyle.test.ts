import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricProject } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { normalizeProjectStyles, presetDefaults, resetActiveStyle, switchProjectStyle } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
import {
  OURPLAYLIST_DEFAULTS,
  addClips,
  bgAt,
  bgCutTimes,
  blackFlashAlpha,
  buildBgSchedule,
  clipSequence,
  clipTargetSize,
  fadeAlpha,
  growFactors,
  lineWords,
  loopClipTime,
  moveClip,
  ourDisplayLines,
  ourGhostState,
  ourLineAt,
  ourTextState,
  ourUnit,
  ourplaylistSettings,
  popScale,
  removeClip,
  sanitizeClips,
  segmentIndexAt,
  type OurClip,
} from './ourplaylistStyle';

const mk = (id: string, words: Array<[string, number]>, end: number): LyricLine => {
  const ws = words.map(([text, start], i) => ({ text, start, end: words[i + 1]?.[1] ?? end }));
  return { id, text: ws.map((w) => w.text).join(' '), start: ws[0].start, end, words: ws };
};

// Reference timing (frames / 30 fps), first three lines of the reference clip.
const LINES: LyricLine[] = [
  mk('l1', [['let', 8 / 30], ['me', 15 / 30], ['show', 21 / 30], ['you', 26 / 30], ['how', 32 / 30], ['to', 37 / 30], ['move', 43 / 30]], 52 / 30),
  mk('l2', [['let', 52 / 30], ['me', 60 / 30], ['show', 63 / 30], ['you', 67 / 30], ['how', 72 / 30], ['to', 77 / 30]], 85 / 30),
  mk('l3', [['get', 85 / 30], ['that', 98 / 30], ['bag', 104 / 30]], 116 / 30),
];
const S = OURPLAYLIST_DEFAULTS;
const clips = (n: number): OurClip[] => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, kind: 'video' as const, name: `c${i}`, dur: 2 }));

test('preset: exact name, 16:9, Arial lower case white, blank watermark, settings nested in one field', () => {
  const preset = ANIMATION_STYLES.find((p) => p.id === 'ourplaylist-v1');
  assert.ok(preset);
  assert.equal(preset.label, 'ourplaylist v1');
  const d = presetDefaults('ourplaylist-v1');
  assert.equal(d.aspectRatio, '16:9');
  assert.equal(d.fontFamily, 'Arial');
  assert.equal(d.textCase, 'lower');
  assert.equal(d.watermarkText, '');
  assert.equal(d.blackFlashEnabled, false, 'the global strobe stays off; the style has its own black flash');
  assert.equal(typeof d.ourplaylist, 'object');
  const s = ourplaylistSettings(d);
  assert.equal(s.saturation, 0, 'black & white by default');
  assert.equal(s.reveal, 'type');
  assert.equal(s.glowOn, true);
  assert.equal(s.flashOn, true);
  assert.deepEqual(s.clips, []);
});

test('Firestore: the style map stays within 80 keys, with the nested ourplaylist field kept', () => {
  const keys = Object.keys(presetDefaults('ourplaylist-v1')).length + 1;
  assert.ok(keys <= 80, `${keys} style fields`);
  let p: LyricProject = { ...createDemoProject(), style: presetDefaults('kinetic-flip'), styleSettings: {} };
  p = switchProjectStyle(p, 'ourplaylist-v1');
  p = { ...p, style: { ...p.style, ourplaylist: { ...ourplaylistSettings(p.style), clips: clips(3), saturation: 40 } } };
  const cloud = sanitizeProjectForCloud(p, 'u1') as unknown as { style: Record<string, unknown> };
  assert.ok(Object.keys(cloud.style).length <= 80);
  assert.equal((cloud.style.ourplaylist as { saturation: number }).saturation, 40);
});

test('each style keeps its own settings; Reset this style only resets ourplaylist v1', () => {
  let p: LyricProject = { ...createDemoProject(), aspectRatio: '4:3', style: presetDefaults('ilham-v1'), styleSettings: {} };
  p = { ...p, style: { ...p.style, watermarkText: '@ilham' } };
  p = switchProjectStyle(p, 'ourplaylist-v1');
  assert.equal(p.aspectRatio, '16:9');
  assert.equal(p.style.watermarkText, '', 'watermark blank by default, not inherited');
  p = { ...p, style: { ...p.style, ourplaylist: { ...ourplaylistSettings(p.style), glowRadius: 40 } } };
  p = switchProjectStyle(p, 'ilham-v1');
  assert.equal(p.style.watermarkText, '@ilham');
  p = switchProjectStyle(p, 'ourplaylist-v1');
  assert.equal(ourplaylistSettings(p.style).glowRadius, 40, 'kept across switches');
  const n = normalizeProjectStyles(JSON.parse(JSON.stringify(p)));
  assert.equal(ourplaylistSettings(n.style).glowRadius, 40, 'kept through a reload');
  p = resetActiveStyle(p);
  assert.equal(ourplaylistSettings(p.style).glowRadius, S.glowRadius);
  assert.equal(p.styleSettings?.['ilham-v1']?.watermarkText, '@ilham', 'other style untouched');
});

test('presetDefaults returns independent copies (clip lists never shared)', () => {
  const a = presetDefaults('ourplaylist-v1');
  a.ourplaylist = { ...a.ourplaylist, clips: clips(1) };
  const b = presetDefaults('ourplaylist-v1');
  assert.deepEqual(ourplaylistSettings(b).clips, []);
});

test('settings are clamped and validated', () => {
  const s = ourplaylistSettings({
    ourplaylist: { saturation: 999, glowRadius: -3, switchMode: 'nope' as never, textColor: 'red', clips: [{ id: 'a', kind: 'video', name: 'x', dur: 3 }, { id: 'a' } as never, null as never], cutPoints: [3, 1, 1, -2, Number.NaN] },
  });
  assert.equal(s.saturation, 100);
  assert.equal(s.glowRadius, 0);
  assert.equal(s.switchMode, 'line');
  assert.equal(s.textColor, '#FFFFFF');
  assert.equal(s.clips.length, 1, 'duplicates and junk dropped');
  assert.deepEqual(s.cutPoints, [1, 3]);
});

test('word type reveal: flash for 2 frames, then one more word per word start, grown on the last word', () => {
  const t = (f: number) => f / 30 + 0.001;
  assert.equal(ourTextState(LINES, 0.1, S).phase, 'none', 'nothing before the first line');
  const f8 = ourTextState(LINES, t(8), S);
  assert.equal(f8.phase, 'flash');
  assert.equal(f8.plain, true, 'first line: plain white big word');
  assert.equal(ourTextState(LINES, t(9), S).phase, 'flash');
  const f10 = ourTextState(LINES, t(10), S);
  assert.equal(f10.phase, 'text');
  assert.equal(f10.visible, 1);
  assert.equal(ourTextState(LINES, t(15), S).visible, 2);
  assert.equal(ourTextState(LINES, t(42), S).visible, 6);
  assert.equal(ourTextState(LINES, t(42), S).grown, false);
  const f43 = ourTextState(LINES, t(43), S);
  assert.equal(f43.visible, 7);
  assert.equal(f43.grown, true, 'line grows on its last word');
  const f52 = ourTextState(LINES, t(52), S);
  assert.equal(f52.phase, 'flash');
  assert.equal(f52.lineIndex, 1);
  assert.equal(f52.plain, false, 'later lines: white wash + dark word');
  assert.equal(ourTextState(LINES, t(52), { ...S, flashOn: false }).phase, 'text');
  assert.equal(ourTextState(LINES, t(43), { ...S, lastWordGrow: 0 }).grown, false);
});

test('ghost frame: the previous layout shows for ghostMs after each change, never otherwise', () => {
  const g = ourGhostState(LINES, 15 / 30 + 0.005, S, 0.033);
  assert.ok(g);
  assert.equal(g.prev.visible, 1);
  assert.equal(ourGhostState(LINES, 15 / 30 + 0.05, S, 0.033), null);
  const afterFlash = ourGhostState(LINES, 10 / 30 + 0.003, S, 0.033);
  assert.ok(afterFlash);
  assert.equal(afterFlash.prev.phase, 'flash', 'first small frame dissolves from the big word');
  assert.equal(ourGhostState(LINES, 15 / 30 + 0.005, S, 0), null, 'off at 0 ms');
});

test('line on screen: holds to the next line, fades out in a pause, the last line stays for the end fade', () => {
  assert.equal(ourLineAt(LINES, 1.0), 0);
  assert.equal(ourLineAt(LINES, 52 / 30 + 0.001), 1);
  const last = LINES[2];
  assert.equal(ourLineAt(LINES, last.end + 5), 2, 'last line stays up');
  assert.equal(ourTextState(LINES, last.end + 5, S).alpha, 1);
  const gap = [LINES[0], { ...LINES[2], start: 6, end: 7, words: LINES[2].words.map((w, i) => ({ ...w, start: 6 + i * 0.2, end: 6 + i * 0.2 + 0.2 })) }];
  const e0 = LINES[0].end;
  assert.equal(ourLineAt(gap, e0 + 0.1), 0);
  assert.equal(ourLineAt(gap, e0 + 1), -1, 'gone during a pause');
  const st = ourTextState(gap, e0 + 0.3 + 0.1, S);
  assert.ok(st.alpha > 0 && st.alpha < 1, 'fading');
});

test('pop: starts bigger, settles to 1 with ease-out', () => {
  assert.equal(popScale(0, 10, 100), 1.1);
  assert.ok(popScale(0.05, 10, 100) < 1.02 && popScale(0.05, 10, 100) > 1);
  assert.equal(popScale(0.2, 10, 100), 1);
  assert.equal(popScale(0, 0, 100), 1);
  assert.equal(fadeAlpha(0), 0);
  assert.equal(fadeAlpha(1), 1);
});

test('grow factors match the measured reference (1.37x tall, ~1.045x wide)', () => {
  const g = growFactors(37);
  assert.ok(Math.abs(g.y - 1.37) < 1e-9);
  assert.ok(Math.abs(g.x - 1.045) < 0.002);
  assert.deepEqual(growFactors(0), { x: 1, y: 1 });
  assert.equal(ourUnit(1280, 720), 720);
  assert.equal(ourUnit(720, 1280), 405);
});

test('black flash: dips before each line after the first, end fade only when asked', () => {
  const on = { ...S, blackWhere: 'both' as const };
  assert.equal(blackFlashAlpha(LINES, 52 / 30 - 0.02, on, { endFade: true, durationSec: 5 }), 0.9);
  assert.equal(blackFlashAlpha(LINES, 8 / 30 - 0.02, on, { endFade: true, durationSec: 5 }), 0, 'not before the first line');
  assert.equal(blackFlashAlpha(LINES, 1.0, on, { endFade: true, durationSec: 5 }), 0);
  const end = LINES[2].end + 0.3 + 0.55 + 0.01;
  assert.equal(blackFlashAlpha(LINES, end, on, { endFade: true, durationSec: 5 }), 1);
  assert.equal(blackFlashAlpha(LINES, end, on, { endFade: false, durationSec: 5 }), 0, 'paused preview never sits on black');
  assert.equal(blackFlashAlpha(LINES, 52 / 30 - 0.02, { ...on, blackWhere: 'end' }, { endFade: true, durationSec: 5 }), 0);
  assert.equal(blackFlashAlpha(LINES, 52 / 30 - 0.02, { ...on, blackOn: false }, { endFade: true, durationSec: 5 }), 0);
});

test('background cuts: every line (first line keeps the opening clip), every N lines, interval, beat, manual', () => {
  assert.deepEqual(bgCutTimes(LINES, { ...S, switchMode: 'line' }, 10), [52 / 30, 85 / 30]);
  assert.deepEqual(bgCutTimes(LINES, { ...S, switchMode: 'lines', switchEvery: 2 }, 10), [85 / 30]);
  assert.deepEqual(bgCutTimes(LINES, { ...S, switchMode: 'interval', switchInterval: 2.5 }, 10), [2.5, 5, 7.5]);
  assert.deepEqual(bgCutTimes(LINES, { ...S, switchMode: 'beat', switchBpm: 120, switchBeats: 4 }, 7), [2, 4, 6]);
  assert.deepEqual(bgCutTimes(LINES, { ...S, switchMode: 'beat', switchBpm: 0, switchBeats: 2 }, 3, 60), [2], 'falls back to the song BPM');
  assert.deepEqual(bgCutTimes(LINES, { ...S, switchMode: 'manual', cutPoints: [1, 4] }, 3), [1]);
});

test('clip order: in order cycles, shuffle never repeats back to back and uses every clip', () => {
  assert.deepEqual(clipSequence(3, 7, 'order'), [0, 1, 2, 0, 1, 2, 0]);
  const sh = clipSequence(4, 40, 'shuffle');
  for (let i = 1; i < sh.length; i++) assert.notEqual(sh[i], sh[i - 1]);
  assert.deepEqual([...new Set(sh.slice(0, 4))].sort(), [0, 1, 2, 3]);
  assert.deepEqual(clipSequence(4, 40, 'shuffle'), sh, 'deterministic (preview = export)');
  assert.deepEqual(clipSequence(0, 5, 'order'), []);
});

test('schedule: each clip carries on where it left off; lookup by time', () => {
  const segs = buildBgSchedule(LINES, { ...S, clips: clips(2) }, 10);
  assert.equal(segs.length, 3);
  assert.deepEqual(segs.map((x) => x.clip), [0, 1, 0]);
  assert.equal(segs[2].clipStart, 52 / 30, 'clip 0 resumes after its first stretch');
  assert.equal(segmentIndexAt(segs, 0), 0);
  assert.equal(segmentIndexAt(segs, 2.0), 1);
  const at = bgAt(segs, clips(2), 3.5);
  assert.ok(at);
  assert.equal(at.clip, 0);
  assert.ok(Math.abs(at.clipTime - loopClipTime(52 / 30 + (3.5 - 85 / 30), 2)) < 1e-9, 'loops by the clip duration');
  assert.deepEqual(buildBgSchedule(LINES, { ...S, clips: [] }, 10), []);
  assert.equal(bgAt([], [], 1), null);
});

test('clip list editing: add (max 16, no duplicates), move, remove', () => {
  let list = addClips([], clips(3));
  list = moveClip(list, 'c2', -1);
  assert.deepEqual(list.map((c) => c.id), ['c0', 'c2', 'c1']);
  assert.equal(moveClip(list, 'c0', -1), list, 'no move past the start');
  list = removeClip(list, 'c2');
  assert.deepEqual(list.map((c) => c.id), ['c0', 'c1']);
  assert.equal(addClips(list, clips(30)).length, 16);
  assert.equal(sanitizeClips('x').length, 0);
});

test('uploads are downscaled to a phone-friendly 1280 px long edge, never upscaled', () => {
  assert.deepEqual(clipTargetSize(3840, 2160), { w: 1280, h: 720, scaled: true });
  assert.deepEqual(clipTargetSize(1080, 1920), { w: 720, h: 1280, scaled: true });
  assert.deepEqual(clipTargetSize(640, 360), { w: 640, h: 360, scaled: false });
});

test('words: timed words used as is, untimed lines spread evenly; 7-word reference lines are not split', () => {
  const w = lineWords(LINES[0]);
  assert.equal(w.length, 7);
  const untimed: LyricLine = { id: 'u', text: 'a b c d', start: 1, end: 3, words: [] };
  assert.deepEqual(lineWords(untimed).map((x) => x.start), [1, 1.5, 2, 2.5]);
  assert.equal(ourDisplayLines(LINES, S).length, 3, 'reference lines (7 words) stay whole');
  assert.equal(ourDisplayLines(LINES, { maxWords: 4 }).length, 5, 'the user can cut shorter');
});
