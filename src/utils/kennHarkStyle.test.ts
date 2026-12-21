import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricProject } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { normalizeProjectStyles, presetDefaults, resetActiveStyle, switchProjectStyle } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
import {
  KENN_DEFAULTS as D,
  KENN_FRAME,
  KENN_SPLIT_HALF,
  KENN_WIPE_R0,
  bigChunks,
  chunkText,
  echoState,
  exitSmear,
  isBigLine,
  karaokeActive,
  kennDust,
  kennHarkSettings,
  kennLineWords,
  planKenn,
  shotAt,
  smallKind,
  splitState,
  stretchScale,
  wipeRadius,
  wrapRows,
} from './kennHarkStyle';

const mk = (id: string, text: string, starts: number[], end: number): LyricLine => {
  const ws = text.split(' ');
  return { id, text, start: starts[0], end, words: ws.map((t, i) => ({ text: t, start: starts[i], end: starts[i + 1] ?? end })) } as LyricLine;
};
// reference clip 2 (1000032781), word onsets read off the frames
const B = [
  mk('b1', "i'm no good with without you no", [0.23, 0.6, 1.13, 1.63, 2.1, 2.5, 3.37], 4.2),
  mk('b2', 'scared of my own image', [5.94, 6.27, 6.47, 6.61, 6.74], 7.6),
  mk('b3', 'of my own', [8.11, 8.44, 8.71], 8.85),
  mk('b4', 'immaturity', [8.88], 9.6),
  mk('b5', 'scared my own ceiling', [9.68, 9.98, 10.28, 10.51], 11.6),
  mk('b10', 'dont forget', [19.62, 20.1], 22.0),
];

test('preset: kenn v1 (draft) beside kenn v1, 16:9, blank watermark, settings nested in one field', () => {
  const p = ANIMATION_STYLES.find((x) => x.id === 'kenn-v1-hark');
  assert.ok(p);
  assert.equal(p.label, 'kenn v1 (draft)');
  assert.ok(ANIMATION_STYLES.find((x) => x.id === 'kenn-v1'), "main's kenn v1 is still there");
  const d = presetDefaults('kenn-v1-hark');
  assert.equal(d.aspectRatio, '16:9');
  assert.equal(d.watermarkText, '');
  assert.deepEqual(kennHarkSettings(d), D);
  assert.equal(D.lightColor, '#D3DDF2');
  assert.equal(D.darkColor, '#000127');
  assert.equal(D.bigWidth, 49.5);
});

test('Firestore: within 80 keys, kennHark kept; each style keeps its settings; Reset only this style', () => {
  assert.ok(Object.keys(presetDefaults('kenn-v1-hark')).length + 1 <= 80);
  let p: LyricProject = { ...createDemoProject(), style: presetDefaults('kenn-v1'), styleSettings: {} };
  p = switchProjectStyle(p, 'kenn-v1-hark');
  p = { ...p, style: { ...p.style, kennHark: { ...kennHarkSettings(p.style), grunge: 40 } } };
  const cloud = sanitizeProjectForCloud(p, 'u1') as unknown as { style: Record<string, unknown> };
  assert.ok(Object.keys(cloud.style).length <= 80);
  assert.equal((cloud.style.kennHark as { grunge: number }).grunge, 40);
  p = switchProjectStyle(p, 'kenn-v1');
  p = switchProjectStyle(p, 'kenn-v1-hark');
  assert.equal(kennHarkSettings(p.style).grunge, 40, 'kept across switches');
  assert.equal(kennHarkSettings(normalizeProjectStyles(JSON.parse(JSON.stringify(p))).style).grunge, 40, 'kept through a reload');
  p = resetActiveStyle(p);
  assert.equal(kennHarkSettings(p.style).grunge, 100);
});

test('settings are clamped and validated', () => {
  const s = kennHarkSettings({ kennHark: { bigWidth: 5, lightColor: 'blue', mix: 'zz' as never, bigMaxWords: 9 } });
  assert.equal(s.bigWidth, 30);
  assert.equal(s.lightColor, D.lightColor);
  assert.equal(s.mix, 'auto');
  assert.equal(s.bigMaxWords, 3);
});

test('big lines: short lines (<= 2 words, <= 14 letters) are giant; fast 3-5 word lines go one giant word at a time', () => {
  assert.equal(isBigLine(kennLineWords(B[3]), D), true);
  assert.equal(isBigLine(kennLineWords(B[5]), D), true);
  assert.equal(isBigLine(kennLineWords(B[0]), D), false);
  assert.equal(smallKind(kennLineWords(B[1]), D, 0), 'bigwords', '"scared of my own image" (0.2 s apart)');
  assert.notEqual(smallKind(kennLineWords(B[2]), D, 0), 'bigwords', '"of my own" (0.3 s apart) stays small');
  assert.equal(smallKind(kennLineWords(B[1]), { ...D, bigMode: 'off' }, 0) === 'bigwords', false);
});

