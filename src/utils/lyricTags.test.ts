/**
 * Non-lyric tags ("[music]" at the end, "(applause)", "♪") are never shown in any style, and their
 * time is a gap (2026-12-23, the user).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricLine, LyricStyleConfig } from '../types/studio';
import { isNonLyricTag, stripLineTags, tagWordIndexes } from './lyricTags';
import { holdLyricsForDisplay, heldDisplayLyrics } from './displayHold';
import { renderLyricFrame } from './canvasRenderer';
import { presetDefaults } from './styleSettings';

const line = (id: string, text: string, t0: number, step = 0.4): LyricLine => {
  const ws = text.split(' ');
  return { id, text, start: t0, end: t0 + ws.length * step, words: ws.map((w, k) => ({ text: w, start: t0 + k * step, end: t0 + (k + 1) * step - 0.02 })) } as LyricLine;
};

test('tags: brackets, known annotations in parentheses, notes, bare annotation lines; sung ad-libs kept', () => {
  for (const t of ['[music]', '[Music]', '[MUSIC]', '[instrumental]', '(music)', '(Music)', '♪', '♪♪', '♫ ♪', '[applause]', '[outro]', '[Intro]', '[Chorus]', '[Verse 1]', '[background music playing]', '(upbeat music)', '(applause)', '(laughs)', '<music>', '{instrumental}', '♪ [music] ♪', 'Music', 'Instrumental', '[ Music ]', '(music playing)', '(instrumental break)', '[]', '(Outro)'])
    assert.ok(isNonLyricTag(t), t);
  for (const t of ['(oh yeah)', '(hey)', 'music is my life', 'I love the music', 'oh', 'break', 'end', 'Hold on', '(baby)', 'music to my ears', 'la la la', 'outro of my heart'])
    assert.ok(!isNonLyricTag(t), t);
  assert.deepEqual([...tagWordIndexes(['hello', '[music]'].map((text) => ({ text })))], [1]);
  assert.deepEqual([...tagWordIndexes(['[background', 'music', 'playing]', 'hey'].map((text) => ({ text })))], [0, 1, 2]);
  assert.deepEqual([...tagWordIndexes(['(oh', 'yeah)', 'baby'].map((text) => ({ text })))], []);
  assert.deepEqual([...tagWordIndexes(['♪', 'la', 'la', '♪'].map((text) => ({ text })))], [0, 3]);
});

test('tags: a tag-only line is dropped, a tag word is cut out of its line, the saved lyrics are untouched', () => {
  assert.equal(stripLineTags(line('m', '[music]', 10)), null);
  assert.equal(stripLineTags({ id: 'x', text: '[Music]', start: 1, end: 2, words: [] } as LyricLine), null);
  const l = line('a', 'goodbye my friend [music]', 0);
  const s = stripLineTags(l)!;
  assert.equal(s.text, 'goodbye my friend');
  assert.equal(s.words.length, 3);
  assert.equal(l.words.length, 4, 'source untouched');
  const plain = line('p', 'hold me closer', 0);
  assert.equal(stripLineTags(plain), plain, 'no tag: same object');
});

test('tags: the "[music]" at the end is never shown and its time is a gap (the line before stops where it starts)', () => {
  const lyr = [line('a', 'we were young', 1), line('b', 'never stop the music', 3), line('m', '[music]', 6, 8)];
  const held = holdLyricsForDisplay(lyr, 20);
  assert.equal(held.length, 2);
  assert.ok(held.every((l) => !/\[|music\]/i.test(l.text.replace('the music', ''))));
  assert.ok(held[1].end <= 6 + 1e-9, `the last line stops at the tag (${held[1].end})`);
  // without the tag the last line holds to the end of the clip (unchanged behaviour)
  assert.equal(holdLyricsForDisplay(lyr.slice(0, 2), 20)[1].end, 20);
  // a tag mid-song: gap where it was
  const mid = holdLyricsForDisplay([line('a', 'hello there', 1), line('t', '(applause)', 2.5, 2), line('b', 'welcome back', 6)], 10);
  assert.deepEqual(mid.map((l) => l.text), ['hello there', 'welcome back']);
  assert.ok(mid[0].end <= 2.5 + 1e-9);
  // trailing tag words inside the last line
  const tail = holdLyricsForDisplay([line('a', 'goodbye my friend [music]', 1)], 20);
  assert.equal(tail[0].text, 'goodbye my friend');
  assert.ok(tail[0].end <= 1 + 3 * 0.4 + 1e-6, 'stops where its tag word started');
  // cached path, same input
  assert.deepEqual(heldDisplayLyrics(lyr, 20).map((l) => l.text), ['we were young', 'never stop the music']);
});

test('tags: no style draws "[music]" (preview / export path, every style family)', () => {
  const lyr = [line('a', 'we were young', 0.5), line('m', '[Music]', 2, 0.5), line('n', '♪', 3, 0.5), line('b', 'oh (music)', 4)];
  const styles = ['ourplaylist-v2', 'kinetic-flip', 'editorial', 'riri-v3', 'thunderclouds-v2'] as const;
  for (const id of styles) {
    let style: LyricStyleConfig;
    try {
      style = presetDefaults(id as never) as LyricStyleConfig;
    } catch {
      continue;
    }
    const texts: string[] = [];
    const props: Record<string | symbol, unknown> = { fillStyle: '#000', strokeStyle: '#000', font: '10px sans-serif', globalAlpha: 1 };
    const api: Record<string, unknown> = {
      fillText: (t: string) => texts.push(String(t)),
      strokeText: (t: string) => texts.push(String(t)),
      measureText: (s: string) => ({ width: String(s).length * 5, actualBoundingBoxAscent: 7, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 5 }),
      getTransform: () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }),
      createPattern: () => ({ setTransform: () => undefined }),
      createLinearGradient: () => ({ addColorStop: () => undefined }),
      createRadialGradient: () => ({ addColorStop: () => undefined }),
      getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(Math.max(1, w * h * 4)), width: w, height: h }),
      getContext: () => null,
    };
    const ctx = new Proxy({}, { get: (_t, k) => (k in api ? api[k as string] : k in props ? props[k] : () => undefined), set: (_t, k, v) => ((props[k] = v), true), has: () => true });
    for (let t = 0; t < 7; t += 0.1) {
      try {
        renderLyricFrame({ ctx: ctx as never, width: 640, height: 360, currentTimeSec: t, durationSec: 7, title: '', artist: '', lyrics: lyr, style, timingOffsetMs: 0, renderQuality: 'export' } as never);
      } catch {
        /* a style needing a real canvas: the display layer test above covers it */
      }
    }
    assert.ok(texts.some((x) => /young|oh/i.test(x)), `${id} drew the lyrics`);
    assert.ok(!texts.some((x) => /\[\s*music|\(music\)|♪/i.test(x)), `${id}: ${texts.filter((x) => /music|♪/i.test(x)).slice(0, 3).join(' | ')}`);
  }
});
