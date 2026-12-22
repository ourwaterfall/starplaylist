import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LyricProject } from '../types/studio';
import { presetDefaults, settingsForStyle, switchProjectStyle } from './styleSettings';
import { ALL_SETTINGS_GROUPS, applyStyle, applyStyles, copySettings, DEFAULT_COPY_GROUPS, groupOfStyleKey, spreadStyles } from './settingsCopy';
import { DEFAULT_STYLE_CONFIG } from '../data/presets';
import { describeTimeLeft, filterAndSort, groupByMonth, isRecent, RECENT_WINDOW_MS, splitRecentHistory, uploadedAt } from './projectHistory';
import { base64ToBytes, bundleAudioBlob, bundleFileName, bundleToProject, buildBundle, bytesToBase64, parseBundle, serializeBundle, BUNDLE_FORMAT } from './timingBundle';

function project(id: string, over: Partial<LyricProject> = {}): LyricProject {
  return {
    id,
    ownerId: 'u1',
    title: `Song ${id}`,
    artist: 'Artist',
    language: 'English',
    durationSec: 30,
    sourceType: 'audio',
    aspectRatio: '16:9',
    timingOffsetMs: 0,
    lyrics: [
      { id: 'l1', text: 'hello world', start: 1.25, end: 2.5, words: [{ text: 'hello', start: 1.25, end: 1.8 }, { text: 'world', start: 1.8, end: 2.5 }] },
      { id: 'l2', text: 'again', start: 3, end: 3.75, words: [{ text: 'again', start: 3, end: 3.75 }] },
    ],
    waveformPeaks: [0.1, 0.5, 0.9],
    style: presetDefaults('kinetic-flip'),
    styleSettings: {},
    createdAt: 1000,
    updatedAt: 1000,
    ...over,
  };
}

// ---------------------------------------------------------------------------------------------
// style per item / pick multiple / all the same / each different
// ---------------------------------------------------------------------------------------------

test('style per video: one, all the same, or each different; other videos and each style\'s own settings kept', () => {
  const a = project('a');
  const b = project('b');
  const c = project('c');
  // b already had its own ourplaylist v2 look saved
  const bTuned = { ...switchProjectStyle(b, 'ourplaylist-v2') };
  bTuned.style = { ...bTuned.style, fontSize: 77 };
  const bBack = switchProjectStyle(bTuned, 'kinetic-flip');
  const all = [a, bBack, c];

  // all the same
  const same = applyStyles(all, new Map(all.map((p) => [p.id, 'ourplaylist-v2' as const])), 5000);
  assert.deepEqual(same.map((p) => p.style.animationStyle), ['ourplaylist-v2', 'ourplaylist-v2', 'ourplaylist-v2']);
  assert.equal(same[1].style.fontSize, 77, "b gets its own saved ourplaylist v2 settings back");
  assert.ok(same.every((p) => p.updatedAt === 5000));
  // lyrics untouched
  assert.deepEqual(same[0].lyrics, a.lyrics);

  // each different (spread round-robin) and only the picked ones
  const pick = spreadStyles(['a', 'c'], ['riri-v1', 'evxlyrics-v1']);
  const diff = applyStyles(all, pick, 6000);
  assert.deepEqual(diff.map((p) => p.style.animationStyle), ['riri-v1', 'kinetic-flip', 'evxlyrics-v1']);
  assert.equal(diff[1], all[1], 'not picked: same object');
  // single
  assert.equal(applyStyle(a, 'primo-v1').style.animationStyle, 'primo-v1');
  // an unknown style id changes nothing
  assert.equal(applyStyle(a, 'nope' as never), a);
});

// ---------------------------------------------------------------------------------------------
// "Apply these settings to…"
// ---------------------------------------------------------------------------------------------

