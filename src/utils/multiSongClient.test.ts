/**
 * Multi-song scan orchestration (scanMultiSong) with a fake network and synthetic audio:
 * a 180 s file whose first 84 s is one "song" (one chord) and the rest another. The mocked
 * Shazam scan answers Macarena before 84 s and Heart Attack after it; the mocked ensemble votes
 * include one engine that disagrees. Checks sections, boundary, song-position mapping, lyrics
 * kept inside their own part, and that single-song audio is left alone.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { scanMultiSong, pickSpeedProbes, type DecodedAudioLike, type EngineStatusLike } from './multiSongClient.ts';

const SR = 16000;

function fakeAudio(seconds: number, splitSec: number): DecodedAudioLike {
  const n = Math.round(seconds * SR);
  const pcm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const first = t < splitSec;
    const [a, b, c] = first ? [220, 277.2, 329.6] : [196, 246.9, 293.7];
    pcm[i] = 0.22 * (Math.sin(2 * Math.PI * a * t) + Math.sin(2 * Math.PI * b * t) + Math.sin(2 * Math.PI * c * t));
  }
  return { numberOfChannels: 1, sampleRate: SR, duration: seconds, getChannelData: () => pcm };
}

function jsonResponse(obj: unknown, ok = true, status = 200) {
  const text = JSON.stringify(obj);
  return {
    ok,
    status,
    text: async () => text,
    json: async () => obj,
    arrayBuffer: async () => new ArrayBuffer(0),
  } as unknown as Response;
}

const calls: string[] = [];
function fakeFetch(splitSec: number): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push(url);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url === '/api/providers/shazam-scan') {
      const windows = (body.windows || []) as Array<{ windowIndex: number; atSec: number; samples: Array<{ speed?: number }> }>;
      return jsonResponse({
        windows: windows.map((w) => {
          const mac = w.atSec < splitSec;
          return {
            windowIndex: w.windowIndex,
            atSec: w.atSec,
            match: mac ? { title: 'Macarena', artist: 'Los del Río' } : { title: 'Heart Attack', artist: 'Demi Lovato' },
            offsetSec: mac ? 52 + w.atSec : 31 + (w.atSec - splitSec),
            speed: w.samples?.[0]?.speed || 1,
          };
        }),
        backoffMs: 0,
      });
    }
    if (url === '/api/song-ensemble/vote') {
      const title = String(body.title || '');
      const votes: unknown[] = [];
      const statuses: EngineStatusLike[] = [
        { engine: 'genius', ok: false, detail: 'no Genius token on this server', ms: 12 },
        { engine: 'gemini', ok: false, detail: 'Gemini listen is off on this server (no Gemini key)', ms: 0 },
      ];
      if (/macarena/i.test(title)) {
        votes.push({ engine: 'lrclib', title: 'Macarena', artist: 'Los del Río', confidence: 0.9, via: 'lyrics-search', lyricMatch: 0.82 });
        votes.push({ engine: 'itunes', title: 'Macarena', artist: 'Los del Río', confidence: 0.8, via: 'name-search' });
      } else if (/heart attack/i.test(title)) {
        votes.push({ engine: 'lrclib', title: 'Heart Attack', artist: 'Demi Lovato', confidence: 0.9, via: 'lyrics-search', lyricMatch: 0.8 });
        votes.push({ engine: 'netease', title: 'Heart Attack', artist: 'Demi Lovato', confidence: 0.85, via: 'lyrics-search', lyricMatch: 0.76 });
        // an engine that names the wrong song of the same name: must be recorded as disagreed
        votes.push({ engine: 'deezer', title: 'Heart Attack', artist: 'Trey Songz', confidence: 0.55, via: 'name-search' });
      } else {
        statuses.push({ engine: 'lrclib', ok: false, detail: 'no title to search', ms: 1 });
      }
      return jsonResponse({ votes, statuses });
    }
    if (url === '/api/song-ensemble/lyrics') {
      const title = String(body.title || '');
      if (!title) return jsonResponse({ lyrics: null });
      const synced = Array.from({ length: 12 }, (_, i) => ({ time: i * 5, text: `${title} line ${i + 1}` }));
      return jsonResponse({
        lyrics: { provider: 'lrclib', title, artist: String(body.artist || ''), syncedLyrics: synced.map((s) => `[${s.time}] ${s.text}`).join('\n'), plainLyrics: synced.map((s) => s.text).join('\n'), synced, lyricMatch: 0.8, durationSec: 60 },
      });
    }
    return jsonResponse({ error: 'not found' }, false, 404);
  }) as unknown as typeof fetch;
}

test('scanMultiSong: two songs in one file → two sections, each with its own lyrics in its own part', async () => {
  calls.length = 0;
  const stages: string[] = [];
  const res = await scanMultiSong({
    audioBuffer: fakeAudio(180, 84),
    fileName: 'Macarena x Heart Attack.mp3',
    heardLines: [
      { start: 4, text: 'dale a tu cuerpo alegria macarena' },
      { start: 90, text: 'puttin my defenses up cause i dont wanna fall in love' },
    ],
    onStage: (s) => stages.push(s),
    fetchFn: fakeFetch(84),
  });
  assert.equal(res.singleSong, false);
  assert.equal(res.sections.length, 2);
  assert.equal(res.sections[0].title, 'Macarena');
  assert.equal(res.sections[0].artist, 'Los del Río');
  assert.equal(res.sections[1].title, 'Heart Attack');
  assert.equal(res.sections[1].artist, 'Demi Lovato');
  // boundary sits where the windows switch over, between 78 s and 91 s
  assert.equal(res.sections[0].start, 0);
  assert.equal(res.sections[1].end, 180);
  assert.equal(res.sections[0].end, res.sections[1].start);
  assert.ok(res.sections[0].end > 78 && res.sections[0].end < 91, `boundary ${res.sections[0].end}`);
  // verdicts: verified by fingerprint + lyric/catalogue engines; the wrong engine is down-weighted, not hidden
  assert.equal(res.sections[0].verdict?.confidence, 'verified');
  assert.ok(res.sections[0].verdict!.score <= 0.99 && res.sections[0].verdict!.score > 0.8);
  assert.ok(res.sections[0].votes!.some((v) => v.engine === 'shazam' && v.agrees));
  assert.ok(res.sections[0].votes!.some((v) => v.engine === 'lrclib' && v.agrees));
  const wrong = res.sections[1].votes!.find((v) => v.engine === 'deezer');
  assert.ok(wrong && wrong.agrees === false, 'the disagreeing engine is listed as disagreed');
  assert.ok(wrong!.weight < wrong!.baseWeight, 'a disagreeing engine is down-weighted');
  assert.equal(res.sections[1].verdict?.confidence, 'verified');
  assert.ok(res.sections[1].statuses!.some((s) => s.engine === 'genius' && !s.ok));
  assert.ok(res.statuses.some((s) => s.engine === 'gemini' && !s.ok));
  // song position at each section start comes from the fingerprint offset
  assert.ok(Math.abs((res.sections[0].songSecAtStart ?? -1) - 52) < 0.6, `mac song offset ${res.sections[0].songSecAtStart}`);
  assert.ok(Math.abs((res.sections[1].songSecAtStart ?? -1) - 31) < 0.6, `heart song offset ${res.sections[1].songSecAtStart}`);
  // lyrics: both songs on one timeline, each only inside its own section
  assert.ok(res.lyrics.length >= 4);
  assert.ok(res.lyrics.some((l) => /^Macarena line/.test(l.text)));
  assert.ok(res.lyrics.some((l) => /^Heart Attack line/.test(l.text)));
  for (const l of res.lyrics) {
    const sec = l.songSectionId === 'sec-1' ? res.sections[0] : res.sections[1];
    assert.ok(l.start >= sec.start - 0.01 && l.end <= sec.end + 0.01, `line "${l.text}" [${l.start},${l.end}] outside ${sec.id} [${sec.start},${sec.end}]`);
    assert.equal(l.songTitle, sec.title);
  }
  for (let i = 1; i < res.lyrics.length; i++) assert.ok(res.lyrics[i].start >= res.lyrics[i - 1].end - 0.002, 'lines never overlap');
  // the scan spoke to the app's own server routes only
  assert.ok(calls.every((u) => u.startsWith('/api/')));
  assert.ok(calls.includes('/api/providers/shazam-scan') && calls.includes('/api/song-ensemble/vote') && calls.includes('/api/song-ensemble/lyrics'));
  assert.ok(stages.length >= 3 && stages.some((s) => /songs found/.test(s)), stages.join(' | '));
});

test('scanMultiSong: one song in the file → singleSong, no lyrics returned (existing lyrics stay)', async () => {
  const res = await scanMultiSong({ audioBuffer: fakeAudio(60, 999), fetchFn: fakeFetch(999) });
  assert.equal(res.singleSong, true);
  assert.equal(res.sections.length, 1);
  assert.equal(res.sections[0].title, 'Macarena');
  assert.equal(res.sections[0].start, 0);
  assert.equal(res.sections[0].end, 60);
  assert.equal(res.lyrics.length, 0, 'single-song audio never replaces the project lyrics');
  assert.ok((res.sections[0].lyricLineCount ?? 0) > 0, 'its lyrics are still fetched for the report');
});

/**
 * Shazam as it behaves on a sped-up (nightcore) two-song file: a sample only matches when its speed
 * matches the file's own speed — the as-uploaded samples of the sped-up half match nothing (or, in
 * `nightcore`, the sped-up re-upload of the second song by another channel: same title, artist
 * "luvletter"). Everything else is the same fake network as above.
 */
