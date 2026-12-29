/**
 * Batch upload queue: the pure rules (Dec 2026).
 *
 * The user: "add multiple file uploads ... during those file uploads I have full control and ai works
 * on all of those audios or video to audio at once and if one fails it retries".
 *
 * Every picked audio / video file is one queue item, and becomes its own project when it finishes.
 * Items run side by side (a concurrency cap, 5 by default since 2026-12-27), each through the same import pipeline as
 * the single Import window, with its own lyrics hints, sync effort and video style. A failed try
 * is retried automatically with exponential backoff (3 tries by default), then waits for a manual
 * retry; one item failing never stops the others. Nothing here touches the DOM, timers or storage
 * (see batchQueue.ts for the engine and browserBatch.ts for the app wiring).
 */
import type { LyricAnimationStyle } from '../../types/studio';
import type { SyncEffort } from '../syncSettings';
import type { SettingsGroupId } from '../settingsCopy';
import type { FailureReason } from '../transcribeFailure';

export type BatchStatus =
  | 'queued'
  | 'extracting'
  | 'transcribing'
  | 'syncing'
  | 'saving'
  | 'done'
  | 'failed'
  | 'retrying'
  | 'paused'
  | 'cancelled';

/** Statuses of an item the AI is working on right now. */
export const RUNNING_STATUSES: readonly BatchStatus[] = ['extracting', 'transcribing', 'syncing', 'saving'];
/** Statuses that still have work ahead (counted as "in progress"). */
export const PENDING_STATUSES: readonly BatchStatus[] = ['queued', 'retrying', ...RUNNING_STATUSES];

export const STATUS_LABELS: Record<BatchStatus, string> = {
  queued: 'Queued',
  extracting: 'Extracting',
  transcribing: 'Transcribing',
  syncing: 'Syncing',
  saving: 'Saving',
  done: 'Done',
  failed: 'Failed',
  retrying: 'Retrying',
  paused: 'Paused',
  cancelled: 'Cancelled',
};

export function isRunning(s: BatchStatus): boolean {
  return RUNNING_STATUSES.includes(s);
}

/** Copy settings from another video onto this one when it is made (see settingsCopy.ts). */
export interface PendingSettingsCopy {
  /** Project the settings come from. */
  fromProjectId: string;
  fromTitle: string;
  groups: SettingsGroupId[];
}

/** What the user chose for one file (editable until it finishes). */
export interface BatchItemOptions {
  titleHint: string;
  artistHint: string;
  languageHint: string;
  /** Lyrics pasted for this song: aligned instead of a full transcription. */
  existingLyrics: string;
  syncEffort: SyncEffort;
  /** Video style the project opens in; null = the default style for new projects. */
  styleId: LyricAnimationStyle | null;
  settingsCopy: PendingSettingsCopy | null;
}

export interface BatchItem {
  id: string;
  fileName: string;
  fileSize: number;
  fileType: string;
  kind: 'audio' | 'video';
  addedAt: number;
  /** Position in the queue (lower runs first). */
  order: number;
  status: BatchStatus;
  /** 0-100 for the current try. */
  progress: number;
  /** What the AI is doing right now ("Listening to identify the song…"). */
  stage: string;
  /** Tries made so far (reset by a manual retry). */
  attempts: number;
  /** Last error, shown on the item. */
  error: string | null;
  /** When an automatic retry starts (status 'retrying'). */
  nextRetryAt: number | null;
  options: BatchItemOptions;
  /** Small picture of a video's first seconds (data URL); none for audio. */
  thumb?: string;
  /** Set when done. */
  projectId?: string;
  title?: string;
  artist?: string;
  lineCount?: number;
  wordCount?: number;
  durationSec?: number;
  /** Set when a fallback made the lyrics: "Partial" / "From LRCLIB" / "Low confidence" / "Add lyrics". */
  quality?: { level: 'partial' | 'lrclib' | 'low' | 'placeholder'; note: string; tried?: string[] };
  /** The speech model that made the lyrics, e.g. "Whisper (Cloudflare)". */
  provider?: string;
  /** The song as identified (title, artist, 0..1 confidence, which signals agreed, lyrics source). */
  song?: { title: string; artist: string; confidence: number; signals: string[]; lyricsSource?: string; pinned?: string; lyricsSynced?: boolean; note?: string; alternatives?: Array<{ title: string; artist: string; confidence: number }>; section?: { songSecAtClipStart: number; speed: number; fromSec: number; toSec: number; how: string }; sectionChoices?: Array<{ songSecAtClipStart: number; speed: number; label: string; preview: string }> } | null;
  /** The automatic review after the song: how many fixes, and the one-line note. */
  review?: { count: number; note: string; undone?: boolean } | null;
  startedAt?: number;
  finishedAt?: number;
  /** Times the app closed (reload / phone ran out of memory) while this item was being worked on. */
  interruptions?: number;
  /** Why the last try failed (billing, rate_limit, no_vocals, ...); the next try changes strategy by it. */
  failureReason?: FailureReason | null;
  /** Done, but with something to check (e.g. only part of the lyrics could be heard). */
  warning?: string | null;
  /** Automatic resumes after a transient failure (a rate limit, the connection) since the last manual Retry. */
  autoResumes?: number;
  /** Rate-limit waits that did not count as a try. */
  rateLimitWaits?: number;
}

