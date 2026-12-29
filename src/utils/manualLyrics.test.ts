/**
 * Manual lyrics (paste the full lyrics -> the agent times every word to the vocals, verifies them
 * against the singing, completes them and reports a quality score): the parser, the seed timing,
 * the "exact pasted words" enforcement, and the full client orchestration on mocks (AI word timing,
 * on-device precision, the Lyrics Review agent over SSE, and the AI-review-unavailable path).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adoptPastedLines, applyPastedWords, manualSeedLines, parseManualLyrics } from './manualLyrics';
import { runManualLyricsSync, type ManualLyricsRun } from './manualLyricsClient';
import { runLyricsReview, type ReviewEvent, type ReviewReport } from '../server/lyricsReview';
import { LyricsReviewError } from './lyricsReviewClient';
import { initialReviewState, reduceReviewEvent, reviewStepsFor, MANUAL_LYRICS_STEPS } from './lyricsReviewState';
import { flattenWords, verifyLyrics, type ReviewFix, type ReviewLine } from './lyricsReview';
import type { LyricsReviewOutcome, LyricsReviewRun } from './lyricsReviewClient';

const PASTED = `[Verse 1]
Hold on to the light (x2)
We are dancing in the dark

[Chorus]
Turn it up, turn it up
Never let it fade`;

const PLAIN = ['Hold on to the light', 'Hold on to the light', 'We are dancing in the dark', 'Turn it up, turn it up', 'Never let it fade'];
const WORDS = PLAIN.join(' ').split(/\s+/);

/** Heard timing for the lines: every word 0.4 s long, back to back from `from`. */
function timedLines(texts: string[], from = 2, per = 0.4): Array<{ text: string; start: number; end: number; words: Array<{ text: string; start: number; end: number }> }> {
  let t = from;
  return texts.map((text) => {
    const toks = text.split(/\s+/).filter(Boolean);
    const words = toks.map((w) => {
      const s = t;
      t += per;
      return { text: w, start: Math.round(s * 1000) / 1000, end: Math.round((s + per * 0.75) * 1000) / 1000 };
    });
    return { text, start: words[0].start, end: words[words.length - 1].end, words };
  });
}

const fakeBuffer = { numberOfChannels: 1, sampleRate: 16000, length: 16000, duration: 60, getChannelData: () => new Float32Array(16) } as unknown as AudioBuffer;

/* ---------------------------------------------- parser ---------------------------------------------- */

test('parseManualLyrics: keeps the exact words, writes out repeat marks, labels sections, drops timestamps', () => {
  const p = parseManualLyrics(PASTED);
  assert.deepEqual(p.lines.map((l) => l.text), PLAIN);
  assert.deepEqual(p.lines.map((l) => l.section), ['Verse 1', 'Verse 1', 'Verse 1', 'Chorus', 'Chorus']);
  assert.equal(p.stats.lines, 5);
  assert.equal(p.stats.words, WORDS.length);
  assert.equal(p.stats.sections, 2);
  assert.equal(p.stats.repeatsExpanded, 1, 'the "(x2)" line was written out');
  assert.equal(p.stats.headersSkipped, 2);
  assert.equal(p.text, PLAIN.join('\n'));
  assert.ok(p.warnings.some((w) => /repeat marks/.test(w)));
  assert.ok(p.warnings.some((w) => /section header/.test(w)));
});

test('parseManualLyrics: LRC timestamps are removed, punctuation/casing kept, ad-libs and headers of any kind work', () => {
  const p = parseManualLyrics('[00:12.34] Hello, World!\r\n[00:15.00] (oh yeah)  it\'s   me\r\n[Verse 1: Drake]\r\nAin\'t no stopping\r\n\r\nBridge:\r\n♪\r\nHold me now');
  assert.deepEqual(p.lines.map((l) => l.text), ['Hello, World!', "(oh yeah) it's me", "Ain't no stopping", 'Hold me now']);
  assert.deepEqual(p.lines.map((l) => l.section), [undefined, undefined, 'Verse 1', 'Bridge']);
  assert.equal(p.stats.timestampsStripped, 2);
  assert.equal(p.stats.dropped, 1, '"♪" is not a sung line');
});

