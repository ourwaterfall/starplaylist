/**
 * Export queue: the pure part (no DOM, no IndexedDB), so every rule here is unit-tested.
 *
 * A job is a frozen SNAPSHOT of what to render: a deep copy of the project (lyrics, timing, the
 * active style with every nested setting, aspect ratio) plus the export settings and the keys of
 * the input files (song, background video, background photos) copied into the queue's own store.
 * Editing the project, switching projects or deleting a photo afterwards never changes a queued
 * job: the runner renders exactly what was queued.
 *
 * Statuses:
 *   queued → preparing → rendering → saving → done
 *                  ↘          ↘         ↘→ failed | cancelled   (Retry puts failed/cancelled back to queued)
 * After a reload, a job that was mid-render is put back to `queued` (it restarts from frame 0).
 */
import type { AspectRatio, LyricAnimationStyle, LyricProject } from '../../types/studio';
import type { ExportFps, ExportResolution } from '../exportPlan';

export type JobStatus = 'queued' | 'preparing' | 'rendering' | 'saving' | 'done' | 'failed' | 'cancelled';

export const ACTIVE_STATUSES: ReadonlyArray<JobStatus> = ['preparing', 'rendering', 'saving'];
export const FINISHED_STATUSES: ReadonlyArray<JobStatus> = ['done', 'failed', 'cancelled'];

export function isActiveStatus(s: JobStatus): boolean {
  return ACTIVE_STATUSES.includes(s);
}
export function isFinishedStatus(s: JobStatus): boolean {
  return FINISHED_STATUSES.includes(s);
}
/** Waiting or working: still needs the app to do something. */
export function isPendingStatus(s: JobStatus): boolean {
  return s === 'queued' || isActiveStatus(s);
}

export interface JobSettings {
  aspectRatio: AspectRatio;
  resolution: ExportResolution;
  fps: ExportFps;
  qualityPct: number;
  /** Target video bitrate (bps) handed to the encoder. */
  videoBitrateBps: number;
}

export interface JobInputs {
  /** The song (audio, or the video whose sound is the track). */
  mediaKey: string | null;
  /** The preview's background video when it is not the song file itself. */
  backdropVideoKey: string | null;
  /** asset id → blob key: background photos / CD art, copied so deleting them later is harmless. */
  photoKeys: Record<string, string>;
  /** asset id → blob key: moving backgrounds (ilham / riri v3 video picked in a style panel). */
  bgMediaKeys: Record<string, string>;
}

export interface JobResultMeta {
  sizeBytes: number;
  mimeType: string;
  ext: 'mp4' | 'webm';
  durationSec: number;
  elapsedSec: number;
  speed: number;
  videoEncoder: string;
  path: 'webcodecs' | 'realtime';
  frameErrors: number;
  /** Paths that failed before the one that made this file (e.g. the hardware encoder stalled). */
  fallbackNotes?: string[];
}

export interface ExportJob {
  id: string;
  createdAt: number;
  /** Position in the queue (lower runs first). */
  order: number;
  projectId: string;
  projectTitle: string;
  /** Short description of what is different about this job: "9:16 · 1080p · 30 fps · Primo v2". */
  label: string;
  styleLabel: string;
  fileName: string;
  /** Tiny JPEG data URL of one frame (may be empty). */
  thumbnail: string;
  snapshot: LyricProject;
  settings: JobSettings;
  inputs: JobInputs;
  status: JobStatus;
  progressPct: number;
  /** Seconds of video rendered so far (for "1:02 / 3:10"). */
  mediaSec: number;
  durationSec: number;
  etaSec: number | null;
  speed: number;
  startedAt: number | null;
  finishedAt: number | null;
  attempts: number;
  /** True when the job was restarted because the app closed / reloaded while it rendered. */
  resumed: boolean;
  error: string | null;
  result: JobResultMeta | null;
  /** Key of the finished file in the queue store (null when only held in memory, or not done). */
  outputKey: string | null;
  downloaded: boolean;
}

export interface QueueState {
  /** Always sorted by `order` (then createdAt). */
  jobs: ExportJob[];
}

export const EMPTY_QUEUE: QueueState = { jobs: [] };