export interface BatchSettings {
  /** How many songs the AI works on at once (1-5; the rest wait their turn). */
  concurrency: number;
  /** Tries per item before it waits for a manual retry (1-5). */
  maxAttempts: number;
  /** First automatic retry waits this long; each next one twice as long (with jitter). */
  baseDelayMs: number;
  /** Longest wait between tries. */
  maxDelayMs: number;
  /** 2 = the "At once" choice was made with the 1-5 control (older saves start at the new default, 5). */
  concurrencyV?: number;
}

export const MIN_CONCURRENCY = 1;
/**
 * Up to 5 songs are worked on at the same time (2026-12-27, the user: "fix it so it can transcribe 5
 * audios at once"). The "Rate exceeded." bursts of 2026-12-26 (3 songs x 3 parts x several model
 * windows) are held off below the songs: every same-origin /api request goes through the rate
 * guard (at most DEFAULT_MAX_CONCURRENT_API in flight, paced, one pause per burst), AI calls share
 * AI_SLOTS, and each model rotates on its own 429. So 5 songs share the same request budget that
 * 2 did; songs decode, fingerprint and sync on the device side by side while waiting their turn.
 */
export const MAX_CONCURRENCY = 5;
/** Most files one pick / drop adds to the queue. */
export const MAX_FILES_PER_UPLOAD = 50;
/** An item the app closed on this many times is set aside as failed instead of starting again. */
export const MAX_INTERRUPTIONS = 3;
/** A rate limit waits (with the provider's own wait time) instead of using up a try, this many times. */
export const MAX_RATE_LIMIT_WAITS = 4;
/** A failure that waiting fixes (rate limit, connection, busy) resumes by itself this many times. */
export const MAX_AUTO_RESUMES = 2;
/** First automatic resume after a transient failure; doubled for the next. */
export const AUTO_RESUME_MS = 5 * 60_000;
/** After a rate limit, only one song is worked on at a time for this long. */
export const RATE_LIMIT_THROTTLE_MS = 2 * 60_000;

export const DEFAULT_BATCH_SETTINGS: BatchSettings = {
  concurrency: 5,
  maxAttempts: 3,
  baseDelayMs: 4000,
  maxDelayMs: 60_000,
};

export function sanitizeBatchSettings(raw: unknown): BatchSettings {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof BatchSettings, unknown>>;
  const num = (x: unknown, d: number, lo: number, hi: number) => {
    const n = typeof x === 'number' && Number.isFinite(x) ? Math.round(x) : d;
    return Math.max(lo, Math.min(hi, n));
  };
  return {
    concurrency: num(v.concurrency, DEFAULT_BATCH_SETTINGS.concurrency, MIN_CONCURRENCY, MAX_CONCURRENCY),
    concurrencyV: 2,
    maxAttempts: num(v.maxAttempts, DEFAULT_BATCH_SETTINGS.maxAttempts, 1, 5),
    baseDelayMs: num(v.baseDelayMs, DEFAULT_BATCH_SETTINGS.baseDelayMs, 0, 120_000),
    maxDelayMs: num(v.maxDelayMs, DEFAULT_BATCH_SETTINGS.maxDelayMs, 0, 600_000),
  };
}

