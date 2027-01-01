import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Loader2, Music2, RefreshCw, ThumbsDown, XCircle } from 'lucide-react';
import type { SongSectionInfo } from '../types/studio';
import type { SectionReport } from '../utils/multiSongClient';
import { engineLabel, type EngineVoteResult, type EnsembleConfidence } from '../utils/songEnsemble';
import { formatClock } from '../utils/multiSong';

export interface SongsInAudioPanelProps {
  /** Songs saved on the project (survives a reload). */
  sections?: SongSectionInfo[] | null;
  /** Live scan report for this session (engine votes / reasons), when available. */
  report?: SectionReport[] | null;
  busy?: boolean;
  stage?: string | null;
  hasAudio?: boolean;
  error?: string | null;
  /** The scan heard only one song (the normal single-song lyrics stay as they are). */
  singleSong?: boolean;
  /** Playhead time, to highlight the song that is playing now. */
  activeTimeSec?: number;
  /** Or a live getter, polled here (4×/s) so the studio does not re-render on every time tick. */
  getActiveTimeSec?: () => number;
  /** Open one song's engine votes straight away (deep link / harness). */
  defaultOpenSectionId?: string;
  onDetect: () => void;
  onJump?: (sec: number) => void;
}

const CONF_LABEL: Record<EnsembleConfidence, string> = {
  verified: 'Verified',
  likely: 'Likely',
  low: 'Low confidence',
};

function confOf(section: SongSectionInfo, rep?: SectionReport): EnsembleConfidence {
  if (rep?.verdict?.confidence) return rep.verdict.confidence;
  if (section.confidence >= 0.85) return 'verified';
  if (section.confidence >= 0.45) return 'likely';
  return 'low';
}

/** Never show 100%: a consensus score is capped at 99 unless the user pinned the name themselves. */
function scoreLabel(score: number): string {
  const pct = Math.max(0, Math.min(99, Math.round((Number(score) || 0) * 100)));
  return `${pct}% consensus`;
}

const confClass: Record<EnsembleConfidence, string> = {
  verified: 'text-emerald-300 border-emerald-400/40 bg-emerald-400/10',
  likely: 'text-amber-200 border-amber-400/40 bg-amber-400/10',
  low: 'text-rose-200 border-rose-400/40 bg-rose-400/10',
};

const VoteRow: React.FC<{ vote: EngineVoteResult }> = ({ vote }) => (
  <div className="flex items-start gap-1.5 text-[11px] leading-tight" data-testid={`vote-${vote.engine}`}>
    {vote.agrees ? (
      <CheckCircle2 className="mt-[1px] h-3 w-3 shrink-0 text-emerald-300" />
    ) : (
      <ThumbsDown className="mt-[1px] h-3 w-3 shrink-0 text-rose-300/80" />
    )}
    <div className="min-w-0 flex-1">
      <span className="text-[var(--text)]">{engineLabel(vote.engine)}</span>{' '}
      <span className={vote.agrees ? 'text-emerald-200/90' : 'text-rose-200/80'}>
        {vote.agrees ? 'agreed' : 'disagreed'} · {vote.artist ? `${vote.artist} – ` : ''}
        {vote.title}
      </span>
      <span className="text-[var(--text-muted)]">
        {' '}
        · weight {Math.round(vote.weight * 100)}%{typeof vote.lyricMatch === 'number' ? ` · lyrics match ${Math.round(vote.lyricMatch * 100)}%` : ''}
        {vote.via ? ` · ${vote.via}` : ''}
      </span>
    </div>
  </div>
);

/**
 * "Songs in this audio" (2026-12-31): the songs found inside one audio file (a medley / mashup),
 * each with its start time, name, how sure the engines are, and which engines agreed or disagreed.
 * Honest by design: Verified needs two different kinds of engine to agree, one fingerprint alone is
 * Likely, and no result is ever shown as 100 %.
 */
