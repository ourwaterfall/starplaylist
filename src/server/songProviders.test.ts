import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanShazamSamples, clearProviderCache, geniusLyrics, geniusSearch, lrclibVersions, shazamRecognize } from './songProviders.ts';
import { encodeSignatureUri, generateSignature } from '../utils/shazamSignature.ts';

const fx = (f: string) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'utils', '__fixtures__', f), 'utf8');

function tone(seed: number) {
  const a = new Int16Array(16000 * 6);
  for (let i = 0; i < a.length; i++) a[i] = Math.round(12000 * Math.sin((2 * Math.PI * (300 + seed * 37 + (i % 4000) / 20) * i) / 16000));
  return encodeSignatureUri(generateSignature(a));
}

function respond(json: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(typeof json === 'string' ? json : JSON.stringify(json), { status, headers: { 'content-type': typeof json === 'string' ? 'text/html' : 'application/json', ...headers } });
}

test('cleanShazamSamples keeps only valid signatures', () => {
  const good = { uri: tone(1), samplems: 6000, atSec: 3, speed: 1 };
  const out = cleanShazamSamples([good, { uri: 'data:x', samplems: 6000 }, { uri: good.uri.slice(0, -8) + 'AAAAAAAA', samplems: 6000 }, { ...good, samplems: 5 }]);
  assert.equal(out.length, 1);
});

test('Shazam: a wrong song (inconsistent skew) is passed over; the sped-up guess is accepted with its speed', async () => {
  clearProviderCache();
  const track = (title: string) => ({ title, subtitle: 'Artist', key: '1', images: {}, sections: [] });
  let n = 0;
  const f = (async (url: string, init?: RequestInit) => {
    assert.match(String(url), /amp\.shazam\.com\/discovery\/v5\/en-US\/US\/iphone\/-\/tag\//);
    assert.equal((init?.headers as Record<string, string>)['X-Shazam-Platform'], 'IPHONE');
    n++;
    if (n === 1) return respond({ matches: [{ timeskew: 0.013, frequencyskew: -0.0069 }], track: track('Wrong Song') });
    if (n === 2) return respond({ matches: [] });
    return respond({ matches: [{ timeskew: 0.0414, frequencyskew: 0.0414 }], track: track('Right Song') });
  }) as unknown as typeof fetch;
  const samples = [
    { uri: tone(1), samplems: 6000, atSec: 10, speed: 1 },
    { uri: tone(2), samplems: 6000, atSec: 40, speed: 1 },
    { uri: tone(3), samplems: 6000, atSec: 25, speed: 1.2 },
  ];
  const r = await shazamRecognize(f, samples, { spacingMs: 0 });
  assert.equal(r.match?.title, 'Right Song');
  assert.ok(Math.abs((r.match?.speed ?? 0) - 1.25) < 0.005);
  assert.equal(r.tried, 3);
});

test('Shazam: a 429 stops trying (rate limit is respected)', async () => {
  clearProviderCache();
  let n = 0;
  const f = (async () => (n++, respond({}, 429, { 'retry-after': '60' }))) as unknown as typeof fetch;
  const r = await shazamRecognize(f, [{ uri: tone(4), samplems: 6000, atSec: 0, speed: 1 }, { uri: tone(5), samplems: 6000, atSec: 9, speed: 1 }], { spacingMs: 0 });
  assert.equal(r.match, null);
  assert.equal(n, 1);
  assert.match(r.error || '', /rate limit/i);
});

test('Genius: token → official API; page lyrics extracted; blocked page → fallback reader', async () => {
  clearProviderCache();
  const seen: string[] = [];
  const f = (async (url: string, init?: RequestInit) => {
    seen.push(`${url} ${(init?.headers as Record<string, string>)?.Authorization || ''}`);
    if (String(url).startsWith('https://api.genius.com/search')) return respond({ response: { hits: [{ type: 'song', result: { id: 5, title: 'Twinkle', artist_names: 'Trad', url: 'https://genius.com/twinkle-lyrics' } }] } });
    if (String(url) === 'https://genius.com/twinkle-lyrics') return respond(fx('genius-song-page.html'));
    if (String(url) === 'https://genius.com/blocked-lyrics') return respond('<title>Just a moment...</title>', 403);
    return respond({}, 404);
  }) as unknown as typeof fetch;
  const hits = await geniusSearch(f, 'twinkle', 'tok');
  assert.equal(hits[0].id, 5);
  assert.match(seen[0], /Bearer tok$/);
  const lyr = await geniusLyrics(f, 'https://genius.com/twinkle-lyrics');
  assert.equal(lyr?.via, 'page');
  assert.ok(lyr?.text.startsWith('Twinkle, twinkle, little star'));
  const fb = await geniusLyrics(f, 'https://genius.com/blocked-lyrics', async () => '[Verse]\na\nb\nc\nd\ne');
  assert.equal(fb?.via, 'gemini-url-context');
  assert.equal(fb?.text, 'a\nb\nc\nd\ne');
  assert.equal(await geniusLyrics(f, 'https://evil.example.com/x'), null);
});

test('LRCLIB: get-cached / get / search with the app User-Agent; synced version first', async () => {
  clearProviderCache();
  const uas = new Set<string>();
  const f = (async (url: string, init?: RequestInit) => {
    uas.add((init?.headers as Record<string, string>)['User-Agent']);
    const u = String(url);
    if (u.includes('/get-cached?')) return respond({ code: 404 }, 404);
    if (u.includes('/get?')) return respond({ id: 10, trackName: 'Song', artistName: 'Band', duration: 200, plainLyrics: 'p' });
    if (u.includes('/search?')) return respond([{ id: 11, trackName: 'Song', artistName: 'Band', duration: 201, syncedLyrics: '[00:01.00] a' }, { id: 10, trackName: 'Song', artistName: 'Band', duration: 200, plainLyrics: 'p' }]);
    return respond({}, 404);
  }) as unknown as typeof fetch;
  const v = await lrclibVersions(f, { title: 'Song', artist: 'Band', durationSec: 200 });
  assert.deepEqual(v.map((t) => t.id), [11, 10]);
  assert.equal(uas.size, 1);
  assert.match([...uas][0], /starplaylist .*github\.com\/ourwaterfall\/starplaylist/);
});