test('parseManualLyrics: an empty paste has no lines and no warnings', () => {
  const p = parseManualLyrics('   \n\n  ');
  assert.equal(p.lines.length, 0);
  assert.equal(p.stats.words, 0);
  assert.equal(p.text, '');
  assert.equal(p.warnings.length, 0);
});

/* ----------------------------------------------- seed ----------------------------------------------- */

test('manualSeedLines: without audio analysis every line is placed in order inside the clip', () => {
  const parsed = parseManualLyrics(PASTED);
  const lines = manualSeedLines(parsed, null, 30, { idPrefix: 't' });
  assert.equal(lines.length, 5);
  assert.deepEqual(lines.map((l) => l.text), PLAIN);
  assert.equal(lines[3].section, 'Chorus');
  assert.ok(lines.every((l, i) => l.id.startsWith('t') && l.words.length === PLAIN[i].split(' ').length));
  for (let i = 0; i < lines.length; i++) {
    assert.ok(lines[i].start >= 0 && lines[i].end <= 30.001, 'inside the clip');
    assert.equal(lines[i].words[0].start, lines[i].start);
    assert.equal(lines[i].words[lines[i].words.length - 1].end, lines[i].end);
    if (i) assert.ok(lines[i].start >= lines[i - 1].end - 0.01, 'lines stay in order');
  }
});

test('manualSeedLines: with vocal analysis the lines land on the singing', () => {
  // two sung phrases: 2..8 s and 14..20 s, silence between
  const hop = 0.1;
  const energy = new Float32Array(300);
  for (let f = 20; f < 80; f++) energy[f] = 1;
  for (let f = 140; f < 200; f++) energy[f] = 1;
  const analysis = { hopSec: hop, activeThreshold: 0.5, energy, onsets: [] };
  const parsed = parseManualLyrics('first line here\nsecond line here\nthird line here\nfourth line here');
  const lines = manualSeedLines(parsed, analysis, 30, { idPrefix: 'v' });
  assert.equal(lines.length, 4);
  assert.ok(lines[0].start >= 1.9 && lines[0].start < 8.2, `first line on the first phrase (${lines[0].start})`);
  assert.ok(lines[3].start >= 13.9 && lines[3].end <= 20.2, `last line on the second phrase (${lines[3].start}-${lines[3].end})`);
  assert.ok(lines.every((l, i) => i === 0 || l.start >= lines[i - 1].start));
});

/* ------------------------------------- the exact pasted words win ------------------------------------ */

test('applyPastedWords: the heard timing times the pasted words exactly, extras the sheet lacks are dropped', () => {
  // the AI misheard a few words and sang an extra echo line the pasted sheet does not have
  const heard = timedLines(['Hold on to the light', 'Hold on to the light', 'We are dancing in the dark', 'Turn it up, turn it up', 'Never let it fade', 'fade away'], 2, 0.4);
  heard[2].words[1].text = 'or';
  heard[3].words[1].text = 'it';
  const r = applyPastedWords(heard, PLAIN, 30);
  assert.ok(r, 'the mapping is trusted');
  assert.equal(r!.lines.length, PLAIN.length, 'one line per pasted line, the echo line is dropped');
  assert.deepEqual(r!.lines.map((l) => l.text), PLAIN);
  assert.deepEqual(r!.lines.flatMap((l) => l.words.map((w) => w.text)), WORDS);
  assert.ok(r!.matched >= 0.9, `matched ${r!.matched}`);
  // the times come from the hearing (the first word of the song starts where it was sung)
  assert.equal(r!.lines[0].start, 2);
  assert.equal(r!.lines[0].words[0].start, 2);
  for (const l of r!.lines) for (const w of l.words) assert.ok(w.end > w.start && w.start >= 1.9 && w.end <= 30);
});

