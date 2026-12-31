/**
 * Audio upload history and duplicate-upload guard (Dec 2026).
 *
 * The user: "add so I cannot upload duplicate audio in one go, unless they clear the history of
 * audio history". Every uploaded song is remembered by its content key (`audioKey`: file size +
 * hash of the first and last 512 KB), so picking the same audio again (single import, batch pick,
 * or the same file twice in one pick) is skipped with a clear message naming the duplicate.
 * Deleting the project that owns the audio, or "Clear audio history" in Projects, forgets the
 * remembered entries so the file can be uploaded again.
 *
 * The remembered list lives beside the projects in localStorage, per account. Existing projects
 * are folded in once (so their audio is not uploaded twice after this update); clearing stamps
 * `clearedAt` so those older projects are not folded back in by the next sync. Project
 * `audioKey`s themselves are never changed: the PR #325 playback-identity safeguards stay intact.
 */
import { audioKey } from './audioKey';
import { normalizeAudioKey } from './audioIdentity';

export interface AudioHistoryEntry {
  /** Content key (`<size>-<hex>`, see audioKey.ts). */
  key: string;
  /** Original file name (or project title) used in duplicate messages. */
  name: string;
  /** Project this audio belongs to, when known. */
  projectId?: string;
  /** Project title, when known. */
  title?: string;
  /** When it was remembered. */
  addedAt: number;
}

export interface AudioHistoryState {
  entries: AudioHistoryEntry[];
  /** When the user last cleared the audio history (0 = never). */
  clearedAt: number;
}

export interface AudioHistoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface AudioHistoryProject {
  id: string;
  title?: string;
  sourceFileName?: string;
  audioKey?: string;
  createdAt?: number;
  updatedAt?: number;
}

export interface AudioCandidate<F = unknown> {
  name: string;
  /** `audioKey(file)`; an empty / invalid key never blocks the file. */
  key: string;
  file?: F;
}

export interface AudioDuplicate {
  name: string;
  key: string;
  reason: 'history' | 'batch';
  /** For `history`: the remembered file name. For `batch`: the earlier file in this pick. */
  matchName?: string;
  /** For `history`: the existing project title, when known. */
  matchTitle?: string;
  matchProjectId?: string;
}

const STORAGE_PREFIX = 'starplaylist.audioHistory.v1.';

function defaultStorage(): AudioHistoryStorage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function audioHistoryStorageKey(ownerId: string): string {
  return `${STORAGE_PREFIX}${ownerId || 'local'}`;
}

function cleanText(value: unknown, max = 240): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function sanitizeEntry(raw: unknown): AudioHistoryEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const v = raw as Record<string, unknown>;
  const key = normalizeAudioKey(v.key);
  if (!key) return null;
  const name = cleanText(v.name) || cleanText(v.title) || 'Audio file';
  const projectId = cleanText(v.projectId, 160) || undefined;
  const title = cleanText(v.title, 160) || undefined;
  const addedAt = Number.isFinite(Number(v.addedAt)) ? Number(v.addedAt) : 0;
  return { key, name, ...(projectId ? { projectId } : {}), ...(title ? { title } : {}), addedAt };
}

function readState(ownerId: string, storage: AudioHistoryStorage | null): { state: AudioHistoryState; exists: boolean } {
  if (!storage) return { state: { entries: [], clearedAt: 0 }, exists: false };
  let raw: string | null = null;
  try {
    raw = storage.getItem(audioHistoryStorageKey(ownerId));
  } catch {
    return { state: { entries: [], clearedAt: 0 }, exists: false };
  }
  if (raw === null) return { state: { entries: [], clearedAt: 0 }, exists: false };
  try {
    const parsed = JSON.parse(raw) as { entries?: unknown; clearedAt?: unknown };
    const entries = Array.isArray(parsed?.entries)
      ? parsed.entries.map(sanitizeEntry).filter((e): e is AudioHistoryEntry => Boolean(e))
      : [];
    const clearedAt = Number.isFinite(Number(parsed?.clearedAt)) ? Math.max(0, Number(parsed.clearedAt)) : 0;
    return { state: { entries, clearedAt }, exists: true };
  } catch {
    return { state: { entries: [], clearedAt: 0 }, exists: true };
  }
}

function writeState(ownerId: string, state: AudioHistoryState, storage: AudioHistoryStorage | null): void {
  if (!storage) return;
  try {
    storage.setItem(audioHistoryStorageKey(ownerId), JSON.stringify({ v: 1, ...state }));
  } catch {
    // storage full / unavailable: the in-memory project keys still work for this visit
  }
}

