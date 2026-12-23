import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunksToTranscript } from './localWhisper';
import { transcriptToParsed } from './transcriptionModels';

test('on-device Whisper word chunks become timed words (missing ends filled, blanks dropped)', () => {
  const t = chunksToTranscript([
    { text: ' hold', timestamp: [1.0, 1.3] },
    { text: ' me', timestamp: [1.3, null] },
    { text: ' ', timestamp: [1.5, 1.6] },
    { text: ' close', timestamp: [1.6, 2.4] },
  ]);
  assert.equal(t.model, 'local-whisper');
  assert.deepEqual(t.words.map((w) => w.text), ['hold', 'me', 'close']);
  assert.equal(t.words[1].end, 1.6, 'a missing end runs to the next word');
  assert.ok(transcriptToParsed(t, {}).lines.length >= 1);
});