test('applyPastedWords: nothing in common with the hearing -> null (the caller falls back to device timing)', () => {
  const heard = timedLines(['completely different words', 'nothing like the sheet at all'], 1, 0.4);
  assert.equal(applyPastedWords(heard, PLAIN, 30), null);
  assert.equal(applyPastedWords([], PLAIN, 30), null);
});

test('adoptPastedLines: keeps the pasted ids, text and sections and only takes the times', () => {
  const parsed = parseManualLyrics(PASTED);
  const seed = manualSeedLines(parsed, null, 30, { idPrefix: 's' });
  const timed = timedLines(PLAIN, 3, 0.5).map((l, i) => ({ ...l, text: i === 0 ? 'HOLD ON' : l.text }));
  const out = adoptPastedLines(timed, seed, 30);
  assert.ok(out);
  assert.deepEqual(out!.map((l) => l.id), seed.map((l) => l.id));
  assert.deepEqual(out!.map((l) => l.text), PLAIN);
  assert.equal(out![3].section, 'Chorus');
  assert.equal(out![0].start, 3);
  assert.deepEqual(out![0].words.map((w) => w.text), ['Hold', 'on', 'to', 'the', 'light']);
  // wrong word count per line -> refused
  const short = timedLines(PLAIN, 3, 0.5).map((l, i) => (i === 0 ? { ...l, words: l.words.slice(0, 2) } : l));
  assert.equal(adoptPastedLines(short, seed, 30), null);
  assert.equal(adoptPastedLines(timed.slice(0, 3), seed, 30), null);
});

/* ------------------------------------------- the agent ------------------------------------------- */

function makeReport(lines: ReviewLine[], durationSec: number, extra: Partial<ReviewReport> = {}): ReviewReport {
  const verify = verifyLyrics(lines, { durationSec });
  return {
    ok: verify.ok,
    completeness: 1,
    completenessBefore: null,
    timingConfidence: verify.timingConfidence,
    timingConfidenceBefore: 0,
    wordsBefore: 0,
    wordsAfter: verify.totalWords,
    fixes: [],
    rounds: 1,
    windowsHeard: 0,
    reference: { source: 'official lyrics', usable: true },
    finalCheck: { ran: true, issues: [] },
    verify,
    remaining: verify.problems,
    lines,
    durationMs: 5,
    ...extra,
  };
}