/**
 * Wait before try number `attempt + 1` (attempt = tries already failed, from 1): base * 2^(attempt-1),
 * capped, with +-15 % jitter so several items that failed together do not all retry at once.
 * A rate limit (HTTP 429 / "quota") waits 3x longer.
 */
export function backoffDelayMs(attempt: number, s: Pick<BatchSettings, 'baseDelayMs' | 'maxDelayMs'>, opts: { random?: number; rateLimited?: boolean } = {}): number {
  const n = Math.max(1, Math.floor(attempt));
  const raw = s.baseDelayMs * Math.pow(2, n - 1) * (opts.rateLimited ? 3 : 1);
  const capped = Math.min(s.maxDelayMs, raw);
  const r = opts.random ?? 0.5;
  return Math.max(0, Math.round(capped * (0.85 + 0.3 * Math.max(0, Math.min(1, r)))));
}

/** A failure the provider told us to slow down for. */
export function isRateLimitError(err: unknown): boolean {
  const msg = errorMessage(err);
  if (/\b402\b|prepayment credits|credits? (?:are )?(?:depleted|exhausted)|insufficient credits?/i.test(msg)) return false;
  return /\b429\b|rate.?limit|too many requests|quota|resource.?exhausted/i.test(msg);
}

/**
 * Failures that trying again can't fix (an unsupported or unreadable file, missing key, depleted
 * billing credits). Everything else (network, a busy or failing AI provider, a timeout) is retried
 * automatically.
 */
export function isPermanentError(err: unknown): boolean {
  if (err && typeof err === 'object' && (err as { permanent?: unknown }).permanent === true) return true;
  const msg = errorMessage(err);
  return /unsupported (file|format)|cannot be used|not an audio|no audio track|file (is )?too (large|big)|file (was )?not kept|could not read the file|could not be decoded|api key (is )?missing|not set up on this server|key on this server was refused|refused this key|declined to write out|prepayment credits|credits? (?:are )?(?:depleted|exhausted)|insufficient credits?|\b402\b/i.test(msg);
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name || 'Something went wrong';
  if (typeof err === 'string') return err;
  return 'Something went wrong';
}

/** Error with a flag: never retried automatically. */
export class PermanentBatchError extends Error {
  readonly permanent = true;
}

/** Items in queue order. */
export function sortItems(items: readonly BatchItem[]): BatchItem[] {
  return [...items].sort((a, b) => a.order - b.order || a.addedAt - b.addedAt);
}

/** Next item allowed to start (queue order), or null. */
export function nextRunnable(items: readonly BatchItem[]): BatchItem | null {
  for (const it of sortItems(items)) if (it.status === 'queued') return it;
  return null;
}

export function runningCount(items: readonly BatchItem[]): number {
  return items.filter((i) => isRunning(i.status)).length;
}

/** Moves one item up / down / to the top of the queue; returns items with new `order`s (0..n-1). */
export function moveItem(items: readonly BatchItem[], id: string, to: 'up' | 'down' | 'top' | 'bottom'): BatchItem[] {
  const list = sortItems(items);
  const i = list.findIndex((x) => x.id === id);
  if (i < 0) return list;
  const [it] = list.splice(i, 1);
  const j = to === 'top' ? 0 : to === 'bottom' ? list.length : to === 'up' ? Math.max(0, i - 1) : Math.min(list.length, i + 1);
  list.splice(j, 0, it);
  return list.map((x, k) => (x.order === k ? x : { ...x, order: k }));
}

/** The pipeline's step -> the item's status. */
export function statusForStep(step: 'extract' | 'transcribe' | 'search' | 'align'): BatchStatus {
  if (step === 'extract') return 'extracting';
  if (step === 'align') return 'syncing';
  return 'transcribing';
}

