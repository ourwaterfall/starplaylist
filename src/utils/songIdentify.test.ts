import test from 'node:test';
import assert from 'node:assert/strict';
import {
  alignWords,
  correctTimedWords,
  correctTranscriptWithOfficial,
  decideSongIdentity,
  describeIdentity,
  heardLines,
  hookTitle,
  keepHeardBacking,
  matchedLinePairs,
  mergeOfficialIntoTimedLines,
  parseWebLyricCheck,
  pickSearchSnippets,
  runSongIdentification,
  type IdStage,
  type WebLyricCheck,
} from './songIdentify';

const OFFICIAL = [
  'Walking down the empty boulevard tonight',
  'Every window holding on to borrowed light',
  'I keep your number written on my hand',
  'Tell me something only you would understand',
  'Oh oh the river runs to you (runs to you)',
  'Oh oh the river runs to you',
].join('\n');

// what the audio pass "heard": a few misheard words
const HEARD = [
  'walking down the empty boulevard to night',
  'every widow holding on to borrowed light',
  'i keep your number written on my hand',
  'tell me something only you would under stand',
  'oh oh the river runs to you',
  'oh oh the river runs to you',
].join('\n');

const META = { groundingChunks: [{ web: { uri: 'https://lyrics.example.com/river' } }] };

test('heard lines are distinct, tag-free, in sung order; the hook is the most repeated line', () => {
  const h = heardLines(`[Chorus]\n${HEARD}\n(yeah)`);
  assert.equal(h.length, 5);
  assert.equal(h[0], 'walking down the empty boulevard to night');
  assert.equal(hookTitle(HEARD), 'Oh oh the river runs to you');
});

test('search snippets: several different sets of lines for retries', () => {
  const sets = pickSearchSnippets(HEARD, 3, 3);
  assert.ok(sets.length >= 2, 'at least two different snippet sets');
  const keys = sets.map((s) => s.join('|'));
  assert.equal(new Set(keys).size, keys.length);
  for (const s of sets) assert.ok(s.length >= 1 && s.length <= 3);
  assert.deepEqual(pickSearchSnippets(''), []);
});

test('grounded reply parsing: JSON in prose / code fences, placeholders are nothing, sources from grounding', () => {
  const text = 'Sure!\n```json\n{"title":"River Runs","artist":"The Example","lines":[{"heard":"every widow holding on to borrowed light","published":"Every window holding on to borrowed light"},{"heard":"x y z","published":null}]}\n```';
  const c = parseWebLyricCheck(text, META);
  assert.equal(c.title, 'River Runs');
  assert.equal(c.artist, 'The Example');
  assert.equal(c.pairs.length, 2);
  assert.equal(c.pairs[1].published, '');
  assert.deepEqual(c.sources, ['https://lyrics.example.com/river']);
  const unk = parseWebLyricCheck('{"title":"Unknown","artist":"unknown artist","lines":[]}', null);
  assert.equal(unk.title, '');
  assert.equal(unk.artist, '');
  assert.equal(parseWebLyricCheck('not json at all', null).title, '');
});

test('line matching: only real, distinct heard lines whose published line agrees count', () => {
  const heard = heardLines(HEARD);
  const check: WebLyricCheck = {
    title: 'River Runs',
    artist: 'The Example',
    sources: ['https://lyrics.example.com/river'],
    pairs: [
      { heard: 'every widow holding on to borrowed light', published: 'Every window holding on to borrowed light' },
      { heard: 'Every widow, holding on to borrowed light!', published: 'Every window holding on to borrowed light' }, // duplicate
      { heard: 'i keep your number written on my hand', published: 'I keep your number written on my hand' },
      { heard: 'walking down the empty boulevard to night', published: 'Some completely different words here now' }, // disagrees
      { heard: 'a line nobody sang at all', published: 'A line nobody sang at all' }, // not heard
    ],
  };
  const m = matchedLinePairs(check, heard);
  assert.equal(m.length, 2);
  assert.ok(m.every((p) => heard.includes(p.heard)));
});