/** The AI word-timing pass: the pasted lines timed as heard, or a failure. */
function refineFetch(opts: { fail?: string } = {}) {
  const forms: FormData[] = [];
  const impl = (async (url: unknown, init?: RequestInit) => {
    assert.match(String(url), /\/api\/refine-timing$/);
    forms.push(init?.body as FormData);
    if (opts.fail) return new Response(JSON.stringify({ error: opts.fail, code: 'no_key' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
    return new Response(JSON.stringify({ result: { lines: timedLines(PLAIN, 2, 0.4) }, lrclib: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { impl, forms };
}

/** On-device precision alignment: nudges every word 30 ms later (as if it snapped them to the voice). */
const precisionMock = (async (_b: unknown, lines: ReviewLine[]) => ({
  lines: lines.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w, start: w.start + 0.03, end: w.end + 0.03 })) })),
  report: {},
})) as unknown as NonNullable<ManualLyricsRun['precision']>;

function baseRun(over: Partial<ManualLyricsRun> = {}): { run: ManualLyricsRun; events: ReviewEvent[] } {
  const events: ReviewEvent[] = [];
  const run: ManualLyricsRun = {
    text: PASTED,
    audioBuffer: fakeBuffer,
    durationSec: 30,
    title: 'Test Song',
    artist: 'Tester',
    beforeLines: [],
    onEvent: (e) => events.push(e),
    fetchImpl: refineFetch().impl,
    encode: async () => new Blob([new Uint8Array(44)], { type: 'audio/wav' }),
    precision: precisionMock,
    analyze: () => null,
    authHeaders: async () => ({}),
    ...over,
  };
  return { run, events };
}

test('runManualLyricsSync: pasted words -> AI word timing -> device precision -> verified, ready report', async () => {
  let reviewRun: LyricsReviewRun | null = null;
  const reviewMock = (async (r: LyricsReviewRun): Promise<LyricsReviewOutcome> => {
    reviewRun = r;
    r.onEvent({ type: 'step', id: 'reference', status: 'active', label: 'Preparing the clip audio…' });
    r.onEvent({ type: 'step', id: 'compare', status: 'active', label: 'Comparing…' });
    r.onEvent({ type: 'log', text: 'Every word you pasted is present, in order.', tone: 'ok' });
    r.onEvent({ type: 'step', id: 'compare', status: 'done', label: 'Every word present' });
    const report = makeReport(r.lines, r.durationSec);
    r.onEvent({ type: 'verify', report: report.verify, round: 2 });
    r.onEvent({ type: 'report', report });
    return { lines: r.lines, fixes: [], report };
  }) as unknown as NonNullable<ManualLyricsRun['review']>;
  const { impl: fetchImpl, forms } = refineFetch();
  const { run, events } = baseRun({ fetchImpl, review: reviewMock, vocalPhrases: [{ start: 1.8, end: 12.85 }] });

  const out = await runManualLyricsSync(run);

  // the AI word-timing request carried the pasted lines exactly
  assert.equal(forms.length, 1);
  assert.equal(forms[0].get('lyricsText'), PLAIN.join('\n'));
  assert.equal(forms[0].get('quality'), 'precise');
  assert.deepEqual((JSON.parse(String(forms[0].get('linesJson'))) as Array<{ text: string; section?: string }>).map((l) => l.text), PLAIN);
  // the review agent verified against the pasted lyrics
  assert.ok(reviewRun);
  assert.equal((reviewRun as LyricsReviewRun).officialLyrics, PLAIN.join('\n'));

  assert.equal(out.verifiedBy, 'gemini');
  assert.deepEqual(out.lines.map((l) => l.text), PLAIN);
  assert.deepEqual(out.lines.flatMap((l) => l.words.map((w) => w.text)), WORDS);
  assert.deepEqual(out.lines.map((l) => l.section), ['Verse 1', 'Verse 1', 'Verse 1', 'Chorus', 'Chorus']);
  // AI timing (2.0 s) then the device precision nudged every word 30 ms later
  assert.equal(out.lines[0].words[0].start, 2.03);
  assert.ok(out.lines[0].words.every((w) => w.start >= 2.03));

  const r = out.report;
  assert.equal(r.engine, 'manual');
  assert.equal(r.ok, true, r.remaining.join('; '));
  assert.equal(r.completeness, 1);
  assert.deepEqual(r.reference, { source: 'your pasted lyrics', usable: true });
  assert.equal(r.wordsAfter, WORDS.length);
  assert.equal(r.wordsBefore, 0);
  assert.equal(r.quality?.ready, true);
  assert.ok((r.quality?.score ?? 0) >= 85, `score ${r.quality?.score}`);
  assert.equal(r.quality?.scoreBefore, 0);
  assert.equal(r.quality?.timingIssuesLeft, 0);
  assert.equal(out.fixes.length, 0);

  // the live events: steps in order, the manual reference step kept (the review's own reference is hidden)
  const steps = events.filter((e): e is Extract<ReviewEvent, { type: 'step' }> => e.type === 'step');
  assert.equal(steps.filter((s) => s.id === 'reference').length, 2, 'active + done of OUR reference step only');
  assert.ok(steps.some((s) => s.id === 'timing' && s.status === 'done' && /vocals/.test(s.label)));
  assert.ok(steps.some((s) => s.id === 'verify' && s.status === 'done' && /Ready/.test(s.label)));
  assert.ok(events.some((e) => e.type === 'log' && /AI timed 26 words/.test(e.text)));
  assert.ok(events.some((e) => e.type === 'log' && /Re-timed 26 words/.test(e.text)));
  assert.ok(events.some((e) => e.type === 'log' && /5 lines · 26 words/.test(e.text)));
  const last = events[events.length - 1];
  assert.equal(last.type, 'report');
  assert.equal((last as Extract<ReviewEvent, { type: 'report' }>).report.engine, 'manual');

  // the panel reducer reads the same events: manual steps, done, report card
  let st = initialReviewState([], 'manual');
  assert.equal(reviewStepsFor('manual'), MANUAL_LYRICS_STEPS);
  for (const e of events) st = reduceReviewEvent(st, e);
  assert.equal(st.status, 'done');
  assert.equal(st.report?.engine, 'manual');
  assert.equal(st.steps.reference.status, 'done');
  assert.equal(st.steps.timing.status, 'done');
  assert.equal(st.steps.verify.status, 'done');
  assert.ok(!st.log.some((l) => /Preparing the clip audio/.test(l.text)), 'the sub-review reference step is hidden');
});

test('runManualLyricsSync: no AI word timing (no key) -> timed on this device, still verified and ready', async () => {
  const reviewMock = (async (r: LyricsReviewRun): Promise<LyricsReviewOutcome> => {
    r.onEvent({ type: 'step', id: 'compare', status: 'active', label: 'Comparing…' });
    r.onEvent({ type: 'step', id: 'compare', status: 'done', label: 'Every word present' });
    const report = makeReport(r.lines, r.durationSec);
    r.onEvent({ type: 'report', report });
    return { lines: r.lines, fixes: [], report };
  }) as unknown as NonNullable<ManualLyricsRun['review']>;
  const { impl: fetchImpl } = refineFetch({ fail: 'GEMINI_API_KEY is not configured on the server.' });
  const { run, events } = baseRun({ fetchImpl, review: reviewMock });

  const out = await runManualLyricsSync(run);
  assert.ok(events.some((e) => e.type === 'log' && /AI word timing unavailable/.test(e.text) && /GEMINI_API_KEY/.test(e.text)));
  const steps = events.filter((e): e is Extract<ReviewEvent, { type: 'step' }> => e.type === 'step');
  assert.ok(steps.some((s) => s.id === 'timing' && s.status === 'done' && /on this device/.test(s.label)));
  assert.equal(out.verifiedBy, 'gemini');
  assert.equal(out.report.ok, true, out.report.remaining.join('; '));
  assert.equal(out.report.completeness, 1);
  assert.deepEqual(out.lines.flatMap((l) => l.words.map((w) => w.text)), WORDS);
  // the device precision moved the seed words; they still sit on plausible times inside the clip
  assert.ok(out.lines.every((l) => l.words.every((w) => w.end > w.start && w.end <= 30.001)));
  assert.equal(out.report.quality?.ready, true);
});

test('runManualLyricsSync: AI review unavailable -> says plainly AI verification needs the AI Review available, keeps the on-device timing', async () => {
  const reviewMock = (async (): Promise<LyricsReviewOutcome> => {
    throw new LyricsReviewError('Could not reach the server for the review. Check your connection and try again.', 'network');
  }) as unknown as NonNullable<ManualLyricsRun['review']>;
  const { run, events } = baseRun({ review: reviewMock });
  const out = await runManualLyricsSync(run);
  assert.equal(out.verifiedBy, 'none');
  assert.ok(events.some((e) => e.type === 'log' && /AI verification unavailable/.test(e.text) && /needs the AI Review available/.test(e.text)));
  const steps = events.filter((e): e is Extract<ReviewEvent, { type: 'step' }> => e.type === 'step');
  const compare = steps.filter((s) => s.id === 'compare');
  assert.ok(compare.some((s) => s.status === 'skipped' && /needs the AI Review available/.test(s.label)));
  assert.ok(!steps.some((s) => s.id === 'compare' && s.status === 'done'));
  // the timing done on this device is still delivered (AI word timing + precision re-time)
  assert.equal(out.lines.length, PLAIN.length);
  assert.deepEqual(out.lines.map((l) => l.text), PLAIN);
  assert.deepEqual(out.lines.flatMap((l) => l.words.map((w) => w.text)), WORDS);
  assert.ok(out.lines.every((l) => l.words.every((w) => w.end > w.start && w.end <= 30.001)));
  assert.equal(out.fixes.length, 0);
  assert.equal(out.report.engine, 'manual');
  assert.equal(out.report.rounds, 0);
  assert.equal(out.report.windowsHeard, 0);
  assert.equal(out.report.finalCheck.ran, false);
  assert.ok(out.report.quality && typeof out.report.quality.score === 'number');
  // only the manual report is emitted
  const reports = events.filter((e): e is Extract<ReviewEvent, { type: 'report' }> => e.type === 'report');
  assert.equal(reports.length, 1);
  assert.equal(reports[0].report.engine, 'manual');
  // the panel reducer reads the same events: manual steps, done, compare skipped
  let st = initialReviewState([], 'manual');
  for (const e of events) st = reduceReviewEvent(st, e);
  assert.equal(st.status, 'done');
  assert.equal(st.report?.engine, 'manual');
  assert.equal(st.steps.compare.status, 'skipped');
});
test('runManualLyricsSync: an empty paste is refused with a clear message', async () => {
  const { run, events } = baseRun({ text: '  \n\n ' });
  await assert.rejects(runManualLyricsSync(run), (err: unknown) => err instanceof LyricsReviewError && err.code === 'empty' && /no lyric lines/.test(err.message));
  assert.ok(!events.some((e) => e.type === 'report'));
});

/* ---------------------- end to end: the real review agent loop over SSE ---------------------- */

function sseResponse(events: ReviewEvent[], chunk = 101): Response {
  const text = events.map(({ type, ...data }) => `event: ${type}\ndata: ${JSON.stringify(data)}\n\n`).join(': ping\n\n');
  const bytes = new TextEncoder().encode(text);
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(ctrl) {
      if (i >= bytes.length) return ctrl.close();
      ctrl.enqueue(bytes.slice(i, i + chunk));
      i += chunk;
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

test('runManualLyricsSync end to end: real review agent loop (mocked Gemini) verifies the pasted lyrics', async () => {
  let reviewForm: FormData | null = null;
  const fetchImpl = (async (url: unknown, init?: RequestInit) => {
    if (/\/api\/refine-timing$/.test(String(url))) {
      return new Response(JSON.stringify({ result: { lines: timedLines(PLAIN, 2, 0.4) }, lrclib: null }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    assert.match(String(url), /\/api\/lyrics-review$/);
    reviewForm = init?.body as FormData;
    const sent = JSON.parse(String(reviewForm.get('linesJson'))) as ReviewLine[];
    const durationSec = Number(reviewForm.get('durationSec'));
    const official = String(reviewForm.get('officialLyrics') || '');
    // the server loop, with the network mocked: the reference is the pasted text, the listener hears nothing new
    const serverEvents: ReviewEvent[] = [];
    await runLyricsReview(
      { lines: sent, durationSec },
      {
        reference: async () => ({ text: official, source: 'official lyrics' }),
        listen: async () => [],
        finalCheck: async () => [],
        sleep: async () => undefined,
      },
      (e) => serverEvents.push(e)
    );
    return sseResponse(serverEvents);
  }) as unknown as typeof fetch;
  const { run, events } = baseRun({ fetchImpl });
  // no review seam: the real runLyricsReviewClient follows the SSE stream and re-times changed lines
  delete (run as Partial<ManualLyricsRun>).review;

  const out = await runManualLyricsSync(run);
  const form = reviewForm as FormData | null;
  assert.ok(form);
  assert.equal(String(form.get('officialLyrics')), PLAIN.join('\n'));
  assert.equal(out.verifiedBy, 'gemini');
  assert.equal(out.report.engine, 'manual');
  assert.equal(out.report.completeness, 1);
  assert.equal(out.report.wordsAfter, WORDS.length);
  assert.equal(out.lines.length, PLAIN.length);
  assert.equal(out.report.ok, true, out.report.remaining.join('; '));
  assert.equal(out.report.quality?.ready, true);
  assert.equal(flattenWords(out.lines).length, WORDS.length);
  // the server's own reference step and report stay internal; the panel sees the manual steps
  let st = initialReviewState([], 'manual');
  for (const e of events) st = reduceReviewEvent(st, e);
  assert.equal(st.status, 'done');
  assert.equal(st.report?.engine, 'manual');
  assert.equal(st.steps.compare.status, 'done');
  assert.ok(!st.log.some((l) => /Preparing the clip audio/.test(l.text)));
});

/* ------------------------- never fail: the pasted lines always reach the timeline ------------------------- */

const failingFetch = (async () => new Response(JSON.stringify({ error: 'AI lyrics are not set up on this server yet: the Gemini API key is missing' }), { status: 503, headers: { 'Content-Type': 'application/json' } })) as unknown as typeof fetch;
const failingReview = (async () => {
  throw new LyricsReviewError('Could not reach the server for the review.', 'network');
}) as unknown as NonNullable<ManualLyricsRun['review']>;
const failingPrecision = (async () => {
  throw new Error('out of memory');
}) as unknown as NonNullable<ManualLyricsRun['precision']>;

test('runManualLyricsSync never fails: every provider down -> pasted lines spread over the singing, method said plainly', async () => {
  const { run, events } = baseRun({
    fetchImpl: failingFetch,
    review: failingReview,
    precision: failingPrecision,
    analyze: () => {
      throw new Error('no audio analysis');
    },
    heard: async () => {
      throw new Error('every speech-to-text model is rate-limited');
    },
    vocalPhrases: [{ start: 4, end: 24 }],
  });
  const out = await runManualLyricsSync(run);
  assert.deepEqual(out.lines.map((l) => l.text), PLAIN);
  assert.deepEqual(out.lines.flatMap((l) => l.words.map((w) => w.text)), WORDS);
  assert.equal(out.method, 'even-vocal-region');
  assert.equal(out.methodLabel, 'even spacing across the singing');
  assert.ok(out.lines[0].start >= 3.99 && out.lines[out.lines.length - 1].end <= 24.01, 'inside the vocal region');
  assert.ok(out.lines.every((l, i) => i === 0 || l.start >= out.lines[i - 1].start));
  assert.equal(out.verifiedBy, 'none');
  const logs = events.filter((e): e is Extract<ReviewEvent, { type: 'log' }> => e.type === 'log').map((e) => e.text);
  assert.ok(logs.some((t) => /AI word timing unavailable/.test(t) && /Gemini API key is missing/.test(t)));
  assert.ok(logs.some((t) => /Speech-to-text unavailable/.test(t) && /rate-limited/.test(t)));
  assert.ok(logs.some((t) => /On-device re-timing skipped/.test(t)));
  assert.ok(logs.some((t) => /Timing method: even spacing across the singing/.test(t)));
  assert.equal(events[events.length - 1].type, 'report');
});

test('runManualLyricsSync: no vocal phrases either -> evenly spaced across the clip', async () => {
  const { run } = baseRun({ fetchImpl: failingFetch, review: failingReview, precision: null });
  const out = await runManualLyricsSync(run);
  assert.equal(out.method, 'even');
  assert.equal(out.lines.length, PLAIN.length);
  assert.ok(out.lines.every((l) => l.start >= 0 && l.end <= 30.001));
});

test('runManualLyricsSync: AI timing down -> aligned to the words already on the timeline (the import transcript)', async () => {
  // the project's ASR lines (misheard in places), timed from 5 s
  const asr = timedLines(['Hold on to the night', 'Hold on to the light', 'We are dancing in a dark', 'Turn it up turn it up', 'Never let it fade'], 5, 0.4).map((l, i) => ({ id: `asr${i}`, ...l }));
  const { run, events } = baseRun({ fetchImpl: failingFetch, review: failingReview, precision: null, beforeLines: asr });
  const out = await runManualLyricsSync(run);
  assert.equal(out.method, 'timeline-words');
  assert.deepEqual(out.lines.map((l) => l.text), PLAIN, 'the pasted text, not the transcript');
  assert.ok(Math.abs(out.lines[0].words[0].start - 5) < 0.01, 'took the heard time');
  assert.ok(events.some((e) => e.type === 'log' && /Using the words already on the timeline/.test(e.text)));
});

test('runManualLyricsSync: AI timing down -> aligned to speech-to-text words', async () => {
  const heardWords = timedLines(PLAIN, 7, 0.35).flatMap((l) => l.words);
  const { run } = baseRun({ fetchImpl: failingFetch, review: failingReview, precision: null, heard: async () => heardWords });
  const out = await runManualLyricsSync(run);
  assert.equal(out.method, 'asr-words');
  assert.equal(out.methodLabel, 'speech-to-text words');
  assert.deepEqual(out.lines.map((l) => l.text), PLAIN);
  assert.ok(Math.abs(out.lines[0].start - 7) < 0.01);
});

test('runManualLyricsSync: a stalled AI timing request times out and falls back (no endless spinner)', async () => {
  const hanging = ((_u: unknown, init?: RequestInit) =>
    new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))) as unknown as typeof fetch;
  const hangingReview = ((r: LyricsReviewRun) => new Promise((_, reject) => r.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))) as unknown as NonNullable<ManualLyricsRun['review']>;
  const { run, events } = baseRun({ fetchImpl: hanging, review: hangingReview, precision: null, timeouts: { aiTiming: 30, review: 30 } });
  const out = await runManualLyricsSync(run);
  assert.equal(out.lines.length, PLAIN.length, 'the pasted lines still land (a timeout is not a cancel)');
  assert.ok(events.some((e) => e.type === 'log' && /took longer than/.test(e.text)));
  assert.equal(out.verifiedBy, 'none');
});

test('runManualLyricsSync: a review that would drop pasted lines is not applied', async () => {
  const droppingReview = (async (r: LyricsReviewRun): Promise<LyricsReviewOutcome> => {
    const kept = r.lines.slice(0, 2);
    const report = makeReport(kept, r.durationSec);
    r.onEvent({ type: 'lines', lines: kept, round: 1 });
    r.onEvent({ type: 'report', report });
    return { lines: kept, fixes: [], report };
  }) as unknown as NonNullable<ManualLyricsRun['review']>;
  const { run, events } = baseRun({ review: droppingReview });
  const out = await runManualLyricsSync(run);
  assert.deepEqual(out.lines.map((l) => l.text), PLAIN);
  assert.equal(out.method, 'ai-words');
  assert.equal(out.verifiedBy, 'none');
  assert.ok(events.some((e) => e.type === 'log' && /would have dropped some of your pasted words/.test(e.text)));
  // no live event ever showed the shortened sheet
  assert.ok(events.filter((e): e is Extract<ReviewEvent, { type: 'lines' }> => e.type === 'lines').every((e) => e.lines.length === PLAIN.length));
});

test('runManualLyricsSync: Cancel still stops the run (the only way the lines are not applied)', async () => {
  const ctrl = new AbortController();
  const hanging = ((_u: unknown, init?: RequestInit) =>
    new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))))) as unknown as typeof fetch;
  const { run } = baseRun({ fetchImpl: hanging, signal: ctrl.signal });
  setTimeout(() => ctrl.abort(), 20);
  await assert.rejects(runManualLyricsSync(run), (err: unknown) => err instanceof Error && err.name === 'AbortError');
});
