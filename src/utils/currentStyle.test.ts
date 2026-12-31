import test from 'node:test';
import assert from 'node:assert/strict';
import type { LyricProject, LyricStyleConfig } from '../types/studio';
import { createDemoProject, DEFAULT_PREFERENCES } from '../data/presets';
import { presetDefaults } from './styleSettings';
import { sanitizePreferencesForCloud, sanitizeProjectForCloud } from './lyrics';
import {
  applyCurrentStyle,
  currentStyleSnapshot,
  markUsingCurrentStyle,
  perSongMediaIdsIn,
  pinnedCurrentStyle,
  releaseCurrentStyle,
} from './currentStyle';

const fresh = (id: LyricProject['style']['animationStyle'] = 'kinetic-flip'): LyricProject => ({
  ...createDemoProject(),
  style: presetDefaults(id),
  styleSettings: {},
  aspectRatio: '16:9',
});

test('snapshot keeps the look but strips every per-song media id and data URL', () => {
  const style = {
    ...presetDefaults('ourplaylist-v2'),
    normalTextSize: 55,
    activeColor: '#ff0000',
    backgroundPhotoIds: ['photo_a', 'photo_b'],
    customBackdropDataUrl: 'data:image/png;base64,AAAA',
    lyricsTranslate: { enabled: true },
    ourplaylist3: { coverImageId: 'cover_1', coverVideoId: 'covervid_1' },
    primo: { cdImageId: 'cd_1' },
    ourplaylist: { clips: [{ id: 'clip_1' }] },
  } as unknown as LyricStyleConfig;
  const snap = currentStyleSnapshot(style);
  assert.equal(snap.animationStyle, 'ourplaylist-v2');
  assert.equal(snap.normalTextSize, 55);
  assert.equal(snap.activeColor, '#ff0000');
  assert.deepEqual(snap.backgroundPhotoIds, []);
  const loose = snap as unknown as Record<string, unknown>;
  assert.equal(loose.customBackdropDataUrl, undefined);
  assert.equal(loose.lyricsTranslate, undefined);
  assert.equal((loose.primo as { cdImageId?: string } | undefined)?.cdImageId, '');
  const nested = snap as unknown as { ourplaylist3?: { coverImageId?: string; coverVideoId?: string }; ourplaylist?: { clips?: unknown[] } };
  assert.equal(nested.ourplaylist3?.coverImageId, '');
  assert.equal(nested.ourplaylist3?.coverVideoId, '');
  assert.deepEqual(nested.ourplaylist?.clips, []);
  // the source style is untouched (copies, not shared references)
  assert.deepEqual(style.backgroundPhotoIds, ['photo_a', 'photo_b']);
  assert.equal((style as unknown as { primo: { cdImageId: string } }).primo.cdImageId, 'cd_1');
  assert.deepEqual(perSongMediaIdsIn(style).sort(), ['cd_1', 'clip_1', 'cover_1', 'covervid_1', 'photo_a', 'photo_b']);
  assert.deepEqual(perSongMediaIdsIn(snap), []);
});

test('pinned current style completes with its own defaults and resolves retired style ids', () => {
  // a bare id with a couple of edits: every other setting comes from that style's defaults
  const partial = { animationStyle: 'ilham-v1', normalTextSize: 41 } as unknown as LyricStyleConfig;
  const pinned = pinnedCurrentStyle(partial);
  assert.equal(pinned.animationStyle, 'ilham-v1');
  assert.equal(pinned.normalTextSize, 41);
  assert.equal(pinned.watermarkText, presetDefaults('ilham-v1').watermarkText);
  assert.equal(pinned.activeColor, presetDefaults('ilham-v1').activeColor);
  // empty / missing falls back to kinetic-flip defaults instead of crashing
  assert.equal(pinnedCurrentStyle(null).animationStyle, 'kinetic-flip');
  assert.equal(pinnedCurrentStyle(undefined).animationStyle, 'kinetic-flip');
});

test('applyCurrentStyle gives a video the pinned style, backs up its own style, and is idempotent', () => {
  const pinned = currentStyleSnapshot({ ...presetDefaults('ilham-v1'), normalTextSize: 64, backgroundPhotoIds: ['pinned_photo'] } as LyricStyleConfig);
  let song = fresh('kinetic-flip');
  song = { ...song, aspectRatio: '9:16' };
  const ownStyle = song.style;

  song = applyCurrentStyle(song, pinned);
  assert.equal(song.usingCurrentStyle, true);
  assert.equal(song.style.animationStyle, 'ilham-v1');
  assert.equal(song.style.normalTextSize, 64);
  assert.deepEqual(song.style.backgroundPhotoIds, [], 'the pinned style never carries the other song’s photos');
  // like a normal style switch, a pinned style brings its own frame ratio (ilham v1 is 4:3)
  assert.equal(song.aspectRatio, '4:3');
  // the video's own style is kept, both for undo and in the per-style map (like a normal style switch)
  assert.deepEqual(song.styleBeforeCurrent?.style, ownStyle);
  assert.equal(song.styleBeforeCurrent?.aspectRatio, '9:16');
  assert.deepEqual(song.styleSettings?.['kinetic-flip'], ownStyle);

  // applying the same snapshot again changes nothing (no needless project write)
  const again = applyCurrentStyle(song, pinned);
  assert.equal(again, song);

  // editing the current style updates already-pinned videos but keeps their own backup
  const edited = { ...pinned, normalTextSize: 70 } as LyricStyleConfig;
  const refreshed = applyCurrentStyle(song, edited);
  assert.equal(refreshed.style.normalTextSize, 70);
  assert.deepEqual(refreshed.styleBeforeCurrent?.style, ownStyle);
});

