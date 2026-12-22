/**
 * "Publish audio + timing": one file that carries a song's audio together with its synced lyric
 * timing (Dec 2026).
 *
 * The user: "for audio and timing included can be published as well".
 *
 * The bundle is plain JSON (`*.starsync.json`): the song details, every line and word with its
 * time, the timing offset, the waveform, optionally the video's look (its active style and every
 * style's own saved settings) and the audio itself (base64, with its type and file name). Importing
 * it makes a new project that opens in any style and re-exports like any other, with exactly the
 * same timing. A bundle can also leave the audio out (timing only, small); that project then asks
 * for its audio file when opened, like a project whose audio is not on this device.
 */
import type { AspectRatio, LyricLine, LyricProject, LyricStyleConfig, LyricWord } from '../types/studio';

export const BUNDLE_FORMAT = 'starplaylist.audio-timing';
export const BUNDLE_VERSION = 1;
export const BUNDLE_EXTENSION = '.starsync.json';
/** Largest audio a bundle carries (bigger songs are bundled as timing only). */
export const MAX_BUNDLE_AUDIO_BYTES = 60 * 1024 * 1024;

export interface BundleAudio {
  mimeType: string;
  fileName: string;
  sizeBytes: number;
  base64: string;
}

export interface TimingBundle {
  format: typeof BUNDLE_FORMAT;
  version: number;
  exportedAt: number;
  title: string;
  artist: string;
  album?: string;
  genre?: string;
  language: string;
  bpm?: number;
  durationSec: number;
  timingOffsetMs: number;
  aspectRatio: AspectRatio;
  sourceFileName?: string;
  sourceType: 'audio' | 'video';
  lyrics: LyricLine[];
  waveformPeaks: number[];
  style?: LyricStyleConfig;
  styleSettings?: LyricProject['styleSettings'];
  /** Where the audio also lives in the shared library (when the song was published there). */
  publicSongId?: string;
  audio?: BundleAudio;
}

const ASPECTS: AspectRatio[] = ['16:9', '4:3', '9:16', '1:1'];

// ---------------------------------------------------------------------------------------------
// base64 that works in the browser and in Node (tests)
// ---------------------------------------------------------------------------------------------

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(bin);
}

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.replace(/\s+/g, ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// ---------------------------------------------------------------------------------------------
// Making a bundle
// ---------------------------------------------------------------------------------------------

function stripDisplayOnly(lines: readonly LyricLine[]): LyricLine[] {
  return lines.map((l) => ({
    id: l.id,
    text: l.text,
    ...(l.section ? { section: l.section } : {}),
    start: l.start,
    end: l.end,
    words: (l.words || []).map((w) => ({ text: w.text, start: w.start, end: w.end })),
    ...(l.locked ? { locked: true } : {}),
  }));
}

function styleForBundle(style: LyricStyleConfig): LyricStyleConfig {
  const s = JSON.parse(JSON.stringify(style)) as LyricStyleConfig;
  // a big pasted backdrop image stays out of the bundle (photos are this device's files)
  delete s.customBackdropDataUrl;
  return s;
}

export async function buildBundle(
  project: LyricProject,
  audio: { blob: Blob; fileName?: string } | null,
  opts: { includeStyle?: boolean; now?: number } = {}
): Promise<TimingBundle> {
  const b: TimingBundle = {
    format: BUNDLE_FORMAT,
    version: BUNDLE_VERSION,
    exportedAt: opts.now ?? Date.now(),
    title: project.title,
    artist: project.artist,
    ...(project.album ? { album: project.album } : {}),
    ...(project.genre ? { genre: project.genre } : {}),
    language: project.language || 'English',
    ...(project.bpm ? { bpm: project.bpm } : {}),
    durationSec: project.durationSec,
    timingOffsetMs: project.timingOffsetMs || 0,
    aspectRatio: project.aspectRatio,
    ...(project.sourceFileName ? { sourceFileName: project.sourceFileName } : {}),
    sourceType: project.sourceType === 'video' ? 'video' : 'audio',
    lyrics: stripDisplayOnly(project.lyrics),
    waveformPeaks: [...(project.waveformPeaks || [])],
    ...(project.publicSongId ? { publicSongId: project.publicSongId } : {}),
  };
  if (opts.includeStyle !== false) {
    b.style = styleForBundle(project.style);
    if (project.styleSettings && Object.keys(project.styleSettings).length) {
      b.styleSettings = Object.fromEntries(Object.entries(project.styleSettings).map(([k, v]) => [k, v ? styleForBundle(v) : v])) as LyricProject['styleSettings'];
    }
  }
  if (audio?.blob && audio.blob.size > 0 && audio.blob.size <= MAX_BUNDLE_AUDIO_BYTES) {
    const bytes = new Uint8Array(await audio.blob.arrayBuffer());
    b.audio = {
      mimeType: audio.blob.type || project.mediaMimeType || 'audio/mpeg',
      fileName: audio.fileName || project.sourceFileName || `${project.title || 'song'}.audio`,
      sizeBytes: bytes.length,
      base64: bytesToBase64(bytes),
    };
  }
  return b;
}

export function serializeBundle(b: TimingBundle): string {
  return JSON.stringify(b);
}

export function bundleFileName(title: string): string {
  const slug = (title || 'song')
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 60) || 'song';
  return `${slug}${BUNDLE_EXTENSION}`;
}

