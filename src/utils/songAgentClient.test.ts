import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeIdentifyPayload, readIdentifyStream } from './songAgentClient';

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(c) {
      for (const ch of chunks) c.enqueue(enc.encode(ch));
      c.close();
    },
  });
}

const IDENTITY = {
  title: 'River Runs',
  artist: 'The Example',
  confidence: 'verified',
  score: 0.9,
  method: 'web-lyrics',
  matchedLines: [{ heard: 'every widow holding on', published: 'Every window holding on' }],
  heardLineCount: 5,
  sources: ['https://lyrics.example.com/river'],
  note: 'Verified: 3 different sung lines match.',
};

test('identify stream: stage events reach the UI, the result event is returned (split across chunks)', async () => {
  const stages: string[] = [];
  const result = await readIdentifyStream(
    streamOf([
      ': stream-open\n\n',
      'event: stage\ndata: {"stage":"listening","label":"Listening…"}\n\n',
      ': keepalive\n\nevent: stage\ndata: {"stage":"verif',
      'ying","label":"Verifying (attempt 1 of 3)…"}\n\n',
      `event: result\ndata: ${JSON.stringify({ identity: IDENTITY, confirmed: true, transcript: 'x' })}\n\n`,
    ]),
    (stage, label) => stages.push(`${stage}:${label}`)
  );
  assert.deepEqual(stages, ['listening:Listening…', 'verifying:Verifying (attempt 1 of 3)…']);
  assert.equal(normalizeIdentifyPayload(result).identity?.title, 'River Runs');
});

test('identify stream: an error event throws with its status; a stream with no result is a retryable network error', async () => {
  await assert.rejects(readIdentifyStream(streamOf(['event: error\ndata: {"message":"quota","status":429}\n\n'])), (e: Error & { status?: number }) => e.status === 429 && /quota/.test(e.message));
  await assert.rejects(readIdentifyStream(streamOf([': keepalive\n\n'])), /Failed to fetch/);
});

test('identify payload: low confidence still has a title and is not "confirmed"; old payloads still work', () => {
  const low = normalizeIdentifyPayload({
    identity: { ...IDENTITY, confidence: 'low', method: 'audio-guess', matchedLines: [] } as never,
    confirmed: true, // the server's own flag can't upgrade a low-confidence identity
    verifiedLyrics: { source: 'web', plainLyrics: 'x', syncedLyrics: null },
  });
  assert.equal(low.song?.title, 'River Runs');
  assert.equal(low.confirmed, false);
  assert.equal(low.verifiedLyrics, null);
  assert.match(low.verification.message, /low confidence/i);

  const old = normalizeIdentifyPayload({ song: null, confirmed: false, transcript: 'abc' });
  assert.equal(old.identity, null);
  assert.equal(old.verification.status, 'not_identified');
  assert.equal(old.transcript, 'abc');

  const verified = normalizeIdentifyPayload({ identity: IDENTITY as never, officialLyrics: { source: 'web', text: 'Every window holding on' } });
  assert.equal(verified.confirmed, true);
  assert.equal(verified.officialLyrics?.source, 'web');
  assert.equal(verified.song?.source, 'web-lyrics');
});