test('decision: several distinct matching lines = verified; one = likely; none = low guess; never blank', () => {
  const heard = heardLines(HEARD);
  const pairs = heard.map((h, i) => ({ heard: h, published: OFFICIAL.split('\n')[i] }));
  const full: WebLyricCheck = { title: 'River Runs', artist: 'The Example', pairs, sources: ['https://lyrics.example.com/river'] };
  const v = decideSongIdentity({ transcript: HEARD, web: [{ check: full, matches: matchedLinePairs(full, heard), asked: 5 }] });
  assert.equal(v.confidence, 'verified');
  assert.equal(v.title, 'River Runs');
  assert.ok(v.matchedLines.length >= 3);
  assert.ok(v.sources.includes('https://lyrics.example.com/river'));

  const one: WebLyricCheck = { ...full, pairs: pairs.slice(2, 3) };
  const l = decideSongIdentity({ transcript: HEARD, web: [{ check: one, matches: matchedLinePairs(one, heard), asked: 1 }] });
  assert.equal(l.confidence, 'likely');

  // verified needs a web source too
  const noSrc = decideSongIdentity({ transcript: HEARD, web: [{ check: { ...full, sources: [] }, matches: matchedLinePairs(full, heard), asked: 5 }] });
  assert.notEqual(noSrc.confidence, 'verified');

  const guess = decideSongIdentity({ transcript: HEARD, candidates: [{ title: 'Some Guess', artist: 'Who', confidence: 0.6, origin: 'grounded-audio' }] });
  assert.equal(guess.confidence, 'low');
  assert.equal(guess.title, 'Some Guess');
  assert.match(describeIdentity(guess), /low confidence/i);

  const file = decideSongIdentity({ transcript: '', fileName: 'Artist Name - Real Song (Official Audio).mp3' });
  assert.equal(file.title, 'Real Song');
  assert.equal(file.method, 'filename');

  const hook = decideSongIdentity({ transcript: HEARD, fileName: 'SnapTik-dot-Tech-9c63c69a056118badeda3b32a0d55e30.mp4' });
  assert.equal(hook.method, 'heard-hook');
  assert.equal(hook.title, 'Oh oh the river runs to you');

  const nothing = decideSongIdentity({ transcript: '' });
  assert.ok(nothing.title.length > 0, 'never blank');
  assert.equal(nothing.confidence, 'low');

  const placeholders = decideSongIdentity({ transcript: '', candidates: [{ title: 'unknown', artist: 'unknown', confidence: 0.9, origin: 'audio' }] });
  assert.ok(placeholders.title && !/^unknown$/i.test(placeholders.title) ? true : placeholders.title === 'Unknown song');
});

test('LRCLIB-verified wins and is verified', () => {
  const id = decideSongIdentity({
    transcript: HEARD,
    lrclib: { title: 'River Runs', artist: 'The Example', source: 'LRCLIB', overlap: 0.8, sourceUrls: ['https://lrclib.net/api/get/1'] },
  });
  assert.equal(id.confidence, 'verified');
  assert.equal(id.method, 'lrclib');
});

test('word alignment: substitution, split mishearing, missing word', () => {
  const ops = alignWords(['to', 'night'], ['tonight']).map((o) => o.kind);
  assert.equal(ops.filter((k) => k === 'del').length, 1);
  const ok = alignWords(['a', 'b', 'c'], ['a', 'b', 'c']).every((o) => o.kind === 'match');
  assert.ok(ok);
});

test('timed correction keeps the audio timing: substitutions take the heard time, splits merge, missing words share', () => {
  const heard = [
    { text: 'every', start: 1, end: 1.3 },
    { text: 'widow', start: 1.3, end: 1.8 },
    { text: 'holding', start: 1.9, end: 2.3 },
  ];
  const sub = correctTimedWords(heard, ['Every', 'window', 'holding']);
  assert.deepEqual(sub.map((w) => w.text), ['Every', 'window', 'holding']);
  assert.deepEqual(sub.map((w) => [w.start, w.end]), [[1, 1.3], [1.3, 1.8], [1.9, 2.3]]);

  const split = correctTimedWords(
    [
      { text: 'boulevard', start: 5, end: 5.6 },
      { text: 'to', start: 5.7, end: 5.9 },
      { text: 'night', start: 5.9, end: 6.4 },
    ],
    ['boulevard', 'tonight']
  );
  assert.deepEqual(split.map((w) => w.text), ['boulevard', 'tonight']);
  assert.equal(split[1].end, 6.4, 'the merged word ends where the heard fragment ended');
  assert.ok(split[1].start >= 5.6 && split[1].start <= 5.9);

  const missing = correctTimedWords(
    [
      { text: 'runs', start: 3, end: 3.4 },
      { text: 'you', start: 3.6, end: 4 },
    ],
    ['runs', 'to', 'you']
  );
  assert.deepEqual(missing.map((w) => w.text), ['runs', 'to', 'you']);
  for (let i = 1; i < missing.length; i++) assert.ok(missing[i].start >= missing[i - 1].start, 'times stay in order');
  assert.equal(missing[0].start, 3);
  assert.equal(missing[2].end, 4);
});

test('merge official lyrics into timed lines: lines are never added, unmatched lines stay, blank text is refilled', () => {
  const lines = [
    { text: 'every widow holding on to borrowed light', start: 1, end: 3, words: 'every widow holding on to borrowed light'.split(' ').map((t, i) => ({ text: t, start: 1 + i * 0.25, end: 1.2 + i * 0.25 })) },
    { text: 'some ad lib nobody published', start: 4, end: 5, words: [] },
    { text: '', start: 6, end: 7, words: [{ text: 'tell', start: 6, end: 6.2 }, { text: 'me', start: 6.2, end: 6.4 }, { text: 'something', start: 6.4, end: 7 }] },
    { text: 'oh oh the river runs to you', start: 8, end: 10 },
  ];
  const r = mergeOfficialIntoTimedLines(lines, OFFICIAL);
  assert.equal(r.lines.length, lines.length);
  assert.equal(r.lines[0].text, 'Every window holding on to borrowed light');
  assert.equal(r.lines[0].words?.length, 7);
  assert.deepEqual(r.lines[0].words?.map((w) => w.start), lines[0].words!.map((w) => w.start), 'timings unchanged');
  assert.equal(r.lines[1].text, 'some ad lib nobody published', 'no published match: kept as heard');
  assert.ok(r.lines[2].text.length > 0, 'blank line text refilled from its sung words');
  // backing vocals in brackets that were not heard are not added
  assert.equal(r.lines[3].text, 'Oh oh the river runs to you');
  assert.ok(r.corrected >= 2);
});