test('plan: shots never overlap, colours flip every word, a giant word line carries one shot per word', () => {
  const shots = planKenn(B, D);
  for (let i = 1; i < shots.length; i++) assert.ok(shots[i].t0 >= shots[i - 1].t1 - 1e-9, `shot ${i} starts after the previous ends`);
  const scared = shots.filter((s) => s.lineIndex === 1 && s.kind !== 'blank');
  assert.deepEqual(scared.map((s) => s.bigText), ['SCARED', 'OF', 'MY', 'OWN', 'IMAGE']);
  assert.equal(scared[0].script, true, 'red script on the first giant word');
  const firstLine = shots.filter((s) => s.lineIndex === 0 && s.kind !== 'blank');
  for (let i = 1; i < firstLine.length; i++) assert.notEqual(firstLine[i].dark, firstLine[i - 1].dark, 'flip on every word');
  assert.equal(shotAt(shots, 0.4), 0);
  assert.equal(shots[shotAt(shots, 6.3)].bigText, 'OF');
});

test('giant word reveal: SENSITIVE builds SENSI -> SENSITIVE; short words do not', () => {
  const ch = bigChunks({ text: 'sensitive', start: 8.24, end: 10 })!;
  assert.ok(ch);
  assert.equal(ch[1].text, 'SENSITIVE');
  assert.ok(ch[0].text.length >= 3 && ch[0].text.length < 9);
  assert.equal(bigChunks({ text: 'gold', start: 0, end: 1 }), null);
  const shot = planKenn([mk('s', 'sensitive', [8.24], 10)], D)[0];
  assert.equal(chunkText(shot, 8.3), ch[0].text);
  assert.equal(chunkText(shot, 9.9), 'SENSITIVE');
});

test('zoom echo: lands from 1.9x in 3 frames, ghost fades out within ~1.1 s', () => {
  const shot = { ...planKenn([mk('g', 'gold', [6.67], 8)], { ...D, echo: 'all' })[0] };
  assert.equal(shot.echo, true);
  assert.ok(Math.abs(echoState(shot, 6.67).main - 1.9) < 1e-9);
  assert.equal(echoState(shot, 6.67 + 3 * KENN_FRAME + 1e-6).main, 1);
  const a1 = echoState(shot, 6.9).ghostAlpha;
  const a2 = echoState(shot, 7.5).ghostAlpha;
  assert.ok(a1 > a2 && a2 > 0);
  assert.equal(echoState(shot, 8).ghostAlpha, 0);
});

test('split band opens over 8 frames to 12.2 % of the height; the next line shows in it', () => {
  const lines = [mk('s', 'sensitive', [8.24], 10), mk('t', 'And Delicate Kinda Like a Tuberose', [10.18, 10.4, 10.6, 10.8, 11, 11.2], 14)];
  const shot = planKenn(lines, { ...D, split: 'all' })[0];
  assert.ok(shot.split);
  assert.equal(splitState(shot, 9).half, 0);
  assert.ok(Math.abs(splitState(shot, 10.2).half - KENN_SPLIT_HALF) < 1e-9);
  assert.equal(splitState(shot, 10.2).sub, true);
});

test('transitions: stretch-in 2 frames, smear before a change, circle wipe radius grows per frame', () => {
  const shots = planKenn(B, D);
  const st = shots.find((s) => s.stretchIn);
  if (st) {
    assert.ok(stretchScale(st, st.t0 + 0.001).sy > 1);
    assert.deepEqual(stretchScale(st, st.t0 + 3 * KENN_FRAME), { sy: 1, sx: 1 });
  }
  const s0 = shots[0];
  assert.equal(exitSmear(s0, s0.t0).dir, null);
  assert.ok(exitSmear(s0, s0.t1 - 0.001).k > 0);
  const wiped = planKenn([mk('a', 'one two', [1, 1.5], 2), mk('k', 'you know you are my treasure chest', [5, 5.3, 5.6, 5.9, 6.2, 6.5, 6.8], 8)], { ...D, mix: 'karaoke' }).find((s) => s.wipe)!;
  assert.ok(wiped);
  const start = wiped.t0 - 0.2 - 5 * KENN_FRAME;
  assert.ok(Math.abs((wipeRadius(wiped, start + 0.001) as number) - KENN_WIPE_R0) < 1e-9);
  assert.equal(wipeRadius(wiped, wiped.t0 - 0.1), Infinity);
  assert.equal(wipeRadius(wiped, start - 0.1), null);
});

test('karaoke: the sung word is the active one; rows wrap evenly', () => {
  const w = kennLineWords(B[0]);
  assert.equal(karaokeActive(w, 0.1), -1);
  assert.equal(karaokeActive(w, 1.2), 2);
  assert.deepEqual(wrapRows([100, 100, 100, 100], 10, 250), [[0, 1], [2, 3]]);
});

test('dust: deterministic per frame, scales with the amount, none at 0', () => {
  const b = { x: 100, y: 100, w: 400, h: 200 };
  assert.deepEqual(kennDust(b, 720, 5, 100), kennDust(b, 720, 5, 100));
  assert.notDeepEqual(kennDust(b, 720, 5, 100), kennDust(b, 720, 6, 100));
  assert.equal(kennDust(b, 720, 5, 0).specks.length, 0);
  assert.ok(kennDust(b, 720, 5, 200).specks.length > kennDust(b, 720, 5, 100).specks.length);
});
