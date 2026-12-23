import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricProject } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { normalizeProjectStyles, presetDefaults, resetActiveStyle, switchProjectStyle } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
import {
  OURPLAYLIST_DEFAULTS,
  OURPLAYLIST_VERSION,
  addClips,
  bgAt,
  bgCutTimes,
  blackFlashAlpha,
  buildBgSchedule,
  clipSequence,
  clipTargetSize,
  fadeAlpha,
  flashCatchUp,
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

test('preset: exact name, 16:9, Arial Narrow (Font picker) upper case white, blank watermark, settings nested in one field', () => {
  const preset = ANIMATION_STYLES.find((p) => p.id === 'ourplaylist-v1');
  assert.ok(preset);
  assert.equal(preset.label, 'ourplaylist v1');
  const d = presetDefaults('ourplaylist-v1');
  assert.equal(d.aspectRatio, '16:9');
  assert.equal(d.fontFamily, 'Arial Narrow', 'reference font is Arial Narrow (Liberation Sans Narrow fallback)');
  assert.equal(d.textCase, 'upper');
  assert.equal(d.watermarkText, '');
  assert.equal(d.blackFlashEnabled, false, 'the global strobe stays off; the style has its own black flash');
  assert.equal(typeof d.ourplaylist, 'object');
  const s = ourplaylistSettings(d);
  assert.equal(s.saturation, 0, 'black & white by default');
  assert.equal(s.reveal, 'type');
  assert.equal(s.glowOn, false, 'reference has no glow');
  assert.equal(s.flashOn, true);
  assert.equal(s.popAmount, 0, 'no bounce');
  assert.equal(s.ghostMs, 0, 'no overlap jiggle');
  assert.equal(s.invert, 0, 'fully white text, no difference blend');
  assert.equal(s.letterWidth, 100, 'the font at its own width, as the watermark draws it');
  assert.equal(s.textColor, '#FFFFFF');
  assert.equal(s.restOpacity, 100, 'never dimmed');
  assert.equal(s.lineLayout, 'recentre', 'reference re-centres per word');
  assert.equal(s.blackOn, false, 'reference: no black flash between lines');
  assert.equal(s.blackWhen, 'lines');
  assert.equal(s.endFadeSec, 0.52, 'reference has only the end fade');
  assert.equal(s.textShadow.preset, 'none', 'no text shadow by default');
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
  assert.equal(f52.plain, false, 'later lines: grey wash + inverted word');
  assert.equal(ourTextState(LINES, t(52), { ...S, flashOn: false }).phase, 'text');
  assert.equal(ourTextState(LINES, t(43), { ...S, lastWordGrow: 0 }).grown, false);
});

test('overlap frame (optional): the previous layout shows for ghostMs after each change, never otherwise', () => {
  const g = ourGhostState(LINES, 15 / 30 + 0.005, S, 0.033);
  assert.ok(g);
  assert.equal(g.prev.visible, 1);
  assert.equal(ourGhostState(LINES, 15 / 30 + 0.05, S, 0.033), null);
  const afterFlash = ourGhostState(LINES, 10 / 30 + 0.003, S, 0.033);
  assert.ok(afterFlash);
  assert.equal(afterFlash.prev.phase, 'flash');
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
  const on = { ...S, blackOn: true, blackWhen: 'lines' as const, blackMs: 40 };
  assert.equal(blackFlashAlpha(LINES, 52 / 30 - 0.02, on, { endFade: true, durationSec: 5 }), 0.9);
  assert.equal(blackFlashAlpha(LINES, 8 / 30 - 0.02, on, { endFade: true, durationSec: 5 }), 0, 'not before the first line');
  assert.equal(blackFlashAlpha(LINES, 1.0, on, { endFade: true, durationSec: 5 }), 0);
  const end = LINES[2].end + 0.3 + 0.55 + 0.01;
  assert.equal(blackFlashAlpha(LINES, end, on, { endFade: true, durationSec: 5 }), 1);
  assert.equal(blackFlashAlpha(LINES, end, on, { endFade: false, durationSec: 5 }), 0, 'paused preview never sits on black');
  assert.equal(blackFlashAlpha(LINES, end, { ...on, blackOn: false }, { endFade: true, durationSec: 5 }), 1, 'end fade is its own setting');
  assert.equal(blackFlashAlpha(LINES, end, { ...on, endFadeSec: 0 }, { endFade: true, durationSec: 5 }), 0, 'end fade 0 = off');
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

// ---- v2 (2026-12-20): no bounce, exact flash, inverted text, Arial Narrow ----------------------------

test('steady size: every word of a line has the same state except the instant last-word grow', () => {
  const t = (f: number) => f / 30 + 0.001;
  // pop is off by default: the newest word is never scaled
  for (const f of [15, 21, 26, 32, 37]) {
    const st = ourTextState(LINES, t(f), S);
    assert.equal(popScale(t(f) - st.since, S.popAmount, S.popMs), 1, `frame ${f}: no pop`);
    assert.equal(st.grown, false, `frame ${f}: not grown before the last word`);
  }
  // the grow is a hard switch: one frame before = not grown, the frame of the last word = grown, and it stays
  assert.equal(ourTextState(LINES, 43 / 30 - 0.001, S).grown, false);
  for (const f of [43, 44, 47, 51]) assert.equal(ourTextState(LINES, t(f), S).grown, true);
  // no overlap/dissolve frames by default
  for (let f = 10; f < 52; f++) assert.equal(ourGhostState(LINES, t(f), S, S.ghostMs / 1000), null);
});

test('flash: exactly 2 wash frames at 30 fps whatever the sub-frame start; the 3rd (tail) frame only when the word starts in the first half of a frame', () => {
  for (const phase of [0, 0.1, 0.25, 0.49, 0.5, 0.51, 0.75, 0.9, 0.99]) {
    const f0 = 52;
    const start = (f0 - phase) / 30;
    const L2: LyricLine[] = [LINES[0], mk('l2', [['let', start], ['me', 60 / 30]], 85 / 30)];
    const at = (k: number) => ourTextState(L2, (f0 + k) / 30, S);
    assert.equal(at(0).phase, 'flash', `phase ${phase}`);
    assert.equal(at(1).phase, 'flash', `phase ${phase}`);
    assert.equal(at(2).phase, 'text', `phase ${phase}: never a third wash frame`);
    assert.equal(at(2).tail, phase < 0.5, `phase ${phase}: tail only when the word starts < half a frame before the tick`);
    assert.equal(at(3).tail, false);
  }
});

test('flash on frame-exact word times: 2 wash frames, then 1 tail frame (not on the first line)', () => {
  for (const [li, f0] of [[1, 52], [2, 85]] as const) {
    const at = (k: number) => ourTextState(LINES, (f0 + k) / 30, S);
    assert.equal(at(0).phase, 'flash');
    assert.equal(at(1).phase, 'flash');
    assert.equal(at(2).phase, 'text', `line ${li}: third frame is the small line`);
    assert.equal(at(2).tail, true, 'with the huge word still drawn');
    assert.equal(at(3).tail, false);
    assert.equal(at(0).lineIndex, li);
  }
  const first = (k: number) => ourTextState(LINES, (8 + k) / 30, S);
  assert.equal(first(0).plain, true);
  assert.equal(first(1).phase, 'flash');
  assert.equal(first(2).phase, 'text');
  assert.equal(first(2).tail, false, 'first line: no tail');
  assert.equal(ourTextState(LINES, 54 / 30, { ...S, flashTailMs: 0 }).tail, false);
});

test('v1 saves migrate: untouched old defaults move to the current look, user changes are kept', () => {
  const old = { v: 1, popAmount: 8, ghostMs: 33, restOpacity: 82, letterWidth: 59, flashColor: '#ffffff', flashOpacity: 62, flashWordColor: '#000000', flashWordOpacity: 44, flashMs: 60, blackWhere: 'both', glowOn: true, glowRadius: 25, textSize: 120 };
  const s = ourplaylistSettings({ ourplaylist: old as never });
  assert.equal(s.popAmount, 0);
  assert.equal(s.ghostMs, 0);
  assert.equal(s.restOpacity, 100);
  assert.equal(s.letterWidth, 100);
  assert.equal(s.invert, 0);
  assert.equal(s.flashColor, '#F3F3F3');
  assert.equal(s.flashWordColor, '#FFFFFF');
  assert.equal(s.flashWordOpacity, 100);
  assert.equal(s.flashMs, 66.6);
  assert.equal(s.blackOn, false, 'untouched v1 dips -> the reference: end fade only');
  assert.equal(s.endFadeSec, 0.52);
  assert.equal(s.glowOn, false);
  assert.equal(s.glowRadius, 25, 'user value kept');
  assert.equal(s.textSize, 120, 'user value kept');
  const custom = ourplaylistSettings({ ourplaylist: { v: 1, popAmount: 20, blackWhere: 'lines' } as never });
  assert.equal(custom.popAmount, 20, 'a pop the user chose is kept');
  assert.equal(custom.blackOn, true, 'dips between lines the user chose are kept');
  assert.equal(custom.blackWhen, 'lines');
  assert.equal(custom.endFadeSec, 0, 'Where = Line changes had no end fade');
  const v2 = ourplaylistSettings({ ourplaylist: { v: 2, popAmount: 8, glowOn: true } as never });
  assert.equal(v2.popAmount, 8, 'v1-only migrations never touch v2 values');
  assert.equal(v2.glowOn, true);
});

test('v2 saves migrate: untouched invert 100 / letter width 71 / wash / flash timing move to v3, user changes are kept', () => {
  const full = { ...OURPLAYLIST_DEFAULTS, blackOn: true, blackWhere: 'end', v: 2, invert: 100, letterWidth: 71, flashColor: '#D7D7D7', flashOpacity: 72, flashMs: 65, flashTailMs: 33, endFadeSec: 0.55, textSize: 130 };
  const s = ourplaylistSettings({ ourplaylist: full as never });
  assert.equal(s.invert, 0);
  assert.equal(s.letterWidth, 100);
  assert.equal(s.flashColor, '#F3F3F3');
  assert.equal(s.flashOpacity, 63);
  assert.equal(s.flashMs, 66.6);
  assert.equal(s.flashTailMs, 16.7);
  assert.equal(s.endFadeSec, 0.52);
  assert.equal(s.textSize, 130, 'user value kept');
  const chosen = ourplaylistSettings({ ourplaylist: { v: 2, invert: 40, letterWidth: 80 } as never });
  assert.equal(chosen.invert, 40, 'an invert the user picked stays');
  assert.equal(chosen.letterWidth, 80);
  const v3 = ourplaylistSettings({ ourplaylist: { v: 3, invert: 100, letterWidth: 71 } as never });
  assert.equal(v3.invert, 100, 'v3 values are never touched');
  assert.equal(v3.letterWidth, 71);
  assert.equal(ourplaylistSettings({ ourplaylist: { v: 3, lineLayout: 'bogus' } as never }).lineLayout, 'recentre');
  assert.equal(ourplaylistSettings({ ourplaylist: { v: 3, lineLayout: 'fixed' } as never }).lineLayout, 'fixed');
});

test('v1 saves migrate the old default font Arial -> Arial Narrow on load; a picked font stays', () => {
  const mkP = (style: Record<string, unknown>) => ({ ...createDemoProject(), style: { ...presetDefaults('ourplaylist-v1'), ...style }, styleSettings: {} });
  const n = normalizeProjectStyles(JSON.parse(JSON.stringify(mkP({ fontFamily: 'Arial', ourplaylist: { v: 1, popAmount: 8 } }))));
  assert.equal(n.style.fontFamily, 'Arial Narrow');
  assert.equal((n.style.ourplaylist as { v: number }).v, OURPLAYLIST_VERSION);
  assert.equal(ourplaylistSettings(n.style).popAmount, 0);
  const picked = normalizeProjectStyles(JSON.parse(JSON.stringify(mkP({ fontFamily: 'Arial', ourplaylist: { v: 2 } }))));
  assert.equal(picked.style.fontFamily, 'Arial', 'Arial chosen after v2 is kept');
  const other = normalizeProjectStyles(JSON.parse(JSON.stringify(mkP({ fontFamily: 'Coolvetica', ourplaylist: { v: 1 } }))));
  assert.equal(other.style.fontFamily, 'Coolvetica');
  // saved in the other-styles map too
  const bg = normalizeProjectStyles(JSON.parse(JSON.stringify({ ...createDemoProject(), style: presetDefaults('kinetic-flip'), styleSettings: { 'ourplaylist-v1': { ...presetDefaults('ourplaylist-v1'), fontFamily: 'Arial', ourplaylist: { v: 1 } } } })));
  assert.equal(bg.styleSettings['ourplaylist-v1']?.fontFamily, 'Arial Narrow');
});

test('invert setting is clamped 0-100, default 0 (fully white)', () => {
  assert.equal(ourplaylistSettings({ ourplaylist: { v: 3, invert: 250 } as never }).invert, 100);
  assert.equal(ourplaylistSettings({ ourplaylist: { v: 3, invert: -5 } as never }).invert, 0);
  assert.equal(ourplaylistSettings({ ourplaylist: { v: 3, invert: 35 } as never }).invert, 35);
  assert.equal(ourplaylistSettings({ ourplaylist: { v: 3 } as never }).invert, 0);
  assert.equal(ourplaylistSettings({ ourplaylist: { v: 3, invert: 100 } as never }).invert, 100);
});

test('preview at a low frame rate never skips a flash (each line flashes once); scrubbing does not', () => {
  // 12 fps phone preview: frames 83 ms apart can jump over the 65 ms flash window
  const memo = { lastT: Number.NEGATIVE_INFINITY, shownStart: Number.NaN };
  const seen = new Set<number>();
  for (let t = 0; t < 4; t += 1 / 12) {
    const st = flashCatchUp(LINES, ourTextState(LINES, t, S), t, S, true, memo);
    if (st.phase === 'flash') seen.add(st.lineIndex);
  }
  assert.deepEqual([...seen].sort(), [0, 1, 2], 'every line flashed');
  // a line jumped to by seeking (previous frame far away) does not flash late
  const m2 = { lastT: 0.2, shownStart: Number.NaN };
  assert.equal(flashCatchUp(LINES, ourTextState(LINES, 2.9, S), 2.9, S, true, m2).phase, 'text');
  // paused: never forced
  const m3 = { lastT: 52 / 30 - 0.01, shownStart: Number.NaN };
  assert.equal(flashCatchUp(LINES, ourTextState(LINES, 52 / 30 + 0.08, S), 52 / 30 + 0.08, S, false, m3).phase, 'text');
});
