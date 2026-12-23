import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricProject } from '../types/studio';
import { ANIMATION_STYLES, createDemoProject } from '../data/presets';
import { presetDefaults, switchProjectStyle } from './styleSettings';
import { sanitizeProjectForCloud } from './lyrics';
import { applyWordFinisher, finisherText, lineEndWordText, typingSchedule, typingWordText, wordFinisherSettings } from './wordFinisher';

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
    assert.equal(wordFinisherSettings(d).keepMark, false, p.id);
    assert.equal(applyWordFinisher(L, 1.5, d), L, `${p.id}: lyrics untouched`);
  }
});

test('typing: a word being sung finishes in syllable steps with the mark, then reads as written', () => {
  const st = { finisher: { mode: 'typing' as const, symbol: '-' as const } };
  const at = (t: number) => applyWordFinisher(L, t, st)[0].words[2].text;
  assert.equal(at(1.39), 'perfect', 'not reached yet: untouched');
  assert.equal(at(1.4), 'per-');
  // shared syllable timing, syllable length (no audio here): "per" 1.2 vs "fect" 1.3 x 1.1 (held final)
  assert.equal(at(1.76), 'per-');
  assert.equal(at(1.77), 'perfect', 'second (last) step: the finished word');
  assert.equal(at(2.5), 'perfect');
  assert.equal(applyWordFinisher(L, 1.6, st)[0].text.endsWith('per-'), true, 'line text follows the words');
  // layout text is the finished word at every step, before and after
  for (const t of [0, 1.45, 1.9, 5]) assert.equal(applyWordFinisher(L, t, st)[0].words[2].layoutText, 'perfect', `t=${t}`);
  // one-syllable words are never cut; lines without multi-step words keep their identity
  const at1 = applyWordFinisher(L, 1.05, st);
  assert.equal(at1[0].words[0].text, 'you');
  assert.equal(at1[0].words[0].layoutText, undefined);
  assert.equal(applyWordFinisher(L, 3.7, st)[1].words[2].text, 'noth-');
  assert.equal(applyWordFinisher(L, 4.1, st)[1].words[2].text, 'nothing,');
  // same frame state -> same array, and the same line object for the same line state
  assert.equal(applyWordFinisher(L, 1.6, st), applyWordFinisher(L, 1.6, st));
  assert.equal(applyWordFinisher(L, 1.5, st)[0], applyWordFinisher(L, 1.7, st)[0]);
  assert.equal(applyWordFinisher(L, 1.5, st)[1], applyWordFinisher(L, 1.7, st)[1]);
});

test('typing: keep mark on finished word', () => {
  const st = { finisher: { mode: 'typing' as const, symbol: '-' as const, keepMark: true } };
  const w = (t: number, li = 0, wi = 2) => applyWordFinisher(L, t, st)[li].words[wi];
  assert.equal(w(1.3).text, 'perfect');
  assert.equal(w(1.3).layoutText, 'perfect-', 'laid out with the mark from the start');
  assert.equal(w(1.5).text, 'per-');
  assert.equal(w(2.1).text, 'perfect-');
  assert.equal(w(9).text, 'perfect-', 'stays after the word');
  assert.equal(w(9, 1).text, 'nothing-', 'trailing comma replaced by the mark');
  assert.equal(w(9, 0, 0).text, 'you', 'one-step words never get the mark');
  assert.equal(wordFinisherSettings({ finisher: { mode: 'typing' } }).keepMark, false, 'off by default');
});

