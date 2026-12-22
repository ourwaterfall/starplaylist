import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatTimecode,
  formatSrtTime,
  formatVttTime,
  formatLrcTime,
  normalizeLyricLines,
  findActiveLyric,
  splitLyricLine,
  mergeLyricLines,
  shiftAllLines,
  stretchAllLines,
  exportToSRT,
  exportToVTT,
  exportToLRC,
  exportToEnhancedLRC,
  sanitizeProjectForCloud,
  sanitizeStylePresetForCloud,
  sanitizePublicSongForCloud,
  createProjectFromPublicSong,
  countSyllables,
  snapLinesToAudioOnsets,
  computeGlobalWordIndex,
  computeBlackFlashAlpha,
  computeContinuousFlashAlpha,
  computeUniformBigWordPx,
  computeWatermarkSpawnLayout,
  computeBoxedNarrowLayout,
  computeMotionBlurTrail,
  shouldShowWatermark,
  resolveWatermarkPosition,
  CLOUD_MAX_LYRIC_LINES,
  MAX_LYRIC_LINES,
  MAX_WAVEFORM_PEAKS,
} from './lyrics';
import { ANIMATION_STYLES } from '../data/presets';
import { presetDefaults } from './styleSettings';
import type { LyricProject, LyricStyleConfig, PublicSong } from '../types/studio';

const baseStyle: LyricStyleConfig = {
  animationStyle: 'karaoke',
  fontFamily: 'Plus Jakarta Sans',
  fontSize: 56,
  fontWeight: 700,
  textAlign: 'center',
  textCase: 'none',
  lineSpacing: 1.35,
  verticalPosition: 52,
  activeColor: '#F5F5F7',
  inactiveColor: '#7A8190',
  accentColor: '#E87040',
  glowIntensity: 35,
  shadowStrength: 60,
  blurInactive: true,
  showContextLines: true,
  showTitleOverlay: true,
  showProgressBar: true,
  showVisualizer: true,
  visualizerStyle: 'bars',
  backdropMode: 'image',
  backdropPresetId: 'midnight-rain',
  gradientFrom: '#12151C',
  gradientTo: '#2A1D19',
  solidColor: '#0D0E12',
  backdropDim: 48,
  backdropBlur: 0,
  subtleMotion: true,
  filmGrain: true,
};

test('formats timecodes for studio, SRT, VTT, and LRC', () => {
  assert.equal(formatTimecode(0), '00:00');
  assert.equal(formatTimecode(125.4, true), '02:05.4');
  assert.equal(formatSrtTime(3723.456), '01:02:03,456');
  assert.equal(formatVttTime(3723.456), '01:02:03.456');
  assert.equal(formatLrcTime(65.25), '01:05.25');
});

test('normalizes overlapping lines and clamps to track duration', () => {
  const result = normalizeLyricLines(
    [
      { text: 'Second line', start: 6, end: 11 },
      { text: 'First line', start: 2, end: 7.5 },
      { text: 'Final line', start: 25, end: 99 },
    ],
    30
  );

  assert.equal(result.length, 3);
  assert.equal(result[0].text, 'First line');
  assert.equal(result[0].start, 2);
  assert.ok(result[0].end <= result[1].start, 'lines must not overlap');
  assert.ok(result[2].end <= 30, 'line end must clamp to duration');
  assert.ok(result[0].words.length === 2, 'missing word timings are auto-distributed');
  assert.ok(result[0].words[0].start >= result[0].start);
  assert.ok(result[0].words[1].end <= result[0].end);
});

test('finds active line and word with offset calibration', () => {
  const lines = normalizeLyricLines(
    [
      {
        text: 'Neon city rain',
        start: 4,
        end: 7,
        words: [
          { text: 'Neon', start: 4, end: 5 },
          { text: 'city', start: 5, end: 6 },
          { text: 'rain', start: 6, end: 7 },
        ],
      },
    ],
    20
  );

  const inIntro = findActiveLyric(lines, 1.5);
  assert.equal(inIntro.isInGap, true);
  assert.equal(inIntro.line, null);

  const onCity = findActiveLyric(lines, 5.4);
  assert.equal(onCity.isInGap, false);
  assert.equal(onCity.lineIndex, 0);
  assert.equal(onCity.wordIndex, 1);

  // Offset +500ms shifts playback check 0.5s earlier
  const withOffset = findActiveLyric(lines, 5.4, 500);
  assert.equal(withOffset.wordIndex, 0);
});