export function sortJobs(jobs: ExportJob[]): ExportJob[] {
  return [...jobs].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

// ---------------------------------------------------------------------------------------------
// Snapshot + creation
// ---------------------------------------------------------------------------------------------

/** Deep copy (structuredClone where available) so later edits to the project never reach the job. */
export function snapshotProject(project: LyricProject): LyricProject {
  const sc = (globalThis as { structuredClone?: <T>(v: T) => T }).structuredClone;
  if (sc) {
    try {
      return sc(project);
    } catch {
      // fall through (functions / odd values: JSON drops them, which is what we want anyway)
    }
  }
  return JSON.parse(JSON.stringify(project)) as LyricProject;
}

let idCounter = 0;
export function newJobId(now = Date.now()): string {
  idCounter = (idCounter + 1) % 1_000_000;
  return `job_${now.toString(36)}_${idCounter.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function fileSlug(title: string): string {
  return (
    (title || 'cadence-track')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 64) || 'cadence-track'
  );
}

/** "my-song-9x16-1080p-30fps" (+ style slug when the job uses another style). The extension is added when done. */
export function jobBaseName(title: string, s: Pick<JobSettings, 'aspectRatio' | 'resolution' | 'fps'>, styleSlug?: string): string {
  const parts = [fileSlug(title), s.aspectRatio.replace(':', 'x'), s.resolution, `${s.fps}fps`];
  if (styleSlug) parts.push(fileSlug(styleSlug));
  return parts.join('-');
}

/** Makes `name` unique among names already used (adds -2, -3 …). */
export function uniqueName(name: string, taken: Iterable<string>): string {
  const set = new Set(taken);
  if (!set.has(name)) return name;
  for (let n = 2; n < 10_000; n++) {
    const candidate = `${name}-${n}`;
    if (!set.has(candidate)) return candidate;
  }
  return `${name}-${Date.now().toString(36)}`;
}

export function jobLabel(s: Pick<JobSettings, 'aspectRatio' | 'resolution' | 'fps'>, styleLabel?: string): string {
  return [s.aspectRatio, s.resolution, `${s.fps} fps`, styleLabel].filter(Boolean).join(' · ');
}

export interface NewJobInput {
  snapshot: LyricProject;
  settings: JobSettings;
  inputs: JobInputs;
  styleLabel: string;
  /** Put the file name's style suffix on (used when variants differ by style). */
  nameWithStyle?: boolean;
  thumbnail?: string;
}

export function createJob(input: NewJobInput, order: number, now: number, takenNames: Iterable<string>): ExportJob {
  const snapshot = { ...input.snapshot, aspectRatio: input.settings.aspectRatio };
  const base = jobBaseName(snapshot.title, input.settings, input.nameWithStyle ? input.styleLabel : undefined);
  return {
    id: newJobId(now),
    createdAt: now,
    order,
    projectId: snapshot.id,
    projectTitle: snapshot.title || 'Untitled',
    label: jobLabel(input.settings, input.styleLabel),
    styleLabel: input.styleLabel,
    fileName: uniqueName(base, takenNames),
    thumbnail: input.thumbnail ?? '',
    snapshot,
    settings: { ...input.settings },
    inputs: {
      mediaKey: input.inputs.mediaKey,
      backdropVideoKey: input.inputs.backdropVideoKey,
      photoKeys: { ...input.inputs.photoKeys },
      bgMediaKeys: { ...input.inputs.bgMediaKeys },
    },
    status: 'queued',
    progressPct: 0,
    mediaSec: 0,
    durationSec: snapshot.durationSec || 0,
    etaSec: null,
    speed: 0,
    startedAt: null,
    finishedAt: null,
    attempts: 0,
    resumed: false,
    error: null,
    result: null,
    outputKey: null,
    downloaded: false,
  };
}

/** Adds jobs at the end (or, with `front`, ahead of every waiting job but behind the one rendering). */
export function addJobs(state: QueueState, inputs: NewJobInput[], now: number, opts: { front?: boolean } = {}): { state: QueueState; added: ExportJob[] } {
  const jobs = sortJobs(state.jobs);
  const taken = jobs.map((j) => j.fileName);
  const added: ExportJob[] = [];
  if (opts.front) {
    const firstWaiting = jobs.find((j) => j.status === 'queued');
    const lastActive = [...jobs].reverse().find((j) => isActiveStatus(j.status));
    // order between the last running job and the first waiting one
    const hi = firstWaiting ? firstWaiting.order : (jobs.length ? jobs[jobs.length - 1].order + 1 : 1);
    const lo = lastActive && (!firstWaiting || lastActive.order < firstWaiting.order) ? lastActive.order : hi - 1;
    const step = (hi - lo) / (inputs.length + 1);
    inputs.forEach((inp, i) => {
      const job = createJob(inp, lo + step * (i + 1), now, taken);
      taken.push(job.fileName);
      added.push(job);
    });
  } else {
    let order = jobs.length ? jobs[jobs.length - 1].order + 1 : 1;
    for (const inp of inputs) {
      const job = createJob(inp, order++, now, taken);
      taken.push(job.fileName);
      added.push(job);
    }
  }
  return { state: { jobs: sortJobs([...jobs, ...added]) }, added };
}

// ---------------------------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------------------------

function patchJob(state: QueueState, id: string, fn: (j: ExportJob) => ExportJob | null): QueueState {
  let changed = false;
  const jobs = state.jobs.map((j) => {
    if (j.id !== id) return j;
    const next = fn(j);
    if (!next || next === j) return j;
    changed = true;
    return next;
  });
  return changed ? { jobs } : state;
}

export function getJob(state: QueueState, id: string): ExportJob | undefined {
  return state.jobs.find((j) => j.id === id);
}

/** The job the runner should start next (first waiting one in queue order). */
export function nextRunnable(state: QueueState): ExportJob | null {
  return sortJobs(state.jobs).find((j) => j.status === 'queued') ?? null;
}

export function markStarted(state: QueueState, id: string, now: number): QueueState {
  return patchJob(state, id, (j) =>
    j.status !== 'queued'
      ? null
      : { ...j, status: 'preparing', startedAt: now, finishedAt: null, attempts: j.attempts + 1, progressPct: 0, mediaSec: 0, etaSec: null, speed: 0, error: null }
  );
}

export interface ProgressUpdate {
  phase: 'preparing' | 'rendering' | 'finishing';
  pct: number;
  mediaSec: number;
  durationSec: number;
  etaSec: number | null;
  speed: number;
}

export function applyProgress(state: QueueState, id: string, p: ProgressUpdate): QueueState {
  return patchJob(state, id, (j) => {
    if (!isActiveStatus(j.status)) return null;
    const status: JobStatus = p.phase === 'preparing' ? 'preparing' : p.phase === 'finishing' ? 'saving' : 'rendering';
    const pct = Math.max(0, Math.min(100, Math.round(p.pct)));
    return {
      ...j,
      status,
      progressPct: pct,
      mediaSec: Number.isFinite(p.mediaSec) ? p.mediaSec : j.mediaSec,
      durationSec: p.durationSec > 0 ? p.durationSec : j.durationSec,
      etaSec: p.etaSec,
      speed: p.speed,
    };
  });
}

export function markDone(state: QueueState, id: string, result: JobResultMeta, outputKey: string | null, now: number): QueueState {
  return patchJob(state, id, (j) =>
    isActiveStatus(j.status)
      ? {
          ...j,
          status: 'done',
          progressPct: 100,
          mediaSec: result.durationSec,
          durationSec: result.durationSec,
          etaSec: 0,
          finishedAt: now,
          result,
          outputKey,
          fileName: j.fileName.endsWith(`.${result.ext}`) ? j.fileName : `${j.fileName}.${result.ext}`,
          error: null,
        }
      : null
  );
}

export function markFailed(state: QueueState, id: string, error: string, now: number): QueueState {
  return patchJob(state, id, (j) => (isActiveStatus(j.status) ? { ...j, status: 'failed', error, finishedAt: now, etaSec: null } : null));
}

/** Cancels a waiting or running job (the runner aborts the running one). */
export function markCancelled(state: QueueState, id: string, now: number): QueueState {
  return patchJob(state, id, (j) => (isPendingStatus(j.status) ? { ...j, status: 'cancelled', finishedAt: now, etaSec: null } : null));
}

/** Failed / cancelled → back in the queue (at the end). Done jobs can be rendered again too. */
export function retryJob(state: QueueState, id: string): QueueState {
  const jobs = sortJobs(state.jobs);
  const last = jobs.length ? jobs[jobs.length - 1].order : 0;
  const next = patchJob(state, id, (j) =>
    isFinishedStatus(j.status)
      ? {
          ...j,
          status: 'queued',
          order: last + 1,
          progressPct: 0,
          mediaSec: 0,
          etaSec: null,
          speed: 0,
          error: null,
          startedAt: null,
          finishedAt: null,
          resumed: false,
          result: j.status === 'done' ? null : j.result,
          outputKey: j.status === 'done' ? null : j.outputKey,
          downloaded: false,
          fileName: j.status === 'done' && j.result ? j.fileName.replace(new RegExp(`\\.${j.result.ext}$`), '') : j.fileName,
        }
      : null
  );
  return next === state ? state : { jobs: sortJobs(next.jobs) };
}

export function removeJob(state: QueueState, id: string): QueueState {
  const jobs = state.jobs.filter((j) => j.id !== id);
  return jobs.length === state.jobs.length ? state : { jobs };
}

/**
 * Moves a WAITING job one place up (-1) or down (+1) among the waiting jobs. Running and finished
 * jobs keep their place (you cannot jump ahead of the one rendering).
 */
export function moveJob(state: QueueState, id: string, dir: -1 | 1): QueueState {
  const jobs = sortJobs(state.jobs);
  const waiting = jobs.filter((j) => j.status === 'queued');
  const idx = waiting.findIndex((j) => j.id === id);
  const swapWith = waiting[idx + dir];
  if (idx < 0 || !swapWith) return state;
  const a = waiting[idx];
  return {
    jobs: sortJobs(
      jobs.map((j) => (j.id === a.id ? { ...j, order: swapWith.order } : j.id === swapWith.id ? { ...j, order: a.order } : j))
    ),
  };
}

export function markDownloaded(state: QueueState, id: string): QueueState {
  return patchJob(state, id, (j) => (j.downloaded ? null : { ...j, downloaded: true }));
}

/** Removes finished (done / failed / cancelled) jobs; returns their ids so their files can be deleted. */
export function clearFinished(state: QueueState): { state: QueueState; removed: string[] } {
  const removed = state.jobs.filter((j) => isFinishedStatus(j.status)).map((j) => j.id);
  if (!removed.length) return { state, removed };
  return { state: { jobs: state.jobs.filter((j) => !isFinishedStatus(j.status)) }, removed };
}

/**
 * Applied once when the app opens (by the tab that runs the queue): anything that was mid-render
 * when the app closed starts again from the beginning; a "done" job whose file was never stored
 * (it was only in memory) is failed with a Retry hint.
 */
export function resumeAfterReload(state: QueueState): { state: QueueState; resumedIds: string[] } {
  const resumedIds: string[] = [];
  const jobs = state.jobs.map((j) => {
    if (isActiveStatus(j.status)) {
      resumedIds.push(j.id);
      return { ...j, status: 'queued' as const, progressPct: 0, mediaSec: 0, etaSec: null, speed: 0, resumed: true };
    }
    if (j.status === 'done' && !j.outputKey) {
      return { ...j, status: 'failed' as const, error: 'The finished file was not kept after the app closed. Tap Retry to render it again.' };
    }
    return j;
  });
  return { state: { jobs: sortJobs(jobs) }, resumedIds };
}

// ---------------------------------------------------------------------------------------------
// Summary (header badge / global progress)
// ---------------------------------------------------------------------------------------------

export interface QueueSummary {
  total: number;
  waiting: number;
  active: number;
  done: number;
  failed: number;
  /** Waiting + working. */
  pending: number;
  running: ExportJob | null;
  /** Progress across every pending job (each counts equally), 0–100. */
  overallPct: number;
  /** Rough time until the whole queue is done (null while unknown). */
  overallEtaSec: number | null;
  /** Done jobs not downloaded yet. */
  unseenDone: number;
}

export function summarize(state: QueueState): QueueSummary {
  const jobs = sortJobs(state.jobs);
  const waitingJobs = jobs.filter((j) => j.status === 'queued');
  const activeJobs = jobs.filter((j) => isActiveStatus(j.status));
  const running = activeJobs[0] ?? null;
  const pendingJobs = [...activeJobs, ...waitingJobs];
  const overallPct = pendingJobs.length
    ? Math.round(pendingJobs.reduce((s, j) => s + (isActiveStatus(j.status) ? j.progressPct : 0), 0) / pendingJobs.length)
    : 0;
  let overallEtaSec: number | null = null;
  if (running && running.etaSec !== null && running.speed > 0) {
    overallEtaSec = running.etaSec + waitingJobs.reduce((s, j) => s + (j.durationSec || 0) / running.speed, 0);
  }
  return {
    total: jobs.length,
    waiting: waitingJobs.length,
    active: activeJobs.length,
    done: jobs.filter((j) => j.status === 'done').length,
    failed: jobs.filter((j) => j.status === 'failed').length,
    pending: pendingJobs.length,
    running,
    overallPct,
    overallEtaSec,
    unseenDone: jobs.filter((j) => j.status === 'done' && !j.downloaded).length,
  };
}

// ---------------------------------------------------------------------------------------------
// Variants ("export it many different ways")
// ---------------------------------------------------------------------------------------------

export const MAX_VARIANTS_PER_ADD = 24;

export interface VariantChoice {
  aspectRatios: AspectRatio[];
  resolutions: ExportResolution[];
  fps: ExportFps[];
  /** Style ids; empty = the project's current style. */
  styles: LyricAnimationStyle[];
}

export interface Variant {
  aspectRatio: AspectRatio;
  resolution: ExportResolution;
  fps: ExportFps;
  style: LyricAnimationStyle | null;
}

function uniq<T>(xs: T[]): T[] {
  return Array.from(new Set(xs));
}

/** Every combination of the ticked options (styles × ratios × resolutions × fps), capped. */
export function expandVariants(choice: VariantChoice, max = MAX_VARIANTS_PER_ADD): { variants: Variant[]; truncated: boolean } {
  const ars = uniq(choice.aspectRatios);
  const res = uniq(choice.resolutions);
  const fpss = uniq(choice.fps);
  const styles: Array<LyricAnimationStyle | null> = choice.styles.length ? uniq(choice.styles) : [null];
  const out: Variant[] = [];
  let total = 0;
  for (const style of styles)
    for (const aspectRatio of ars)
      for (const resolution of res)
        for (const fps of fpss) {
          total++;
          if (out.length < max) out.push({ aspectRatio, resolution, fps, style });
        }
  return { variants: out, truncated: total > out.length };
}

export function countVariants(choice: VariantChoice): number {
  const s = choice.styles.length ? uniq(choice.styles).length : 1;
  return s * uniq(choice.aspectRatios).length * uniq(choice.resolutions).length * uniq(choice.fps).length;
}

// ---------------------------------------------------------------------------------------------
// Persistence helpers
// ---------------------------------------------------------------------------------------------

/** Every blob key still needed by some job (inputs of unfinished jobs, outputs of done ones, inputs kept for Retry). */
export function blobKeysInUse(jobs: ExportJob[]): Set<string> {
  const keys = new Set<string>();
  for (const j of jobs) {
    if (j.inputs.mediaKey) keys.add(j.inputs.mediaKey);
    if (j.inputs.backdropVideoKey) keys.add(j.inputs.backdropVideoKey);
    for (const k of Object.values(j.inputs.photoKeys)) keys.add(k);
    for (const k of Object.values(j.inputs.bgMediaKeys)) keys.add(k);
    if (j.outputKey) keys.add(j.outputKey);
  }
  return keys;
}

const STATUSES: ReadonlyArray<JobStatus> = ['queued', 'preparing', 'rendering', 'saving', 'done', 'failed', 'cancelled'];

function strRecord(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object') return {};
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) if (typeof val === 'string') out[k] = val;
  return out;
}

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d: string) => (typeof v === 'string' ? v : d);

/**
 * Reads a stored job back, tolerating older / partial records. Returns null for anything that
 * cannot be rendered (no snapshot or settings), so one bad record never breaks the queue.
 */
export function deserializeJob(raw: unknown): ExportJob | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<ExportJob> & Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.snapshot || typeof r.snapshot !== 'object' || !r.settings || typeof r.settings !== 'object') return null;
  const snap = r.snapshot as LyricProject;
  if (!Array.isArray(snap.lyrics) || !snap.style) return null;
  const s = r.settings as Partial<JobSettings>;
  const aspectRatio = (['16:9', '4:3', '9:16', '1:1'] as AspectRatio[]).includes(s.aspectRatio as AspectRatio) ? (s.aspectRatio as AspectRatio) : snap.aspectRatio || '16:9';
  const resolution: ExportResolution = s.resolution === '720p' ? '720p' : '1080p';
  const fps: ExportFps = s.fps === 24 || s.fps === 30 ? s.fps : 60;
  const inputs = (r.inputs ?? {}) as Partial<JobInputs>;
  const status = STATUSES.includes(r.status as JobStatus) ? (r.status as JobStatus) : 'queued';
  const result = r.result && typeof r.result === 'object' ? (r.result as JobResultMeta) : null;
  return {
    id: r.id,
    createdAt: num(r.createdAt, 0),
    order: num(r.order, 0),
    projectId: str(r.projectId, snap.id || ''),
    projectTitle: str(r.projectTitle, snap.title || 'Untitled'),
    label: str(r.label, jobLabel({ aspectRatio, resolution, fps })),
    styleLabel: str(r.styleLabel, ''),
    fileName: str(r.fileName, jobBaseName(snap.title, { aspectRatio, resolution, fps })),
    thumbnail: str(r.thumbnail, ''),
    snapshot: snap,
    settings: { aspectRatio, resolution, fps, qualityPct: num(s.qualityPct, 75), videoBitrateBps: num(s.videoBitrateBps, 8_000_000) },
    inputs: {
      mediaKey: typeof inputs.mediaKey === 'string' ? inputs.mediaKey : null,
      backdropVideoKey: typeof inputs.backdropVideoKey === 'string' ? inputs.backdropVideoKey : null,
      photoKeys: strRecord(inputs.photoKeys),
      bgMediaKeys: strRecord(inputs.bgMediaKeys),
    },
    status,
    progressPct: num(r.progressPct, 0),
    mediaSec: num(r.mediaSec, 0),
    durationSec: num(r.durationSec, snap.durationSec || 0),
    etaSec: typeof r.etaSec === 'number' ? r.etaSec : null,
    speed: num(r.speed, 0),
    startedAt: typeof r.startedAt === 'number' ? r.startedAt : null,
    finishedAt: typeof r.finishedAt === 'number' ? r.finishedAt : null,
    attempts: num(r.attempts, 0),
    resumed: r.resumed === true,
    error: typeof r.error === 'string' ? r.error : null,
    result,
    outputKey: typeof r.outputKey === 'string' ? r.outputKey : null,
    downloaded: r.downloaded === true,
  };
}

/** Plain-data copy for IndexedDB (structured clone safe: no functions, no class instances). */
export function serializeJob(job: ExportJob): ExportJob {
  return JSON.parse(JSON.stringify(job)) as ExportJob;
}

export function loadState(rawRecords: unknown[]): QueueState {
  const jobs: ExportJob[] = [];
  const seen = new Set<string>();
  for (const raw of rawRecords) {
    const j = deserializeJob(raw);
    if (j && !seen.has(j.id)) {
      seen.add(j.id);
      jobs.push(j);
    }
  }
  return { jobs: sortJobs(jobs) };
}

/** Merges jobs another tab added (present in storage, unknown here) without touching jobs this tab runs. */
export function mergeNewJobs(state: QueueState, stored: ExportJob[]): QueueState {
  const known = new Set(state.jobs.map((j) => j.id));
  const fresh = stored.filter((j) => !known.has(j.id));
  return fresh.length ? { jobs: sortJobs([...state.jobs, ...fresh]) } : state;
}

// ---------------------------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------------------------

export function formatEta(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '…';
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return m > 0 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`;
}

export function statusText(j: Pick<ExportJob, 'status' | 'progressPct' | 'resumed'>): string {
  switch (j.status) {
    case 'queued':
      return j.resumed ? 'Waiting (restarts from the beginning)' : 'Waiting';
    case 'preparing':
      return 'Preparing audio and encoder…';
    case 'rendering':
      return `Rendering ${j.progressPct}%`;
    case 'saving':
      return 'Finishing file…';
    case 'done':
      return 'Ready';
    case 'failed':
      return 'Failed';
    case 'cancelled':
      return 'Cancelled';
  }
}