function speedFetch(splitSec: number, fileSpeed: number, opts: { nightcore?: boolean } = {}) {
  const log: Array<{ windows: Array<{ windowIndex: number; atSec: number; samples: Array<{ speed?: number }> }> }> = [];
  const voteBodies: Array<Record<string, unknown>> = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url === '/api/providers/shazam-scan') {
      log.push(body);
      return jsonResponse({
        windows: (body.windows || []).map((w: { windowIndex: number; atSec: number; samples?: Array<{ speed?: number }> }) => {
          const mac = w.atSec < splitSec;
          const samples = w.samples || [];
          const good = samples.find((s) => Math.abs((s.speed || 1) - fileSpeed) < 0.02);
          if (!good) {
            if (opts.nightcore && !mac && samples.some((s) => (s.speed || 1) === 1)) {
              return { windowIndex: w.windowIndex, atSec: w.atSec, match: { title: 'Heart Attack', artist: 'luvletter' }, offsetSec: 12, speed: 1 };
            }
            return { windowIndex: w.windowIndex, atSec: w.atSec, match: null, error: 'no match' };
          }
          return {
            windowIndex: w.windowIndex,
            atSec: w.atSec,
            match: mac ? { title: 'Macarena (Original Version)', artist: 'Los del Río' } : { title: 'Heart Attack', artist: 'Demi Lovato' },
            offsetSec: mac ? 52 : 31,
            speed: fileSpeed,
          };
        }),
        backoffMs: 0,
      });
    }
    if (url === '/api/song-ensemble/vote') {
      voteBodies.push(body);
      const title = String(body.title || '');
      const votes: unknown[] = /macarena/i.test(title)
        ? [
            { engine: 'lrclib', title: 'Macarena (Original Version)', artist: 'Los del Río', confidence: 0.9, via: 'lyrics-search', lyricMatch: 0.82 },
            { engine: 'itunes', title: 'Macarena (Original Version)', artist: 'Los del Río', confidence: 0.8, via: 'name-search' },
          ]
        : /heart attack/i.test(title)
          ? [
              { engine: 'lrclib', title: 'Heart Attack', artist: 'Demi Lovato', confidence: 0.9, via: 'lyrics-search', lyricMatch: 0.8 },
              { engine: 'netease', title: 'Heart Attack', artist: 'Demi Lovato', confidence: 0.85, via: 'lyrics-search', lyricMatch: 0.76 },
            ]
          : [];
      return jsonResponse({ votes, statuses: [] as EngineStatusLike[] });
    }
    if (url === '/api/song-ensemble/lyrics') {
      const title = String(body.title || '');
      const synced = Array.from({ length: 12 }, (_, i) => ({ time: i * 5, text: `${title} line ${i + 1}` }));
      return jsonResponse({ lyrics: { provider: 'lrclib', title, artist: String(body.artist || ''), syncedLyrics: '', plainLyrics: synced.map((s) => s.text).join('\n'), synced, lyricMatch: 0.8, durationSec: 60 } });
    }
    return jsonResponse({ error: 'not found' }, false, 404);
  }) as unknown as typeof fetch;
  return { fn, log, voteBodies };
}