test('splits, merges, and shifts lyric lines accurately', () => {
  const lines = normalizeLyricLines([{ text: 'Hold the night inside your hands', start: 10, end: 16 }], 30);
  const [a, b] = splitLyricLine(lines[0], 13);
  assert.equal(a.start, 10);
  assert.equal(a.end, 13);
  assert.equal(b.start, 13);
  assert.equal(b.end, 16);

  const merged = mergeLyricLines(a, b);
  assert.equal(merged.text, 'Hold the night inside your hands');
  assert.equal(merged.start, 10);
  assert.equal(merged.end, 16);

  const shifted = shiftAllLines([merged], 2.5, 30);
  assert.equal(shifted[0].start, 12.5);
  assert.equal(shifted[0].end, 18.5);
});

test('exports valid SRT, VTT, LRC, and Enhanced LRC', () => {
  const lines = normalizeLyricLines(
    [{ text: 'Midnight echoes fade', start: 5, end: 8.5, section: 'Chorus' }],
    60
  );
  const srt = exportToSRT(lines);
  assert.match(srt, /^1\n00:00:05,000 --> 00:00:08,500\nMidnight echoes fade$/);

  const vtt = exportToVTT(lines);
  assert.match(vtt, /^WEBVTT\n\n00:00:05\.000 --> 00:00:08\.500/);

  const lrc = exportToLRC({
    title: 'Afterglow',
    artist: 'Solene',
    album: 'Nocturne',
    lyrics: lines,
    timingOffsetMs: 0,
  });
  assert.match(lrc, /\[ti:Afterglow\]/);
  assert.match(lrc, /\[00:05\.00\]Midnight echoes fade/);

  const elrc = exportToEnhancedLRC({
    title: 'Afterglow',
    artist: 'Solene',
    lyrics: lines,
    timingOffsetMs: 0,
  });
  assert.match(elrc, /\[00:05\.00\]<00:05\.00>Midnight/);
});

