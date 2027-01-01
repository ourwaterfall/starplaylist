import test from 'node:test';
import assert from 'node:assert/strict';
import {
  planScanWindows,
  detectAcousticBoundaries,
  detectAcousticChanges,
  segmentSongSections,
  placeSectionLyrics,
  mergeSectionLyrics,
  hasMultipleSongs,
  mergeSameSongSections,
  sectionAt,
  splitWordsInSpan,
  formatClock,
  type WindowResult,
  type WindowRecognition,
} from './multiSong.ts';

const mac = { title: 'Macarena', artist: 'Los del Río' };
const heart = { title: 'Heart Attack', artist: 'Demi Lovato' };

function win(i: number, atSec: number, song: { title: string; artist: string } | null, extra: Partial<WindowRecognition> = {}): WindowResult {
  return {
    windowIndex: i,
    atSec,
    sampleSec: 12,
    endSec: atSec + 12,
    song: song ? { ...song, confidence: 0.9, engines: ['shazam'], ...extra } : null,
    ...(song ? {} : { error: 'no match' }),
  };
}

test('planScanWindows: short audio is a single window at 0 (old single-song behaviour)', () => {
  const plan = planScanWindows(15);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].atSec, 0);
  assert.equal(plan[0].sampleSec, 15);
  assert.equal(plan[0].endSec, 15);
  assert.deepEqual(planScanWindows(0), []);
});

test('planScanWindows: long audio gets overlapping windows spread over the file, capped', () => {
  const plan = planScanWindows(120);
  assert.ok(plan.length > 5);
  assert.equal(plan[0].atSec, 0);
  assert.equal(plan[0].sampleSec, 12);
  assert.ok(Math.abs(plan[plan.length - 1].atSec - (120 - 12)) < 0.01);
  for (let i = 1; i < plan.length; i++) {
    assert.ok(plan[i].atSec > plan[i - 1].atSec);
    assert.ok(plan[i].atSec - plan[i - 1].atSec < 12, 'windows overlap');
    assert.equal(plan[i].index, i);
  }
  assert.equal(plan[plan.length - 1].endSec, 120);
  const capped = planScanWindows(3600, { maxWindows: 14 });
  assert.ok(capped.length <= 14);
  const noOverlap = planScanWindows(40, { hopSec: 20, maxWindows: 2 });
  assert.ok(noOverlap.length <= 2);
});

test('detectAcousticBoundaries: finds the change between two different chroma textures', () => {
  const hop = 0.25;
  const frames: Float32Array[] = [];
  for (let i = 0; i < 240; i++) {
    // 60 s: first 30 s around pitch classes 0/4/7, then around 2/6/9
    const a = i < 120 ? [1, 0, 0, 0, 0.8, 0, 0, 0.7, 0, 0, 0, 0] : [0, 0, 1, 0, 0, 0, 0.9, 0, 0, 0.8, 0, 0];
    frames.push(Float32Array.from(a.map((x) => x + 0.01 * Math.sin(i))));
  }
  const bounds = detectAcousticBoundaries(frames, hop, { compareSec: 4, minGapSec: 10 });
  assert.ok(bounds.length >= 1, 'at least one boundary');
  assert.ok(bounds.some((b) => Math.abs(b - 30) <= 2), `boundary near 30 s, got ${bounds}`);
  assert.deepEqual(detectAcousticBoundaries([], hop), []);
});

test('segmentSongSections: two songs split at the overlap midpoint, 0 .. duration', () => {
  // Macarena windows at 0,6,12,...66 ; Heart Attack from 72 on
  const windows: WindowResult[] = [];
  for (let i = 0; i <= 11; i++) windows.push(win(i, i * 6, mac));
  for (let i = 12; i <= 19; i++) windows.push(win(i, i * 6, heart));
  const sections = segmentSongSections(windows, { durationSec: 125 });
  assert.equal(sections.length, 2);
  assert.equal(sections[0].title, 'Macarena');
  assert.equal(sections[0].start, 0);
  assert.equal(sections[1].title, 'Heart Attack');
  assert.equal(sections[1].end, 125);
  // window 11 = [66,78], window 12 = [72,84] -> overlap midpoint 75
  assert.equal(sections[0].end, 75);
  assert.equal(sections[1].start, 75);
  assert.equal(sections[0].id, 'sec-1');
  assert.equal(sections[1].id, 'sec-2');
  assert.deepEqual(sections[0].windows.slice(-1), [11]);
  assert.ok(hasMultipleSongs(sections));
});

