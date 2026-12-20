import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricProject } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { presetDefaults, switchProjectStyle } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
import { applyWordFinisher, lineEndWordText, typingWordText, wordFinisherSettings } from './wordFinisher';

const line = (id: string, words: Array<[string, number, number]>): LyricLine => ({
  id,
  text: words.map((w) => w[0]).join(' '),
  start: words[0][1],
  end: words[words.length - 1][2],
  words: words.map(([text, start, end]) => ({ text, start, end })),
});
const L = [line('a', [['you', 1, 1.2], ['are', 1.2, 1.4], ['perfect', 1.4, 2.2]]), line('b', [["can't", 3, 3.3], ['tell', 3.3, 3.6], ['nothing,', 3.6, 4.4]])];

test('finisher is off by default on every style and Reset keeps it off', () => {
  for (const p of ANIMATION_STYLES) {
    const d = presetDefaults(p.id);
    assert.equal(wordFinisherSettings(d).mode, 'none', p.id);
    assert.equal(applyWordFinisher(L, 1.5, d), L, `${p.id}: lyrics untouched`);
  }
});

test('typing: a word being sung shows its first letters plus the mark, then the full word', () => {
  const st = { finisher: { mode: 'typing' as const, symbol: '-' as const } };
  const at = (t: number) => applyWordFinisher(L, t, st)[0].words[2].text;
  assert.equal(at(1.39), 'perfect', 'not reached yet: untouched');
  assert.equal(at(1.4), 'p-');
  assert.match(at(1.6), /^per?f?-$/);
  assert.equal(at(2.0), 'perfect', 'done typing');
  assert.equal(applyWordFinisher(L, 1.6, st)[0].text.endsWith('-'), true, 'line text follows the words');
  // short words are never cut, other lines keep their identity
  assert.equal(applyWordFinisher(L, 1.05, st), L);
  assert.equal(applyWordFinisher(L, 1.6, st)[1], L[1]);
  // same frame state -> same array (renderer caches stay warm)
  assert.equal(applyWordFinisher(L, 1.6, st), applyWordFinisher(L, 1.6, st));
});

test('typing helper: monotonic, never shows the whole word with a mark, hyphen-safe', () => {
  let prev = 0;
  for (let t = 0; t < 1; t += 0.01) {
    const s = typingWordText('perfect', 0, 0.8, t, '~');
    if (s === null) break;
    assert.ok(s.endsWith('~') && !s.startsWith('perfect'));
    assert.ok(s.length >= prev);
    prev = s.length;
  }
  assert.equal(typingWordText('be-beez', 0, 1, 0.12, '-')?.endsWith('--'), false);
  assert.equal(typingWordText('the', 0, 1, 0.1, '-'), null);
});

test('end of line: mark after the last word (trailing comma replaced), static and cached', () => {
  const st = { finisher: { mode: 'line-end' as const, symbol: '~' as const } };
  const out = applyWordFinisher(L, 0, st);
  assert.equal(out[0].words[2].text, 'perfect~');
  assert.equal(out[1].words[2].text, 'nothing~');
  assert.equal(out[1].words[0].text, "can't");
  assert.equal(applyWordFinisher(L, 9, st), out);
  assert.equal(lineEndWordText('why?', '…'), 'why?…');
  const custom = applyWordFinisher(L, 0, { finisher: { mode: 'line-end', symbol: 'custom', custom: ' xoxo!' } });
  assert.equal(custom[0].words[2].text, 'perfect xox');
});

test('every style keeps its own finisher through a style switch and the cloud map stays <= 80 keys', () => {
  let p: LyricProject = { ...createDemoProject(), style: { ...presetDefaults('ilham-v1'), finisher: { mode: 'typing', symbol: '-' } }, styleSettings: {} };
  p = switchProjectStyle(p, 'riri-v1');
  assert.equal(wordFinisherSettings(p.style).mode, 'none');
  p = { ...p, style: { ...p.style, finisher: { mode: 'line-end', symbol: '~' } } };
  p = switchProjectStyle(p, 'ilham-v1');
  assert.equal(wordFinisherSettings(p.style).mode, 'typing');
  p = switchProjectStyle(p, 'riri-v1');
  assert.equal(wordFinisherSettings(p.style).symbol, '~');
  for (const s of ANIMATION_STYLES) {
    const proj: LyricProject = { ...createDemoProject(), style: { ...presetDefaults(s.id), finisher: { mode: 'typing', symbol: '-', custom: '' } }, styleSettings: {} };
    const cloud = sanitizeProjectForCloud(proj, 'u1') as unknown as { style: Record<string, unknown> };
    assert.ok(Object.keys(cloud.style).length <= 80, `${s.id}: ${Object.keys(cloud.style).length}`);
    assert.equal(typeof cloud.style.finisher, 'object', `${s.id} keeps its finisher in the cloud`);
  }
});