test('sanitizes project payloads to enforce Firestore boundaries while keeping 25x local limit', () => {
  assert.equal(MAX_LYRIC_LINES, 7500);
  const hugeLyrics = Array.from({ length: CLOUD_MAX_LYRIC_LINES + 50 }, (_, i) => ({
    id: `ln_${i}`,
    text: `Line ${i}`,
    start: i,
    end: i + 0.8,
    words: [{ text: 'Line', start: i, end: i + 0.4 }],
  }));
  const hugePeaks = Array.from({ length: MAX_WAVEFORM_PEAKS + 80 }, () => 0.5);

  const project: LyricProject = {
    id: 'proj-test!@#',
    ownerId: 'old',
    title: 'A'.repeat(220),
    artist: 'B'.repeat(200),
    language: 'English',
    durationSec: 200,
    sourceType: 'video',
    aspectRatio: '16:9',
    timingOffsetMs: 0,
    lyrics: hugeLyrics,
    waveformPeaks: hugePeaks,
    style: {
      ...baseStyle,
      customBackdropDataUrl: `data:image/jpeg;base64,${'x'.repeat(2000)}`,
      backdropMode: 'video',
    },
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  const clean = sanitizeProjectForCloud(project, 'user_123');
  assert.equal(clean.ownerId, 'user_123');
  assert.equal(clean.title.length, 160);
  assert.equal(clean.artist.length, 160);
  assert.equal(clean.lyrics.length, CLOUD_MAX_LYRIC_LINES);
  assert.equal(clean.waveformPeaks.length, MAX_WAVEFORM_PEAKS);
  assert.equal(clean.style.backdropMode, 'image');
  assert.equal(clean.style.customBackdropDataUrl, undefined);
  assert.match(clean.id, /^[a-zA-Z0-9_-]+$/);
});

test('counts syllables and snaps line onsets cleanly to nearby audio attacks', () => {
  assert.equal(countSyllables('I'), 1);
  assert.equal(countSyllables('season'), 2);
  assert.equal(countSyllables('together'), 3);

  const lines = normalizeLyricLines([{ text: 'hold me closer', start: 2.08, end: 4.5 }], 10);
  const snapped = snapLinesToAudioOnsets(lines, [1.2, 2.0, 5.1], 10, 0.14);
  assert.equal(snapped[0].start, 2.0);
  assert.equal(snapped[0].words[0].start, 2.0);

  // Far onset (>0.14s away) should NOT snap
  const unchanged = snapLinesToAudioOnsets(lines, [2.5], 10, 0.14);
  assert.equal(unchanged[0].start, 2.08);
});

test('computes global word index, black flash alpha, and deterministic watermark cadence', () => {
  const lines = normalizeLyricLines(
    [
      { text: 'one two three', start: 0, end: 3 },
      { text: 'four five', start: 3, end: 5 },
      { text: 'six', start: 5, end: 6 },
    ],
    10
  );
  assert.equal(computeGlobalWordIndex(lines, 0, 0), 0);
  assert.equal(computeGlobalWordIndex(lines, 0, 2), 2);
  assert.equal(computeGlobalWordIndex(lines, 1, 0), 3);
  assert.equal(computeGlobalWordIndex(lines, 1, 1), 4);
  assert.equal(computeGlobalWordIndex(lines, 2, 0), 5);

  // Black flash decays cleanly from intensity% down to 0
  assert.equal(computeBlackFlashAlpha(0, false, 80, 60), 0);
  assert.ok(Math.abs(computeBlackFlashAlpha(0, true, 50, 70) - 0.5) < 0.001);
  assert.ok(computeBlackFlashAlpha(0.05, true, 50, 70) < 0.5);
  assert.equal(computeBlackFlashAlpha(1.0, true, 50, 70), 0);

  // Watermark modes
  assert.equal(shouldShowWatermark('off', false, 0), false);
  assert.equal(shouldShowWatermark('always', true, 1), true);
  assert.equal(shouldShowWatermark('big', true, 1), true);
  assert.equal(shouldShowWatermark('big', false, 0), false);
  assert.equal(shouldShowWatermark('normal', false, 0), true);
  assert.equal(shouldShowWatermark('normal', true, 1), false);
  assert.equal(shouldShowWatermark('every', false, 0, 4), true);
  assert.equal(shouldShowWatermark('every', false, 3, 4), false);
  assert.equal(shouldShowWatermark('every', false, 4, 4), true);

  // Deterministic random mode triggers every 1..6 lines
  const triggers: number[] = [];
  for (let i = 0; i < 40; i++) {
    if (shouldShowWatermark('random', i % 2 === 1, i)) triggers.push(i);
  }
  assert.ok(triggers.length >= 6, 'random watermark should trigger multiple times over 40 lines');
  for (let i = 1; i < triggers.length; i++) {
    const gap = triggers[i] - triggers[i - 1];
    assert.ok(gap >= 1 && gap <= 6, `gap ${gap} must be between 1 and 6 lines`);
  }

  // Position resolution
  assert.equal(resolveWatermarkPosition('top-right', 'always', 0), 'top-right');
  const auto0 = resolveWatermarkPosition('near-auto', 'random', 0);
  assert.ok(auto0 === 'above' || auto0 === 'below');
});

test('computes directional motion-blur samples with blend and intensity controls', () => {
  const backward = computeMotionBlurTrail({
    fromX: 0,
    fromY: 0,
    toX: 10,
    toY: 20,
    intensity: 100,
    blend: 60,
    direction: 'backward',
    samples: 2,
  });
  assert.equal(backward.length, 2);
  assert.ok(backward[0].offsetX < 0 && backward[0].offsetY < 0);
  assert.ok(backward[0].alpha > backward[1].alpha);

  const both = computeMotionBlurTrail({
    fromX: 0,
    fromY: 0,
    toX: 10,
    toY: 0,
    intensity: 50,
    blend: 80,
    direction: 'both',
    samples: 1,
  });
  assert.equal(both.length, 2);
  assert.ok(both[0].offsetX < 0 && both[1].offsetX > 0);
  assert.equal(computeMotionBlurTrail({
    fromX: 0,
    fromY: 0,
    toX: 10,
    toY: 0,
    intensity: 0,
    blend: 80,
    direction: 'backward',
    samples: 4,
  }).length, 0);
});

test('computes punchy continuous black flash alpha for strobe and beat modes', () => {
  assert.equal(computeContinuousFlashAlpha(0.1, false, 80, 60, 'strobe'), 0);
  assert.equal(computeContinuousFlashAlpha(0.1, true, 0, 60, 'strobe'), 0);

  // Smooth attack starts at 0, rises sharply to peak, and eases back to 0 between pulses
  assert.equal(computeContinuousFlashAlpha(0, true, 85, 50, 'strobe'), 0);
  let maxAlpha = 0;
  let prev = computeContinuousFlashAlpha(0, true, 85, 50, 'strobe');
  const dt = 1 / 60;
  for (let i = 1; i <= 120; i++) {
    const val = computeContinuousFlashAlpha(i * dt, true, 85, 50, 'strobe');
    maxAlpha = Math.max(maxAlpha, val);
    assert.ok(Number.isFinite(val) && val >= 0 && val <= 0.98);
    prev = val;
  }
  void prev;
  assert.ok(maxAlpha > 0.8 && maxAlpha <= 0.851, `Expected strong peak near 0.85, got ${maxAlpha}`);

  // Faster speed produces shorter period (much faster high-energy strobe up to 8 Hz)
  const sampleAt = (speed: number, t: number) => computeContinuousFlashAlpha(t, true, 100, speed, 'strobe');
  // At speed 10 (0.6 Hz, period ~1.667s, duty 0.68 -> ~1.133s) => t=1.4s is in the gap (0)
  assert.equal(sampleAt(10, 1.4), 0);
  assert.ok(sampleAt(10, 0.27) > 0.9);
  // At speed 100 (8.0 Hz, period 0.125s) => hits peak repeatedly every 0.125s
  const peakT = 0.125 * 0.68 * 0.24;
  const peaksFast = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => sampleAt(100, i * 0.125 + peakT));
  assert.ok(peaksFast.every((v) => v > 0.95), `Expected rapid 8 Hz strobe peaks: ${peaksFast.join(', ')}`);

  // Beat mode respects BPM: at 120 BPM (0.5s beat) and speed 50 (1x beat), pulse repeats every 0.5s
  const peakOffset = 0.5 * 0.58 * 0.28;
  const beat1 = computeContinuousFlashAlpha(peakOffset, true, 90, 50, 'beat', 120);
  const beat2 = computeContinuousFlashAlpha(0.5 + peakOffset, true, 90, 50, 'beat', 120);
  const beatGap = computeContinuousFlashAlpha(0.42, true, 90, 50, 'beat', 120);
  assert.ok(Math.abs(beat1 - 0.9 * 0.96) < 0.015);
  assert.ok(Math.abs(beat2 - 0.9 * 0.96) < 0.015);
  assert.equal(beatGap, 0);
});