test('segmentSongSections: boundary snaps to an acoustic change nearby', () => {
  const windows = [win(0, 0, mac), win(1, 6, mac), win(2, 12, heart), win(3, 18, heart)];
  const plain = segmentSongSections(windows, { durationSec: 30 });
  assert.equal(plain[0].end, 15); // overlap [12,18] midpoint
  const snapped = segmentSongSections(windows, { durationSec: 30, acousticBoundaries: [13.5] });
  assert.equal(snapped[0].end, 13.5);
  assert.equal(snapped[1].start, 13.5);
  // a far acoustic change is ignored
  const far = segmentSongSections(windows, { durationSec: 30, acousticBoundaries: [29] });
  assert.equal(far[0].end, 15);
});

test('segmentSongSections: windows with no match take their neighbour song, a stray window is absorbed', () => {
  const windows = [
    win(0, 0, mac),
    win(1, 6, null),
    win(2, 12, mac),
    win(3, 18, { title: 'Some Other', artist: 'X' }), // one stray window (6 s)
    win(4, 24, mac),
    win(5, 30, mac),
  ];
  const sections = segmentSongSections(windows, { durationSec: 42, minSectionSec: 12 });
  assert.equal(sections.length, 1);
  assert.equal(sections[0].title, 'Macarena');
  assert.equal(sections[0].start, 0);
  assert.equal(sections[0].end, 42);
  assert.equal(sections[0].windows.length, 6);
});

test('segmentSongSections: single-song audio stays one section and hasMultipleSongs is false', () => {
  const windows = [win(0, 0, mac), win(1, 6, mac), win(2, 12, mac)];
  const sections = segmentSongSections(windows, { durationSec: 24 });
  assert.equal(sections.length, 1);
  assert.equal(sections[0].start, 0);
  assert.equal(sections[0].end, 24);
  assert.equal(hasMultipleSongs(sections), false);
  assert.deepEqual(segmentSongSections([], { durationSec: 24 }), []);
});

test('segmentSongSections: song position at the section start is carried from the window offset', () => {
  const windows = [
    win(0, 0, mac, { songSecAtWindow: 40, speed: 1 }),
    win(1, 6, mac, { songSecAtWindow: 46, speed: 1 }),
    win(2, 12, heart, { songSecAtWindow: 10, speed: 1 }),
    win(3, 18, heart, { songSecAtWindow: 16, speed: 1 }),
  ];
  const sections = segmentSongSections(windows, { durationSec: 30 });
  assert.equal(sections[0].songSecAtStart, 40);
  // section 2 starts at 15 -> window at 12 has songSec 10, so at 15 it is 13
  assert.equal(sections[1].songSecAtStart, 13);
});

test('placeSectionLyrics: synced lyrics land inside the section using the song offset and speed', () => {
  const sec = { start: 60, end: 100, songSecAtStart: 20, speed: 1 };
  const synced = [
    { time: 5, text: 'before the section' },
    { time: 20, text: 'first line here' },
    { time: 22, text: 'second line' },
    { time: 60, text: 'exactly at the end' },
    { time: 75, text: 'after' },
  ];
  const lines = placeSectionLyrics(sec, { synced });
  assert.equal(lines.length, 2);
  assert.equal(lines[0].text, 'first line here');
  assert.equal(lines[0].start, 60);
  assert.ok(lines[0].end <= 62 && lines[0].end > 61.5);
  assert.equal(lines[1].start, 62);
  assert.ok(lines[1].end <= 100);
  assert.equal(lines[0].words.length, 3);
  assert.equal(lines[0].words[0].text, 'first');
  assert.ok(lines[0].words[0].start >= 60 && lines[0].words[0].end <= lines[0].end + 1e-6);
});

