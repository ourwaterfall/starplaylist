/**
 * DEV-ONLY harness (`vite --mode harness`, /?harness=lyrics-review): the AI Review & Fix panel running
 * for real in the browser - the real agent loop (src/server/lyricsReview.ts) with a MOCKED Gemini that
 * answers each re-listen from the dropped-chorus fixture's ground truth, streamed as SSE into the real
 * browser client (runLyricsReviewClient) - next to a mock preview + timeline that jump to each fix.
 * No network, no key. &speed=<ms per listen> slows or speeds it up. Never in production builds.
 */
import React, { useEffect, useMemo, useState } from 'react';
import fixture from '../utils/__fixtures__/lyrics-review-dropped-chorus.json';
import { runLyricsReview, type ReviewEvent } from '../server/lyricsReview';
import { parseListenAnswer } from '../server/lyricsReviewPrompts';
import { runLyricsReviewClient } from '../utils/lyricsReviewClient';
import { initialReviewState, reduceReviewEvent, type ReviewPanelState } from '../utils/lyricsReviewState';
import { flattenWords, fmtClock, undoFix, undoFixes, type ReviewLine } from '../utils/lyricsReview';
import { LyricsReviewPanel } from '../components/LyricsReviewPanel';

interface Fx {
  durationSec: number;
  truth: Array<{ text: string; words: Array<{ text: string; start: number; end: number }> }>;
  generated: ReviewLine[];
  vocalPhrases: Array<{ start: number; end: number }>;
  reference: { lrclibSynced: string };
}
const fx = fixture as unknown as Fx;
const truth = fx.truth.flatMap((l) => l.words);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function mockServerFetch(stepMs: number): typeof fetch {
  return (async () => {
    const enc = new TextEncoder();
    const ts = new TransformStream<Uint8Array, Uint8Array>();
    const w = ts.writable.getWriter();
    const send = (e: ReviewEvent) => {
      const { type, ...data } = e;
      void w.write(enc.encode(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`));
    };
    void (async () => {
      await runLyricsReview(
        { lines: fx.generated, durationSec: fx.durationSec, vocalPhrases: fx.vocalPhrases, parallel: 1 },
        {
          reference: async () => {
            await sleep(stepMs * 0.6);
            return { text: fx.reference.lrclibSynced.split('\n').map((l) => l.replace(/^\[[^\]]*\]/, '')).join('\n'), source: 'LRCLIB synced' };
          },
          listen: async (r) => {
            await sleep(stepMs);
            return parseListenAnswer({ words: truth.filter((x) => x.start >= r.start && x.end <= r.end).map((x) => ({ w: x.text, s: Math.round((x.start - r.start) * 1000), e: Math.round((x.end - r.start) * 1000) })) }, r);
          },
          finalCheck: async () => {
            await sleep(stepMs * 1.2);
            return [];
          },
        },
        send
      );
      await w.close();
    })();
    return new Response(ts.readable, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  }) as unknown as typeof fetch;
}

const fakeBuffer = { numberOfChannels: 1, sampleRate: 16000, length: 16, duration: fx.durationSec, getChannelData: () => new Float32Array(16) } as unknown as AudioBuffer;

export const LyricsReviewHarness: React.FC = () => {
  const q = new URLSearchParams(location.search);
  const stepMs = Number(q.get('speed')) || 900;
  const [state, setState] = useState<ReviewPanelState>(() => initialReviewState(fx.generated));
  const [lines, setLines] = useState<ReviewLine[]>(fx.generated);
  const [time, setTime] = useState(0);
  const [open, setOpen] = useState(true);
  useEffect(() => {
    let cancelled = false;
    void runLyricsReviewClient({
      lines: fx.generated,
      audioBuffer: fakeBuffer,
      durationSec: fx.durationSec,
      vocalPhrases: fx.vocalPhrases,
      onEvent: (e) => {
        if (cancelled) return;
        setState((s) => reduceReviewEvent(s, e));
        if (e.type === 'lines') setLines(e.lines);
        if (e.type === 'fix' && e.fix.kind !== 'retime') setTime(e.fix.at);
      },
      fetchImpl: mockServerFetch(stepMs),
      encode: async () => new Blob([new Uint8Array(44)], { type: 'audio/wav' }),
      authHeaders: async () => ({}),
      precision: null,
    }).catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [stepMs]);
  const flat = useMemo(() => flattenWords(lines), [lines]);
  const active = lines.find((l) => time >= l.start - 0.7 && time <= l.end + 0.2) || lines[0];
  const fixWordKeys = useMemo(() => new Set(state.fixes.filter((f) => f.kind !== 'retime' && !state.undone.includes(f.id)).flatMap((f) => f.words.map((w) => `${w.text}@${Math.round(w.start * 1000)}`))), [state.fixes, state.undone]);
  const D = fx.durationSec;
  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)] p-4 flex flex-col gap-3">
      <div className="text-[13px] text-[var(--text-muted)]">Harness: AI Review &amp; Fix on the dropped-chorus fixture (mocked Gemini, real agent + client + panel)</div>
      <div className="rounded-2xl bg-black aspect-video max-w-[760px] w-full flex items-center justify-center px-8 relative overflow-hidden" data-testid="mock-preview">
        <div className="absolute top-2 left-3 font-mono-time text-[12px] text-white/60">{fmtClock(time)}</div>
        <p className="text-center text-[34px] font-bold leading-tight text-white">
          {(active?.words || []).map((w, k) => {
            const isFix = fixWordKeys.has(`${w.text}@${Math.round(w.start * 1000)}`);
            return (
              <span key={k} className={isFix ? 'text-[#4ade80] drop-shadow-[0_0_12px_rgba(74,222,128,0.6)]' : ''}>
                {w.text}{' '}
              </span>
            );
          })}
        </p>
      </div>
      <div className="max-w-[760px] w-full" data-testid="mock-timeline">
        <div className="relative h-10 rounded-lg bg-[color-mix(in_srgb,var(--text-primary)_6%,transparent)] overflow-hidden">
          {fx.vocalPhrases.map((p, i) => (
            <div key={i} className="absolute top-0 h-2 bg-[var(--accent)]/30" style={{ left: `${(p.start / D) * 100}%`, width: `${((p.end - p.start) / D) * 100}%` }} />
          ))}
          {flat.map((w, i) => (
            <div key={i} className={`absolute top-3 h-4 rounded-sm ${fixWordKeys.has(`${w.text}@${Math.round(w.start * 1000)}`) ? 'bg-[#4ade80]' : 'bg-[color-mix(in_srgb,var(--text-primary)_35%,transparent)]'}`} style={{ left: `${(w.start / D) * 100}%`, width: `${Math.max(0.25, ((w.end - w.start) / D) * 100)}%` }} />
          ))}
          {state.listening && state.status === 'running' ? <div className="absolute inset-y-0 border-2 border-[#f5b84a] rounded bg-[#f5b84a]/10" style={{ left: `${(state.listening.start / D) * 100}%`, width: `${((state.listening.end - state.listening.start) / D) * 100}%` }} /> : null}
          <div className="absolute inset-y-0 w-0.5 bg-white" style={{ left: `${(time / D) * 100}%` }} />
        </div>
        <div className="flex justify-between text-[10px] text-[var(--text-muted)] font-mono-time mt-1"><span>0:00</span><span>{fmtClock(D)}</span></div>
      </div>
      {open ? (
        <LyricsReviewPanel
          state={state}
          onCancel={() => undefined}
          onClose={() => setOpen(false)}
          onUndoAll={() => {
            setLines((ls) => undoFixes(ls, state.fixes.filter((f) => !state.undone.includes(f.id))) as ReviewLine[]);
            setState((s) => ({ ...s, undone: s.fixes.map((f) => f.id) }));
          }}
          onUndoFix={(f) => {
            setLines((ls) => undoFix(ls, f) as ReviewLine[]);
            setState((s) => ({ ...s, undone: [...s.undone, f.id] }));
          }}
          onJump={(t) => setTime(t)}
        />
      ) : null}
    </div>
  );
};

export default LyricsReviewHarness;
