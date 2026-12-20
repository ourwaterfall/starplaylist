import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEffectiveDurationSec,
  findActiveLyric,
  mergeProjectPreservingLyrics,
  normalizeLyricLines,
  restoreProjectLyricsIfMissing,
  sanitizeLoadedLyricLines,
  sanitizeProjectForCloud,
} from './lyrics.ts';
import { findIlhamPhrase, buildIlhamTokens } from './ilhamStyle.ts';
import { findRiriPhrase, ririWords } from './ririStyle.ts';
import type { LyricLine, LyricProject, PublicSong } from '../types/studio.ts';
import { DEFAULT_STYLE_CONFIG } from '../data/presets.ts';

function makeProject(overrides: Partial<LyricProject> = {}): LyricProject {
  return {
    id: 'proj_test_1',
    ownerId: 'user_1',
    title: 'Test Track',
    artist: 'Test Artist',
    language: 'English',
    durationSec: 120,
    sourceType: 'audio',
    hasLocalAudio: true,
    aspectRatio: '16:9',
    timingOffsetMs: 0,
    lyrics: [],
    waveformPeaks: [0.2, 0.5, 0.8],
    style: structuredClone(DEFAULT_STYLE_CONFIG),
    styleSettings: {},
    createdAt: 1000,
    updatedAt: 2000,
    ...overrides,
  };
}

function makePublicSong(overrides: Partial<PublicSong> = {}): PublicSong {
  return {
    id: 'song_pub_1',
    visibility: 'public',
    createdBy: 'creator_1',
    creatorName: 'Creator',
    title: 'Public Song',
    artist: 'Artist',
    language: 'English',
    durationSec: 120,
    sourceType: 'audio',
    mediaId: 'media_abc',
    mediaMimeType: 'audio/mpeg',
    lyrics: [
      {
        id: 'ln1',
        text: 'Hello world tonight',
        start: 1.5,
        end: 4.5,
        words: [
          { text: 'Hello', start: 1.5, end: 2.5 },
          { text: 'world', start: 2.5, end: 3.5 },
          { text: 'tonight', start: 3.5, end: 4.5 },
        ],
      },
    ],
    waveformPeaks: [0.4, 0.7],
    createdAt: 1000,
    updatedAt: 1500,
    ...overrides,
  };
}

describe('normalizeLyricLines & sanitizeLoadedLyricLines', () => {
  it('preserves real timestamps when durationSec is 0 or NaN instead of crushing to 0..1s', () => {
    const raw = [
      { text: 'First line', start: 12, end: 15 },
      { text: 'Second line', start: 16, end: 20 },
    ];
    const zeroDur = normalizeLyricLines(raw, 0);
    assert.equal(zeroDur.length, 2);
    assert.equal(zeroDur[0].start, 12);
    assert.equal(zeroDur[1].end, 20);

    const nanDur = normalizeLyricLines(raw, NaN);
    assert.equal(nanDur[0].start, 12);
    assert.equal(nanDur[1].end, 20);
  });

  it('handles undefined, null, numeric strings, startSec/endSec, NaN words, and unsorted lines', () => {
    assert.deepEqual(sanitizeLoadedLyricLines(undefined, 120), []);
    assert.deepEqual(sanitizeLoadedLyricLines(null, 120), []);

    const cleaned = sanitizeLoadedLyricLines(
      [
        {
          id: 'b',
          text: 'Second line',
          startSec: '10.5',
          endSec: '13.5',
          words: [{ text: 'Second', start: NaN, end: NaN }],
        },
        null,
        {
          id: 'a',
          text: 'First line',
          start: '2',
          end: '5',
          words: [
            { text: 'First', start: 2, end: 3.5 },
            { text: 'line', start: 3.5, end: 5 },
          ],
        },
      ],
      0
    );

    assert.equal(cleaned.length, 2);
    assert.equal(cleaned[0].id, 'a');
    assert.equal(cleaned[0].start, 2);
    assert.equal(cleaned[1].id, 'b');
    assert.equal(cleaned[1].start, 10.5);
    assert.equal(cleaned[1].words.length, 2);
    assert.ok(cleaned[1].words.every((w) => Number.isFinite(w.start) && Number.isFinite(w.end)));
  });

  it('computeEffectiveDurationSec never truncates valid lyric lines', () => {
    const lyrics: LyricLine[] = [
      { id: '1', text: 'Late lyric', start: 90, end: 98.5, words: [] },
    ];
    assert.equal(computeEffectiveDurationSec(0, lyrics), 98.5);
    assert.equal(computeEffectiveDurationSec(60, lyrics), 98.5);
    assert.equal(computeEffectiveDurationSec(180, lyrics), 180);
  });
});