test('placeSectionLyrics: sped-up section maps song time through the speed', () => {
  const sec = { start: 0, end: 40, songSecAtStart: 10, speed: 1.25 };
  const lines = placeSectionLyrics(sec, { synced: [{ time: 10, text: 'a' }, { time: 20, text: 'b' }, { time: 30, text: 'c' }] });
  assert.equal(lines[0].start, 0);
  assert.equal(lines[1].start, 8); // (20-10)/1.25
  assert.equal(lines[2].start, 16);
});

test('placeSectionLyrics: plain lyrics are spread across the section', () => {
  const sec = { start: 80, end: 100 };
  const lines = placeSectionLyrics(sec, { plain: ['line one', 'line two is longer', 'three'] });
  assert.equal(lines.length, 3);
  assert.equal(lines[0].start, 80);
  assert.ok(lines[2].end <= 100);
  assert.ok(lines[1].end > lines[1].start);
  assert.ok(lines[1].end - lines[1].start > lines[0].end - lines[0].start, 'longer line lasts longer');
  assert.deepEqual(placeSectionLyrics(sec, {}), []);
});

test('mergeSectionLyrics: both songs on one timeline, each inside its own section, tagged', () => {
  const sections = [
    { id: 'sec-1', start: 0, end: 60, title: 'Macarena', artist: 'Los del Río' },
    { id: 'sec-2', start: 60, end: 120, title: 'Heart Attack', artist: 'Demi Lovato' },
  ];
  const macLines = placeSectionLyrics(sections[0], { synced: [{ time: 0, text: 'Dale a tu cuerpo' }, { time: 3, text: 'Macarena' }] });
  const heartLines = placeSectionLyrics(sections[1], { synced: [{ time: 0, text: 'Puttin my defenses up' }, { time: 2, text: 'Heart Attack' }] });
  const merged = mergeSectionLyrics(sections, [
    { sectionId: 'sec-2', lines: heartLines },
    { sectionId: 'sec-1', lines: macLines },
  ]);
  assert.equal(merged.length, 4);
  assert.deepEqual(merged.map((l) => l.text), ['Dale a tu cuerpo', 'Macarena', 'Puttin my defenses up', 'Heart Attack']);
  assert.equal(merged[0].songTitle, 'Macarena');
  assert.equal(merged[2].songArtist, 'Demi Lovato');
  assert.equal(merged[2].songSectionId, 'sec-2');
  assert.equal(merged[0].id, 'sec-1-l1');
  for (let i = 0; i < merged.length; i++) {
    assert.ok(merged[i].end > merged[i].start);
    if (i > 0) assert.ok(merged[i].start >= merged[i - 1].end - 0.001, 'no overlap');
    if (merged[i].songSectionId === 'sec-1') assert.ok(merged[i].end <= 60);
    else assert.ok(merged[i].start >= 60);
  }
});

test('helpers: sectionAt, splitWordsInSpan, formatClock', () => {
  const secs = [{ start: 0, end: 60 }, { start: 60, end: 120 }];
  assert.equal(sectionAt(secs, 0), 0);
  assert.equal(sectionAt(secs, 59.9), 0);
  assert.equal(sectionAt(secs, 60), 1);
  assert.equal(sectionAt(secs, 999), 1);
  assert.equal(sectionAt([], 5), -1);
  const words = splitWordsInSpan('one two three', 10, 13);
  assert.equal(words.length, 3);
  assert.equal(words[0].start, 10);
  assert.ok(Math.abs(words[2].end - 13) < 1e-6);
  assert.ok(words[1].start >= words[0].end - 1e-6);
  assert.deepEqual(splitWordsInSpan('   ', 0, 1), []);
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(65.4), '1:05');
  assert.equal(formatClock(125), '2:05');
});