test('a video whose own style is the pinned style does not duplicate itself in styleSettings', () => {
  const pinned = currentStyleSnapshot(presetDefaults('kinetic-flip'));
  const song = applyCurrentStyle(fresh('kinetic-flip'), pinned);
  assert.equal(song.usingCurrentStyle, true);
  assert.deepEqual(song.styleSettings ?? {}, {});
});

test('a video already on the current style keeps the photos and CD art the user added to it', () => {
  const pinned = currentStyleSnapshot({ ...presetDefaults('ourplaylist-v2'), normalTextSize: 64 } as LyricStyleConfig);
  let song = applyCurrentStyle(fresh('kinetic-flip'), pinned);
  // the user adds this video's own photos / big backdrop / translation while on the current style
  song = {
    ...song,
    style: {
      ...song.style,
      backgroundPhotoIds: ['photo_this_song'],
      customBackdropDataUrl: 'data:image/png;base64,BBBB',
      lyricsTranslate: { on: true, to: 'es' },
    } as unknown as LyricStyleConfig,
  };

  // opening the video again with the same current style changes nothing at all
  assert.equal(applyCurrentStyle(song, pinned), song, 'no rewrite, no save when the look is unchanged');

  // the current style is edited elsewhere: the new look arrives, this video's own media stays
  const edited = { ...pinned, normalTextSize: 71 } as LyricStyleConfig;
  const refreshed = applyCurrentStyle(song, edited);
  assert.equal(refreshed.style.normalTextSize, 71);
  assert.deepEqual(refreshed.style.backgroundPhotoIds, ['photo_this_song']);
  assert.equal((refreshed.style as unknown as { customBackdropDataUrl?: string }).customBackdropDataUrl, 'data:image/png;base64,BBBB');
  assert.deepEqual((refreshed.style as unknown as { lyricsTranslate?: unknown }).lyricsTranslate, { on: true, to: 'es' });
  // ...and applying that again is a no-op too
  assert.equal(applyCurrentStyle(refreshed, edited), refreshed);
  // the shared snapshot itself was never polluted with this song's media
  assert.deepEqual(edited.backgroundPhotoIds, []);
  assert.equal((edited as unknown as { customBackdropDataUrl?: string }).customBackdropDataUrl, undefined);
});

test('releaseCurrentStyle restores the video’s own style and clears the flags', () => {
  const pinned = currentStyleSnapshot({ ...presetDefaults('ilham-v1'), normalTextSize: 64 } as LyricStyleConfig);
  const original = { ...fresh('kinetic-flip'), aspectRatio: '1:1' as const };
  let song = applyCurrentStyle(original, pinned);
  song = releaseCurrentStyle(song);
  assert.equal(song.usingCurrentStyle, undefined);
  assert.equal(song.styleBeforeCurrent, undefined);
  assert.deepEqual(song.style, original.style);
  assert.equal(song.aspectRatio, '1:1');
  // releasing a video that never had the current style is a no-op
  assert.equal(releaseCurrentStyle(original), original);
});

test('the video where the current style was set has no backup and keeps its look when stopped', () => {
  let source = fresh('riri-v1');
  source = { ...source, style: { ...source.style, normalTextSize: 77 } };
  source = markUsingCurrentStyle(source);
  assert.equal(source.usingCurrentStyle, true);
  assert.equal(source.styleBeforeCurrent, undefined);
  const released = releaseCurrentStyle(source);
  assert.equal(released.usingCurrentStyle, undefined);
  assert.equal(released.style.normalTextSize, 77);
  assert.equal(released.style.animationStyle, 'riri-v1');
});

test('the cloud copy keeps the current-style flags on projects and preferences', () => {
  const pinned = currentStyleSnapshot({ ...presetDefaults('ilham-v1'), normalTextSize: 64 } as LyricStyleConfig);
  const song = applyCurrentStyle({ ...fresh('kinetic-flip'), aspectRatio: '9:16' as const }, pinned);
  const cloud = sanitizeProjectForCloud(song, 'owner-1') as unknown as {
    usingCurrentStyle?: boolean;
    styleBeforeCurrent?: { style: LyricStyleConfig; aspectRatio?: string };
    style: LyricStyleConfig;
  };
  assert.equal(cloud.usingCurrentStyle, true);
  assert.equal(cloud.styleBeforeCurrent?.style.animationStyle, 'kinetic-flip');
  assert.equal(cloud.styleBeforeCurrent?.aspectRatio, '9:16');
  assert.equal(cloud.style.animationStyle, 'ilham-v1');

  const plain = sanitizeProjectForCloud(fresh(), 'owner-1') as unknown as Record<string, unknown>;
  assert.equal(plain.usingCurrentStyle, undefined);
  assert.equal(plain.styleBeforeCurrent, undefined);

  const prefs = sanitizePreferencesForCloud(
    { ...DEFAULT_PREFERENCES, ownerId: 'owner-1', currentStylePinned: true, defaultStyle: { ...pinned, backgroundPhotoIds: ['x'] } },
    'owner-1',
  ) as unknown as { currentStylePinned?: boolean; defaultStyle: LyricStyleConfig };
  assert.equal(prefs.currentStylePinned, true);
  assert.equal(prefs.defaultStyle.animationStyle, 'ilham-v1');
  assert.equal(prefs.defaultStyle.normalTextSize, 64);
  assert.equal((sanitizePreferencesForCloud({ ...DEFAULT_PREFERENCES, ownerId: 'owner-1' }, 'owner-1') as unknown as { currentStylePinned?: boolean }).currentStylePinned, false);
});