test('pickSpeedProbes: the middle of the longest run of missed windows, then the second-longest run', () => {
  const w = (index: number) => ({ index, atSec: index * 10, sampleSec: 12 });
  // windows 0-4 missed, 5 matched, 6-8 missed: two runs, one probe each (the middle of the run)
  const probes = pickSpeedProbes([w(0), w(1), w(2), w(3), w(4), w(6), w(7), w(8)]);
  assert.deepEqual(probes.map((p) => p.index), [2, 7]);
  // one single run of missed windows → one probe
  assert.deepEqual(pickSpeedProbes([w(0), w(1), w(2), w(3), w(4), w(5), w(6), w(7)]).map((p) => p.index), [3]);
  assert.deepEqual(pickSpeedProbes([]), []);
});

test('scanMultiSong: sped-up two-song file → the speed is found once, every window is re-tagged, both songs are found', async () => {
  // 1.15x nightcore medley: the as-uploaded samples match NOTHING (this is what used to leave a
  // whole song unrecognised and the file reported as one song).
  const net = speedFetch(84, 1.15);
  const res = await scanMultiSong({ audioBuffer: fakeAudio(180, 84), fileName: 'nightcore mix.mp3', fetchFn: net.fn });
  assert.equal(res.recognised, true);
  assert.equal(res.singleSong, false);
  assert.equal(res.sections.length, 2, `sections: ${res.sections.map((s) => `${s.title}/${s.artist} ${s.start}-${s.end}`).join(' | ')}`);
  assert.equal(res.sections[0].title, 'Macarena (Original Version)');
  assert.equal(res.sections[0].artist, 'Los del Río');
  assert.equal(res.sections[1].title, 'Heart Attack');
  assert.equal(res.sections[1].artist, 'Demi Lovato');
  assert.equal(res.sections[0].start, 0);
  assert.equal(res.sections[1].end, 180);
  assert.equal(res.sections[0].end, res.sections[1].start);
  assert.ok(Math.abs(res.sections[0].end - 84) < 10, `boundary ${res.sections[0].end}`);
  // every window carries the speed-corrected tag
  const tagged = res.windows.filter((w) => w.song);
  assert.ok(tagged.length >= 12, `${tagged.length} windows named`);
  assert.ok(tagged.every((w) => Math.abs((w.song!.speed ?? 1) - 1.15) < 0.03), 'all windows named at the file speed');
  // the speed was discovered with ONE request trying every edit speed on one window, not window by window
  const multiSpeed = net.log.filter((r) => r.windows.some((w) => new Set((w.samples || []).map((s) => s.speed)).size >= 3));
  assert.equal(multiSpeed.length, 1, 'exactly one speed-discovery request');
  assert.ok(net.log.length <= 6, `${net.log.length} Shazam requests`);
  // each part has its own lyrics, inside its own time range
  assert.ok(res.lyrics.some((l) => /^Macarena/.test(l.text) && l.songSectionId === 'sec-1'));
  assert.ok(res.lyrics.some((l) => /^Heart Attack/.test(l.text) && l.songSectionId === 'sec-2'));
  for (const l of res.lyrics) {
    const sec = res.sections.find((s) => s.id === l.songSectionId)!;
    assert.ok(l.start >= sec.start - 0.01 && l.end <= sec.end + 0.01, `line "${l.text}" outside ${sec.id}`);
  }
  // the medley's file name cannot vote on which song a part is
  assert.ok(net.voteBodies.length === 2);
  assert.ok(net.voteBodies.every((b) => Array.isArray(b.skip) && (b.skip as string[]).includes('filename')));
});

