import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Loader2, Sparkles } from 'lucide-react';
import type { SongMatchInfo } from '../utils/songAgentClient';
import { PROVIDER_LABELS, type ApiKeyProvider, type SongProviderPrefs } from '../utils/songProviders';
import { fetchLyricsVersions, type LyricsVersionSummary } from '../utils/providerClient';
import { SongProviderPicker } from './SongProviderPicker';
import { describeTempo } from '../utils/lyricsAgent';
import { describeIdentity, type IdConfidence } from '../utils/songIdentify';

const CONF_LABEL: Record<IdConfidence, string> = {
  verified: 'Verified against the published lyrics',
  likely: 'Likely (partly verified)',
  low: 'Low confidence',
};

/** "genius.com" from a source link (Google grounding links show their redirect host otherwise). */
function sourceLabel(u: string): string {
  try {
    const h = new URL(u).hostname.replace(/^www\./, '');
    return /vertexaisearch|googleusercontent/.test(h) ? 'web source' : h;
  } catch {
    return 'source';
  }
}

export interface SongAgentPanelProps {
  match: SongMatchInfo | null;
  busy: boolean;
  stage: string;
  hasMedia: boolean;
  projectTitle: string;
  projectArtist: string;
  onRun: (override?: SongRunOverride) => void;
  /** Provider / transcription-model choice (shown under "Providers"). */
  providerPrefs?: SongProviderPrefs;
  onProviderPrefsChange?: (next: SongProviderPrefs) => void;
  keyStatus?: Partial<Record<ApiKeyProvider, boolean>> | null;
}