test('detectAcousticChanges: reports how strong each song change is', () => {
  const hop = 0.25;
  const frames: Float32Array[] = [];
  for (let i = 0; i < 240; i++) {
    const a = i < 120 ? [1, 0, 0, 0, 0.8, 0, 0, 0.7, 0, 0, 0, 0] : [0, 0, 1, 0, 0, 0, 0.9, 0, 0, 0.8, 0, 0];
    frames.push(Float32Array.from(a));
  }
  const changes = detectAcousticChanges(frames, hop, { compareSec: 4, minGapSec: 10 });
  assert.ok(changes.length >= 1);
  assert.ok(Math.abs(changes[0].time - 30) <= 2, `change near 30 s, got ${changes[0].time}`);
  assert.ok(changes[0].strength > 0.12 && changes[0].strength <= 1, `strength ${changes[0].strength}`);
});

test('segmentSongSections: a stretch of unheard windows between two songs is split at the audio change, not handed to one side', () => {
  // Macarena windows 0-12 s, four windows Shazam could not name at all (18..36 s), Heart Attack from 42 s.
  // The real change is at 40 s: the old filler gave the whole stretch to the nearer neighbour, so the
  // first song ended at 24 s (the edge of its last window) or ran on to 42 s.
  const windows = [
    win(0, 0, mac),
    win(1, 6, mac),
    win(2, 12, mac),
    win(3, 18, null),
    win(4, 24, null),
    win(5, 30, null),
    win(6, 36, null),
    win(7, 42, heart),
    win(8, 48, heart),
    win(9, 54, heart),
  ];
  // no acoustic hint: the middle of the stretch
  const blind = segmentSongSections(windows, { durationSec: 66 });
  assert.equal(blind.length, 2);
  assert.equal(blind[0].title, 'Macarena');
  assert.equal(blind[1].title, 'Heart Attack');
  assert.ok(Math.abs(blind[0].end - 33) < 4, `blind boundary ${blind[0].end}`);

  // with the audio's own change point: the boundary lands on it
  const guided = segmentSongSections(windows, { durationSec: 66, acousticBoundaries: [40], acousticChanges: [{ time: 40, strength: 0.25 }] });
  assert.equal(guided.length, 2);
  assert.equal(guided[0].end, 40);
  assert.equal(guided[1].start, 40);
  assert.equal(guided[0].title, 'Macarena');
  assert.equal(guided[1].title, 'Heart Attack');
  assert.ok(guided[0].windows.includes(5), 'the window at 30 s stays with the first song');
  assert.ok(guided[1].windows.includes(6), 'the window at 36 s (centre 42 s) goes to the second song');
  // a weak change does not move the split
  const weak = segmentSongSections(windows, { durationSec: 66, acousticChanges: [{ time: 40, strength: 0.02 }] });
  assert.ok(Math.abs(weak[0].end - 33) < 4, `weak change ignored, boundary ${weak[0].end}`);
});

test('mergeSameSongSections: neighbouring parts the votes agree are one song are joined', () => {
  const sections = [
    { id: 'sec-1', start: 0, end: 60, title: 'Macarena', artist: 'Los del Río', confidence: 0.9, engines: ['shazam'], windows: [0, 1], songSecAtStart: 52, speed: 1 },
    { id: 'sec-2', start: 60, end: 120, title: 'macarena', artist: 'Los del Rio', confidence: 0.95, engines: ['lrclib', 'shazam'], windows: [2, 3], songSecAtStart: 112, speed: 1.15, coverArt: 'art' },
    { id: 'sec-3', start: 120, end: 180, title: 'Heart Attack', artist: 'Demi Lovato', confidence: 0.9, engines: ['shazam'], windows: [4] },
  ];
  const merged = mergeSameSongSections(sections);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].title, 'Macarena');
  assert.equal(merged[0].start, 0);
  assert.equal(merged[0].end, 120);
  assert.deepEqual(merged[0].windows, [0, 1, 2, 3]);
  assert.deepEqual(merged[0].engines, ['shazam', 'lrclib']);
  assert.equal(merged[0].confidence, 0.95);
  assert.equal(merged[0].coverArt, 'art');
  assert.equal(merged[0].songSecAtStart, 52);
  assert.equal(merged[1].id, 'sec-2');
  assert.equal(merged[1].title, 'Heart Attack');
  // different songs are never joined
  assert.equal(mergeSameSongSections([sections[0], sections[2]]).length, 2);
});