/** The remembered audio entries for this account (empty when none / storage unavailable). */
export function loadAudioHistory(ownerId: string, storage: AudioHistoryStorage | null = defaultStorage()): AudioHistoryEntry[] {
  return readState(ownerId, storage).state.entries;
}

/** Remembers one uploaded audio file (same project + key replaces its old entry). */
export function rememberAudioUpload(
  ownerId: string,
  input: { key: string; name?: string; title?: string; projectId?: string; addedAt?: number },
  storage: AudioHistoryStorage | null = defaultStorage()
): AudioHistoryEntry | null {
  const key = normalizeAudioKey(input.key);
  if (!key) return null;
  const { state } = readState(ownerId, storage);
  const projectId = cleanText(input.projectId, 160) || undefined;
  const title = cleanText(input.title, 160) || undefined;
  const name = cleanText(input.name) || title || 'Audio file';
  const entry: AudioHistoryEntry = {
    key,
    name,
    ...(projectId ? { projectId } : {}),
    ...(title ? { title } : {}),
    addedAt: Number.isFinite(Number(input.addedAt)) ? Number(input.addedAt) : Date.now(),
  };
  const entries = state.entries.filter((e) => !(e.key === key && e.projectId && projectId && e.projectId === projectId));
  entries.push(entry);
  writeState(ownerId, { entries, clearedAt: state.clearedAt }, storage);
  return entry;
}

/**
 * Folds existing projects' audio keys into the audio history (without resurrecting projects from
 * before the last "Clear audio history"). Call whenever the project list changes.
 */
export function syncAudioHistoryWithProjects(
  ownerId: string,
  projects: readonly AudioHistoryProject[],
  storage: AudioHistoryStorage | null = defaultStorage()
): AudioHistoryState {
  const { state, exists } = readState(ownerId, storage);
  const knownProjectIds = new Set(state.entries.map((e) => e.projectId).filter((id): id is string => Boolean(id)));
  const next = [...state.entries];
  let changed = !exists;
  for (const p of projects) {
    const key = normalizeAudioKey(p.audioKey);
    if (!key) continue;
    if (state.clearedAt > 0) {
      const created = Number(p.createdAt) || 0;
      // projects from before the clear stay forgotten; only uploads made after it count again
      if (created <= state.clearedAt) continue;
    }
    if (knownProjectIds.has(p.id)) continue;
    const title = cleanText(p.title, 160) || undefined;
    const name = cleanText(p.sourceFileName) || title || 'Audio file';
    next.push({
      key,
      name,
      projectId: p.id,
      ...(title ? { title } : {}),
      addedAt: Number(p.createdAt) || Date.now(),
    });
    knownProjectIds.add(p.id);
    changed = true;
  }
  if (changed) {
    const out = { entries: next, clearedAt: state.clearedAt };
    writeState(ownerId, out, storage);
    return out;
  }
  return state;
}

/** Forgets the audio remembered for one project (deleting it lets the file be uploaded again). */
export function forgetAudioUploadsForProject(
  ownerId: string,
  projectId: string,
  audioKeyValue?: string,
  storage: AudioHistoryStorage | null = defaultStorage()
): AudioHistoryEntry[] {
  const { state } = readState(ownerId, storage);
  const key = normalizeAudioKey(audioKeyValue);
  const entries = state.entries.filter((e) => {
    if (e.projectId === projectId) return false;
    if (!e.projectId && key && e.key === key) return false;
    return true;
  });
  if (entries.length !== state.entries.length) writeState(ownerId, { entries, clearedAt: state.clearedAt }, storage);
  return entries;
}

/** "Clear audio history": forgets every remembered audio entry so those files can be uploaded again. */
export function clearAudioHistory(
  ownerId: string,
  storage: AudioHistoryStorage | null = defaultStorage(),
  now: number = Date.now()
): AudioHistoryState {
  const state: AudioHistoryState = { entries: [], clearedAt: now };
  writeState(ownerId, state, storage);
  return state;
}

/** The remembered entries, ready for duplicate checks. */
export function audioHistoryByKey(entries: readonly AudioHistoryEntry[]): Map<string, AudioHistoryEntry> {
  const map = new Map<string, AudioHistoryEntry>();
  for (const e of entries) {
    const key = normalizeAudioKey(e.key);
    if (!key) continue;
    const prev = map.get(key);
    // prefer an entry that names the existing project
    if (!prev || (!prev.title && e.title)) map.set(key, e);
  }
  return map;
}