test('settings copy: chosen groups only, style first, lyrics / title / audio never touched', () => {
  // (switching applies the style's own frame shape, so the ratio is set after)
  let src: LyricProject = { ...switchProjectStyle(project('src', { timingOffsetMs: 120 }), 'ourplaylist-v2'), aspectRatio: '9:16' };
  src = {
    ...src,
    style: {
      ...src.style,
      fontSize: 91,
      activeColor: '#FF00AA',
      watermarkText: '@sp3d_up',
      blackFlashEnabled: true,
      ourplaylist2: { ...(src.style.ourplaylist2 || {}), comboId: 'test-combo' } as never,
    },
  };
  const tgt = project('tgt', { title: 'Keep me', mediaId: 'm1' });

  const full = copySettings(src, tgt, DEFAULT_COPY_GROUPS);
  assert.equal(full.style.animationStyle, 'ourplaylist-v2');
  assert.equal(full.style.fontSize, 91);
  assert.equal(full.style.activeColor, '#FF00AA');
  assert.equal(full.style.watermarkText, '@sp3d_up');
  assert.equal(full.style.blackFlashEnabled, true);
  assert.equal((full.style.ourplaylist2 as { comboId?: string }).comboId, 'test-combo');
  assert.equal(full.aspectRatio, '9:16');
  assert.equal(full.timingOffsetMs, 0, 'timing offset is not in the default groups');
  assert.equal(full.title, 'Keep me');
  assert.equal(full.mediaId, 'm1');
  assert.deepEqual(full.lyrics, tgt.lyrics);
  // the target's old style is kept in its saved settings (switching back restores it)
  assert.ok(full.styleSettings?.['kinetic-flip']);
  // a deep copy: editing the copy does not change the source
  (full.style.ourplaylist2 as { comboId?: string }).comboId = 'changed';
  assert.equal((src.style.ourplaylist2 as { comboId?: string }).comboId, 'test-combo');

  // only text: style stays, colours stay
  const textOnly = copySettings(src, tgt, ['text']);
  assert.equal(textOnly.style.animationStyle, 'kinetic-flip');
  assert.equal(textOnly.style.fontSize, 91);
  assert.equal(textOnly.style.activeColor, tgt.style.activeColor);
  assert.equal(textOnly.style.watermarkText, tgt.style.watermarkText);
  assert.equal(textOnly.aspectRatio, '16:9');

  // timing offset on its own
  assert.equal(copySettings(src, tgt, ['timing']).timingOffsetMs, 120);
  // nothing ticked: same object
  assert.equal(copySettings(src, tgt, []), tgt);
  // every group has a label and every config key has a group (or is never copied)
  assert.equal(ALL_SETTINGS_GROUPS.length, 9);
  for (const k of Object.keys(DEFAULT_STYLE_CONFIG)) {
    const g = groupOfStyleKey(k);
    if (k === 'animationStyle' || k === 'aspectRatio') assert.equal(g, null);
    else assert.ok(g && ALL_SETTINGS_GROUPS.includes(g), k);
  }
  assert.equal(groupOfStyleKey('watermarkSize'), 'watermark');
  assert.equal(groupOfStyleKey('riri'), 'look');
  assert.equal(groupOfStyleKey('backgroundPhotoIds'), 'background');
});

test('settings copy to many: each target keeps its own lyrics and its other styles', () => {
  const src = switchProjectStyle(project('s'), 'riri-v1');
  const targets = [project('t1'), switchProjectStyle(project('t2'), 'evxlyrics-v1')];
  const out = targets.map((t) => copySettings(src, t, ['style', 'look']));
  assert.deepEqual(out.map((p) => p.style.animationStyle), ['riri-v1', 'riri-v1']);
  assert.ok(out[1].styleSettings?.['evxlyrics-v1'], 't2 keeps its evx settings for later');
  assert.deepEqual(settingsForStyle(out[1], 'evxlyrics-v1').animationStyle, 'evxlyrics-v1');
});

// ---------------------------------------------------------------------------------------------
// Recent (7 days) / History
// ---------------------------------------------------------------------------------------------

test('recent / history: 7 days from upload, existing projects sorted by their own dates', () => {
  const now = Date.UTC(2026, 11, 22, 12);
  const day = 86_400_000;
  const list = [
    project('today', { createdAt: now - 3_600_000 }),
    project('six', { createdAt: now - 6 * day, updatedAt: now }),
    project('edge', { createdAt: now - 7 * day }), // exactly 7 days: History
    project('old', { createdAt: now - 40 * day, updatedAt: now - day }), // edited yesterday: still History (by upload date)
    project('nodate', { createdAt: 0, updatedAt: now - 2 * day }), // older save without createdAt: its last edit
    project('future', { createdAt: now + day }), // clock skew: Recent
    project('none', { createdAt: 0, updatedAt: 0 }),
  ];
  const { recent, history } = splitRecentHistory(list, now);
  assert.deepEqual(recent.map((p) => p.id), ['future', 'today', 'nodate', 'six']);
  assert.deepEqual(history.map((p) => p.id), ['edge', 'old', 'none']);
  assert.equal(uploadedAt(list[4]), now - 2 * day);
  // moving: the same project changes side when the clock passes 7 days
  assert.equal(isRecent(list[1], now + day - 1), true);
  assert.equal(isRecent(list[1], now + day), false);
  assert.equal(RECENT_WINDOW_MS, 7 * day);
  assert.equal(describeTimeLeft(list[1], now), '1 day left in Recent');
  assert.equal(describeTimeLeft(list[3], now), null);
});

