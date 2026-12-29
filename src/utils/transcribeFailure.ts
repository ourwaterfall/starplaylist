/**
 * Why a song's lyrics could not be made, in words a person can act on (2026-12-25).
 *
 * The user's batch showed two TikTok clips as "FAILED 3/3 · The AI could not transcribe this song.
 * Please try again." The real cause (Gemini prepayment credits depleted) was lost on the way: the
 * on-device Whisper backup's error replaced it, a "[Music]"-only answer emptied the list that held
 * it, and the generic sentence was shown. Every listener's failure is now collected and the most
 * useful one (a billing / key problem first, then a rate limit, the connection, ...) becomes the
 * message, with whether waiting fixes it (transient: the queue resumes by itself) or not.
 *
 * Pure: no DOM / Node APIs (shared by the pipeline, the queue and tests).
 */
import { humanizeAiError } from './aiErrors';

export type FailureReason =
  | 'billing'
  | 'no_key'
  | 'bad_key'
  | 'permission'
  | 'rate_limit'
  | 'network'
  | 'timeout'
  | 'busy'
  | 'extract'
  | 'no_audio'
  | 'no_vocals'
  | 'unheard'
  | 'blocked'
  | 'too_large'
  | 'unknown';

export interface FailureInfo {
  reason: FailureReason;
  message: string;
  /** Waiting / trying again later can fix it (rate limit, connection, busy, timeout). */
  transient: boolean;
  /** Seconds the provider asked us to wait (rate limit), when it said. */
  retryAfterSec?: number;
  /** Which listener failed ('gemini', 'on-device', 'free-models', 'instant-sync', 'extract'). */
  source?: string;
}

/** The exact sentence for depleted Gemini credits (the same one AI Review & Fix shows). */
export const BILLING_MESSAGE =
  'Your Gemini API prepayment credits are depleted. Add billing funds or select a funded API key in AI Studio > Settings > Secrets.';

export const NO_VOCALS_MESSAGE =
  'No singing was detected in this audio, so there are no lyrics to make. If it does have vocals, add the song name or paste the lyrics (Edit) and press Retry.';

export const UNHEARD_MESSAGE =
  'The AI listened but could not make out any sung words (it only heard music / tags like [Music]). Add the song name or paste the lyrics (Edit) and press Retry.';

export const NO_AUDIO_MESSAGE = 'This file has no sound to make lyrics from (its audio track is empty or silent).';

const SOURCE_NAMES: Record<string, string> = { 'on-device': 'on-device Whisper', 'free-models': 'free models', gemini: 'Gemini', 'instant-sync': 'Gemini' };

/** Lower = more useful to show (the cause the user can act on comes first). */
const PRIORITY: Record<FailureReason, number> = {
  billing: 0,
  no_key: 1,
  bad_key: 2,
  permission: 3,
  no_audio: 4,
  extract: 5,
  too_large: 6,
  rate_limit: 7,
  network: 8,
  timeout: 9,
  busy: 10,
  blocked: 11,
  unheard: 12,
  no_vocals: 13,
  unknown: 14,
};

const TRANSIENT: ReadonlySet<FailureReason> = new Set(['rate_limit', 'network', 'timeout', 'busy']);

/** Failures that no automatic retry can fix (the user acts first, then presses Retry). */
const PERMANENT: ReadonlySet<FailureReason> = new Set(['billing', 'no_key', 'bad_key', 'permission', 'no_audio', 'extract', 'no_vocals', 'blocked', 'too_large']);

export function isTransientReason(r: FailureReason): boolean {
  return TRANSIENT.has(r);
}

export function isPermanentReason(r: FailureReason): boolean {
  return PERMANENT.has(r);
}

function messageOf(err: unknown): string {
  if (err instanceof Error) return err.message || '';
  return typeof err === 'string' ? err : '';
}

