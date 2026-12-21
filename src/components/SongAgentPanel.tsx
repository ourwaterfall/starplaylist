import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Sparkles } from 'lucide-react';
import type { SongMatchInfo } from '../utils/songAgentClient';
import { describeTempo } from '../utils/lyricsAgent';
import { describeVerification } from '../utils/songVerify';

export interface SongAgentPanelProps {
  match: SongMatchInfo | null;
  busy: boolean;
  stage: string;
  hasMedia: boolean;
  projectTitle: string;
  projectArtist: string;
  onRun: (override?: { title?: string; artist?: string; lrclibId?: number }) => void;
}

/**
 * "AI: find song + sync": one button that identifies the song, finds and confirms its real
 * lyrics, then syncs every line and word to the audio. Shows which song it found, and lets the
 * user correct it (type the right title/artist, or pick another match) and run again.
 */
export const SongAgentPanel: React.FC<SongAgentPanelProps> = ({
  match,
  busy,
  stage,
  hasMedia,
  projectTitle,
  projectArtist,
  onRun,
}) => {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');

  useEffect(() => {
    setTitle(match?.title || (/^untitled track$/i.test(projectTitle) ? '' : projectTitle));
    setArtist(match?.artist || (/^unknown artist$/i.test(projectArtist) ? '' : projectArtist));
  }, [match, projectTitle, projectArtist]);

  const otherCandidates = (match?.candidates || []).filter((c) => c.id !== undefined && c.id !== match?.lrclibId).slice(0, 4);

  return (
    <div className="hero-card space-y-3" data-testid="song-agent-panel">
      <div className="flex items-start gap-3">
        <span className="hero-icon" aria-hidden="true">
          <Sparkles className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <p className="text-[15px] font-bold tracking-tight text-[var(--text-primary)]">Find the song & sync it</p>
          <p className="text-[13px] leading-snug text-[var(--text-secondary)] mt-0.5">
            {hasMedia ? 'AI identifies the track, pulls its real lyrics and times every word.' : 'Import the song audio first, then AI times every word.'}
          </p>
        </div>
      </div>
      <button
        type="button"
        data-testid="ai-find-song-sync"
        disabled={busy || !hasMedia}
        onClick={() => onRun()}
        title={hasMedia ? 'Identify the song, find its real lyrics, and sync every line and word to the audio' : 'Import the song audio first'}
        className="ui-btn ui-btn-primary ui-btn-lg w-full !h-12 !rounded-[14px] !text-[15px] !font-bold shadow-[var(--glow-accent)]"
      >
        {busy ? <Loader2 className="w-[18px] h-[18px] animate-spin" /> : <Sparkles className="w-[18px] h-[18px]" />}
        {busy ? 'Finding song & syncing…' : 'AI: find song + sync'}
      </button>

      {busy && stage && <p className="text-xs text-[var(--text-secondary)] leading-snug">{stage}</p>}

      {!busy && match && (
        <div className="text-xs leading-snug space-y-1.5 rounded-xl bg-[var(--bg-input)] border border-[var(--border-subtle)] p-2.5" data-testid="song-agent-result">
          <div className="flex items-start gap-1.5">
            {match.confirmed ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] shrink-0 mt-px" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-[var(--danger)] shrink-0 mt-px" />
            )}
            <div className="min-w-0">
              <div className="text-[var(--text-primary)] font-medium truncate" data-testid="song-agent-status">
                {describeVerification(
                  match.confirmed
                    ? { status: 'verified', title: match.title, artist: match.artist, source: match.verifiedSource || 'LRCLIB' }
                    : null
                )}
              </div>
              <div className="text-[var(--text-muted)]">
                {[
                  match.confirmed && typeof match.lyricScore === 'number' ? `${Math.round(match.lyricScore * 100)}% of heard words match` : null,
                  match.confirmed ? (match.hasSynced ? 'LRCLIB synced lyrics' : match.lrclibId ? 'LRCLIB lyrics' : null) : null,
                  match.anchoredLines ? `${match.anchoredLines} lines on LRCLIB timing` : null,
                  match.speed && Math.abs(match.speed - 1) >= 0.025 ? describeTempo(match.speed) : null,
                  match.confirmed ? null : 'no real song matched the audio — know it? enter the title below',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            </div>
          </div>
          {!editing && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="text-[var(--accent)] hover:underline"
            >
              {match.confirmed ? 'Wrong song? Correct it' : 'Know the song? Enter it'}
            </button>
          )}
        </div>
      )}

      {!busy && editing && (
        <form
          className="space-y-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            setEditing(false);
            onRun({ title: title.trim(), artist: artist.trim() });
          }}
        >
          <div className="flex gap-1.5">
            <input
              type="text"
              aria-label="Song title"
              value={title}
              maxLength={160}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Song title"
              className="flex-1 min-w-0 ui-field !min-h-10"
            />
            <input
              type="text"
              aria-label="Artist"
              value={artist}
              maxLength={160}
              onChange={(e) => setArtist(e.target.value)}
              placeholder="Artist"
              className="flex-1 min-w-0 ui-field !min-h-10"
            />
          </div>
          <div className="flex gap-1.5">
            <button
              type="submit"
              disabled={!title.trim()}
              className="ui-btn ui-btn-primary flex-1 !min-h-10"
            >
              Search & sync this song
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="ui-btn ui-btn-secondary !min-h-10"
            >
              Cancel
            </button>
          </div>
          {otherCandidates.length > 0 && (
            <div className="space-y-1 pt-1">
              <div className="text-xs text-[var(--text-muted)]">Or pick another match:</div>
              {otherCandidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    onRun({ title: c.trackName, artist: c.artistName, lrclibId: c.id });
                  }}
                  className="w-full text-left px-3 py-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)] text-xs press"
                >
                  <span className="text-[var(--text-primary)]">{c.trackName || 'Untitled'}</span>
                  {c.artistName ? <span className="text-[var(--text-muted)]"> — {c.artistName}</span> : null}
                  <span className="text-[var(--text-muted)]">
                    {typeof c.lyricScore === 'number' ? ` · ${Math.round(c.lyricScore * 100)}% match` : ''}
                    {c.hasSynced ? ' · synced' : ''}
                    {c.duration ? ` · ${Math.floor(c.duration / 60)}:${String(Math.round(c.duration % 60)).padStart(2, '0')}` : ''}
                  </span>
                </button>
              ))}
            </div>
          )}
        </form>
      )}
    </div>
  );
};