test('history: search and sort', () => {
  const list = [
    project('1', { title: 'Midnight Rain', artist: 'Taylor', createdAt: 3000 }),
    project('2', { title: 'about you', artist: 'The 1975', createdAt: 1000, updatedAt: 9000 }),
    project('3', { title: 'Cruel Summer', artist: 'Taylor', createdAt: 2000, sourceFileName: 'cruel_sped_up.mp4' }),
  ];
  assert.deepEqual(filterAndSort(list, 'taylor', 'newest').map((p) => p.id), ['1', '3']);
  assert.deepEqual(filterAndSort(list, 'sped', 'newest').map((p) => p.id), ['3']);
  assert.deepEqual(filterAndSort(list, '', 'oldest').map((p) => p.id), ['2', '3', '1']);
  assert.deepEqual(filterAndSort(list, '', 'title').map((p) => p.id), ['2', '3', '1']);
  assert.deepEqual(filterAndSort(list, '', 'updated').map((p) => p.id), ['2', '1', '3']);
  const months = groupByMonth([project('a', { createdAt: Date.UTC(2026, 10, 3) }), project('b', { createdAt: Date.UTC(2026, 10, 1) }), project('c', { createdAt: Date.UTC(2026, 8, 9) })], 'en-US');
  assert.deepEqual(months.map((g) => [g.label, g.items.length]), [['November 2026', 2], ['September 2026', 1]]);
});

// ---------------------------------------------------------------------------------------------
// Publish audio + timing (bundle round trip)
// ---------------------------------------------------------------------------------------------

test('audio + timing bundle: round trip keeps every word time, the look and the audio bytes', async () => {
  const bytes = new Uint8Array(70_000).map((_, i) => (i * 37) % 256);
  const audio = new Blob([bytes], { type: 'audio/mpeg' });
  let p: LyricProject = { ...switchProjectStyle(project('p', { title: 'My Song / Sped Up', timingOffsetMs: -40, sourceFileName: 'song.mp3' }), 'ourplaylist-v2'), aspectRatio: '9:16' };
  p = { ...p, style: { ...p.style, fontSize: 66, customBackdropDataUrl: 'data:image/png;base64,AAAA' } };
  // display-only fields are not saved
  (p.lyrics[0].words[0] as { layoutText?: string }).layoutText = 'hel-';
  const b = await buildBundle(p, { blob: audio, fileName: 'song.mp3' }, { now: 42 });
  const text = serializeBundle(b);
  assert.equal(JSON.parse(text).format, BUNDLE_FORMAT);
  assert.equal(bundleFileName(p.title), 'My-Song-Sped-Up.starsync.json');

  const parsed = parseBundle(text);
  assert.ok(parsed.ok);
  if (!parsed.ok) return;
  const back = bundleToProject(parsed.bundle, { id: 'new1', ownerId: 'u2', now: 99, fallbackStyle: presetDefaults('kinetic-flip') });
  assert.deepEqual(back.lyrics.map((l) => [l.text, l.start, l.end, l.words.map((w) => [w.text, w.start, w.end])]), p.lyrics.map((l) => [l.text, l.start, l.end, l.words.map((w) => [w.text, w.start, w.end])]));
  assert.equal((back.lyrics[0].words[0] as { layoutText?: string }).layoutText, undefined);
  assert.equal(back.timingOffsetMs, -40);
  assert.equal(back.aspectRatio, '9:16');
  assert.equal(back.style.animationStyle, 'ourplaylist-v2');
  assert.equal(back.style.fontSize, 66);
  assert.equal(back.style.customBackdropDataUrl, undefined);
  assert.ok(back.styleSettings?.['kinetic-flip']);
  assert.deepEqual([back.id, back.ownerId, back.createdAt, back.hasLocalAudio], ['new1', 'u2', 99, true]);
  const blob = bundleAudioBlob(parsed.bundle)!;
  assert.equal(blob.type, 'audio/mpeg');
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), bytes);

  // timing only
  const t = parseBundle(serializeBundle(await buildBundle(p, null, { includeStyle: false })));
  assert.ok(t.ok && !t.bundle.audio && !t.bundle.style);
  if (t.ok) {
    const tp = bundleToProject(t.bundle, { id: 'x', ownerId: 'u', now: 1, fallbackStyle: presetDefaults('riri-v1') });
    assert.equal(tp.hasLocalAudio, false);
    assert.equal(tp.style.animationStyle, 'riri-v1');
  }
  // bad files
  assert.equal(parseBundle('nope').ok, false);
  assert.equal(parseBundle('{"format":"other"}').ok, false);
  assert.equal(parseBundle(JSON.stringify({ format: BUNDLE_FORMAT, version: 99, lyrics: [] })).ok, false);
  // base64 helpers
  assert.deepEqual(base64ToBytes(bytesToBase64(new Uint8Array([0, 255, 128]))), new Uint8Array([0, 255, 128]));
});