/** One listener's failure -> a reason and a plain message. */
export function classifyFailure(err: unknown, source?: string): FailureInfo {
  const known = (err as { reason?: unknown } | null)?.reason;
  if (err instanceof TranscriptionFailure || (typeof known === 'string' && known in PRIORITY)) {
    const e = err as TranscriptionFailure;
    return { reason: e.reason, message: e.message, transient: isTransientReason(e.reason), ...(e.retryAfterSec ? { retryAfterSec: e.retryAfterSec } : {}), source: source ?? e.source };
  }
  const msg = messageOf(err);
  if (/no sung words|heard no (sung )?words|only (returned|heard) tags|\[music\]/i.test(msg)) return { reason: 'unheard', message: UNHEARD_MESSAGE, transient: false, source };
  if (/could not be decoded|unable to decode|decodeAudioData|cannot decode|no audio track|EncodingError/i.test(msg)) {
    return { reason: 'extract', message: 'Could not read the audio from this file (the browser could not decode it). Try converting it to MP3 / M4A, or open it on a computer.', transient: false, source };
  }
  const h = humanizeAiError(err, 'The AI');
  switch (h.code) {
    case 'billing':
      return { reason: 'billing', message: BILLING_MESSAGE, transient: false, source };
    case 'no_key':
    case 'bad_key':
    case 'permission':
    case 'blocked':
    case 'too_large':
      return { reason: h.code, message: h.message, transient: false, source };
    case 'rate_limit':
      return {
        reason: 'rate_limit',
        message: h.retryAfterSec ? `The AI is at its rate limit; it asked to wait about ${h.retryAfterSec} s.` : 'The AI is at its rate limit for the moment.',
        transient: true,
        ...(h.retryAfterSec ? { retryAfterSec: h.retryAfterSec } : {}),
        source,
      };
    case 'network':
      return { reason: 'network', message: 'Could not reach the AI service (the connection dropped).', transient: true, source };
    case 'timeout':
      return { reason: 'timeout', message: 'The AI took too long to answer.', transient: true, source };
    case 'busy':
    case 'model_missing':
      return { reason: 'busy', message: 'The AI service is busy right now.', transient: true, source };
    case 'bad_output':
      return { reason: 'busy', message: 'The AI sent back an answer that could not be read.', transient: true, source };
    default:
      return { reason: 'unknown', message: h.message, transient: false, source };
  }
}

/** The most useful failure of several (see PRIORITY); null for none. */
export function rootCause(infos: ReadonlyArray<FailureInfo | null | undefined>): FailureInfo | null {
  let best: FailureInfo | null = null;
  for (const i of infos) {
    if (!i) continue;
    if (!best || PRIORITY[i.reason] < PRIORITY[best.reason]) best = i;
  }
  return best;
}

/** A song that could not be made: the real reason, whether the queue may retry, and how long to wait. */
export class TranscriptionFailure extends Error {
  readonly reason: FailureReason;
  readonly permanent: boolean;
  readonly transient: boolean;
  readonly retryAfterSec?: number;
  readonly status?: number;
  readonly source?: string;
  constructor(info: FailureInfo) {
    super(info.message);
    this.name = 'TranscriptionFailure';
    this.reason = info.reason;
    this.transient = isTransientReason(info.reason);
    this.permanent = isPermanentReason(info.reason);
    if (info.retryAfterSec) this.retryAfterSec = info.retryAfterSec;
    if (info.reason === 'rate_limit') this.status = 429;
    else if (info.reason === 'billing') this.status = 402;
    this.source = info.source;
  }
}

/**
 * The failure for a song none of whose listeners made lyrics. With listener errors, the most useful
 * one (a billing problem names the backups that could not help either). With none - every listener
 * answered and heard nothing - it is "no vocals" only when the audio analysis found no singing too;
 * otherwise the AI heard singing it could not write down ("unheard", worth a retry).
 */
export function failureFromAttempts(p: { errors: ReadonlyArray<FailureInfo | null | undefined>; vocalPhraseCount?: number | null; heardWords?: number }): TranscriptionFailure {
  const cause = rootCause(p.errors);
  // a listener that answered "no words" is not a failure of the service: with no singing in the
  // audio analysis either, the audio has no vocals
  if (cause && cause.reason === 'unheard' && p.vocalPhraseCount === 0 && !(p.heardWords ?? 0)) {
    return new TranscriptionFailure({ reason: 'no_vocals', message: NO_VOCALS_MESSAGE, transient: false });
  }
  if (cause) {
    if (cause.reason === 'billing' || cause.reason === 'no_key' || cause.reason === 'bad_key' || cause.reason === 'permission') {
      const backup = rootCause(p.errors.filter((e) => e && e.source && e.source !== 'gemini' && e.source !== 'instant-sync' && e !== cause));
      const who = backup ? SOURCE_NAMES[backup.source || ''] || 'the backup' : '';
      const what = backup ? (backup.reason === 'unheard' ? 'heard no words' : backup.source === 'on-device' && backup.reason === 'network' ? 'its model could not be downloaded' : `${backup.message.charAt(0).toLowerCase()}${backup.message.slice(1).replace(/\.$/, '')}`) : '';
      const tail = backup ? ` The backup listeners could not make the lyrics either (${who}: ${what}).` : '';
      return new TranscriptionFailure({ ...cause, message: `${cause.message}${tail}` });
    }
    return new TranscriptionFailure(cause);
  }
  const vocals = p.vocalPhraseCount;
  if ((p.heardWords ?? 0) === 0 && vocals === 0) return new TranscriptionFailure({ reason: 'no_vocals', message: NO_VOCALS_MESSAGE, transient: false });
  return new TranscriptionFailure({ reason: 'unheard', message: UNHEARD_MESSAGE, transient: false });
}

/** True when the samples are (nearly) silent: no sound to make lyrics from. Pure; samples every `step`. */
export function isSilent(channels: ReadonlyArray<ArrayLike<number>>, step = 64, threshold = 1e-4): boolean {
  for (const ch of channels) {
    for (let i = 0; i < ch.length; i += step) if (Math.abs(ch[i]) > threshold) return false;
  }
  return true;
}