test('typing schedule: 1-5 steps timed by syllable length across the sung word', () => {
  const s = typingSchedule('perfection', 10, 11.2, '-')!;
  assert.deepEqual(s.texts, ['per-', 'perfect-', 'perfection']);
  assert.deepEqual(s.times.map((x) => +x.toFixed(2)), [10, 10.39, 10.81]);
  assert.equal(typingSchedule('I', 0, 1, '-'), null);
  assert.equal(typingSchedule('the', 0, 1, '-'), null);
  const ex = typingSchedule('extraordinary', 0, 2, '~')!;
  assert.deepEqual(ex.texts, ['ex~', 'extra~', 'extraor~', 'extraordi~', 'extraordinary']);
  assert.equal(ex.texts[ex.texts.length - 1], 'extraordinary');
  // a word held into a long gap sings its first syllable at a natural rate and holds the last one
  const held = typingSchedule('nothing', 0, 8, '-')!;
  assert.ok(held.times[1] <= 0.8, String(held.times[1]));
  // monotonic, every middle step is a prefix + mark, never the whole word with a mark
  let prev = 0;
  for (let t = 0; t < 1.3; t += 0.01) {
    const shown = typingWordText('perfection', 0, 1.2, t, '~');
    if (shown === null) break;
    assert.ok(shown.endsWith('~') && 'perfection'.startsWith(shown.slice(0, -1)) && shown !== 'perfection~');
    assert.ok(shown.length >= prev);
    prev = shown.length;
  }
  assert.equal(typingWordText('be-beez', 0, 1, 0.1, '-'), 'be-');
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
  p = { ...p, style: { ...p.style, finisher: { mode: 'line-end', symbol: '~', keepMark: true } } };
  p = switchProjectStyle(p, 'ilham-v1');
  assert.equal(wordFinisherSettings(p.style).mode, 'typing');
  p = switchProjectStyle(p, 'riri-v1');
  assert.equal(wordFinisherSettings(p.style).symbol, '~');
  assert.equal(wordFinisherSettings(p.style).keepMark, true, 'keep mark is per style too');
  for (const s of ANIMATION_STYLES) {
    const proj: LyricProject = { ...createDemoProject(), style: { ...presetDefaults(s.id), finisher: { mode: 'typing', symbol: '-', custom: '', keepMark: true } }, styleSettings: {} };
    const cloud = sanitizeProjectForCloud(proj, 'u1') as unknown as { style: Record<string, unknown> };
    assert.ok(Object.keys(cloud.style).length <= 80, `${s.id}: ${Object.keys(cloud.style).length}`);
    assert.equal(typeof cloud.style.finisher, 'object', `${s.id} keeps its finisher in the cloud`);
    assert.equal((cloud.style.finisher as { keepMark?: boolean }).keepMark, true, `${s.id} keeps keepMark in the cloud`);
  }
});

test('layout never changes while a word finishes (ilham rows, fx tokens, kinetic split, slot glyphs)', async () => {
  const { buildIlhamTokens, layoutIlhamRows } = await import('./ilhamStyle');
  const { fxTokens, fxSlotGlyphs } = await import('./ilhamFx');
  const { splitKineticMatch } = await import('./lyrics');
  const { lineLayoutText } = await import('./wordFinisher');
  const long = line('z', [['and', 0, 0.3], ['you', 0.3, 0.5], ['are', 0.5, 0.7], ['my', 0.7, 0.9], ['extraordinary', 0.9, 2.5], ['perfection', 2.5, 3.7], ['tonight', 3.7, 4.4]]);
  const measure = (s: string) => s.length * 10;
  for (const keepMark of [false, true]) {
    const st = { finisher: { mode: 'typing' as const, symbol: '~' as const, keepMark } };
    const seen = new Set<string>();
    let rows0 = '';
    let split0 = '';
    for (let t = 0; t < 5; t += 0.02) {
      const ln = applyWordFinisher([long], t, st)[0];
      seen.add(ln.text);
      const rows = JSON.stringify(layoutIlhamRows(buildIlhamTokens(ln), measure, 40));
      rows0 ||= rows;
      assert.equal(rows, rows0, `ilham rows at t=${t.toFixed(2)}`);
      assert.equal(fxTokens(ln).map((k) => k.layout ?? k.text).join(' '), lineLayoutText(ln));
      const sp = splitKineticMatch({ line: ln, lineIndex: 0, wordIndex: 0, wordProgress: 0 } as never, 0.1);
      const key = sp ? sp.match.line!.id + sp.match.line!.words.length : 'none';
      split0 ||= key;
      assert.equal(key, split0, `kinetic split at t=${t.toFixed(2)}`);
    }
    assert.ok([...seen].some((x) => x.includes('per~')), 'shows a step');
  }
  assert.deepEqual(fxSlotGlyphs('PERFECTION', 'PER~'), ['P', 'E', 'R', '~', '', '', '', '', '', '']);
  assert.deepEqual(fxSlotGlyphs('PERFECTION~', 'PERFECT~'), ['P', 'E', 'R', 'F', 'E', 'C', 'T', '~', '', '', '']);
  assert.deepEqual(fxSlotGlyphs('NOTH', 'NO xoxo'), ['N', 'O', ' xoxo', '']);
  assert.deepEqual(fxSlotGlyphs('word', 'word'), ['w', 'o', 'r', 'd']);
});

test('custom finisher symbols: any 1-4 character mark, on every step but the finished word', () => {
  for (const sym of ['*', '..', '>>', '♡', '✦~', '__']) {
    const s = typingSchedule('extraordinary', 0, 2, sym)!;
    s.texts.slice(0, -1).forEach((x) => assert.ok(x.endsWith(sym) && 'extraordinary'.startsWith(x.slice(0, -sym.length)), x));
    assert.equal(s.texts[s.texts.length - 1], 'extraordinary');
  }
  const f = wordFinisherSettings({ finisher: { mode: 'typing', symbol: 'custom', custom: '♡♡♡♡♡', keepMark: false } });
  assert.equal(finisherText(f), '♡♡♡♡', 'custom text is kept to 4 characters');
});
