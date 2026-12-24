import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCaptionFile, exportWordVTT, normalizeCaptionFormat } from './captions.ts';

const lyrics = [
  { id: 'a', text: 'hello world', start: 1, end: 2, words: [{ text: 'hello', start: 1, end: 1.5 }, { text: 'world', start: 1.5, end: 2 }] },
  { id: 'b', text: '   ', start: 2, end: 3, words: [] },
  { id: 'c', text: 'again', start: 3, end: 4, words: [] },
];
const project = { title: 'My: Song', artist: 'Me', lyrics, timingOffsetMs: 0 };

test('format names', () => {
  assert.equal(normalizeCaptionFormat('SRT'), 'srt');
  assert.equal(normalizeCaptionFormat('webvtt'), 'vtt');
  assert.equal(normalizeCaptionFormat('karaoke'), 'word-vtt');
  assert.equal(normalizeCaptionFormat('enhanced lrc'), 'enhanced-lrc');
  assert.equal(normalizeCaptionFormat('LRC'), 'lrc');
});

test('SRT skips blank lines and numbers cues', () => {
  const f = buildCaptionFile(project, 'srt');
  assert.equal(f.name, 'My Song.srt');
  assert.equal(f.text, '1\n00:00:01,000 --> 00:00:02,000\nhello world\n\n2\n00:00:03,000 --> 00:00:04,000\nagain');
});

test('VTT and offset', () => {
  const f = buildCaptionFile({ ...project, timingOffsetMs: 500 }, 'vtt');
  assert.ok(f.text.startsWith('WEBVTT\n\n00:00:01.500 --> 00:00:02.500\nhello world'));
});

test('word VTT tags each word after the first with its time', () => {
  const t = exportWordVTT(lyrics);
  assert.ok(t.includes('00:00:01.000 --> 00:00:02.000\nhello <00:00:01.500>world'));
  assert.ok(t.includes('again'));
  assert.ok(!t.includes('-->    '));
});

test('LRC carries title and times', () => {
  const f = buildCaptionFile(project, 'lrc');
  assert.ok(f.text.includes('[ti:My: Song]'));
  assert.ok(/\[00:01\.00\]hello world/.test(f.text));
});