test('tightens line ends to vocal phrases and nudges word starts to strong onsets', () => {
  const lines = normalizeLyricLines(
    [
      {
        text: 'turn up the lights',
        start: 1.05,
        end: 3.1,
        words: [
          { text: 'turn', start: 1.05, end: 1.52 },
          { text: 'up', start: 1.52, end: 1.98 },
          { text: 'the', start: 1.98, end: 2.35 },
          { text: 'lights', start: 2.35, end: 3.1 },
        ],
      },
    ],
    10
  );

  const snapped = snapLinesToAudioOnsets(
    lines,
    [1.0, 1.56, 2.32],
    10,
    0.12,
    [{ start: 1.0, end: 3.04 }]
  );

  assert.equal(snapped[0].start, 1.0);
  assert.equal(snapped[0].end, 3.04);
  assert.equal(snapped[0].words[0].start, 1.0);
  assert.equal(snapped[0].words[1].start, 1.56);
  assert.equal(snapped[0].words[3].start, 2.32);
  assert.equal(snapped[0].words[3].end, 3.04);

  // Strictly monotonic non-overlapping words
  for (let i = 1; i < snapped[0].words.length; i++) {
    assert.ok(snapped[0].words[i].start >= snapped[0].words[i - 1].start);
    assert.ok(snapped[0].words[i].end > snapped[0].words[i].start);
  }
});

test('keeps big word font size strictly uniform and scales monotonically with slider', () => {
  const px35 = computeUniformBigWordPx(960, 720, 35, true);
  const px74 = computeUniformBigWordPx(960, 720, 74, true);
  const px100 = computeUniformBigWordPx(960, 720, 100, true);
  assert.ok(px35 < px74 && px74 < px100);

  // Calling twice with the same viewport & slider yields identical pixel size (no word-length shrinking)
  assert.equal(computeUniformBigWordPx(1280, 720, 74, true), computeUniformBigWordPx(1280, 720, 74, true));
  assert.ok(computeUniformBigWordPx(1280, 720, 74, false) >= computeUniformBigWordPx(1280, 720, 74, true));
});

