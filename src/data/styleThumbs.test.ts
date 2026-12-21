import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { libraryItems } from './styleLibrary';
import { styleThumbFile, styleThumbUrl, thumbPosterTime } from './styleThumbs';
import { exampleForStyle } from './styleLibrary';

test('every library style has a pre-rendered thumbnail (run scripts/style-thumbs/generate.mjs <id>)', () => {
  for (const item of libraryItems()) {
    const file = styleThumbFile(item.id);
    assert.ok(existsSync(file), `${item.id}: missing ${file}`);
    const kb = statSync(file).size / 1024;
    assert.ok(kb > 0.5 && kb < 80, `${item.id}: ${kb.toFixed(1)} KB thumbnail`);
  }
});

test('thumbnail urls are static files with a cache version', () => {
  assert.match(styleThumbUrl('kenn-v1'), /^\/style-thumbs\/kenn-v1\.webp\?v=\d+$/);
});

test('the thumbnail frame has words of the first example line on screen', () => {
  const { lyrics } = exampleForStyle('kenn-v1', 'card');
  const t = thumbPosterTime(lyrics);
  assert.ok(t > lyrics[0].start && t < lyrics[0].end, String(t));
});
