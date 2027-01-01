/**
 * DEV-ONLY harness (`vite --mode harness`, open /?harness=multi-song&t=12):
 * shows the real PreviewCanvas + the real "Songs in this audio" panel for a two-song file
 * (Macarena by Los del Río → Heart Attack by Demi Lovato). The engine verdicts are computed by
 * the real voteSongEnsemble() from demo engine votes, so the tiers, weights and percentages are
 * exactly what the app would show. `?t=` picks the preview frame (e.g. 12 = Macarena part,
 * 100 = Heart Attack part); `?votes=sec-2` opens that song's engine vote list. Never in production.
 * `?report=<url>` replaces the demo data with a real saved scan result
 * ({ sections, lyrics, durationSec } as written by the multi-song scan), so the preview and the
 * panel show exactly what the app produced for a real audio file.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { LyricAnimationStyle, LyricLine, LyricProject, SongSectionInfo } from '../types/studio';
import { createDemoProject } from '../data/presets';
import { normalizeProjectStyles, switchProjectStyle } from '../utils/styleSettings';
import { PreviewCanvas } from '../components/PreviewCanvas';
import { SongsInAudioPanel } from '../components/SongsInAudioPanel';
import { splitWordsInSpan, formatClock } from '../utils/multiSong';
import { voteSongEnsemble, type EngineVote } from '../utils/songEnsemble';
import type { EngineStatusLike, SectionReport } from '../utils/multiSongClient';

const MAC = { title: 'Macarena', artist: 'Los del Río' };
const HEART = { title: 'Heart Attack', artist: 'Demi Lovato' };

const MAC_LINES = [
  'Dale a tu cuerpo alegría, Macarena',
  "Que tu cuerpo es pa' darle alegría y cosa buena",
  'Dale a tu cuerpo alegría, Macarena',
  'Eh, Macarena (Ay!)',
  'Macarena tiene un nombre de persona',
  'Que se llama Macarena',
  'Y un apellido que es de una mujer',
  'Que se llama Macarena',
  'Dale a tu cuerpo alegría, Macarena',
  "Que tu cuerpo es pa' darle alegría y cosa buena",
  'Dale a tu cuerpo alegría, Macarena',
  'Eh, Macarena (Ay!)',
  'Macarena tiene un nombre de persona',
  'Que se llama Macarena',
  'Y un apellido que es de una mujer',
  'Que se llama Macarena',
  'Dale a tu cuerpo alegría, Macarena',
  "Que tu cuerpo es pa' darle alegría y cosa buena",
  'Dale a tu cuerpo alegría, Macarena',
  'Eh, Macarena (Ay!)',
];

const HEART_LINES = [
  "Puttin' my defenses up",
  "'Cause I don't wanna fall in love",
  "If I ever did that, I think I'd have a heart attack",
  'Never put my love out on the line',
  'Never said yes to the right guy',
  'Never had troubles letting you know',
  'What I want from you, oh',
  'You make me wanna act like a girl',
  'Paint my nails and wear high heels',
  'Yes, you make me so nervous',
  "That I just can't hold your hand",
  'You make me glow, but I cover up',
  "Won't let it show, so I'm puttin' my defenses up",
  "'Cause I don't wanna fall in love",
  "If I ever did that, I think I'd have a heart attack",
  "I think I'd have a heart attack",
  "I think I'd have a heart attack",
  'Never break a sweat for the other guys',
  'When you come around, I get paralyzed',
  'And every time I try to be myself',
  'It comes out wrong like a cry for help',
  "It's just not fair, pain's more trouble than love is worth",
];

function buildLines(sectionId: string, song: { title: string; artist: string }, startSec: number, texts: string[], step = 4): LyricLine[] {
  return texts.map((text, i) => {
    const start = Number((startSec + i * step).toFixed(2));
    const end = Number((start + step - 0.25).toFixed(2));
    return {
      id: `${sectionId}-l${i + 1}`,
      text,
      start,
      end,
      words: splitWordsInSpan(text, start, end),
      songTitle: song.title,
      songArtist: song.artist,
      songSectionId: sectionId,
    };
  });
}

const MAC_VOTES: EngineVote[] = [
  { engine: 'shazam', ...MAC, confidence: 0.96, via: 'audio-fingerprint', songSecAtWindow: 52, speed: 1 },
  { engine: 'shazam-speed', ...MAC, confidence: 0.9, via: 'audio-fingerprint · 1.25× check', songSecAtWindow: 52.4, speed: 1.25 },
  { engine: 'local-fingerprint', ...MAC, confidence: 0.88, via: 'landmark hashes (on-device)', songSecAtWindow: 52.2 },
  { engine: 'preview-fingerprint', ...MAC, confidence: 0.86, via: '30 s preview audio match' },
  { engine: 'lrclib', ...MAC, confidence: 0.9, via: 'lyrics-search', lyricMatch: 0.82 },
  { engine: 'netease', ...MAC, confidence: 0.85, via: 'lyrics-search', lyricMatch: 0.78 },
  { engine: 'itunes', ...MAC, confidence: 0.8, via: 'name-search' },
  { engine: 'deezer', ...MAC, confidence: 0.78, via: 'name-search' },
  { engine: 'musicbrainz', ...MAC, confidence: 0.72, via: 'name-search' },
  { engine: 'genius', ...MAC, confidence: 0.66, via: 'lyrics-search' },
  { engine: 'lyricsovh', ...MAC, confidence: 0.62, via: 'lyrics-search', lyricMatch: 0.61 },
];

const HEART_VOTES: EngineVote[] = [
  { engine: 'shazam', ...HEART, confidence: 0.94, via: 'audio-fingerprint', songSecAtWindow: 31, speed: 1 },
  { engine: 'shazam-alt', ...HEART, confidence: 0.92, via: 'audio-fingerprint · other offset', songSecAtWindow: 34, speed: 1 },
  { engine: 'local-fingerprint', ...HEART, confidence: 0.84, via: 'landmark hashes (on-device)', songSecAtWindow: 31.3 },
  { engine: 'lrclib', ...HEART, confidence: 0.88, via: 'lyrics-search', lyricMatch: 0.8 },
  { engine: 'netease', ...HEART, confidence: 0.83, via: 'lyrics-search', lyricMatch: 0.76 },
  { engine: 'itunes', ...HEART, confidence: 0.8, via: 'name-search' },
  { engine: 'musicbrainz', ...HEART, confidence: 0.74, via: 'name-search' },
  { engine: 'genius', ...HEART, confidence: 0.7, via: 'lyrics-search' },
  { engine: 'gemini', ...HEART, confidence: 0.85, via: 'listened to the audio' },
  // One engine heard the wrong song of the same name (Trey Songz's "Heart Attack"): outvoted, shown honestly.
  { engine: 'deezer', title: 'Heart Attack', artist: 'Trey Songz', confidence: 0.55, via: 'name-search' },
];

const MAC_STATUSES: EngineStatusLike[] = [
  { engine: 'gemini', ok: false, detail: 'GEMINI_API_KEY is not set on the server', ms: 0 },
  { engine: 'filename', ok: false, detail: 'the file name has no song name', ms: 1 },
];

const HEART_STATUSES: EngineStatusLike[] = [
  { engine: 'lyricsovh', ok: false, detail: 'no lyrics.ovh result for this song', ms: 640 },
  { engine: 'filename', ok: false, detail: 'the file name has no song name', ms: 1 },
];

function makeReport(base: Omit<SectionReport, 'confidence' | 'engines' | 'verdict' | 'votes'>, raw: EngineVote[], extra: Partial<SectionReport>): SectionReport {
  const verdict = voteSongEnsemble(raw);
  return {
    ...base,
    confidence: verdict?.score ?? 0,
    engines: verdict?.engines ?? [],
    ...(verdict ? { verdict, votes: verdict.votes } : {}),
    ...extra,
  };
}

const REPORT: SectionReport[] = [
  makeReport(
    { id: 'sec-1', start: 0, end: 84, title: MAC.title, artist: MAC.artist, windows: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], songSecAtStart: 52, speed: 1, lyricsProvider: 'LRCLIB' },
    MAC_VOTES,
    {
      statuses: MAC_STATUSES,
      lyricProvider: 'LRCLIB',
      lyricLineCount: MAC_LINES.length,
      lyricMatch: 0.82,
      note: 'Shazam heard Macarena at 0:00; LRCLIB and NetEase found its lyrics from the words heard in this part.',
    }
  ),
  makeReport(
    { id: 'sec-2', start: 84, end: 180, title: HEART.title, artist: HEART.artist, windows: [14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26], songSecAtStart: 31, speed: 1, lyricsProvider: 'LRCLIB' },
    HEART_VOTES,
    {
      statuses: HEART_STATUSES,
      lyricProvider: 'LRCLIB',
      lyricLineCount: HEART_LINES.length,
      lyricMatch: 0.8,
      note: 'Deezer named a different “Heart Attack” (Trey Songz) — outvoted by Shazam, LRCLIB, NetEase, Genius, iTunes, MusicBrainz and Gemini listen.',
    }
  ),
];

const SECTIONS: SongSectionInfo[] = REPORT.map((s) => ({
  id: s.id,
  start: s.start,
  end: s.end,
  title: s.title,
  artist: s.artist,
  confidence: s.confidence,
  engines: s.engines,
  lyricsProvider: s.lyricsProvider,
}));

interface RealScan {
  report: SectionReport[];
  sections: SongSectionInfo[];
  lyrics: LyricLine[];
  durationSec: number;
}

function realScanFrom(raw: any): RealScan {
  const report = (raw?.sections || []) as SectionReport[];
  const sections: SongSectionInfo[] = report.map((s) => ({
    id: s.id,
    start: s.start,
    end: s.end,
    title: s.title,
    artist: s.artist,
    confidence: s.confidence,
    engines: s.engines,
    lyricsProvider: s.lyricsProvider,
  }));
  return { report, sections, lyrics: (raw?.lyrics || []) as LyricLine[], durationSec: Number(raw?.durationSec) || 0 };
}

function buildProject(style: LyricAnimationStyle, real?: RealScan | null): LyricProject {
  if (real) {
    let p = switchProjectStyle(createDemoProject(), style);
    const first = real.sections[0];
    const last = real.sections[real.sections.length - 1];
    p = {
      ...p,
      title: real.sections.map((s) => s.title).join(' → ') || 'Real scan',
      artist: real.sections.map((s) => s.artist).filter(Boolean).join(' · '),
      aspectRatio: '9:16',
      durationSec: real.durationSec || last?.end || 180,
      lyrics: real.lyrics,
      songSections: real.sections,
    };
    return normalizeProjectStyles(JSON.parse(JSON.stringify(p))) as LyricProject;
  }
  let p = switchProjectStyle(createDemoProject(), style);
  p = {
    ...p,
    title: 'Macarena → Heart Attack (medley)',
    artist: 'Los del Río · Demi Lovato',
    aspectRatio: '9:16',
    durationSec: 180,
    lyrics: [...buildLines('sec-1', MAC, 0, MAC_LINES), ...buildLines('sec-2', HEART, 84, HEART_LINES)],
    songSections: SECTIONS,
  };
  return normalizeProjectStyles(JSON.parse(JSON.stringify(p))) as LyricProject;
}

export const MultiSongHarness: React.FC = () => {
  const q = new URLSearchParams(location.search);
  const t = Number(q.get('t') || 12);
  const votesFor = q.get('votes') || undefined;
  const style = (q.get('style') || 'ourplaylist-v3') as LyricAnimationStyle;
  const reportUrl = q.get('report') || '';
  const [real, setReal] = useState<RealScan | null>(null);
  const [loadError, setLoadError] = useState('');
  useEffect(() => {
    if (!reportUrl) return;
    let alive = true;
    fetch(reportUrl)
      .then((r) => r.json())
      .then((d) => { if (alive) setReal(realScanFrom(d)); })
      .catch((e) => { if (alive) setLoadError(String(e)); });
    return () => { alive = false; };
  }, [reportUrl]);
  const project = useMemo<LyricProject>(() => buildProject(style, real), [style, real]);
  const sections = real ? real.sections : SECTIONS;
  const report = real ? real.report : REPORT;
  const timeRef = useRef(t);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const exportRef = useRef<HTMLCanvasElement | null>(null);
  const active = project.lyrics.find((l) => t >= l.start && t < l.end) || project.lyrics[0];
  const section = sections.find((s) => active && active.songSectionId === s.id);
  return (
    <div style={{ display: 'flex', gap: 18, padding: 16, background: '#0b0b0f', color: '#fff', minHeight: '100vh', alignItems: 'flex-start' }}>
      <div style={{ width: 400, flexShrink: 0 }} data-testid="harness-preview-column">
        <div style={{ width: 400, height: 711, display: 'flex', borderRadius: 18, overflow: 'hidden', border: '1px solid rgba(255,255,255,0.12)' }} data-testid="harness-preview">
          <PreviewCanvas project={project} currentTimeRef={timeRef} isPlaying={false} backdropVideoRef={videoRef} canvasExportRef={exportRef} />
        </div>
        <div style={{ marginTop: 8, fontSize: 12, color: 'rgba(255,255,255,0.75)' }} data-testid="harness-preview-caption">
          Preview at {formatClock(t)} · {section ? `${section.title} · ${section.artist}` : 'no song'} · line “{active?.text}”
        </div>
      </div>
      <div style={{ width: 470, flexShrink: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6, color: 'rgba(255,255,255,0.85)' }}>Studio · Lyrics inspector</div>
        <SongsInAudioPanel
          sections={sections}
          report={report}
          hasAudio
          singleSong={false}
          activeTimeSec={t}
          defaultOpenSectionId={votesFor}
          onDetect={() => undefined}
        />
        <div style={{ marginTop: 10, fontSize: 11, color: 'rgba(255,255,255,0.55)', lineHeight: 1.5 }} data-testid="harness-note">
          {real ? (
            <>
              Real scan result ({reportUrl}): {sections.map((s) => `${s.title} ${formatClock(s.start)}–${formatClock(s.end)}`).join(' · ')} · {real.lyrics.length} timed lyric lines on one timeline.
              The preview picks the line by time, so each part shows its own song&apos;s lyrics.
            </>
          ) : (
            <>
              Demo project: {MAC_LINES.length} lines of Macarena (0:00–1:24) + {HEART_LINES.length} lines of Heart Attack (1:24–3:00) on one timeline. The preview picks the line by time, so
              each part shows its own song&apos;s lyrics. Verdicts above are computed by the real voteSongEnsemble() from the engine votes shown under each song.
            </>
          )}
        </div>
        {loadError ? <div data-testid="harness-error" style={{ marginTop: 6, fontSize: 11, color: '#ff8a8a' }}>Could not load {reportUrl}: {loadError}</div> : null}
      </div>
    </div>
  );
};

export default MultiSongHarness;