// ---------------------------------------------------------------------------------------------
// Reading a bundle
// ---------------------------------------------------------------------------------------------

export type ParseResult = { ok: true; bundle: TimingBundle } | { ok: false; error: string };

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

function readWords(raw: unknown): LyricWord[] {
  if (!Array.isArray(raw)) return [];
  const out: LyricWord[] = [];
  for (const w of raw) {
    if (!w || typeof w !== 'object') continue;
    const o = w as Record<string, unknown>;
    const text = str(o.text).slice(0, 200);
    if (!text) continue;
    const start = num(o.start, NaN);
    const end = num(o.end, NaN);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    out.push({ text, start, end: Math.max(start, end) });
  }
  return out;
}

export function parseBundle(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'This file is not an audio + timing file (it is not JSON).' };
  }
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'This file is empty.' };
  const o = raw as Record<string, unknown>;
  if (o.format !== BUNDLE_FORMAT) return { ok: false, error: 'This is not a starplaylist audio + timing file.' };
  if (num(o.version, 0) > BUNDLE_VERSION) return { ok: false, error: 'This file was made by a newer version of the app. Update the app and try again.' };
  if (!Array.isArray(o.lyrics)) return { ok: false, error: 'This file has no lyric timing.' };
  const lyrics: LyricLine[] = [];
  (o.lyrics as unknown[]).forEach((l, i) => {
    if (!l || typeof l !== 'object') return;
    const r = l as Record<string, unknown>;
    const start = num(r.start, NaN);
    const end = num(r.end, NaN);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return;
    const textLine = str(r.text).slice(0, 2000);
    lyrics.push({
      id: str(r.id) || `line_${i}`,
      text: textLine,
      ...(typeof r.section === 'string' && r.section ? { section: r.section.slice(0, 80) } : {}),
      start,
      end: Math.max(start, end),
      words: readWords(r.words),
      ...(r.locked === true ? { locked: true } : {}),
    });
  });
  lyrics.sort((a, b) => a.start - b.start);
  let audio: BundleAudio | undefined;
  if (o.audio && typeof o.audio === 'object') {
    const a = o.audio as Record<string, unknown>;
    const b64 = str(a.base64);
    if (b64) {
      audio = { mimeType: str(a.mimeType, 'audio/mpeg') || 'audio/mpeg', fileName: str(a.fileName, 'audio'), sizeBytes: num(a.sizeBytes), base64: b64 };
    }
  }
  const aspect = ASPECTS.includes(o.aspectRatio as AspectRatio) ? (o.aspectRatio as AspectRatio) : '16:9';
  const bundle: TimingBundle = {
    format: BUNDLE_FORMAT,
    version: num(o.version, 1),
    exportedAt: num(o.exportedAt),
    title: str(o.title, 'Untitled Track').slice(0, 160) || 'Untitled Track',
    artist: str(o.artist, 'Unknown Artist').slice(0, 160),
    ...(typeof o.album === 'string' && o.album ? { album: o.album.slice(0, 160) } : {}),
    ...(typeof o.genre === 'string' && o.genre ? { genre: o.genre.slice(0, 80) } : {}),
    language: str(o.language, 'English').slice(0, 64) || 'English',
    ...(num(o.bpm) ? { bpm: num(o.bpm) } : {}),
    durationSec: Math.max(num(o.durationSec), lyrics.length ? lyrics[lyrics.length - 1].end : 0),
    timingOffsetMs: num(o.timingOffsetMs),
    aspectRatio: aspect,
    ...(typeof o.sourceFileName === 'string' && o.sourceFileName ? { sourceFileName: o.sourceFileName.slice(0, 240) } : {}),
    sourceType: o.sourceType === 'video' ? 'video' : 'audio',
    lyrics,
    waveformPeaks: Array.isArray(o.waveformPeaks) ? (o.waveformPeaks as unknown[]).map((v) => num(v)).slice(0, 4000) : [],
    ...(o.style && typeof o.style === 'object' ? { style: o.style as LyricStyleConfig } : {}),
    ...(o.styleSettings && typeof o.styleSettings === 'object' ? { styleSettings: o.styleSettings as LyricProject['styleSettings'] } : {}),
    ...(typeof o.publicSongId === 'string' && o.publicSongId ? { publicSongId: o.publicSongId } : {}),
    ...(audio ? { audio } : {}),
  };
  return { ok: true, bundle };
}

