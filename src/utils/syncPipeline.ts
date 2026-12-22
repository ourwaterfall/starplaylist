/**
 * Client sync pipeline: AI output -> repaired, anchored, (optionally audio-snapped) lyric lines.
 *
 *   1. repairAlignedLines   – units, order, missing/misspelt words, overlaps, min durations
 *   1b. reconcile           – restore words / lines the AI skipped from the real lyrics (lyricReconcile)
 *   2. LRCLIB anchors       – human-made line starts (located inside the clip, handles sped-up edits)
 *   3. audio snap (opt-in)  – vocal-band onset snapping (experimental)
 *   4. reveal lead          – show words a touch early
 */
import type { LyricLine } from '../types/studio';
import { normalizeLyricLines } from './lyrics';
import { applyLrcAnchors, fitLrcToClip, impliedLrcScale, lineSimilarity, lineStartMatch, parseSyncedLrc, relaxRushedLines, repairAlignedLines, type LrcEntry, type LrcFit, type RepairReport, type SyncLine } from './syncCore';
import { reconcileWithReference, refLinesFromLrc, refLinesFromPlain, type RefLine, type ReconcileReport } from './lyricReconcile';
import { applyRevealLead, refineLinesWithAudio, type VocalAnalysis } from './audioRefine';
import { relaxRushedOnVoice } from './lyricAlign';

export interface LrclibPayload {
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
  trackName?: string;
  artistName?: string;
}

export interface FinalizeResult {
  lines: LyricLine[];
  report: RepairReport & {
    lrcAnchoredLines: number;
    lrcScale?: number;
    /** Upload speed vs the original song (1 / lrcScale): 1.25 = sped up / nightcore, 0.8 = slowed. */
    speed?: number;
    audioSnapped: number;
    /** Words / lines restored from the real lyrics, and how well the AI matched them. */
    reconcile?: ReconcileReport;
  };
}

/**
 * Fit the LRC onto the clip at a KNOWN scale (the speed the AI heard): lines are matched by text in
 * order and the offset is taken from the earliest matched lines, which drift least when the AI's
 * own times follow the wrong tempo.
 */
export function fitLrcAtScale(clipLines: Array<{ text: string; start: number }>, entries: LrcEntry[], scale: number): LrcFit | null {
  const textual = entries.map((e, i) => ({ ...e, i })).filter((e) => e.text.length > 0);
  const lineToEntry = clipLines.map(() => -1);
  let from = 0;
  const offsets: Array<{ off: number; w: number }> = [];
  clipLines.forEach((cl, c) => {
    for (let k = from; k < textual.length; k++) {
      const sim = Math.max(lineSimilarity(cl.text, textual[k].text), lineStartMatch(cl.text, textual[k].text));
      if (sim >= 0.6) {
        lineToEntry[c] = textual[k].i;
        offsets.push({ off: cl.start - scale * textual[k].time, w: 1 / (1 + offsets.length) });
        from = k + 1;
        break;
      }
    }
  });
  if (offsets.length < Math.min(2, clipLines.length)) return null;
  // The first matched line: the AI's wrong-tempo times drift least there.
  const offset = offsets[0].off;
  return { scale, offset, lineToEntry, inliers: offsets.length, rmsResidual: 0 };
}

/** Default soft-anchor tolerance (tuned on scripts/sync-eval). */
export const LRC_TOLERANCE_SEC = 0.3;

/** Merge reconciled pieces of one reference line for LRC anchoring, and split them back after. */
function groupByRefLine(lines: SyncLine[]): { lines: SyncLine[]; groupOf: number[]; split: (g: SyncLine[]) => SyncLine[] } {
  const groups: number[][] = [];
  const groupOf: number[] = [];
  lines.forEach((l, i) => {
    const ref = (l as SyncLine & { refLine?: number }).refLine;
    const prev = i > 0 ? (lines[i - 1] as SyncLine & { refLine?: number }).refLine : undefined;
    if (i > 0 && ref !== undefined && ref >= 0 && ref === prev) groups[groups.length - 1].push(i);
    else groups.push([i]);
    groupOf.push(groups.length - 1);
  });
  const merged = groups.map((idx) => {
    const words = idx.flatMap((i) => lines[i].words);
    return { text: words.map((w) => w.text).join(' '), start: words[0]?.start ?? lines[idx[0]].start, end: words[words.length - 1]?.end ?? lines[idx[0]].end, words };
  });
  const split = (g: SyncLine[]) =>
    groups.flatMap((idx, gi) => {
      let k = 0;
      return idx.map((i) => {
        const n = lines[i].words.length;
        const words = g[gi].words.slice(k, k + n);
        k += n;
        return { ...lines[i], words, start: words[0]?.start ?? lines[i].start, end: words[words.length - 1]?.end ?? lines[i].end };
      });
    });
  return { lines: merged, groupOf, split };
}

const sameLineText = (a: string, b: string) => a.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ').trim() === b.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f]+/g, ' ').trim();

