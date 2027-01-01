import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ENSEMBLE_ENGINES,
  ENSEMBLE_ENGINE_IDS,
  ensembleEngine,
  voteSongEnsemble,
  describeEnsemble,
  ensembleSongKey,
  engineLabel,
  type EngineVote,
} from './songEnsemble.ts';

const MAC = { title: 'Macarena (Original Version)', artist: 'Los del Río' };
const HEART = { title: 'Heart Attack', artist: 'Demi Lovato' };

const vote = (engine: EngineVote['engine'], song: { title: string; artist: string }, confidence = 0.9, extra: Partial<EngineVote> = {}): EngineVote => ({
  engine,
  title: song.title,
  artist: song.artist,
  confidence,
  ...extra,
});

test('catalogue: 10+ distinct free keyless engines', () => {
  assert.ok(ENSEMBLE_ENGINES.length >= 10, `expected 10+, got ${ENSEMBLE_ENGINES.length}`);
  assert.equal(new Set(ENSEMBLE_ENGINE_IDS).size, ENSEMBLE_ENGINES.length);
  for (const e of ENSEMBLE_ENGINES) {
    assert.ok(e.weight > 0 && e.weight <= 1);
    assert.equal(e.needsKey, false, `${e.id} should not need a key`);
    assert.equal(e.free, true);
    assert.ok(e.label.length > 0 && e.detail.length > 10);
  }
  const kinds = new Set(ENSEMBLE_ENGINES.map((e) => e.kind));
  for (const k of ['fingerprint', 'lyrics', 'metadata', 'ai', 'hint']) assert.ok(kinds.has(k as never), `has ${k}`);
  assert.ok(ENSEMBLE_ENGINES.filter((e) => e.kind === 'fingerprint').length >= 4, 'several audio fingerprint engines');
  assert.ok(ENSEMBLE_ENGINES.filter((e) => e.kind === 'lyrics').length >= 3, 'several lyric engines');
  assert.ok(ENSEMBLE_ENGINES.filter((e) => e.kind === 'metadata').length >= 3, 'several catalogue engines');
  assert.equal(ensembleEngine('shazam')?.label, 'Shazam');
  assert.equal(engineLabel('nope'), 'nope');
});

test('no votes → null', () => {
  assert.equal(voteSongEnsemble([]), null);
  assert.equal(voteSongEnsemble([vote('shazam', { title: '', artist: '' })]), null);
});

test('one fingerprint alone is Likely, never 100%', () => {
  const v = voteSongEnsemble([vote('shazam', MAC, 0.95)])!;
  assert.equal(v.title, 'Macarena (Original Version)');
  assert.equal(v.artist, 'Los del Río');
  assert.equal(v.confidence, 'likely');
  assert.ok(v.score < 0.85 && v.score > 0.4);
  assert.deepEqual(v.engines, ['shazam']);
  assert.equal(v.votes.length, 1);
  assert.equal(v.votes[0].agrees, true);
  assert.match(v.note, /Likely/);
});

test('fingerprint + an independent lyric engine is Verified but capped at 0.99', () => {
  const v = voteSongEnsemble([vote('shazam', MAC, 0.95), vote('lrclib', MAC, 0.8, { lyricMatch: 0.9 })])!;
  assert.equal(v.confidence, 'verified');
  assert.ok(v.score <= 0.99 && v.score >= 0.85, `score ${v.score}`);
  assert.deepEqual(v.engines.sort(), ['lrclib', 'shazam']);
  assert.equal(v.families.length, 2);
  assert.match(v.note, /Verified/);
  assert.ok(!/100\s*%/.test(v.note), 'never claims 100%');
  assert.ok(v.score < 1);
});

test('a wrong fingerprint loses to three independent lyric / catalogue engines naming the right song', () => {
  const v = voteSongEnsemble([
    vote('shazam', MAC, 0.95), // wrong song
    vote('lrclib', HEART, 0.85, { lyricMatch: 0.8 }),
    vote('netease', HEART, 0.7, { lyricMatch: 0.7 }),
    vote('itunes', HEART, 0.6),
  ])!;
  assert.equal(v.title, 'Heart Attack');
  assert.equal(v.artist, 'Demi Lovato');
  assert.equal(v.confidence, 'verified');
  const shazam = v.votes.find((x) => x.engine === 'shazam')!;
  assert.equal(shazam.agrees, false);
  assert.ok(v.engines.includes('lrclib') && v.engines.includes('itunes') && !v.engines.includes('shazam'));
  assert.equal(v.alternatives[0].title, 'Macarena (Original Version)');
  assert.ok(v.alternatives[0].score < v.score);
});