export interface BatchSummary {
  total: number;
  done: number;
  failed: number;
  running: number;
  waiting: number;
  paused: number;
  cancelled: number;
  /** Overall progress 0-100 (done items count 100, failed / cancelled are left out). */
  pct: number;
}

export function summarize(items: readonly BatchItem[]): BatchSummary {
  let done = 0, failed = 0, running = 0, waiting = 0, paused = 0, cancelled = 0, sum = 0, counted = 0;
  for (const it of items) {
    if (it.status === 'done') done++;
    else if (it.status === 'failed') failed++;
    else if (it.status === 'paused') paused++;
    else if (it.status === 'cancelled') cancelled++;
    else if (isRunning(it.status)) running++;
    else waiting++;
    if (it.status !== 'failed' && it.status !== 'cancelled') {
      counted++;
      sum += it.status === 'done' ? 100 : Math.max(0, Math.min(100, it.progress));
    }
  }
  return { total: items.length, done, failed, running, waiting, paused, cancelled, pct: counted ? Math.round(sum / counted) : 0 };
}

// ---------------------------------------------------------------------------------------------
// Saving the queue (localStorage JSON; the files themselves are in IndexedDB)
// ---------------------------------------------------------------------------------------------

export interface PersistedBatch {
  v: 1;
  items: BatchItem[];
  settings: BatchSettings;
}

const STATUSES: readonly BatchStatus[] = ['queued', 'extracting', 'transcribing', 'syncing', 'saving', 'done', 'failed', 'retrying', 'paused', 'cancelled'];

/**
 * Reads a saved queue. An item the AI was working on when the page closed (or one waiting for an
 * automatic retry) is queued again and starts over from the beginning.
 */
export function restoreBatch(raw: unknown): PersistedBatch {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Partial<PersistedBatch>;
  const items: BatchItem[] = [];
  for (const r of Array.isArray(v.items) ? v.items : []) {
    if (!r || typeof r !== 'object' || typeof r.id !== 'string' || typeof r.fileName !== 'string') continue;
    const status: BatchStatus = STATUSES.includes(r.status) ? r.status : 'queued';
    const autoResume = status === 'failed' && typeof r.nextRetryAt === 'number' && r.nextRetryAt > 0;
    const interrupted = isRunning(status) || status === 'retrying' || autoResume;
    // closed mid-work (not a planned retry wait): counted, so a song that keeps crashing the tab
    // (too big for the phone's memory) stops restarting forever
    const interruptions = (Number(r.interruptions) || 0) + (isRunning(status) ? 1 : 0);
    const givenUp = isRunning(status) && interruptions >= MAX_INTERRUPTIONS;
    items.push({
      ...r,
      interruptions,
      status: givenUp ? 'failed' : interrupted ? 'queued' : status,
      progress: status === 'done' ? 100 : interrupted ? 0 : Number(r.progress) || 0,
      stage: givenUp ? 'Failed' : interrupted ? 'Starting again after the app was reopened' : String(r.stage || ''),
      ...(givenUp
        ? { error: `The app closed ${interruptions} times while working on this file. It may be too big for this device: try it again on its own (Retry), or on a computer.` }
        : {}),
      nextRetryAt: null,
      attempts: Number(r.attempts) || 0,
      ...(givenUp ? {} : { error: typeof r.error === 'string' ? r.error : null }),
      order: Number.isFinite(r.order) ? r.order : items.length,
      options: { ...defaultItemOptions('fastest'), ...(r.options || {}) },
    });
  }
  // a queue saved with the old 1-2 "At once" control (before 2026-12-27) starts at the new default once
  const rawSettings = (v.settings && typeof v.settings === 'object' ? v.settings : {}) as Partial<BatchSettings>;
  const settings = sanitizeBatchSettings(rawSettings.concurrencyV === 2 ? rawSettings : { ...rawSettings, concurrency: DEFAULT_BATCH_SETTINGS.concurrency });
  return { v: 1, items, settings };
}

export function defaultItemOptions(syncEffort: SyncEffort): BatchItemOptions {
  return { titleHint: '', artistHint: '', languageHint: '', existingLyrics: '', syncEffort, styleId: null, settingsCopy: null };
}