test('backing vocals in brackets are kept only when heard', () => {
  assert.equal(keepHeardBacking('Oh oh the river runs to you (runs to you)', 'oh oh the river runs to you runs to you'), 'Oh oh the river runs to you (runs to you)');
  assert.equal(keepHeardBacking('Oh oh the river runs to you (runs to you)', 'oh oh the river runs to you'), 'Oh oh the river runs to you');
  assert.equal(keepHeardBacking('Hold me close (yeah yeah)', 'hold me close'), 'Hold me close');
});

test('plain transcript correction replaces matched rows only', () => {
  const r = correctTranscriptWithOfficial(`${HEARD}\nan unpublished ad lib line`, OFFICIAL);
  const rows = r.text.split('\n');
  assert.equal(rows.length, 7);
  assert.equal(rows[1], 'Every window holding on to borrowed light');
  assert.equal(rows[6], 'an unpublished ad lib line');
  assert.ok(r.replaced >= 3);
});

test('agent: LRCLIB fails, first web snippet misses, a retry with other lines verifies, then official words fix the transcript', async () => {
  const stages: IdStage[] = [];
  const asked: Array<{ lines: string[]; hint: unknown }> = [];
  const officialRows = OFFICIAL.split('\n');
  const out = await runSongIdentification(
    { fileName: 'SnapTik-dot-Tech-ded337e6fbe6ae9c39a54317deb2c311.mp4' },
    {
      listen: async () => ({ transcript: HEARD, candidates: [{ title: 'Wrong Song', artist: 'Nobody', confidence: 0.5, origin: 'grounded-audio' }], sources: [] }),
      verifyDatabase: async () => null,
      webLyricCheck: async (lines, hint) => {
        asked.push({ lines, hint });
        if (asked.length === 1) return { title: 'Wrong Song', artist: 'Nobody', pairs: lines.map((h) => ({ heard: h, published: '' })), sources: [] };
        return {
          title: 'River Runs',
          artist: 'The Example',
          pairs: lines.map((h) => {
            const best = officialRows.find((o) => o.toLowerCase().split(' ')[0] === h.toLowerCase().split(' ')[0]) || '';
            return { heard: h, published: best };
          }),
          sources: ['https://lyrics.example.com/river'],
        };
      },
      onStage: (s) => stages.push(s),
    }
  );
  assert.ok(asked.length >= 2, 'retried with different lines');
  assert.notDeepEqual(asked[0].lines, asked[1].lines);
  assert.equal(asked[1].hint, null, 'retries are not steered by the wrong guess');
  assert.equal(out.identity.title, 'River Runs');
  assert.equal(out.identity.confidence, 'verified');
  assert.ok(out.official && out.official.text.length > 0);
  assert.match(out.correctedTranscript, /Every window holding on to borrowed light/);
  assert.deepEqual([stages[0], stages[stages.length - 1]], ['listening', 'done']);
  assert.ok(stages.includes('verifying'));
});

test('agent: everything fails (or throws) and the title is still never blank', async () => {
  const out = await runSongIdentification(
    {},
    {
      listen: async () => {
        throw new Error('Gemini down');
      },
      verifyDatabase: async () => {
        throw new Error('LRCLIB down');
      },
      webLyricCheck: async () => null,
    }
  );
  assert.ok(out.identity.title);
  assert.equal(out.identity.confidence, 'low');
  const withLyrics = await runSongIdentification(
    { existingLyrics: 'oh oh the river runs to you\noh oh the river runs to you\nanother line here' },
    { listen: async () => ({ transcript: '', candidates: [], sources: [] }), verifyDatabase: async () => null, webLyricCheck: async () => null }
  );
  assert.equal(withLyrics.identity.title, 'Oh oh the river runs to you', 'searches from the lyrics already in the project');
});

test('agent: stops starting web attempts at the deadline', async () => {
  let t = 0;
  let calls = 0;
  await runSongIdentification(
    {},
    {
      listen: async () => ({ transcript: HEARD, candidates: [], sources: [] }),
      verifyDatabase: async () => null,
      webLyricCheck: async () => {
        calls++;
        t += 20_000;
        return null;
      },
      deadline: 30_000,
      now: () => t,
    }
  );
  assert.equal(calls, 1);
});
