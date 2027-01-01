import test from 'node:test';
import assert from 'node:assert/strict';
import {
  chromaFrames,
  chromaSimilarity,
  landmarkHashes,
  matchLandmarkHashes,
  matchLocalDatabase,
  addLocalFingerprint,
  loadLocalFingerprintDb,
  saveLocalFingerprintDb,
  type LocalFingerprintEntry,
} from './audioFingerprint.ts';

const SR = 16000;

/** A little tune: one note every 0.25 s with harmonics and a decaying envelope. */
function tune(notes: number[], seconds: number, startSec = 0): Float32Array {
  const out = new Float32Array(Math.round(seconds * SR));
  const noteLen = 0.25;
  for (let i = 0; i < out.length; i++) {
    const t = i / SR + startSec;
    const n = notes[Math.floor(t / noteLen) % notes.length];
    const local = (t % noteLen) / noteLen;
    const env = Math.exp(-3 * local) * (1 - Math.exp(-local * 60));
    out[i] = env * (0.5 * Math.sin(2 * Math.PI * n * t) + 0.25 * Math.sin(2 * Math.PI * 2 * n * t) + 0.12 * Math.sin(2 * Math.PI * 3 * n * t));
  }
  return out;
}

// 30 different notes (7.5 s before repeating) so a 3-4 s window has one unambiguous position
const A = [440, 554.37, 659.25, 880, 493.88, 587.33, 739.99, 415.3, 466.16, 622.25, 783.99, 523.25, 349.23, 698.46, 830.61, 392, 932.33, 277.18, 587.33, 659.25, 987.77, 369.99, 554.37, 440, 783.99, 311.13, 622.25, 466.16, 880, 523.25];
const B = [329.63, 392, 493.88, 587.33, 349.23, 440, 523.25, 659.25, 311.13, 370, 466.16, 554.37, 246.94, 329.63, 415.3, 493.88, 277.18, 369.99, 440, 554.37, 293.66, 392, 466.16, 587.33, 261.63, 349.23, 415.3, 523.25, 311.13, 392];

test('chromaFrames: 12 pitch classes per frame, normalised, A4 peaks on pitch class 9', () => {
  const pcm = tune([440], 4);
  const frames = chromaFrames(pcm, SR, { hopSec: 0.25 });
  assert.ok(frames.length >= 12);
  for (const f of frames) {
    assert.equal(f.length, 12);
    const norm = Math.sqrt([...f].reduce((s, x) => s + x * x, 0));
    assert.ok(Math.abs(norm - 1) < 1e-3);
  }
  const mid = frames[Math.floor(frames.length / 2)];
  let best = 0;
  for (let i = 1; i < 12; i++) if (mid[i] > mid[best]) best = i;
  assert.equal(best, 9);
  assert.deepEqual(chromaFrames(new Float32Array(10), SR), []);
});

test('chromaSimilarity: a window of the same song matches at its offset, a different tune scores lower', () => {
  const ref = chromaFrames(tune(A, 12), SR, { hopSec: 0.25 });
  const query = chromaFrames(tune(A, 4, 4), SR, { hopSec: 0.25 });
  const same = chromaSimilarity(query, ref, 0.25);
  assert.ok(same.score > 0.75, `same score ${same.score}`);
  assert.ok(Math.abs(same.offsetSec - 4) <= 0.5, `offset ${same.offsetSec}`);
  const other = chromaSimilarity(chromaFrames(tune(B, 4, 4), SR, { hopSec: 0.25 }), ref, 0.25);
  assert.ok(other.score < same.score - 0.15, `other ${other.score} vs same ${same.score}`);
  assert.equal(chromaSimilarity([], ref).score, 0);
});

test('landmarkHashes: spectral-peak pairs hashed with time gap, deterministic', () => {
  const h1 = landmarkHashes(tune(A, 6), SR);
  const h2 = landmarkHashes(tune(A, 6), SR);
  assert.ok(h1.length > 50, `hashes ${h1.length}`);
  assert.deepEqual(h1, h2);
  for (const [h, t] of h1.slice(0, 20)) {
    assert.match(h, /^\d+:\d+:\d+$/);
    assert.ok(t >= 0 && t <= 6);
  }
  assert.deepEqual(landmarkHashes(new Float32Array(100), SR), []);
});

test('matchLandmarkHashes: finds the offset of a sub-window; a different tune barely matches', () => {
  const ref = landmarkHashes(tune(A, 12), SR);
  const query = landmarkHashes(tune(A, 3, 5), SR);
  const m = matchLandmarkHashes(query, ref);
  assert.ok(m.count >= 6, `hits ${m.count}`);
  assert.ok(Math.abs(m.offsetSec - 5) <= 0.4, `offset ${m.offsetSec}`);
  assert.ok(m.score > 0.03 && m.score <= 1);
  const other = matchLandmarkHashes(landmarkHashes(tune(B, 3, 5), SR), ref);
  assert.ok(other.count < m.count / 2, `other ${other.count} vs ${m.count}`);
  assert.equal(matchLandmarkHashes([], ref).count, 0);
});

test('matchLocalDatabase: picks the right stored song, ignores empty db and junk', () => {
  const db: LocalFingerprintEntry[] = [
    { id: 'a', title: 'Tune A', artist: 'A', createdAt: 1, durationSec: 12, hashes: landmarkHashes(tune(A, 12), SR) },
    { id: 'b', title: 'Tune B', artist: 'B', createdAt: 2, durationSec: 12, hashes: landmarkHashes(tune(B, 12), SR) },
  ];
  const qa = landmarkHashes(tune(A, 3, 2), SR);
  const ma = matchLocalDatabase(qa, db);
  assert.ok(ma);
  assert.equal(ma!.entry.title, 'Tune A');
  assert.ok(Math.abs(ma!.offsetSec - 2) <= 0.4);
  const qb = landmarkHashes(tune(B, 3, 2), SR);
  assert.equal(matchLocalDatabase(qb, db)?.entry.title, 'Tune B');
  assert.equal(matchLocalDatabase(qa, []), null);
  assert.equal(matchLocalDatabase(landmarkHashes(new Float32Array(SR), SR), db), null);
});

test('local fingerprint database round-trips through storage', () => {
  const store = new Map<string, string>();
  (globalThis as unknown as { localStorage: Storage }).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  } as unknown as Storage;
  try {
    const hashes = landmarkHashes(tune(A, 4), SR);
    const db = addLocalFingerprint({ title: 'Tune A', artist: 'A', durationSec: 4, hashes });
    assert.equal(db.length, 1);
    assert.equal(loadLocalFingerprintDb().length, 1);
    // re-adding the same song replaces it instead of duplicating
    addLocalFingerprint({ title: 'Tune A', artist: 'A', durationSec: 4, hashes });
    assert.equal(loadLocalFingerprintDb().length, 1);
    saveLocalFingerprintDb([]);
    assert.equal(loadLocalFingerprintDb().length, 0);
  } finally {
    delete (globalThis as unknown as { localStorage?: Storage }).localStorage;
  }
  assert.deepEqual(loadLocalFingerprintDb(), []);
});