/**
 * Splits a pick into files to add and duplicates to skip. A file is a duplicate when its key is
 * already in the audio history, or matches an earlier file in the same pick. Pure.
 */
export function findAudioDuplicates<F = unknown>(
  candidates: readonly AudioCandidate<F>[],
  history: readonly AudioHistoryEntry[]
): { accepted: AudioCandidate<F>[]; duplicates: AudioDuplicate[] } {
  const historyByKey = audioHistoryByKey(history);
  const seen = new Map<string, string>();
  const accepted: AudioCandidate<F>[] = [];
  const duplicates: AudioDuplicate[] = [];
  for (const candidate of candidates) {
    const key = normalizeAudioKey(candidate.key);
    if (!key) {
      // cannot compare an unreadable key: never block the upload
      accepted.push(candidate);
      continue;
    }
    const remembered = historyByKey.get(key);
    if (remembered) {
      duplicates.push({
        name: candidate.name,
        key,
        reason: 'history',
        matchName: remembered.name,
        ...(remembered.title ? { matchTitle: remembered.title } : {}),
        ...(remembered.projectId ? { matchProjectId: remembered.projectId } : {}),
      });
      continue;
    }
    const earlier = seen.get(key);
    if (earlier !== undefined) {
      duplicates.push({ name: candidate.name, key, reason: 'batch', matchName: earlier });
      continue;
    }
    seen.set(key, candidate.name);
    accepted.push(candidate);
  }
  return { accepted, duplicates };
}

/** `audioKey(file)` for each file (in order), then `findAudioDuplicates`. */
export async function screenAudioFiles<F extends { name?: string }>(
  files: readonly F[],
  history: readonly AudioHistoryEntry[],
  keyOf: (file: F) => Promise<string> = (file) => audioKey(file as unknown as Blob)
): Promise<{ accepted: Array<{ file: F; key: string }>; duplicates: AudioDuplicate[] }> {
  const candidates: Array<AudioCandidate<F>> = [];
  for (const file of files) {
    let key = '';
    try {
      key = await keyOf(file);
    } catch {
      key = '';
    }
    candidates.push({ name: file.name || 'Audio file', key, file });
  }
  const out = findAudioDuplicates(candidates, history);
  return {
    accepted: out.accepted.map((c) => ({ file: c.file as F, key: normalizeAudioKey(c.key) || '' })),
    duplicates: out.duplicates,
  };
}

/** Loads the account's audio history and screens a pick against it. */
export async function screenAudioUpload<F extends { name?: string }>(
  ownerId: string,
  files: readonly F[],
  options: {
    storage?: AudioHistoryStorage | null;
    keyOf?: (file: F) => Promise<string>;
  } = {}
): Promise<{ accepted: Array<{ file: F; key: string }>; duplicates: AudioDuplicate[] }> {
  const history = loadAudioHistory(ownerId, options.storage === undefined ? defaultStorage() : options.storage);
  return screenAudioFiles(files, history, options.keyOf);
}

/** One short message naming the duplicates (null when there are none). */
export function describeDuplicateAudio(duplicates: readonly AudioDuplicate[], limit = 3): string | null {
  if (!duplicates.length) return null;
  const hasHistory = duplicates.some((d) => d.reason === 'history');
  if (duplicates.length === 1) {
    const d = duplicates[0];
    if (d.reason === 'history') {
      const where = d.matchTitle
        ? ` (already uploaded as "${d.matchTitle}")`
        : d.matchName && d.matchName !== d.name
          ? ` (already uploaded as "${d.matchName}")`
          : '';
      return `"${d.name}" was skipped because it is already in your audio history${where}. Clear audio history to upload it again.`;
    }
    return `"${d.name}" was skipped because it has the same audio as "${d.matchName || 'another file'}" in this upload.`;
  }
  const shown = duplicates.slice(0, limit).map((d) =>
    d.reason === 'history'
      ? `"${d.name}" (already in your audio history${d.matchTitle ? ` as "${d.matchTitle}"` : ''})`
      : `"${d.name}" (same audio as "${d.matchName || 'another file'}" in this upload)`
  );
  const more = duplicates.length > limit ? ` and ${duplicates.length - limit} more` : '';
  return `${duplicates.length} files were skipped: ${shown.join(', ')}${more}.${hasHistory ? ' Clear audio history to upload them again.' : ''}`;
}
