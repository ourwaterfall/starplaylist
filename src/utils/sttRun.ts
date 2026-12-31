/**
 * The ensemble ladder (2026-12-26): every ~30 s window is heard by the first few available free
 * models side by side (default: Gemini + Whisper turbo on Cloudflare + Nova-3 / the next one), the
 * answers are cleaned of Whisper's music hallucinations and merged by vote (sttEnsemble.ts), and a
 * model that is rate-limited / down hands its place to the next one in the user's order. It never
 * fails while one model in the list answers; windows nobody could hear are left for the caller's
 * rescue (on-device Whisper, LRCLIB, editable timeline).
 *
 * Optional vocal isolation first (a free Spleeter Space): the Whisper-family models hear the voice
 * without the beat; Gemini and on-device Whisper get the full mix (they do better with it).
 *
 * Pure: adapters, audio and timers are injected.
 */
import { cleanSttTranscript, isApproximateTiming, SttError, stitchWindowTranscripts, type LadderResult, type LadderStep, type SttWindow } from './sttLadder.ts';
import { mergeTranscripts, ensembleBadge, type EnsembleMember } from './sttEnsemble.ts';
import { isUntimed, type AsrAdapter } from './sttAdapters.ts';
import { SOURCE_BY_ID, type AsrProviderId } from './sttProviders.ts';
import type { ModelTranscript, ModelWord } from './transcriptionModels.ts';
import { detectTextLanguage, keepSongScriptMembers, languageFromHint, type TextLanguage } from './lyricLanguage.ts';

/** Models that hear the full mix even when isolated vocals are available. */
// the last two separate the vocals themselves (Demucs), so they get the full mix
const PREFERS_MIX = new Set<string>(['gemini', 'local-whisper', 'hf-music-to-lyrics', 'nv-nemotron-karaoke']);

export interface MemberTranscriptSummary {
  source: string;
  words: ModelWord[];
  timed: boolean;
  isolated: boolean;
}

export interface EnsembleRunResult extends Omit<LadderResult, 'provider' | 'wordsBy' | 'steps'> {
  provider: string | null;
  wordsBy: Record<string, number>;
  steps: Array<Omit<LadderStep, 'provider'> & { provider: string }>;
  /** Models whose words made it into the result, most first. */
  contributors: string[];
  /** "Gemini + Whisper turbo (Cloudflare) + Qwen3-ASR" */
  badge: string;
  lowConfidence: number;
  vocalsIsolated: number;
  /** Stitched per-model transcripts from this run (for downstream Deep Sync timing consensus). */
  memberTranscripts?: MemberTranscriptSummary[];
}

export const labelOfSource = (id: string) => SOURCE_BY_ID[id]?.label.replace(/\s*\((?:free models, rotating|Hugging Face demo|Hugging Face, CPU)\)/, '').replace('Hugging Face', 'HF') || id;

