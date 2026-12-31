/**
 * Duplicate-audio guard: "I cannot upload duplicate audio in one go, unless they clear the history
 * of audio history". These tests pin the matching rules (audio history + repeats in the same pick),
 * the clear-history behaviour (old projects stay forgotten, new uploads are remembered again) and
 * the messages shown to the user.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { audioKey } from './audioKey';
import {
  clearAudioHistory,
  describeDuplicateAudio,
  findAudioDuplicates,
  forgetAudioUploadsForProject,
  loadAudioHistory,
  rememberAudioUpload,
  screenAudioFiles,
  screenAudioUpload,
  syncAudioHistoryWithProjects,
  type AudioHistoryEntry,
  type AudioHistoryStorage,
} from './audioHistory';

function memStorage(): AudioHistoryStorage {
  const data = new Map<string, string>();
  return {
    getItem: (key) => (data.has(key) ? data.get(key)! : null),
    setItem: (key, value) => void data.set(key, value),
  };
}

function audioFile(name: string, fill: number, size = 2048): File {
  const bytes = new Uint8Array(size);
  for (let i = 0; i < size; i++) bytes[i] = (fill + i * 7) & 0xff;
  return new File([bytes], name, { type: 'audio/mpeg' });
}

const KEY_A = '100-aaaaaaaa';
const KEY_B = '200-bbbbbbbb';

test('findAudioDuplicates rejects audio already in the history and repeats within the same pick', () => {
  const history: AudioHistoryEntry[] = [
    { key: KEY_A, name: 'old.mp3', title: 'Old Song', projectId: 'p1', addedAt: 1 },
  ];
  const out = findAudioDuplicates(
    [
      { name: 'renamed.mp3', key: KEY_A },
      { name: 'unique.mp3', key: KEY_B },
      { name: 'unique-copy.mp3', key: KEY_B },
      { name: 'unreadable.mp3', key: '' },
    ],
    history
  );
  assert.deepEqual(out.accepted.map((c) => c.name), ['unique.mp3', 'unreadable.mp3']);
  assert.equal(out.duplicates.length, 2);
  assert.deepEqual(out.duplicates[0], {
    name: 'renamed.mp3',
    key: KEY_A,
    reason: 'history',
    matchName: 'old.mp3',
    matchTitle: 'Old Song',
    matchProjectId: 'p1',
  });
  assert.deepEqual(out.duplicates[1], {
    name: 'unique-copy.mp3',
    key: KEY_B,
    reason: 'batch',
    matchName: 'unique.mp3',
  });
});

test('a file with an invalid key never blocks the upload', () => {
  const out = findAudioDuplicates([{ name: 'odd.mp3', key: 'not-a-key' }], []);
  assert.deepEqual(out.accepted.map((c) => c.name), ['odd.mp3']);
  assert.equal(out.duplicates.length, 0);
});

test('describeDuplicateAudio names the duplicate and tells the user to clear the history', () => {
  const historyDup = findAudioDuplicates(
    [{ name: 'again.mp3', key: KEY_A }],
    [{ key: KEY_A, name: 'old.mp3', title: 'Old Song', projectId: 'p1', addedAt: 1 }]
  ).duplicates;
  const historyNote = describeDuplicateAudio(historyDup);
  assert.match(historyNote || '', /"again\.mp3"/);
  assert.match(historyNote || '', /already in your audio history/);
  assert.match(historyNote || '', /"Old Song"/);
  assert.match(historyNote || '', /Clear audio history/);

  const batchDup = findAudioDuplicates(
    [
      { name: 'first.mp3', key: KEY_B },
      { name: 'second.mp3', key: KEY_B },
    ],
    []
  ).duplicates;
  const batchNote = describeDuplicateAudio(batchDup);
  assert.match(batchNote || '', /"second\.mp3"/);
  assert.match(batchNote || '', /same audio as "first\.mp3" in this upload/);

  const many = describeDuplicateAudio([
    { name: 'a.mp3', key: KEY_A, reason: 'history', matchName: 'a.mp3', matchTitle: 'A' },
    { name: 'b.mp3', key: KEY_A, reason: 'history', matchName: 'b.mp3', matchTitle: 'B' },
    { name: 'c.mp3', key: KEY_B, reason: 'batch', matchName: 'a.mp3' },
    { name: 'd.mp3', key: KEY_B, reason: 'batch', matchName: 'a.mp3' },
  ]);
  assert.match(many || '', /^4 files were skipped:/);
  assert.match(many || '', /and 1 more/);
  assert.match(many || '', /Clear audio history/);
  assert.equal(describeDuplicateAudio([]), null);
});

test('remember, forget and clear update the remembered audio list', () => {
  const storage = memStorage();
  rememberAudioUpload('u1', { key: KEY_A, name: 'a.mp3', title: 'A', projectId: 'p1', addedAt: 10 }, storage);
  assert.equal(loadAudioHistory('u1', storage).length, 1);
  // another account has its own history
  assert.equal(loadAudioHistory('u2', storage).length, 0);

  // deleting the project forgets its audio (so the file can be uploaded again)
  forgetAudioUploadsForProject('u1', 'p1', KEY_A, storage);
  assert.equal(loadAudioHistory('u1', storage).length, 0);

  rememberAudioUpload('u1', { key: KEY_A, name: 'a.mp3', title: 'A', projectId: 'p1', addedAt: 10 }, storage);
  rememberAudioUpload('u1', { key: KEY_B, name: 'b.mp3', title: 'B', projectId: 'p2', addedAt: 20 }, storage);
  assert.equal(loadAudioHistory('u1', storage).length, 2);

  // clearing forgets every remembered entry and records when it happened
  const cleared = clearAudioHistory('u1', storage, 5000);
  assert.deepEqual(cleared, { entries: [], clearedAt: 5000 });
  assert.equal(loadAudioHistory('u1', storage).length, 0);
});

test('clearing history allows the same audio to be uploaded again', async () => {
  const storage = memStorage();
  const first = audioFile('song.mp3', 1);
  const sameAudio = audioFile('song (renamed).mp3', 1);
  const other = audioFile('other.mp3', 2);
  const key = await audioKey(first);

  rememberAudioUpload('u1', { key, name: 'song.mp3', title: 'Song', projectId: 'p1' }, storage);
  const blocked = await screenAudioUpload('u1', [sameAudio, other], { storage });
  assert.deepEqual(blocked.accepted.map((a) => a.file.name), ['other.mp3']);
  assert.equal(blocked.duplicates.length, 1);
  assert.equal(blocked.duplicates[0].name, 'song (renamed).mp3');
  assert.equal(blocked.duplicates[0].reason, 'history');

  clearAudioHistory('u1', storage, 1000);
  const allowed = await screenAudioUpload('u1', [sameAudio, other], { storage });
  assert.deepEqual(allowed.accepted.map((a) => a.file.name), ['song (renamed).mp3', 'other.mp3']);
  assert.equal(allowed.duplicates.length, 0);
});

test('the same audio twice in one pick is skipped the second time', async () => {
  const storage = memStorage();
  const a1 = audioFile('a.mp3', 3);
  const a2 = audioFile('a copy.mp3', 3);
  const b = audioFile('b.mp3', 4);
  const out = await screenAudioUpload('u1', [a1, a2, b], { storage });
  assert.deepEqual(out.accepted.map((a) => a.file.name), ['a.mp3', 'b.mp3']);
  assert.equal(out.duplicates.length, 1);
  assert.deepEqual(out.duplicates[0], {
    name: 'a copy.mp3',
    key: await audioKey(a1),
    reason: 'batch',
    matchName: 'a.mp3',
  });
});

test('the exact same video picked twice in one batch is skipped automatically', async () => {
  const storage = memStorage();
  const bytes = new Uint8Array(4096);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 13) & 0xff;
  const v1 = new File([bytes], 'same video.mp4', { type: 'video/mp4' });
  const v2 = new File([bytes], 'same video.mp4', { type: 'video/mp4' });
  const out = await screenAudioUpload('u1', [v1, v2], { storage });
  assert.equal(out.accepted.length, 1);
  assert.equal(out.duplicates.length, 1);
  assert.equal(out.duplicates[0].reason, 'batch');
  assert.equal(out.duplicates[0].name, 'same video.mp4');
  assert.equal(out.duplicates[0].matchName, 'same video.mp4');
});

test('screenAudioFiles never blocks a file whose key cannot be computed', async () => {
  const out = await screenAudioFiles([{ name: 'broken.mp3' }], [], async () => {
    throw new Error('unreadable');
  });
  assert.equal(out.duplicates.length, 0);
  assert.deepEqual(out.accepted.map((a) => a.file.name), ['broken.mp3']);
});

test('sync folds existing projects in once, but cleared projects are not resurrected', () => {
  const storage = memStorage();
  const oldProject = { id: 'p1', title: 'Old Song', sourceFileName: 'old.mp3', audioKey: KEY_A, createdAt: 1000 };
  const newProject = { id: 'p2', title: 'New Song', sourceFileName: 'new.mp3', audioKey: KEY_B, createdAt: 3000 };
  syncAudioHistoryWithProjects('u1', [oldProject], storage);
  assert.deepEqual(loadAudioHistory('u1', storage).map((e) => e.key), [KEY_A]);

  // a second sync does not duplicate the entry
  syncAudioHistoryWithProjects('u1', [oldProject], storage);
  assert.equal(loadAudioHistory('u1', storage).length, 1);

  clearAudioHistory('u1', storage, 2000);
  // old projects (before the clear) stay forgotten
  syncAudioHistoryWithProjects('u1', [oldProject], storage);
  assert.equal(loadAudioHistory('u1', storage).length, 0);

  // a project uploaded after the clear is remembered again
  syncAudioHistoryWithProjects('u1', [oldProject, newProject], storage);
  const after = loadAudioHistory('u1', storage);
  assert.deepEqual(after.map((e) => e.projectId), ['p2']);
  assert.deepEqual(after.map((e) => e.key), [KEY_B]);
});