export const SongsInAudioPanel: React.FC<SongsInAudioPanelProps> = ({ sections, report, busy, stage, hasAudio, error, singleSong, activeTimeSec, getActiveTimeSec, defaultOpenSectionId, onDetect, onJump }) => {
  const list = useMemo(() => sections || [], [sections]);
  const [open, setOpen] = useState<string | null>(defaultOpenSectionId || null);
  const [showEngines, setShowEngines] = useState(false);
  const [polled, setPolled] = useState(0);
  useEffect(() => {
    if (!getActiveTimeSec) return undefined;
    const timer = window.setInterval(() => setPolled(getActiveTimeSec()), 250);
    return () => window.clearInterval(timer);
  }, [getActiveTimeSec]);
  const now = typeof activeTimeSec === 'number' ? activeTimeSec : getActiveTimeSec ? polled : undefined;
  const reportById = useMemo(() => new Map((report || []).map((r) => [r.id, r] as const)), [report]);
  const multi = list.length > 1;
  const title = multi ? `Songs in this audio · ${list.length}` : list.length === 1 ? 'Song in this audio' : 'Songs in this audio';

  return (
    <div
      className="relative overflow-hidden rounded-2xl border border-[color-mix(in_srgb,var(--accent)_22%,var(--border-subtle))] bg-[radial-gradient(120%_120%_at_0%_0%,color-mix(in_srgb,var(--accent)_11%,transparent),transparent_55%),var(--bg-surface)] shadow-[var(--hl)] p-2.5 space-y-2"
      data-testid="songs-in-audio-panel"
    >
      <div className="flex items-center gap-2">
        <Music2 className="h-4 w-4 text-[var(--accent)]" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-[var(--text)]" data-testid="songs-in-audio-title">
            {title}
          </div>
          <div className="text-[11px] text-[var(--text-muted)]">Several songs in one file? Each part gets its own song and its own timed lyrics.</div>
        </div>
        <button
          type="button"
          data-testid="songs-in-audio-rerun"
          disabled={busy || !hasAudio}
          onClick={onDetect}
          title={hasAudio ? 'Listen through the whole audio again and find every song in it' : 'Import the song audio first'}
          className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text)] disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          {list.length ? 'Re-run recognition' : 'Detect songs in this audio'}
        </button>
      </div>

      {busy && (
        <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]" data-testid="songs-in-audio-stage">
          <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
          {stage || 'Listening…'}
        </div>
      )}
      {error && !busy && (
        <div className="flex items-start gap-1.5 rounded-xl border border-rose-400/30 bg-rose-400/10 px-2.5 py-1.5 text-[11px] text-rose-200" data-testid="songs-in-audio-error">
          <AlertTriangle className="mt-[1px] h-3.5 w-3.5 shrink-0" />
          {error}
        </div>
      )}

      {list.length === 0 && !busy && !error && (
        <div className="text-[11px] text-[var(--text-muted)]" data-testid="songs-in-audio-empty">
          {hasAudio
            ? 'Press “Detect songs in this audio” to listen across the whole file. Audio with one song stays exactly as it is today.'
            : 'Import the song audio to find the songs inside it.'}
        </div>
      )}

      {list.length > 0 && (
        <div className="space-y-1.5">
          {list.map((s, i) => {
            const rep = reportById.get(s.id);
            const conf = confOf(s, rep);
            const playing = typeof now === 'number' && now >= s.start && (i === list.length - 1 ? now <= s.end + 0.001 : now < s.end);
            const isOpen = open === s.id;
            const votes = rep?.votes || [];
            const statuses = rep?.statuses || [];
            const failed = statuses.filter((st) => !st.ok);
            return (
              <div
                key={s.id}
                data-testid={`song-section-${i + 1}`}
                data-song-title={s.title}
                className={`rounded-xl border px-2.5 py-2 ${playing ? 'border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_10%,var(--bg-elevated))]' : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)]'}`}
              >
                <div className="flex items-start gap-2">
                  <button
                    type="button"
                    onClick={() => onJump?.(s.start)}
                    className="mt-[1px] shrink-0 rounded-lg border border-[var(--border-subtle)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--text)]"
                    title="Jump the preview to where this song starts"
                    data-testid={`song-section-time-${i + 1}`}
                  >
                    {formatClock(s.start)} – {formatClock(s.end)}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-semibold text-[var(--text)]" data-testid={`song-section-name-${i + 1}`}>
                      {s.title || 'Song not recognised'}
                      {s.artist ? <span className="font-normal text-[var(--text-muted)]"> · {s.artist}</span> : null}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1">
                      <span className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-[1px] text-[10px] ${confClass[conf]}`} data-testid={`song-section-confidence-${i + 1}`}>
                        {conf === 'verified' ? <CheckCircle2 className="h-2.5 w-2.5" /> : <AlertTriangle className="h-2.5 w-2.5" />}
                        {CONF_LABEL[conf]} · {scoreLabel(rep?.verdict?.score ?? s.confidence)}
                      </span>
                      {(rep?.verdict?.engines || s.engines || []).map((e) => (
                        <span key={e} className="rounded-full border border-[var(--border-subtle)] px-1.5 py-[1px] text-[10px] text-[var(--text-muted)]">
                          {engineLabel(e)}
                        </span>
                      ))}
                    </div>
                    <div className="mt-1 text-[11px] text-[var(--text-muted)]" data-testid={`song-section-detail-${i + 1}`}>
                      {[
                        s.lyricsProvider ? `lyrics: ${s.lyricsProvider}` : rep?.lyricLineCount ? null : 'no timed lyrics found for this part yet',
                        rep?.lyricLineCount ? `${rep.lyricLineCount} lines timed in this part only` : null,
                        typeof rep?.lyricMatch === 'number' ? `${Math.round(rep.lyricMatch * 100)}% of heard words in these lyrics` : null,
                        rep?.speed && Math.abs(rep.speed - 1) >= 0.03 ? `speed ×${rep.speed.toFixed(2)}` : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                    {rep?.note && (
                      <div className="mt-0.5 text-[11px] text-[var(--text)]" data-testid={`song-section-note-${i + 1}`}>
                        {rep.note}
                      </div>
                    )}
                  </div>
                  {(votes.length > 0 || statuses.length > 0) && (
                    <button
                      type="button"
                      onClick={() => setOpen(isOpen ? null : s.id)}
                      className="shrink-0 rounded-lg border border-[var(--border-subtle)] px-1.5 py-1 text-[10px] text-[var(--text-muted)]"
                      data-testid={`song-section-votes-toggle-${i + 1}`}
                      title="How the engines voted"
                    >
                      {isOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                    </button>
                  )}
                </div>
                {isOpen && (
                  <div className="mt-1.5 space-y-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2" data-testid={`song-section-votes-${i + 1}`}>
                    <div className="text-[11px] font-medium text-[var(--text)]">How the engines voted on “{s.title || 'this part'}”</div>
                    {votes.length === 0 && <div className="text-[11px] text-[var(--text-muted)]">No engine votes were saved for this session.</div>}
                    {votes.map((v) => (
                      <VoteRow key={`${v.engine}-${v.title}-${v.agrees}`} vote={v} />
                    ))}
                    {rep?.alternatives && rep.alternatives.length > 0 && (
                      <div className="pt-1 text-[11px] text-[var(--text-muted)]">
                        Other songs suggested: {rep.alternatives.map((a) => `${a.artist ? `${a.artist} – ` : ''}${a.title} (${scoreLabel(a.score)})`).join('; ')}
                      </div>
                    )}
                    {failed.length > 0 && (
                      <div className="pt-1 text-[11px] text-[var(--text-muted)]" data-testid={`song-section-failed-${i + 1}`}>
                        {failed.map((st) => (
                          <div key={st.engine} className="flex items-start gap-1">
                            <XCircle className="mt-[1px] h-3 w-3 shrink-0 text-[var(--text-muted)]" />
                            <span>
                              {engineLabel(st.engine)} did not vote: {st.detail}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {list.length === 1 && singleSong && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]" data-testid="songs-in-audio-single">
          One song in this audio: your normal single-song lyrics and timing are left exactly as they are.
        </div>
      )}

      <div className="text-[10px] leading-snug text-[var(--text-muted)]" data-testid="songs-in-audio-honesty">
        <button type="button" className="underline decoration-dotted" onClick={() => setShowEngines((v) => !v)} data-testid="songs-in-audio-engines-toggle">
          {showEngines ? 'Hide' : 'How'} the free engines decide
        </button>
        {showEngines && (
          <div className="mt-1 space-y-0.5" data-testid="songs-in-audio-engines">
            <div>
              Shazam (3 ways) · On-device fingerprint database · Preview audio match · LRCLIB · NetEase · Genius · lyrics.ovh · iTunes · Deezer · MusicBrainz · Gemini listen · File name — every one is
              free and works without a key.
            </div>
            <div>
              Verified needs two different kinds of engine to agree (e.g. an audio fingerprint + a lyric or catalogue match). One fingerprint on its own is shown as Likely, and a result is never
              shown as 100%.
            </div>
          </div>
        )}
        <div className="mt-0.5">Verified = two different kinds of engine agree · Likely = one fingerprint · Low = only a hint or the lyrics did not match.</div>
      </div>
    </div>
  );
};

export default SongsInAudioPanel;
