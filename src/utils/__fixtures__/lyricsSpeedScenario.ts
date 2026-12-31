/**
 * Fixed lyric-generation scenarios for the speed regression test (2026-12-31). The models, the
 * vocal isolation and the window audio are fakes whose answers depend ONLY on what they are sent
 * (the window audio, isolated or not, and the prompt), never on timing. So if the faster pipeline
 * sent anything different, or merged in a different order, the words or times would differ from the
 * snapshot made with the code before the speed work (lyricsSpeedSnapshot.json).
 *
 * Latency is injected (`delay`) so the test can shuffle which call finishes first.
 */
import type { AsrAdapter } from '../sttAdapters.ts';
import type { ModelTranscript } from '../transcriptionModels.ts';
import type { OfficialCandidate } from '../sttClient.ts';

type Stretch = (p: Record<string, unknown>) => Promise<{ parsed: unknown; ladder: { transcript: ModelTranscript; memberTranscripts?: unknown; contributors?: unknown; failedWindows?: unknown }; providerLabel: string; official: OfficialCandidate | null }>;

const OFFICIAL = [
  'midnight city lights are calling out my name',
  'running through the rain we never feel the same',
  'hold me close tonight and never let me go',
  'every heartbeat echoes like a radio',
  'stars are falling down around us',
  'we are young and we are reckless',
  'sing it louder let the whole world hear',
  'nothing else matters when you are here',
];
const VOCAB = OFFICIAL.join(' ').split(' ');

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function rng(seed: number) {
  let x = seed || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 100000) / 100000;
  };
}

export interface ScenarioLog {
  calls: string[];
  isolateCalls: number;
  windowAudioCalls: number;
}