export async function runSttEnsemble(params: {
  windows: ReadonlyArray<SttWindow>;
  /** In the user's order; the first `parallel` available ones run side by side. */
  adapters: ReadonlyArray<AsrAdapter>;
  parallel?: number;
  /** Answers to wait for before merging (more = better vote, more quota). */
  minAnswers?: number;
  prepareWindow: (w: SttWindow) => Promise<{ audio: Blob; mime: string }>;
  promptFor: (w: SttWindow, heardSoFar: string) => string;
  /** Vocal isolation (null = keep the mix). */
  isolate?: ((audio: Blob, signal?: AbortSignal) => Promise<Blob | null>) | null;
  language?: string;
  signal?: AbortSignal;
  now?: () => number;
  onWindowDone?: (w: SttWindow, t: ModelTranscript | null, heardSoFar: string) => void | Promise<void>;
  onLabel?: (label: string) => void;
  /** A source hit its limit until (ms) / failed: for the Models list status. */
  onCool?: (id: string, until: number) => void;
  /**
   * Windows whose audio (and vocal isolation) is made ahead while the models hear the current one
   * (2026-12-31, speed): the same audio and the same isolation calls as before, just started early.
   * 0 = the old one-after-another order. Prompts still wait for the windows before them.
   */
  lookahead?: number;
}): Promise<EnsembleRunResult> {
  const now = params.now || (() => Date.now());
  const parallel = Math.max(1, params.parallel ?? 3);
  const minAnswers = Math.max(1, Math.min(parallel, params.minAnswers ?? 2));
  const coolUntil = new Map<string, number>();
  const steps: EnsembleRunResult['steps'] = [];
  const parts: Array<{ window: SttWindow; transcript: ModelTranscript | null }> = [];
  const perMemberParts = new Map<string, { timed: boolean; isolated: boolean; parts: Array<{ window: SttWindow; transcript: ModelTranscript | null }> }>();
  const wordsBy: Record<string, number> = {};
  let low = 0;
  let isolated = 0;
  let heard = '';
  // the song's language (2026-12-28): a typed language, else what the earlier windows agreed on. A model
  // that mis-detects a sung window writes it down translated (English heard as Chinese): such an answer
  // in another script than the others' / the song's is left out of the vote (lyricLanguage.ts)
  const hinted = languageFromHint(params.language);
  let songLang: TextLanguage | null = hinted;
  let droppedForLanguage = 0;
  const aborted = () => {
    if (params.signal?.aborted) throw new SttError('aborted', 'Aborted');
  };
  const available = () => params.adapters.filter((a) => (coolUntil.get(a.id) || 0) <= now());

  // Window audio + vocal isolation only depend on the audio, never on what earlier windows heard,
  // so they are made ahead (pipelined) while the models listen to the window before.
  const lookahead = Math.max(0, Math.floor(params.lookahead ?? 1));
  type Prepared = { mix: { audio: Blob; mime: string }; vocals: { audio: Blob; mime: string } | null };
  const prepared = new Map<number, Promise<Prepared>>();
  const prep = (k: number): Promise<Prepared> => {
    let job = prepared.get(k);
    if (!job) {
      const win = params.windows[k];
      job = (async () => {
        const mix = await params.prepareWindow(win);
        let vocals: Prepared['vocals'] = null;
        if (params.isolate) {
          const v = await params.isolate(mix.audio, params.signal).catch(() => null);
          if (v) vocals = { audio: v, mime: v.type || 'audio/mpeg' };
        }
        return { mix, vocals };
      })();
      job.catch(() => undefined); // awaited (and thrown) when its window's turn comes
      prepared.set(k, job);
    }
    return job;
  };

  for (let wi = 0; wi < params.windows.length; wi++) {
    const w = params.windows[wi];
    aborted();
    if (params.isolate) params.onLabel?.(`${params.windows.length > 1 ? `Part ${w.index + 1}/${params.windows.length}: ` : ''}separating the voice from the beat…`);
    const current = prep(wi);
    for (let k = 1; k <= lookahead && wi + k < params.windows.length; k++) prep(wi + k);
    const { mix, vocals } = await current;
    prepared.delete(wi);
    if (vocals) isolated++;
    const prompt = params.promptFor(w, heard);
    const members: EnsembleMember[] = [];
    const leaveOutOtherLanguage = (win: SttWindow) => {
      const lang = keepSongScriptMembers(members, songLang);
      if (!lang.dropped.length) return;
      droppedForLanguage += lang.dropped.length;
      for (const m of lang.dropped) {
        steps.push({ window: win.index, provider: m.id, ok: false, kind: 'empty', message: 'answer in another language than the song (left out)' });
        // (its words stay out of the per-model transcripts Deep Sync votes with, too)
        const slot = perMemberParts.get(m.id);
        if (slot) slot.parts = slot.parts.filter((x) => x.window !== win);
      }
      members.splice(0, members.length, ...lang.kept);
    };
    const tried = new Set<string>();

    const runOne = async (a: AsrAdapter): Promise<void> => {
      tried.add(a.id);
      const usedIsolated = Boolean(vocals && !PREFERS_MIX.has(a.id));
      const src = usedIsolated ? vocals! : mix;
      try {
        const raw = await a.transcribe({ audio: src.audio, mime: src.mime, prompt, language: params.language, durationSec: w.end - w.start, windowStart: w.start, signal: params.signal });
        const info = SOURCE_BY_ID[a.id];
        const untimed = isUntimed(raw) || info?.wordTimes === false;
        const approx = isApproximateTiming(raw);
        const t = cleanSttTranscript(raw, w.end - w.start);
        if (!t.words.length) {
          steps.push({ window: w.index, provider: a.id, ok: false, kind: 'empty', message: 'no words' });
          return;
        }
        const weight = info?.weight ?? 0.8;
        const baseTimeW = info?.timeWeight ?? weight;
        const timeWeight = approx ? Math.min(0.25, baseTimeW) : baseTimeW;
        members.push({ id: a.id, weight, timeWeight, timed: !untimed, transcript: t });
        const slot = perMemberParts.get(a.id) || { timed: !untimed && !approx, isolated: usedIsolated, parts: [] };
        slot.timed = slot.timed && !untimed && !approx;
        slot.isolated = slot.isolated || usedIsolated;
        slot.parts.push({ window: w, transcript: t });
        perMemberParts.set(a.id, slot);
        steps.push({ window: w.index, provider: a.id, ok: true });
      } catch (e) {
        const err = e instanceof SttError ? e : new SttError('network', e instanceof Error ? e.message : String(e));
        if (err.kind === 'aborted' || params.signal?.aborted) throw new SttError('aborted', 'Aborted');
        steps.push({ window: w.index, provider: a.id, ok: false, kind: err.kind, message: err.message.slice(0, 160) });
        if (err.kind === 'rate') coolUntil.set(a.id, now() + Math.min(900, Math.max(60, err.retryAfterSec || 120)) * 1000);
        if (err.kind === 'config' || err.kind === 'network' || err.kind === 'bad') coolUntil.set(a.id, now() + 10 * 60_000);
        if (coolUntil.has(a.id)) params.onCool?.(a.id, coolUntil.get(a.id)!);
      }
    };

    const first = available().slice(0, parallel);
    params.onLabel?.(`${params.windows.length > 1 ? `Part ${w.index + 1}/${params.windows.length}: ` : ''}listening with ${first.map((a) => labelOfSource(a.id)).join(' + ') || 'the free models'}…`);
    await Promise.all(first.map(runOne));
    leaveOutOtherLanguage(w);
    // fill the vote: the next models in order, one at a time, until enough answered (never fail
    // while one model in the list can still answer)
    while (members.length < minAnswers || (members.length && !members.some((m) => m.timed))) {
      aborted();
      const next = available().find((a) => !tried.has(a.id));
      if (!next) break;
      params.onLabel?.(`${params.windows.length > 1 ? `Part ${w.index + 1}/${params.windows.length}: ` : ''}also asking ${labelOfSource(next.id)}…`);
      await runOne(next);
    }
    leaveOutOtherLanguage(w);
    // a text-only answer alone has no real timing; keep it (made-up times) rather than nothing
    const merged = members.length ? mergeTranscripts(members, { durationSec: w.end - w.start }) : null;
    const t = merged && merged.transcript.words.length ? merged.transcript : null;
    if (merged) {
      for (const [id, n] of Object.entries(merged.contributions)) wordsBy[id] = (wordsBy[id] || 0) + n;
      low += merged.lowConfidence;
    }
    parts.push({ window: w, transcript: t });
    if (t) heard = `${heard} ${t.text}`.trim().slice(-2000);
    if (!hinted && heard.replace(/\s+/g, '').length >= 40) {
      const h = detectTextLanguage(heard);
      if (h.script) songLang = h;
    }
    await params.onWindowDone?.(w, t, heard);
  }

  const transcript = stitchWindowTranscripts(parts, 'ensemble');
  const memberTranscripts: MemberTranscriptSummary[] = [];
  for (const [id, entry] of perMemberParts.entries()) {
    const stitched = stitchWindowTranscripts(entry.parts, id);
    if (stitched.words.length) memberTranscripts.push({ source: id, words: stitched.words, timed: entry.timed, isolated: entry.isolated });
  }
  const failedWindows = parts.filter((p) => !p.transcript).map((p) => p.window.index);
  const contributors = Object.entries(wordsBy).sort((a, b) => b[1] - a[1]).map(([id]) => id);
  if (!transcript.words.length) {
    const last = steps.filter((s) => !s.ok).slice(-1)[0];
    const allRate = steps.length > 0 && steps.every((s) => s.ok || s.kind === 'rate');
    const e = new SttError(allRate ? 'rate' : steps.length && steps.every((s) => s.kind === 'empty') ? 'empty' : 'server', last ? `No free model could transcribe this audio (${last.message || last.kind})` : 'No free model is available');
    e.attempts = steps.filter((s) => !s.ok).map((s) => ({ provider: s.provider, kind: s.kind, message: s.message }));
    throw e;
  }
  const provider = contributors[0] || null;
  transcript.model = contributors.length > 1 ? 'ensemble' : provider ? `stt-${provider}` : 'ensemble';
  const badge = ensembleBadge(wordsBy, labelOfSource);
  if (droppedForLanguage) console.info(`STT: ${droppedForLanguage} answer(s) in another language than the song left out.`);
  return { transcript, provider, providerLabel: badge, wordsBy, failedWindows, steps, contributors, badge, lowConfidence: low, vocalsIsolated: isolated, memberTranscripts };
}

/** The adapter ids to try, minus ones the caller knows are unavailable here. */
export function pickAdapters(order: ReadonlyArray<AsrProviderId>, build: (id: AsrProviderId) => AsrAdapter | null): AsrAdapter[] {
  const out: AsrAdapter[] = [];
  for (const id of order) {
    const a = build(id);
    if (a) out.push(a);
  }
  return out;
}