test('scanMultiSong: a part matched at its own speed to a re-upload of the song is re-tagged at the file speed (no third "song")', async () => {
  const net = speedFetch(84, 1.15, { nightcore: true });
  const res = await scanMultiSong({ audioBuffer: fakeAudio(180, 84), fileName: 'medley.mp3', fetchFn: net.fn });
  assert.equal(res.sections.length, 2, `sections: ${res.sections.map((s) => `${s.title}/${s.artist} ${s.start}-${s.end}`).join(' | ')}`);
  assert.equal(res.sections[0].title, 'Macarena (Original Version)');
  assert.equal(res.sections[1].title, 'Heart Attack');
  assert.equal(res.sections[1].artist, 'Demi Lovato', 'the corrected tag names the actual song, not the re-upload channel');
  assert.ok(res.sections.every((s) => s.artist !== 'luvletter'));
});

test('scanMultiSong: nothing recognised at all → sections [], recognised false (the app must leave the project alone)', async () => {
  const silent = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === '/api/providers/shazam-scan') {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      return jsonResponse({ windows: (body.windows || []).map((w: { windowIndex: number; atSec: number }) => ({ windowIndex: w.windowIndex, atSec: w.atSec, match: null, error: 'no match' })), backoffMs: 0 });
    }
    return jsonResponse({ error: 'not found' }, false, 404);
  }) as unknown as typeof fetch;
  const res = await scanMultiSong({ audioBuffer: fakeAudio(120, 60), fetchFn: silent });
  assert.equal(res.sections.length, 0);
  assert.equal(res.recognised, false);
  assert.equal(res.singleSong, true);
  assert.equal(res.lyrics.length, 0);
  assert.ok(res.windows.length >= 8, 'the windows are still reported, with their errors');
  assert.ok(res.windows.every((w) => !w.song && w.error));
});