export function finalizeSyncedLines(params: {
  rawLines: unknown;
  durationSec: number;
  lrclib?: LrclibPayload | null;
  /** Verified plain lyrics (when LRCLIB has no synced version): used to restore missing words. */
  referenceText?: string | null;
  /** Playback speed the AI heard (1.25 = sped up): pins the LRC fit's tempo. */
  speedHint?: number | null;
  analysis?: VocalAnalysis | null;
  revealLeadMs?: number;
  audioSnap?: boolean;
  /** Rescale the AI's in-line rhythm when its times follow another tempo (default on; off = the pre-2026-12 pipeline). */
  tempoRhythm?: boolean;
  /** Soft LRC anchoring tolerance in seconds (default LRC_TOLERANCE_SEC; 0 = hard anchors). */
  lrcToleranceSec?: number;
  /** Restore missing words / lines from the real lyrics (default on). */
  reconcile?: boolean;
  /** Ids to keep, matched by line order and text (Re-sync keeps the user's lines). */
  previousLines?: Array<Pick<LyricLine, 'id' | 'text'>>;
}): FinalizeResult {
  const dur = params.durationSec;
  const repaired = repairAlignedLines(params.rawLines, dur);
  let lines: SyncLine[] = repaired.lines;
  let lrcAnchoredLines = 0;
  let lrcScale: number | undefined;
  let anchoredFlags = lines.map(() => false);
  let confidence: number[][] = repaired.lines.map((l) => l.confidence);
  let reconcileReport: ReconcileReport | undefined;

  const synced = params.lrclib?.syncedLyrics;
  const entries = synced ? parseSyncedLrc(synced) : [];
  const hintScale = params.speedHint && params.speedHint > 0.5 && params.speedHint < 2 ? 1 / params.speedHint : null;
  const locate = (ls: SyncLine[]): LrcFit | null => {
    if (!entries.length || !ls.length) return null;
    let fit = fitLrcToClip(ls, entries);
    // The AI said the upload is sped up / slowed but the line times follow another tempo: trust the
    // heard speed and re-locate the clip at that scale.
    if (hintScale && (!fit || Math.abs(fit.scale - hintScale) / hintScale > 0.04)) fit = fitLrcAtScale(ls, entries, hintScale) || fit;
    return fit;
  };

  // 1. Complete the words from the real lyrics (synced lines located on the clip, else plain text).
  if (params.reconcile !== false && lines.length > 0) {
    const fit0 = locate(lines);
    const ref: RefLine[] = entries.length
      ? refLinesFromLrc(entries, fit0)
      : refLinesFromPlain(params.lrclib?.plainLyrics || params.referenceText || '');
    if (ref.length) {
      const a = params.analysis;
      const voicedShare = a
        ? (t0: number, t1: number) => {
            const f0 = Math.max(0, Math.floor(t0 / a.hopSec));
            const f1 = Math.min(a.energy.length, Math.ceil(t1 / a.hopSec));
            if (f1 <= f0) return 0;
            let on = 0;
            for (let f = f0; f < f1; f++) if (a.energy[f] >= a.activeThreshold) on++;
            return on / (f1 - f0);
          }
        : undefined;
      const rec = reconcileWithReference(lines, ref, { durationSec: dur, voicedShare });
      reconcileReport = rec.report;
      if (rec.report.applied) {
        lines = rec.lines;
        confidence = rec.lines.map((l) => l.confidence);
        anchoredFlags = lines.map(() => false);
      }
    }
  }

  // 2. Human line starts from LRCLIB (tempo-scaled for sped-up / slowed edits). Pieces of one long
  //    reference line are anchored together as that line. Soft: a line already within
  //    `lrcToleranceSec` of the LRC stamp keeps the AI's time (LRCLIB stamps are only so exact).
  const grouped = groupByRefLine(lines);
  const fit = locate(grouped.lines);
  if (fit) {
    // When the AI's own times follow another tempo than the located clip (it timed a sped-up upload
    // at the original song's speed), its word rhythm inside each line is rescaled too, and lines
    // are anchored hard.
    const implied = impliedLrcScale(grouped.lines, entries, fit.lineToEntry);
    const rhythm = params.tempoRhythm !== false && implied && implied > 0 && Math.abs(fit.scale / implied - 1) > 0.06 ? Math.min(1.6, Math.max(0.6, fit.scale / implied)) : 1;
    const tol = rhythm !== 1 ? 0 : params.lrcToleranceSec ?? LRC_TOLERANCE_SEC;
    const anchored = applyLrcAnchors(grouped.lines, entries, fit, dur, rhythm, tol);
    lines = grouped.split(anchored);
    const anchoredGroups = anchored.map((_, i) => fit.lineToEntry[i] >= 0);
    anchoredFlags = grouped.groupOf.map((g) => anchoredGroups[g]);
    lrcAnchoredLines = anchoredFlags.filter(Boolean).length;
    lrcScale = fit.scale;
  }

  let audioSnapped = 0;
  if (params.audioSnap && params.analysis) {
    const res = refineLinesWithAudio(lines, params.analysis, {
      durationSec: dur,
      confidence,
      anchoredLines: anchoredFlags,
      tuning: { lineMatch: false, redistributeEven: false },
    });
    lines = res.lines;
    audioSnapped = res.stats.snapped;
  }

  // words fired off faster than anyone sings, then a long wait: spread them over the free time
  lines = relaxRushedLines(lines, dur);
  // still flashing by (no room in the line's own time): re-lay those lines on the voiced audio
  // between their neighbours, so an intro / opening never "speeds up" (Dec 2026)
  if (params.analysis) lines = relaxRushedOnVoice(lines, params.analysis, dur).lines;

  const lead = params.revealLeadMs ?? 0;
  if (lead) lines = applyRevealLead(lines, lead, dur);

  const prev = params.previousLines || [];
  const withIds = lines.map((l, i) => ({
    ...l,
    id: prev[i] && sameLineText(prev[i].text, l.text) ? prev[i].id : undefined,
  }));
  const normalized = normalizeLyricLines(withIds, dur);
  const speed = lrcScale ? (Math.abs(1 / lrcScale - 1) < 0.025 ? 1 : 1 / lrcScale) : undefined;
  return { lines: normalized, report: { ...repaired.report, lrcAnchoredLines, lrcScale, speed, audioSnapped, reconcile: reconcileReport } };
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
