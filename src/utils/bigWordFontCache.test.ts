import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// 2026-12-29: big words drawn with letters spread a word apart (PROMISE -> "P R O M I S E") until a reload.
// Cause: the big word's letter positions were measured while its font was still loading (the fallback
// face, much wider), cached, then drawn with the real narrow font. Every Primo v2 layout cache now keeps
// only measurements taken once the font's real faces are in.
test('Primo v2 never caches a layout measured with the fallback face (big words, verse rows, bar boxes)', () => {
  const src = fs.readFileSync('src/utils/canvasRenderer.ts', 'utf8');
  for (const cache of ['BIG_WORD_LAYOUT_CACHE', 'PRIMO_V2_ROW_PX_CACHE', 'VERSE_MEASURE_CACHE']) {
    const calls = src.split('\n').filter((l) => l.includes(`setBoundedCache(${cache},`));
    assert.ok(calls.length > 0, cache);
    for (const l of calls) assert.match(l, /if \(canvasFontReady\(/, `${cache}: ${l.trim()}`);
  }
  const fx = fs.readFileSync('src/utils/primoV2WordFx.ts', 'utf8');
  assert.match(fx, /if \(!canvasFontReady\([^\n]*\)\) return out;\n  BOX_CACHE\.set/);
});

test('a font added by hand (an uploaded font, Mickten) moves the font epoch, so layouts are measured again', async () => {
  const { bumpFontEpoch, fontEpoch } = await import('./fonts');
  const a = fontEpoch();
  bumpFontEpoch();
  assert.equal(fontEpoch(), a + 1);
  const src = fs.readFileSync('src/utils/canvasRenderer.ts', 'utf8');
  for (const k of ['bigWordCacheKey', 'verseCacheKey', 'fullKey']) assert.match(src, new RegExp(`const ${k} = \\\`\\$\\{fontEpoch\\(\\)\\}\\|`), k);
  assert.match(fs.readFileSync('src/utils/fontStore.ts', 'utf8'), /bumpFontEpoch\(\);/);
});
