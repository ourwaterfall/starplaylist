/**
 * Client sync pipeline: AI output -> repaired, anchored, (optionally audio-snapped) lyric lines.
 *
 *   1. repairAlignedLines   – units, order, missing/misspelt words, overlaps, min durations
 *   2. LRCLIB anchors       – human-made line starts (located inside the clip, handles sped-up edits)
 *   3. audio snap (opt-in)  – vocal-band onset snapping (experimental)
 *   4. reveal lead          – show words a touch early
 *   5. hold                 – a line stays up until the next starts (gaps <= 2.5 s)
 */
import type { LyricLine } from '../types/studio';
import { normalizeLyricLines } from './lyrics';
import { applyLrcAnchors, fitLrcToClip, holdLinesUntilNext, parseSyncedLrc, repairAlignedLines, type RepairReport } from './syncCore';
import { applyRevealLead, refineLinesWithAudio, type VocalAnalysis } from './audioRefine';

export interface LrclibPayload {
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  trackName?: string;
  artistName?: string;
  /** Track length in seconds (LRCLIB `duration`). */
  duration?: number;
}

/**
 * True when the upload is the whole LRCLIB track at normal speed (lengths within 2 s / 1.5 %).
 * Then its LRC timestamps are the real times: no tempo fit from the AI's (possibly drifting)
 * line times.
 */
export function isFullSongAtNormalSpeed(lrcDurationSec: unknown, audioDurationSec: number): boolean {
  const lrc = Number(lrcDurationSec);
  if (!(lrc > 20) || !(audioDurationSec > 20)) return false;
  return Math.abs(lrc - audioDurationSec) <= Math.max(2, audioDurationSec * 0.015);
}

export interface FinalizeResult {
  lines: LyricLine[];
  report: RepairReport & {
    lrcAnchoredLines: number;
    lrcScale?: number;
    /** Upload speed vs the original song (1 / lrcScale): 1.25 = sped up / nightcore, 0.8 = slowed. */
    speed?: number;
    audioSnapped: number;
  };
}

export function finalizeSyncedLines(params: {
  rawLines: unknown;
  durationSec: number;
  lrclib?: LrclibPayload | null;
  analysis?: VocalAnalysis | null;
  revealLeadMs?: number;
  audioSnap?: boolean;
  /** Ids to keep, matched by line order and text (Re-sync keeps the user's lines). */
  previousLines?: Array<Pick<LyricLine, 'id' | 'text'>>;
}): FinalizeResult {
  const dur = params.durationSec;
  const repaired = repairAlignedLines(params.rawLines, dur);
  let lines = repaired.lines;
  let lrcAnchoredLines = 0;
  let lrcScale: number | undefined;
  let anchoredFlags = lines.map(() => false);

  const synced = params.lrclib?.syncedLyrics;
  if (synced && lines.length > 0) {
    const entries = parseSyncedLrc(synced);
    const fullSong = isFullSongAtNormalSpeed(params.lrclib?.duration, dur);
    const fit = (fullSong ? fitLrcToClip(lines, entries, { fullSongNormalSpeed: true }) : null) || fitLrcToClip(lines, entries);
    if (fit) {
      lines = applyLrcAnchors(lines, entries, fit, dur);
      anchoredFlags = lines.map((_, i) => fit.lineToEntry[i] >= 0);
      lrcAnchoredLines = anchoredFlags.filter(Boolean).length;
      lrcScale = fit.scale;
    }
  }

  let audioSnapped = 0;
  if (params.audioSnap && params.analysis) {
    const res = refineLinesWithAudio(lines, params.analysis, {
      durationSec: dur,
      confidence: repaired.lines.map((l) => l.confidence),
      anchoredLines: anchoredFlags,
      tuning: { lineMatch: false, redistributeEven: false },
    });
    lines = res.lines;
    audioSnapped = res.stats.snapped;
  }

  const lead = params.revealLeadMs ?? 0;
  if (lead) lines = applyRevealLead(lines, lead, dur);

  const prev = params.previousLines || [];
  const withIds = lines.map((l, i) => ({
    ...l,
    id: prev[i] && prev[i].text === l.text ? prev[i].id : undefined,
  }));
  // Lines stay on screen until the next one starts (short gaps), so nothing blinks off mid-song.
  const normalized = normalizeLyricLines(holdLinesUntilNext(withIds, { durationSec: dur }), dur);
  const speed = lrcScale ? (Math.abs(1 / lrcScale - 1) < 0.025 ? 1 : 1 / lrcScale) : undefined;
  return { lines: normalized, report: { ...repaired.report, lrcAnchoredLines, lrcScale, speed, audioSnapped } };
}

/** Decode a media blob to mono samples for the optional audio-snap pass. */
export async function decodeForAnalysis(blob: Blob): Promise<{ samples: Float32Array; sampleRate: number } | null> {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    try {
      const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
      const ch0 = buf.getChannelData(0);
      if (buf.numberOfChannels < 2) return { samples: ch0, sampleRate: buf.sampleRate };
      const ch1 = buf.getChannelData(1);
      const mono = new Float32Array(ch0.length);
      for (let i = 0; i < mono.length; i++) mono[i] = (ch0[i] + ch1[i]) * 0.5;
      return { samples: mono, sampleRate: buf.sampleRate };
    } finally {
      await ctx.close().catch(() => undefined);
    }
  } catch {
    return null;
  }
}
