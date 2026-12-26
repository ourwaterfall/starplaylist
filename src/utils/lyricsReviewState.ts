/**
 * The live Lyrics Review panel's state, built from the agent's event stream (pure reducer, so the
 * panel, the preview jumps and node:test all read the same thing).
 */
import type { ReviewEvent, ReviewReport, ReviewStepId, ReviewStepStatus } from '../server/lyricsReview';
import type { ReviewFix, ReviewLine } from './lyricsReview';

export const REVIEW_STEPS: ReadonlyArray<{ id: ReviewStepId; title: string }> = [
  { id: 'reference', title: 'Official lyrics' },
  { id: 'compare', title: 'Compare word by word' },
  { id: 'gaps', title: 'Singing with no words' },
  { id: 'relisten', title: 'Re-listen & fix' },
  { id: 'retime', title: 'Re-time changed words' },
  { id: 'final', title: 'Final whole-clip check' },
  { id: 'verify', title: 'Verify complete' },
];

/** The free on-device review's steps (freeReviewAgent.ts): timing first, a play-through check last. */
export const FREE_REVIEW_STEPS: ReadonlyArray<{ id: ReviewStepId; title: string }> = [
  { id: 'timing', title: 'Timing, flashing & cut-off lines' },
  { id: 'reference', title: 'Official lyrics' },
  { id: 'compare', title: 'Compare word by word' },
  { id: 'gaps', title: 'Singing with no words' },
  { id: 'relisten', title: 'Re-listen on this device' },
  { id: 'retime', title: 'Re-time changed words' },
  { id: 'final', title: 'Play-through check' },
  { id: 'verify', title: 'Ready check' },
];

/** Manual Lyrics sync: the user pasted the lyrics, the agent times and verifies them (manualLyricsClient.ts). */
export const MANUAL_LYRICS_STEPS: ReadonlyArray<{ id: ReviewStepId; title: string }> = [
  { id: 'reference', title: 'Your pasted lyrics' },
  { id: 'timing', title: 'Time every word to the vocals' },
  { id: 'compare', title: 'Verify every word against the vocals' },
  { id: 'gaps', title: 'Singing with no words' },
  { id: 'relisten', title: 'Re-listen & complete' },
  { id: 'retime', title: 'Re-time changed words' },
  { id: 'final', title: 'Final whole-clip check' },
  { id: 'verify', title: 'Complete & accurate check' },
];

export type ReviewEngine = 'gemini' | 'free' | 'manual';

export function reviewStepsFor(engine: ReviewEngine | undefined): ReadonlyArray<{ id: ReviewStepId; title: string }> {
  return engine === 'free' ? FREE_REVIEW_STEPS : engine === 'manual' ? MANUAL_LYRICS_STEPS : REVIEW_STEPS;
}

export type PanelStepStatus = ReviewStepStatus | 'pending';

export interface ReviewLogEntry {
  id: number;
  text: string;
  tone: 'info' | 'found' | 'fix' | 'warn' | 'ok';
  fixId?: string;
}

export interface ReviewPanelState {
  status: 'running' | 'done' | 'error' | 'cancelled';
  steps: Record<ReviewStepId, { status: PanelStepStatus; label: string }>;
  log: ReviewLogEntry[];
  progress: number;
  /** The window being heard right now (highlighted on the timeline). */
  listening: { start: number; end: number } | null;
  fixes: ReviewFix[];
  /** Fixes the user took back. */
  undone: string[];
  lines: ReviewLine[];
  before: ReviewLine[];
  report: ReviewReport | null;
  error: { message: string; code: string; retryAfterSec?: number } | null;
  /** The newest applied fix (the preview jumps to it). */
  activeFixId: string | null;
  /** Which review is running (absent = the Gemini review). */
  engine?: ReviewEngine;
}

const MAX_LOG = 300;

export function initialReviewState(lines: ReadonlyArray<ReviewLine>, engine?: ReviewEngine): ReviewPanelState {
  const steps = {} as ReviewPanelState['steps'];
  for (const s of [...REVIEW_STEPS, ...FREE_REVIEW_STEPS, ...MANUAL_LYRICS_STEPS]) steps[s.id] = { status: 'pending', label: '' };
  return { status: 'running', steps, log: [], progress: 0, listening: null, fixes: [], undone: [], lines: lines.map((l) => ({ ...l, words: [...(l.words || [])] })), before: lines.map((l) => ({ ...l, words: [...(l.words || [])] })), report: null, error: null, activeFixId: null, ...(engine ? { engine } : {}) };
}

let logSeq = 0;

export function reduceReviewEvent(s: ReviewPanelState, e: ReviewEvent): ReviewPanelState {
  const push = (entry: Omit<ReviewLogEntry, 'id'>): ReviewLogEntry[] => {
    const log = [...s.log, { id: ++logSeq, ...entry }];
    return log.length > MAX_LOG ? log.slice(log.length - MAX_LOG) : log;
  };
  switch (e.type) {
    case 'step':
      // the timeline highlight is for re-listens only
      return { ...s, steps: { ...s.steps, [e.id]: { status: e.status, label: e.label } }, listening: e.id === 'relisten' || e.id === 'gaps' ? s.listening : null };
    case 'log':
      // fix lines are logged with their fix (see 'fix'); the server also logs them as text
      if (e.tone === 'fix' && s.log.length && s.log[s.log.length - 1].text === e.text) return s;
      return { ...s, log: push({ text: e.text, tone: e.tone }) };
    case 'progress':
      return { ...s, progress: Math.max(s.progress, e.pct) };
    case 'window':
      return { ...s, listening: { start: e.start, end: e.end } };
    case 'fix':
      if (s.fixes.some((f) => f.id === e.fix.id)) return s;
      return { ...s, fixes: [...s.fixes, e.fix], activeFixId: e.fix.kind === 'retime' ? s.activeFixId : e.fix.id, log: push({ text: e.fix.label, tone: 'fix', fixId: e.fix.id }) };
    case 'lines':
      return { ...s, lines: e.lines };
    case 'verify':
      return s;
    case 'report':
      return { ...s, status: 'done', report: e.report, lines: e.report.lines, progress: 100, listening: null };
    case 'error':
      return { ...s, status: 'error', error: { message: e.message, code: e.code, ...(e.retryAfterSec ? { retryAfterSec: e.retryAfterSec } : {}) }, listening: null, log: push({ text: e.message, tone: 'warn' }) };
    default:
      return s;
  }
}

/** Counts for the report card. */
export function fixCounts(fixes: ReadonlyArray<ReviewFix>, undone: ReadonlyArray<string> = []): { added: number; fixed: number; retimed: number; fromReference: number } {
  const live = fixes.filter((f) => !undone.includes(f.id));
  return {
    added: live.filter((f) => f.kind === 'add').reduce((n, f) => n + f.words.length, 0),
    fixed: live.filter((f) => f.kind === 'fix').reduce((n, f) => n + f.words.length, 0),
    retimed: live.filter((f) => f.kind === 'retime').reduce((n, f) => n + f.words.length, 0),
    fromReference: live.filter((f) => f.source === 'reference').reduce((n, f) => n + f.words.length, 0),
  };
}

export const pct = (x: number | null | undefined) => (typeof x === 'number' && Number.isFinite(x) ? `${Math.round(x * 100)}%` : '—');