test('places watermark close above/below lyrics with smooth multi-direction slide and toggle', () => {
  const inkBox = { centerX: 640, centerY: 360, left: 460, right: 820, top: 270, bottom: 450 };
  const anchors = new Set<string>();
  const movedHoriz = [];
  const movedVert = [];

  for (let w = 0; w < 14; w++) {
    const startState = computeWatermarkSpawnLayout({
      width: 1280,
      height: 720,
      wmPx: 18,
      wmWidth: 96,
      requestedPosition: 'near-auto',
      lineIndex: 1,
      wordIndex: w,
      isBigWordLine: true,
      inkBox,
      hasSymbol: true,
      spawnElapsedSec: 0.0,
      spawnDurationSec: 1.4,
      motionEnabled: true,
    });
    const midState = computeWatermarkSpawnLayout({
      width: 1280,
      height: 720,
      wmPx: 18,
      wmWidth: 96,
      requestedPosition: 'near-auto',
      lineIndex: 1,
      wordIndex: w,
      isBigWordLine: true,
      inkBox,
      hasSymbol: true,
      spawnElapsedSec: 0.65,
      spawnDurationSec: 1.4,
      motionEnabled: true,
    });
    anchors.add(midState.anchor);

    assert.equal(startState.alphaFactor, 0);
    assert.equal(midState.alphaFactor, 1);
    assert.ok(midState.anchor.startsWith('top-') || midState.anchor.startsWith('bottom-'));
    // Closer hugging above or below inkBox
    const distFromInk = midState.y < inkBox.top ? inkBox.top - midState.y : midState.y - inkBox.bottom;
    assert.ok(distFromInk > 0 && distFromInk <= 32, `watermark should hug close to lyrics, got ${distFromInk}`);

    const dx = Math.abs(midState.x - startState.x);
    const dy = Math.abs(midState.y - startState.y);
    if (dx > 2) movedHoriz.push(dx);
    if (dy > 2) movedVert.push(dy);
    assert.ok(dx > 2 || dy > 2, 'each spawn should smoothly slide along a directional axis');
  }

  assert.ok(anchors.size >= 4, `expected diverse above/below anchors, got ${anchors.size}`);
  assert.ok(movedHoriz.length > 0 && movedVert.length > 0, 'spawns should smoothly slide both horizontally and vertically');

  // Motion disabled: completely stationary across the entire spawn
  const staticStart = computeWatermarkSpawnLayout({
    width: 1280,
    height: 720,
    wmPx: 18,
    wmWidth: 96,
    requestedPosition: 'near-auto',
    lineIndex: 2,
    wordIndex: 0,
    isBigWordLine: false,
    inkBox,
    hasSymbol: true,
    spawnElapsedSec: 0.0,
    spawnDurationSec: 2.0,
    motionEnabled: false,
  });
  const staticEnd = computeWatermarkSpawnLayout({
    width: 1280,
    height: 720,
    wmPx: 18,
    wmWidth: 96,
    requestedPosition: 'near-auto',
    lineIndex: 2,
    wordIndex: 0,
    isBigWordLine: false,
    inkBox,
    hasSymbol: true,
    spawnElapsedSec: 1.9,
    spawnDurationSec: 2.0,
    motionEnabled: false,
  });
  assert.equal(staticStart.alphaFactor, 1);
  assert.equal(staticStart.x, staticEnd.x);
  assert.equal(staticStart.y, staticEnd.y);
  assert.equal(staticStart.scale, 1);

  const noIntensity = computeWatermarkSpawnLayout({
    width: 1280,
    height: 720,
    wmPx: 18,
    wmWidth: 96,
    requestedPosition: 'above',
    lineIndex: 5,
    wordIndex: 1,
    isBigWordLine: false,
    inkBox,
    hasSymbol: false,
    spawnElapsedSec: 0.1,
    spawnDurationSec: 1.4,
    motionIntensity: 0,
  });
  const fullIntensity = computeWatermarkSpawnLayout({
    width: 1280,
    height: 720,
    wmPx: 18,
    wmWidth: 96,
    requestedPosition: 'above',
    lineIndex: 5,
    wordIndex: 1,
    isBigWordLine: false,
    inkBox,
    hasSymbol: false,
    spawnElapsedSec: 0.1,
    spawnDurationSec: 1.4,
    motionIntensity: 100,
  });
  assert.ok(noIntensity.x !== fullIntensity.x || noIntensity.y !== fullIntensity.y);
});