test('three Shazam configurations count as ONE family, not three', () => {
  const v = voteSongEnsemble([
    vote('shazam', MAC, 0.95),
    vote('shazam-speed', MAC, 0.9),
    vote('shazam-alt', MAC, 0.9),
  ])!;
  assert.equal(v.families.length, 1);
  assert.equal(v.confidence, 'likely', 'same family cannot verify itself');
  assert.equal(v.votes.length, 3);
});

test('a Shazam family that contradicts itself is down-weighted', () => {
  const v = voteSongEnsemble([
    vote('shazam', MAC, 0.9),
    vote('shazam-speed', HEART, 0.9),
    vote('lrclib', HEART, 0.6, { lyricMatch: 0.7 }),
  ])!;
  assert.equal(v.title, 'Heart Attack');
  const mac = v.votes.find((x) => x.engine === 'shazam')!;
  assert.equal(mac.agrees, false);
  const heartShazam = v.votes.find((x) => x.engine === 'shazam-speed')!;
  assert.ok(Math.abs(heartShazam.weight - 0.9 * 0.9 * 0.5) < 1e-6, `conflict weight ${heartShazam.weight}`);
});

test('one vote per engine: its most confident answer counts, the other stays out', () => {
  const v = voteSongEnsemble([
    vote('lrclib', MAC, 0.4),
    vote('lrclib', HEART, 0.9, { lyricMatch: 0.8 }),
    vote('deezer', HEART, 0.7),
  ])!;
  assert.equal(v.title, 'Heart Attack');
  assert.equal(v.votes.filter((x) => x.engine === 'lrclib').length, 1);
  assert.equal(v.confidence, 'verified');
});

test('lyrics that do not match what is sung lower the score', () => {
  const good = voteSongEnsemble([vote('itunes', MAC, 0.6), vote('lrclib', MAC, 0.7, { lyricMatch: 0.8 })])!;
  const bad = voteSongEnsemble([vote('itunes', MAC, 0.6), vote('lrclib', MAC, 0.7, { lyricMatch: 0.1 })])!;
  assert.ok(bad.score < good.score, `${bad.score} < ${good.score}`);
  assert.ok(bad.score < 0.6);
});

test('junk answers (file ids, "unknown") are ignored; filename hint alone is low confidence', () => {
  const v = voteSongEnsemble([
    { engine: 'itunes', title: 'a629469e-a8b7-d339-b242-9e85f861ca80', artist: '', confidence: 0.9 },
    { engine: 'genius', title: 'unknown', artist: '', confidence: 0.9 },
    vote('filename', MAC, 0.8),
  ])!;
  assert.equal(v.votes.length, 1);
  assert.equal(v.confidence, 'low');
  assert.ok(v.score <= 0.4);
});

test('votes for the same song with different punctuation / "feat." are grouped', () => {
  assert.equal(ensembleSongKey('Macarena (Original Version)', 'Los del Río'), 'macarena|losdelrio');
  assert.equal(ensembleSongKey('Macarena', 'Los del Río feat. Someone'), 'macarena|losdelrio');
  const v = voteSongEnsemble([
    vote('shazam', { title: 'Macarena', artist: 'Los del Río' }, 0.9),
    vote('itunes', { title: 'Macarena (Original Version)', artist: 'Los Del Rio' }, 0.7),
    vote('deezer', { title: 'Macarena', artist: 'Los del Río feat. Someone' }, 0.6),
  ])!;
  assert.equal(v.confidence, 'verified');
  assert.equal(v.votes.filter((x) => x.agrees).length, 3);
  // the fingerprint engine's spelling is the one shown
  assert.equal(v.title, 'Macarena');
});

test('pinned name is verified and score 1; metadata carried through', () => {
  const v = voteSongEnsemble([vote('shazam', MAC, 0.9, { coverArt: 'https://x/c.jpg', songSecAtWindow: 52.07, speed: 1, lrclibId: 123 })], { pinned: true })!;
  assert.equal(v.confidence, 'verified');
  assert.equal(v.score, 1);
  assert.equal(v.note, 'Pinned by you.');
  assert.equal(v.coverArt, 'https://x/c.jpg');
  assert.equal(v.songSecAtWindow, 52.07);
  assert.equal(v.lrclibId, 123);
});

test('describeEnsemble names tier, song and engines', () => {
  const v = voteSongEnsemble([vote('shazam', MAC, 0.9), vote('lrclib', MAC, 0.8)])!;
  const d = describeEnsemble(v);
  assert.match(d, /^Verified: Los del Río – Macarena \(Original Version\) \(Shazam, LRCLIB lyric search\)/);
  assert.match(describeEnsemble({ title: 'X', artist: '', confidence: 'low', engines: [] }), /Best guess/);
  assert.equal(describeEnsemble(null), 'Song not identified');
});