export interface SongRunOverride {
  title?: string;
  artist?: string;
  lrclibId?: number;
  /** A genius.com lyrics page the user picked. */
  lyricsUrl?: string;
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
  providerPrefs,
  onProviderPrefsChange,
  keyStatus,
}) => {
  const [editing, setEditing] = useState(false);
  const [showProviders, setShowProviders] = useState(false);
  const [versions, setVersions] = useState<LyricsVersionSummary[] | null>(null);
  const [versionsBusy, setVersionsBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [artist, setArtist] = useState('');

  useEffect(() => {
    setTitle(match?.title || (/^untitled track$/i.test(projectTitle) ? '' : projectTitle));
    setArtist(match?.artist || (/^unknown artist$/i.test(projectArtist) ? '' : projectArtist));
  }, [match, projectTitle, projectArtist]);

  const conf: IdConfidence = match?.confidence || (match?.confirmed ? 'verified' : 'low');
  const otherCandidates = (match?.candidates || []).filter((c) => c.id !== undefined && c.id !== match?.lrclibId).slice(0, 4);

  return (
    <div className="relative overflow-hidden rounded-2xl border border-[color-mix(in_srgb,var(--accent)_22%,var(--border-subtle))] bg-[radial-gradient(120%_120%_at_0%_0%,color-mix(in_srgb,var(--accent)_11%,transparent),transparent_55%),var(--bg-surface)] shadow-[var(--hl)] p-2.5 space-y-2" data-testid="song-agent-panel">
      <button
        type="button"
        data-testid="ai-find-song-sync"
        disabled={busy || !hasMedia}
        onClick={() => onRun()}
        title={hasMedia ? 'Identify the song, find its real lyrics, and sync every line and word to the audio' : 'Import the song audio first'}
        className="ui-btn ui-btn-primary ui-btn-pill w-full !h-10 !text-[13px]"
      >
        {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
        {busy ? 'Finding song & syncing…' : 'AI: find song + sync'}
      </button>

      {busy && stage && <p className="text-[11px] text-[var(--text-muted)] leading-snug" aria-live="polite" data-testid="song-agent-stage">{stage}</p>}

      {!busy && match && (
        <div className="text-[11px] leading-snug space-y-1" data-testid="song-agent-result">
          <div className="flex items-start gap-1.5">
            {conf === 'verified' ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-[var(--success)] shrink-0 mt-px" />
            ) : (
              <AlertTriangle className={`w-3.5 h-3.5 shrink-0 mt-px ${conf === 'likely' ? 'text-[var(--accent)]' : 'text-[var(--danger)]'}`} />
            )}
            <div className="min-w-0">
              <div className="text-[var(--text-primary)] font-medium truncate" data-testid="song-agent-status">
                {match.title ? describeIdentity({ title: match.title, artist: match.artist, confidence: conf }) : 'Song not identified'}
              </div>
              <div className="text-[var(--text-muted)]" data-testid="song-agent-confidence">
                {[
                  CONF_LABEL[conf],
                  match.note || null,
                  conf === 'verified' && typeof match.lyricScore === 'number' && !match.matchedLines?.length ? `${Math.round(match.lyricScore * 100)}% of heard words match` : null,
                  match.confirmed ? (match.hasSynced ? 'LRCLIB synced lyrics' : match.lrclibId ? 'LRCLIB lyrics' : null) : null,
                  match.correctedLines ? `${match.correctedLines} lines corrected from the official lyrics${match.officialSource ? ` (${match.officialSource})` : ''}` : null,
                  match.anchoredLines ? `${match.anchoredLines} lines on LRCLIB timing` : null,
                  match.speed && Math.abs(match.speed - 1) >= 0.025 ? describeTempo(match.speed) : null,
                  conf === 'low' ? 'know the song? enter the title below to search again' : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
              {match.matchedLines && match.matchedLines.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-[var(--text-muted)]" data-testid="song-agent-matched">
                  {match.matchedLines.slice(0, 3).map((m, i) => (
                    <li key={i} className="truncate">
                      ✓ “{m.published}”
                    </li>
                  ))}
                </ul>
              )}
              {match.sources && match.sources.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-x-2 gap-y-0.5" data-testid="song-agent-sources">
                  {match.sources.slice(0, 4).map((u) => (
                    <a key={u} href={u} target="_blank" rel="noreferrer noopener" className="text-[var(--accent)] hover:underline truncate max-w-[180px]">
                      {sourceLabel(u)}
                    </a>
                  ))}
                </div>
              )}
            </div>
          </div>
          {(match.coverArt || match.foundBy || match.lyricsProvider) && (
            <div className="flex items-center gap-2" data-testid="song-agent-providers">
              {match.coverArt ? <img src={match.coverArt} alt="" className="w-10 h-10 rounded-lg object-cover shrink-0" loading="lazy" referrerPolicy="no-referrer" /> : null}
              <div className="text-[var(--text-muted)] min-w-0">
                {match.foundBy ? <div>Found by {PROVIDER_LABELS[match.foundBy]}</div> : null}
                {match.lyricsProvider ? (
                  <div>
                    Lyrics from {PROVIDER_LABELS[match.lyricsProvider]}
                    {match.lyricsSynced ? ' (synced)' : ''}
                  </div>
                ) : null}
                {match.providerNote ? <div className="truncate">{match.providerNote}</div> : null}
              </div>
            </div>
          )}
          {!editing && (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="text-[var(--accent)] hover:underline"
            >
              {conf === 'verified' ? 'Wrong song? Correct it' : 'Know the song? Enter it'}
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
              className="ui-field flex-1 min-w-0 !h-9 text-xs"
            />
            <input
              type="text"
              aria-label="Artist"
              value={artist}
              maxLength={160}
              onChange={(e) => setArtist(e.target.value)}
              placeholder="Artist"
              className="ui-field flex-1 min-w-0 !h-9 text-xs"
            />
          </div>
          <div className="flex gap-1.5">
            <button
              type="submit"
              disabled={!title.trim()}
              className="ui-btn ui-btn-primary ui-btn-pill flex-1 !h-9 !text-xs"
            >
              Search & sync this song
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="ui-btn ui-btn-secondary ui-btn-pill !h-9 !text-xs"
            >
              Cancel
            </button>
          </div>
          {otherCandidates.length > 0 && (
            <div className="space-y-1 pt-1">
              <div className="text-[10.5px] text-[var(--text-muted)]">Or pick another match:</div>
              {otherCandidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setEditing(false);
                    onRun({ title: c.trackName, artist: c.artistName, lrclibId: c.id });
                  }}
                  className="w-full text-left px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[color-mix(in_srgb,var(--accent)_55%,transparent)] transition-colors text-[11px]"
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
          {match && (match.providerCandidates || []).length > 0 && (
            <div className="space-y-1 pt-1" data-testid="song-agent-provider-candidates">
              <div className="text-xs text-[var(--text-muted)]">What each provider found (tap to use):</div>
              {(match.providerCandidates || [])
                .filter((c, i, all) => all.findIndex((x) => x.title === c.title && x.artist === c.artist && x.provider === c.provider) === i)
                .slice(0, 6)
                .map((c, i) => (
                  <button
                    key={`${c.provider}-${i}`}
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      onRun({ title: c.title, artist: c.artist, lrclibId: c.lrclibId, lyricsUrl: c.provider === 'genius' ? c.url : undefined });
                    }}
                    className="w-full flex items-center gap-2 text-left px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[color-mix(in_srgb,var(--accent)_55%,transparent)] transition-colors text-[11px]"
                  >
                    {c.coverArt ? <img src={c.coverArt} alt="" className="w-7 h-7 rounded object-cover shrink-0" loading="lazy" referrerPolicy="no-referrer" /> : null}
                    <span className="min-w-0 truncate">
                      <span className="text-[var(--text-primary)]">{c.title}</span>
                      {c.artist ? <span className="text-[var(--text-muted)]"> — {c.artist}</span> : null}
                      <span className="text-[var(--text-muted)]"> · {PROVIDER_LABELS[c.provider]}{c.hasSyncedLyrics ? ' · synced' : ''}</span>
                    </span>
                  </button>
                ))}
            </div>
          )}
          {match && match.title && (
            <div className="space-y-1 pt-1">
              {versions === null ? (
                <button
                  type="button"
                  disabled={versionsBusy}
                  className="text-[var(--accent)] hover:underline text-xs"
                  onClick={async () => {
                    setVersionsBusy(true);
                    setVersions(await fetchLyricsVersions(match.title, match.artist));
                    setVersionsBusy(false);
                  }}
                >
                  {versionsBusy ? 'Looking for other lyrics versions…' : 'Show other lyrics versions (LRCLIB, Genius)'}
                </button>
              ) : versions.length === 0 ? (
                <div className="text-xs text-[var(--text-muted)]">No other lyrics versions found.</div>
              ) : (
                versions.slice(0, 8).map((v, i) => (
                  <button
                    key={`${v.provider}-${v.lrclibId || v.url || i}`}
                    type="button"
                    onClick={() => {
                      setEditing(false);
                      onRun({ title: v.title || match.title, artist: v.artist || match.artist, lrclibId: v.lrclibId, lyricsUrl: v.provider === 'genius' ? v.url : undefined });
                    }}
                    className="w-full text-left px-3 py-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[color-mix(in_srgb,var(--accent)_55%,transparent)] transition-colors text-[11px]"
                  >
                    <span className="text-[var(--text-primary)]">{v.title || match.title}</span>
                    {v.artist ? <span className="text-[var(--text-muted)]"> — {v.artist}</span> : null}
                    <span className="text-[var(--text-muted)]">
                      {' '}· {v.provider === 'lrclib' ? 'LRCLIB' : 'Genius'}
                      {v.synced ? ' · synced' : ''}
                      {v.durationSec ? ` · ${Math.floor(v.durationSec / 60)}:${String(Math.round(v.durationSec % 60)).padStart(2, '0')}` : ''}
                    </span>
                  </button>
                ))
              )}
            </div>
          )}
        </form>
      )}

      {providerPrefs && onProviderPrefsChange && (
        <div className="pt-0.5">
          <button
            type="button"
            className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            onClick={() => setShowProviders((v) => !v)}
            aria-expanded={showProviders}
            data-testid="song-agent-providers-toggle"
          >
            {showProviders ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            Providers: {providerPrefs.identify === 'auto' ? 'Auto' : PROVIDER_LABELS[providerPrefs.identify]} · lyrics{' '}
            {providerPrefs.lyrics === 'auto' ? 'Auto' : PROVIDER_LABELS[providerPrefs.lyrics]}
          </button>
          {showProviders && (
            <div className="mt-1.5">
              <SongProviderPicker prefs={providerPrefs} onChange={onProviderPrefsChange} keys={keyStatus} disabled={busy} />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