test('computeBoxedNarrowLayout auto-resizes and justifies multi-word rows inside centered square box', () => {
  const measureWidth = (text: string, fontPx: number) => text.length * fontPx * 0.44;
  const single = computeBoxedNarrowLayout({
    words: ["that's"],
    boxLeft: 440,
    boxCenterY: 360,
    boxSize: 280,
    lineSpacing: 1.06,
    measureWidth,
  });
  const stacked = computeBoxedNarrowLayout({
    words: ["that's", 'just', 'my', 'alternate', 'ego'],
    boxLeft: 440,
    boxCenterY: 360,
    boxSize: 280,
    lineSpacing: 1.06,
    measureWidth,
  });

  assert.ok(single.fontPx > stacked.fontPx, 'fewer words should auto-size larger than full multi-word block');
  assert.equal(single.items[0].x, 440);

  // Check multi-word justification touches both left (440) and right (440 + 280 = 720) edges
  const sameRow = stacked.items.filter((item) => Math.abs(item.y - stacked.items[0].y) < 1);
  if (sameRow.length >= 2) {
    assert.equal(Math.round(sameRow[0].x), 440);
    const last = sameRow[sameRow.length - 1];
    assert.ok(Math.abs((last.x + last.width) - 720) < 2, 'justified row should span to box right edge');
  }
  assert.ok(stacked.inkBox.bottom - stacked.inkBox.top <= 280 * 1.05);
});

test('sanitizes saved style presets across all 5 styles within Firestore limits', () => {
  for (const meta of ANIMATION_STYLES) {
    const rawStyle = {
      ...presetDefaults(meta.id),
      customBackdropDataUrl: `data:image/png;base64,${'z'.repeat(1200)}`,
      backdropMode: 'video' as const,
      fractalWarpEnabled: true,
      fractalWarpMagnitude: 42,
    };
    const preset = sanitizeStylePresetForCloud(
      {
        id: `preset_${meta.id}!`,
        name: `  My ${meta.label} Look  `,
        styleId: meta.id,
        aspectRatio: meta.id === 'ilham-v1' ? '4:3' : '16:9',
        style: rawStyle,
      },
      'user_abc'
    );
    assert.equal(preset.ownerId, 'user_abc');
    assert.equal(preset.styleId, meta.id);
    assert.equal(preset.name, `My ${meta.label} Look`);
    assert.ok(Object.keys(preset.style).length <= 80, `${meta.id} preset exceeded 80 keys`);
    assert.equal(preset.style.customBackdropDataUrl, undefined);
    assert.equal(preset.style.fractalWarpEnabled, true);
    assert.equal(preset.style.fractalWarpMagnitude, 42);
    assert.match(preset.id, /^[a-zA-Z0-9_-]+$/);
  }
});

test('sanitizes public songs without visual settings and creates isolated per-user copies', () => {
  const dirtySong = {
    id: 'song_123',
    visibility: 'public' as const,
    createdBy: 'creator_1',
    creatorName: 'Creator A',
    title: 'Midnight Drive',
    artist: 'Luna',
    language: 'English',
    durationSec: 185,
    sourceType: 'audio' as const,
    mediaId: 'med_xyz',
    mediaMimeType: 'audio/mpeg',
    lyrics: normalizeLyricLines([{ text: 'driving through the neon lights', start: 2, end: 6 }], 185),
    waveformPeaks: [0.2, 0.7, 0.4],
    style: { ...baseStyle, activeColor: '#FF00FF' },
    email: 'private@example.com',
  } as unknown as PublicSong;

  const cleanSong = sanitizePublicSongForCloud(dirtySong, 'creator_1');
  assert.equal(cleanSong.visibility, 'public');
  assert.equal(cleanSong.mediaId, 'med_xyz');
  assert.equal((cleanSong as unknown as Record<string, unknown>).style, undefined);
  assert.equal((cleanSong as unknown as Record<string, unknown>).email, undefined);

  const viewerPrefs = {
    defaultAspectRatio: '9:16' as const,
    defaultTimingOffsetMs: -40,
    defaultStyle: {
      ...presetDefaults('riri-v1'),
      activeColor: '#11FF88',
      watermarkText: '@viewer_handle',
    },
  };

  const viewerProject = createProjectFromPublicSong(
    { ...cleanSong, createdAt: 1000, updatedAt: 1000 },
    'viewer_2',
    viewerPrefs
  );
  assert.equal(viewerProject.ownerId, 'viewer_2');
  assert.equal(viewerProject.publicSongId, 'song_123');
  assert.equal(viewerProject.mediaId, 'med_xyz');
  assert.equal(viewerProject.style.animationStyle, 'riri-v1');
  assert.equal(viewerProject.style.activeColor, '#11FF88');
  assert.equal(viewerProject.style.watermarkText, '@viewer_handle');
  assert.equal(viewerProject.timingOffsetMs, -40);
  assert.equal(viewerProject.lyrics.length, 1);

  const syncedViewerCloud = sanitizeProjectForCloud(viewerProject, 'viewer_2');
  assert.equal(syncedViewerCloud.publicSongId, 'song_123');
  assert.equal(syncedViewerCloud.mediaId, 'med_xyz');
});