test('scanMultiSong: normal-speed file whose second half Shazam rate-limited on the first pass → those windows are retried, both songs found', async () => {
  // Shazam answers the first windows, then asks to slow down: the rest come back as errors. Before,
  // those windows stayed unanswered and were handed to the first song, so the file was reported as
  // ONE song (the normal-speed case the user hit). Now they are asked again after the wait.
  const sleepMs: number[] = [];
  const scanRequests: Array<Array<{ windowIndex: number; atSec: number }>> = [];
  let firstScan = true;
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url === '/api/providers/shazam-scan') {
      const windows = (body.windows || []) as Array<{ windowIndex: number; atSec: number }>;
      scanRequests.push(windows);
      if (firstScan) {
        firstScan = false;
        return jsonResponse({
          windows: windows.map((w) =>
            w.atSec < 84
              ? { windowIndex: w.windowIndex, atSec: w.atSec, match: { title: 'Macarena', artist: 'Los del Río' }, offsetSec: 52, speed: 1 }
              : { windowIndex: w.windowIndex, atSec: w.atSec, match: null, error: 'Shazam asked to slow down (4 s)' }
          ),
          backoffMs: 4000,
        });
      }
      return jsonResponse({
        windows: windows.map((w) => ({
          windowIndex: w.windowIndex,
          atSec: w.atSec,
          match: w.atSec < 84 ? { title: 'Macarena', artist: 'Los del Río' } : { title: 'Heart Attack', artist: 'Demi Lovato' },
          offsetSec: w.atSec < 84 ? 52 : 31,
          speed: 1,
        })),
        backoffMs: 0,
      });
    }
    if (url === '/api/song-ensemble/vote') {
      const title = String(body.title || '');
      const votes = /macarena/i.test(title)
        ? [{ engine: 'lrclib', title: 'Macarena', artist: 'Los del Río', confidence: 0.9, via: 'lyrics-search', lyricMatch: 0.82 }]
        : [{ engine: 'lrclib', title: 'Heart Attack', artist: 'Demi Lovato', confidence: 0.9, via: 'lyrics-search', lyricMatch: 0.8 }];
      return jsonResponse({ votes, statuses: [] });
    }
    if (url === '/api/song-ensemble/lyrics') {
      const title = String(body.title || '');
      const synced = Array.from({ length: 12 }, (_, i) => ({ time: i * 5, text: `${title} line ${i + 1}` }));
      return jsonResponse({ lyrics: { provider: 'lrclib', title, artist: String(body.artist || ''), syncedLyrics: '', plainLyrics: synced.map((s) => s.text).join('\n'), synced, lyricMatch: 0.8 } });
    }
    return jsonResponse({ error: 'not found' }, false, 404);
  }) as unknown as typeof fetch;

  const res = await scanMultiSong({ audioBuffer: fakeAudio(180, 84), fileName: 'two songs.mp3', fetchFn: fn, sleepFn: async (ms) => void sleepMs.push(ms) });
  assert.equal(res.singleSong, false);
  assert.equal(res.sections.length, 2, `sections: ${res.sections.map((s) => `${s.title} ${s.start}-${s.end}`).join(' | ')}`);
  assert.equal(res.sections[0].title, 'Macarena');
  assert.equal(res.sections[1].title, 'Heart Attack');
  assert.ok(res.sections[0].end > 70 && res.sections[0].end < 95, `boundary ${res.sections[0].end}`);
  // the failed windows were asked again in ONE follow-up request, after waiting for Shazam
  assert.equal(scanRequests.length >= 2, true);
  const retried = scanRequests[1];
  assert.ok(retried.length >= 4 && retried.every((w) => w.atSec >= 84), `retried windows: ${retried.map((w) => w.atSec).join(',')}`);
  assert.deepEqual(sleepMs, [4000], 'waited exactly what Shazam asked for');
  assert.ok(res.windows.every((w) => Boolean(w.song)), 'every window ended up recognised');
});