export interface ScenarioOptions {
  /** ms to wait inside a fake call (key names the call) */
  delay?: (key: string) => number;
  /** wrap the window audio / isolation like the import does (memo) */
  wrapAudio?: (f: (a: number, b: number) => Promise<Blob>) => (a: number, b: number) => Promise<Blob>;
  wrapIsolate?: (f: (audio: Blob, signal?: AbortSignal) => Promise<Blob | null>) => (audio: Blob, signal?: AbortSignal) => Promise<Blob | null>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

function fakes(opts: ScenarioOptions, failIsolateAt: number[] = []) {
  const log: ScenarioLog = { calls: [], isolateCalls: 0, windowAudioCalls: 0 };
  const delay = opts.delay || (() => 0);
  const rawAudio = async (a: number, b: number) => {
    log.windowAudioCalls++;
    await sleep(delay(`audio ${a}`));
    return new Blob([`mix:${a.toFixed(3)}-${b.toFixed(3)}`], { type: 'audio/wav' });
  };
  const rawIsolate = async (audio: Blob) => {
    log.isolateCalls++;
    const t = await audio.text();
    await sleep(delay(`iso ${t}`));
    const start = Number(t.split(':')[1].split('-')[0]);
    if (failIsolateAt.some((s) => Math.abs(s - start) < 1)) return null;
    return new Blob([`voc:${t}${'.'.repeat(2100)}`], { type: 'audio/mpeg' });
  };
  const adapter = (id: string, quality: number): AsrAdapter => ({
    id: id as AsrAdapter['id'],
    transcribe: async (req) => {
      const audio = (await req.audio.text()).slice(0, 60);
      log.calls.push(`${id} | ${audio} | ${hash(req.prompt || '')}`);
      await sleep(delay(`${id} ${audio}`));
      const r = rng(hash(`${id}|${audio}|${req.prompt || ''}`));
      const dur = req.durationSec;
      const words: ModelTranscript['words'] = [];
      const offset = Math.floor((req.windowStart || 0) / 2.2) % VOCAB.length;
      for (let t = 0.6 + r() * 0.4, k = 0; t < dur - 0.4; t += 0.42 + r() * 0.2, k++) {
        // a model guided by the song's lyrics in its prompt hears better (as the real ones do)
        const guided = /midnight|heartbeat|reckless|matters/i.test(req.prompt || '');
        const good = r() < (guided ? quality : quality * 0.45);
        const text = good ? VOCAB[(offset + k) % VOCAB.length] : VOCAB[Math.floor(r() * VOCAB.length)];
        const len = 0.22 + r() * 0.15;
        words.push({ text, start: Math.round(t * 1000) / 1000, end: Math.round((t + len) * 1000) / 1000 });
      }
      return { model: id, text: words.map((w) => w.text).join(' '), words, segments: [] };
    },
  });
  const adapters = [adapter('gemini', 0.92), adapter('cf-whisper-turbo', 0.85), adapter('cf-nova-3', 0.8)];
  const windowAudio = opts.wrapAudio ? opts.wrapAudio(rawAudio) : rawAudio;
  const isolate = opts.wrapIsolate ? opts.wrapIsolate(rawIsolate) : rawIsolate;
  return { log, adapters, windowAudio, isolate };
}

function summarize(out: Awaited<ReturnType<Stretch>>) {
  const t = out.ladder.transcript;
  return {
    parsed: out.parsed,
    text: t.text,
    words: t.words.map((w) => [w.text, w.start, w.end]),
    members: out.ladder.memberTranscripts ?? null,
    contributors: out.ladder.contributors ?? null,
    failedWindows: out.ladder.failedWindows ?? null,
    providerLabel: out.providerLabel,
    official: out.official ? out.official.title || 'yes' : null,
  };
}

/** Every scenario's result (what the import keeps) plus what was sent to the models. */
export async function runScenarios(transcribeStretchWithWhisper: Stretch, opts: ScenarioOptions = {}) {
  const results: Record<string, unknown> = {};
  const logs: Record<string, ScenarioLog> = {};
  // A: a full 3:20 song, no known lyrics, isolation on (8 windows, heard one after another)
  {
    const f = fakes(opts, [86]);
    const out = await transcribeStretchWithWhisper({
      startSec: 0,
      endSec: 200,
      providers: [],
      prepareAudio: f.windowAudio,
      language: 'en',
      title: '',
      artist: '',
      verified: null,
      candidate: null,
      ensemble: { adapters: f.adapters, parallel: 3, isolate: f.isolate },
    });
    results.fullSong = summarize(out);
    logs.fullSong = f.log;
  }
  // B: a 28 s clip of a known song found while listening (the short-clip second listen can run)
  {
    const f = fakes(opts);
    const out = await transcribeStretchWithWhisper({
      startSec: 12.5,
      endSec: 40.5,
      providers: [],
      prepareAudio: f.windowAudio,
      language: 'en',
      title: '',
      artist: '',
      verified: null,
      candidate: { title: 'Midnight City', artist: 'Test', plainLyrics: OFFICIAL.join('\n'), syncedLyrics: null, songDurationSec: 210 },
      ensemble: { adapters: f.adapters, parallel: 3, isolate: f.isolate },
    });
    results.clipFound = summarize(out);
    logs.clipFound = f.log;
  }
  // C: part 2 of a split song (stretch 95-190 s) with verified lyrics as the guide
  {
    const f = fakes(opts);
    const out = await transcribeStretchWithWhisper({
      startSec: 95,
      endSec: 190,
      providers: [],
      prepareAudio: f.windowAudio,
      language: 'en',
      title: 'Midnight City',
      artist: 'Test',
      verified: { title: 'Midnight City', artist: 'Test', plainLyrics: OFFICIAL.join('\n'), syncedLyrics: null, songDurationSec: 210 },
      candidate: null,
      ensemble: { adapters: f.adapters, parallel: 3, isolate: f.isolate },
    });
    results.partVerified = summarize(out);
    logs.partVerified = f.log;
  }
  // D: a 20 s clip with long verified lyrics (17+ lines): heard unguided first, then the short-clip
  // second listen guided by the sung part (its windows' audio and isolation are reused when memoized)
  {
    const f = fakes(opts);
    const long = [...OFFICIAL, ...OFFICIAL.map((l) => `oh ${l}`), 'one more time'];
    const out = await transcribeStretchWithWhisper({
      startSec: 33,
      endSec: 53,
      providers: [],
      prepareAudio: f.windowAudio,
      language: 'en',
      title: 'Midnight City',
      artist: 'Test',
      verified: { title: 'Midnight City', artist: 'Test', plainLyrics: long.join('\n'), syncedLyrics: null, songDurationSec: null },
      candidate: null,
      ensemble: { adapters: f.adapters, parallel: 3, isolate: f.isolate },
    });
    results.clipSecondListen = summarize(out);
    logs.clipSecondListen = f.log;
  }
  return { results, logs };
}