test('kinetic flip: long lines split in half (small half, then big words); short lines stay whole', async () => {
  const L = await import('./lyrics.ts');
  const text = 'been waiting and waiting for you to make a move';
  const toks = text.split(' ');
  const words = toks.map((w, i) => ({ text: w, start: 10 + i * 0.3, end: 10 + i * 0.3 + 0.28 }));
  const line = { id: 'l1', text, start: 10, end: 13, words };
  const k = L.kineticSplitIndex(toks);
  assert.ok(k >= 3 && k <= 7, `balanced cut, got ${k}`);
  const m = L.findActiveLyric([line], 10.1);
  const a = L.splitKineticMatch(m, 10.1)!;
  assert.equal(a.big, false);
  assert.equal(a.match.line!.text, toks.slice(0, k).join(' '));
  const t2 = words[k].start + 0.05;
  const b = L.splitKineticMatch(L.findActiveLyric([line], t2), t2)!;
  assert.equal(b.big, true);
  assert.equal(b.match.line!.text, toks.slice(k).join(' '));
  assert.equal(b.match.wordIndex, 0);
  assert.equal(L.splitKineticMatch(L.findActiveLyric([{ id: 's', text: 'into you', start: 0, end: 1, words: [] }], 0.5), 0.5), null);
  // comma preferred as the cut
  assert.equal(L.kineticSplitIndex('i was there, and you never even looked my way'.split(' ')), 3);
});

test('stretchAllLines undoes tempo drift: the first line stays, later lines move proportionally', () => {
  const mk = (id: string, start: number, end: number) => ({
    id,
    text: 'a b',
    start,
    end,
    words: [
      { id: `${id}w1`, text: 'a', start, end: (start + end) / 2 },
      { id: `${id}w2`, text: 'b', start: (start + end) / 2, end },
    ],
  });
  // Timed at the original tempo, but the audio is a 1.25x sped-up edit: true time = 2 + (t - 2) / 1.25.
  const lines = [mk('l1', 2, 4), mk('l2', 12, 14), mk('l3', 42, 44)];
  const fixed = stretchAllLines(lines, 1 / 1.25, 60);
  assert.equal(fixed[0].start, 2, 'anchor (first line) does not move');
  assert.equal(fixed[1].start, 10);
  assert.equal(fixed[2].start, 34);
  assert.equal(fixed[2].end, 35.6);
  assert.equal(fixed[2].words[1].start, 34.8);
  for (const l of fixed) {
    for (const w of l.words) {
      assert.ok(w.start >= l.start && w.end <= l.end && w.end > w.start);
    }
  }
  // A stretch never runs past the end of the song, and factor 1 changes nothing.
  const long = stretchAllLines(lines, 1.5, 50);
  assert.ok(long.every((l) => l.end <= 50 && l.start <= 49.8));
  assert.equal(stretchAllLines(lines, 1, 60), lines);
  assert.equal(stretchAllLines(lines, NaN, 60), lines);
  // Explicit anchor (e.g. the playhead): times there stay put.
  const atPlayhead = stretchAllLines(lines, 1.1, 60, 12);
  assert.equal(atPlayhead[1].start, 12);
  assert.equal(atPlayhead[0].start, 1);
});