/** The bundle's audio as a file (null for a timing-only bundle). */
export function bundleAudioBlob(b: TimingBundle): Blob | null {
  if (!b.audio?.base64) return null;
  const bytes = base64ToBytes(b.audio.base64);
  return new Blob([bytes as BlobPart], { type: b.audio.mimeType || 'audio/mpeg' });
}

/**
 * A new project from a bundle: same lyrics and word times, its own id and dates. Without a style in
 * the bundle it opens in `fallbackStyle` (the user's default for new projects).
 */
export function bundleToProject(
  b: TimingBundle,
  opts: { id: string; ownerId: string; now: number; fallbackStyle: LyricStyleConfig }
): LyricProject {
  return {
    id: opts.id,
    ownerId: opts.ownerId,
    title: b.title,
    artist: b.artist,
    ...(b.album ? { album: b.album } : {}),
    ...(b.genre ? { genre: b.genre } : {}),
    language: b.language,
    ...(b.bpm ? { bpm: b.bpm } : {}),
    durationSec: b.durationSec,
    sourceFileName: b.audio?.fileName || b.sourceFileName,
    sourceType: b.sourceType,
    hasLocalAudio: Boolean(b.audio),
    ...(b.audio ? { mediaMimeType: b.audio.mimeType } : {}),
    aspectRatio: b.aspectRatio,
    timingOffsetMs: b.timingOffsetMs,
    lyrics: b.lyrics.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w })) })),
    waveformPeaks: [...b.waveformPeaks],
    style: b.style ? (JSON.parse(JSON.stringify(b.style)) as LyricStyleConfig) : (JSON.parse(JSON.stringify(opts.fallbackStyle)) as LyricStyleConfig),
    styleSettings: b.styleSettings ? (JSON.parse(JSON.stringify(b.styleSettings)) as LyricProject['styleSettings']) : {},
    createdAt: opts.now,
    updatedAt: opts.now,
  };
}