describe('renderer timing pickers handle unsorted lines and NaN word timestamps', () => {
  const unsortedLines: LyricLine[] = [
    {
      id: 'ln2',
      text: 'Later line',
      start: 10,
      end: 14,
      words: [{ text: 'Later', start: NaN, end: NaN }],
    },
    {
      id: 'ln1',
      text: 'Earlier line',
      start: 2,
      end: 6,
      words: [{ text: 'Earlier', start: NaN, end: NaN }],
    },
  ];

  it('findActiveLyric finds the earlier line even when array is unsorted', () => {
    const match = findActiveLyric(unsortedLines, 3.5);
    assert.equal(match.lineIndex, 1);
    assert.equal(match.line?.id, 'ln1');
    assert.equal(match.isInGap, false);
  });

  it('findIlhamPhrase & buildIlhamTokens handle unsorted lines and NaN words', () => {
    const win = findIlhamPhrase(unsortedLines, 3.5);
    assert.equal(win.visible, true);
    assert.equal(win.lineIndex, 1);

    const tokens = buildIlhamTokens(unsortedLines[1]);
    assert.equal(tokens.length, 2);
    assert.ok(tokens.every((t) => Number.isFinite(t.start) && Number.isFinite(t.end)));
  });

  it('findRiriPhrase & ririWords handle unsorted lines and NaN words', () => {
    const win = findRiriPhrase(unsortedLines, 3.5);
    assert.equal(win.lineIndex, 1);

    const ws = ririWords(unsortedLines[1]);
    assert.equal(ws.length, 2);
    assert.ok(ws.every((w) => Number.isFinite(w.start) && Number.isFinite(w.end)));
  });
});

describe('cloud sanitization & lyric recovery', () => {
  it('sanitizeProjectForCloud caps top-level style keys to <= 80', () => {
    const extraStyle: Record<string, unknown> = { ...DEFAULT_STYLE_CONFIG };
    for (let i = 0; i < 30; i++) {
      extraStyle[`legacyExtraKey${i}`] = i;
    }
    extraStyle.customBackdropDataUrl = 'https://example.com/bg.jpg';

    const proj = makeProject({
      style: extraStyle as unknown as LyricProject['style'],
      styleSettings: {
        editorial: { ...DEFAULT_STYLE_CONFIG, animationStyle: 'editorial' },
      },
    });
    const sanitized = sanitizeProjectForCloud(proj, 'user_1');
    assert.ok(Object.keys(sanitized.style).length <= 80);
    assert.ok('styleSettings' in sanitized.style);
  });

  it('restoreProjectLyricsIfMissing restores by publicSongId and by mediaId while keeping private style', () => {
    const pub = makePublicSong();
    const privateStyle = { ...DEFAULT_STYLE_CONFIG, fontSize: 99 };

    const byId = makeProject({
      publicSongId: pub.id,
      mediaId: 'other_media',
      lyrics: [],
      style: privateStyle,
    });
    const restoredById = restoreProjectLyricsIfMissing(byId, [pub]);
    assert.equal(restoredById.restored, true);
    assert.equal(restoredById.project.lyrics.length, 1);
    assert.equal(restoredById.project.style.fontSize, 99);

    const byMedia = makeProject({
      publicSongId: undefined,
      mediaId: pub.mediaId,
      lyrics: [],
      style: privateStyle,
    });
    const restoredByMedia = restoreProjectLyricsIfMissing(byMedia, [pub]);
    assert.equal(restoredByMedia.restored, true);
    assert.equal(restoredByMedia.project.publicSongId, pub.id);
    assert.equal(restoredByMedia.project.style.fontSize, 99);
  });

  it('mergeProjectPreservingLyrics protects populated lyrics from empty overwrites', () => {
    const existingLyrics: LyricLine[] = [
      { id: 'ln1', text: 'Keep me safe', start: 1, end: 4, words: [] },
    ];
    const fallback = makeProject({ lyrics: existingLyrics, durationSec: 90, waveformPeaks: [0.3, 0.9] });
    const incomingEmpty = makeProject({ lyrics: [], durationSec: 0, waveformPeaks: [], updatedAt: 5000 });

    const merged = mergeProjectPreservingLyrics(incomingEmpty, fallback);
    assert.equal(merged.lyrics.length, 1);
    assert.equal(merged.lyrics[0].text, 'Keep me safe');
    assert.equal(merged.durationSec, 90);
    assert.deepEqual(merged.waveformPeaks, [0.3, 0.9]);

    const allowedClear = mergeProjectPreservingLyrics(incomingEmpty, fallback, { allowEmptyIncoming: true });
    assert.equal(allowedClear.lyrics.length, 0);
  });
});
