/**
 * Free song-recognition ensemble (2026-12-31): many independent, keyless signals listen to the same
 * audio (or look at what was heard) and vote on which song it is. One wrong engine cannot win on its
 * own when other independent engines name a different song; a song two independent families agree
 * on is shown as Verified, a single fingerprint as Likely, and nothing is ever claimed as 100 %.
 *
 * Pure (no network, no DOM): the server runs the engines (src/server/songEnsemble.ts), the browser
 * adds the on-device fingerprint engines (src/utils/multiSongClient.ts) and calls voteSongEnsemble.
 */
import { normalizeSongText, nameSimilarity } from './lyricsAgent.ts';

/* ----------------------------------------- Engines ----------------------------------------- */

export type EnsembleEngineId =
  | 'shazam'
  | 'shazam-speed'
  | 'shazam-alt'
  | 'local-fingerprint'
  | 'preview-fingerprint'
  | 'lrclib'
  | 'netease'
  | 'genius'
  | 'lyricsovh'
  | 'itunes'
  | 'deezer'
  | 'musicbrainz'
  | 'gemini'
  | 'filename';

/** Engines in the same family are the same provider signal: they count once for agreement. */
export type EnsembleFamily =
  | 'shazam'
  | 'local-fp'
  | 'preview-fp'
  | 'lrclib'
  | 'netease'
  | 'genius'
  | 'lyricsovh'
  | 'itunes'
  | 'deezer'
  | 'musicbrainz'
  | 'gemini'
  | 'filename';

export type EnsembleEngineKind = 'fingerprint' | 'lyrics' | 'metadata' | 'ai' | 'hint';

export interface EnsembleEngineInfo {
  id: EnsembleEngineId;
  label: string;
  family: EnsembleFamily;
  kind: EnsembleEngineKind;
  /** How much one confident answer from this engine is trusted (0..1). */
  weight: number;
  /** Needs a key / paid account? Every engine listed false works with no key at all. */
  needsKey: boolean;
  /** Free to use (no paid tier required). */
  free: boolean;
  detail: string;
}

/**
 * 14 engines, all free to call without a paid key (Gemini uses the app's own free Gemini quota and
 * is simply skipped when the server has no key). Each one is a genuinely different signal:
 * audio fingerprints (Shazam in three configurations, on-device landmarks, preview audio), lyric
 * search (LRCLIB, NetEase, Genius, lyrics.ovh), catalogue search (iTunes, Deezer, MusicBrainz),
 * the AI listen and the file name.
 */
export const ENSEMBLE_ENGINES: EnsembleEngineInfo[] = [
  { id: 'shazam', label: 'Shazam', family: 'shazam', kind: 'fingerprint', weight: 0.95, needsKey: false, free: true, detail: 'Shazam audio fingerprint of the window (the same tag Shazam’s own iPhone app sends)' },
  { id: 'shazam-speed', label: 'Shazam · sped up / slowed', family: 'shazam', kind: 'fingerprint', weight: 0.9, needsKey: false, free: true, detail: 'Re-fingerprints the window at common sped-up and slowed speeds (SongRec-style)' },
  { id: 'shazam-alt', label: 'Shazam · second offset', family: 'shazam', kind: 'fingerprint', weight: 0.85, needsKey: false, free: true, detail: 'A second, differently placed window is tagged to confirm the first' },
  { id: 'local-fingerprint', label: 'On-device fingerprint database', family: 'local-fp', kind: 'fingerprint', weight: 0.8, needsKey: false, free: true, detail: 'Dejavu/audfprint-style landmark hashes matched against songs this device fingerprinted before' },
  { id: 'preview-fingerprint', label: 'Preview audio match', family: 'preview-fp', kind: 'fingerprint', weight: 0.75, needsKey: false, free: true, detail: 'Compares the window’s chroma fingerprint with the free 30 s iTunes / Deezer previews of the candidates' },
  { id: 'lrclib', label: 'LRCLIB lyric search', family: 'lrclib', kind: 'lyrics', weight: 0.7, needsKey: false, free: true, detail: 'Searches LRCLIB by the heard words / title; its lyrics are checked against what is sung' },
  { id: 'netease', label: 'NetEase lyric search', family: 'netease', kind: 'lyrics', weight: 0.65, needsKey: false, free: true, detail: 'NetEase Cloud Music search by name or by lyric words (keyless)' },
  { id: 'genius', label: 'Genius search', family: 'genius', kind: 'lyrics', weight: 0.65, needsKey: false, free: true, detail: 'Genius public search by the heard lines and by name (no token needed)' },
  { id: 'lyricsovh', label: 'lyrics.ovh', family: 'lyricsovh', kind: 'lyrics', weight: 0.55, needsKey: false, free: true, detail: 'lyrics.ovh lookup that confirms a named song and its words' },
  { id: 'itunes', label: 'iTunes Search', family: 'itunes', kind: 'metadata', weight: 0.6, needsKey: false, free: true, detail: 'Apple’s public iTunes Search catalogue (also gives the free preview used for audio matching)' },
  { id: 'deezer', label: 'Deezer', family: 'deezer', kind: 'metadata', weight: 0.6, needsKey: false, free: true, detail: 'Deezer’s public search API (catalogue, cover art, free preview)' },
  { id: 'musicbrainz', label: 'MusicBrainz', family: 'musicbrainz', kind: 'metadata', weight: 0.55, needsKey: false, free: true, detail: 'MusicBrainz open music database (no key, one request a second)' },
  { id: 'gemini', label: 'Gemini listen', family: 'gemini', kind: 'ai', weight: 0.8, needsKey: false, free: true, detail: 'The app’s Gemini listen + Google Search guess; skipped when the server has no Gemini key' },
  { id: 'filename', label: 'File name / caption', family: 'filename', kind: 'hint', weight: 0.35, needsKey: false, free: true, detail: 'A song name typed in the file name or caption (“Artist - Title”)' },
];

export const ENSEMBLE_ENGINE_IDS: EnsembleEngineId[] = ENSEMBLE_ENGINES.map((e) => e.id);
const ENGINE_BY_ID = new Map(ENSEMBLE_ENGINES.map((e) => [e.id, e] as const));

export function ensembleEngine(id: EnsembleEngineId): EnsembleEngineInfo | undefined {
  return ENGINE_BY_ID.get(id);
}

export function engineLabel(id: EnsembleEngineId | string): string {
  return ENGINE_BY_ID.get(id as EnsembleEngineId)?.label || String(id);
}

/** Fingerprint engines (they listened to the audio itself). */
export function isFingerprintEngine(id: EnsembleEngineId): boolean {
  return ENGINE_BY_ID.get(id)?.kind === 'fingerprint';
}

/* ------------------------------------------ Votes ------------------------------------------ */

export interface EngineVote {
  engine: EnsembleEngineId;
  title: string;
  artist: string;
  /** The engine's own confidence in this answer (0..1). */
  confidence: number;
  /** Extra evidence label, e.g. 'audio-fingerprint', 'lyrics-search', 'name-search'. */
  via?: string;
  /** How much of the heard words the song's lyrics contain (0..1), when checked. */
  lyricMatch?: number | null;
  /** Song position at the window start (Shazam offset) and speed correction. */
  songSecAtWindow?: number;
  speed?: number;
  coverArt?: string;
  lrclibId?: number;
  url?: string;
  /** Free 30 s preview of the song (iTunes / Deezer) used by the preview-audio fingerprint engine. */
  previewUrl?: string;
  /** The engine could not run (key missing, blocked, timeout) — kept for the honest UI list. */
  error?: string;
}

export interface EngineVoteResult extends EngineVote {
  /** Base trust of the engine (0..1). */
  baseWeight: number;
  /** Confidence × base trust, after disagreement down-weighting. */
  weight: number;
  /** Did this vote name the song that won? */
  agrees: boolean;
}

export interface EnsembleAlternative {
  title: string;
  artist: string;
  score: number;
  engines: EnsembleEngineId[];
}

export type EnsembleConfidence = 'verified' | 'likely' | 'low';

export interface EnsembleVerdict {
  title: string;
  artist: string;
  confidence: EnsembleConfidence;
  /** Consensus score 0..1 (never 1 unless the user pinned the name). */
  score: number;
  /** Independent signal types that named this song (fingerprint / lyrics / metadata / ai / hint). */
  families: EnsembleEngineKind[];
  /** Engines that agreed on the winner, most trusted first. */
  engines: EnsembleEngineId[];
  votes: EngineVoteResult[];
  coverArt?: string;
  lrclibId?: number;
  songSecAtWindow?: number;
  speed?: number;
  note: string;
  alternatives: EnsembleAlternative[];
}

const FILE_ID_RE = /\b[0-9a-f]{8,}\b/i;

function clean(s: unknown): string {
  return String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function fold(s: string): string {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function mainArtist(artist: string): string {
  return fold(clean(artist).split(/,|&|\band\b|\bx\b|\bfeat\.?|\bft\.?/i)[0] || '');
}

/** Comparable key of a song name (title normalised + main artist), for grouping votes. */
export function ensembleSongKey(title: string, artist: string): string {
  const t = fold(normalizeSongText(clean(title))).replace(/[^a-z0-9]+/g, '');
  const a = fold(normalizeSongText(mainArtist(artist))).replace(/[^a-z0-9]+/g, '');
  return `${t}|${a}`;
}

function sameEnsembleSong(a: { title: string; artist: string }, b: { title: string; artist: string }): boolean {
  const ta = fold(normalizeSongText(clean(a.title)));
  const tb = fold(normalizeSongText(clean(b.title)));
  if (!ta || !tb) return false;
  if (nameSimilarity(ta, tb) < 0.85 && !ta.includes(tb) && !tb.includes(ta)) return false;
  const aa = fold(normalizeSongText(mainArtist(a.artist)));
  const ba = fold(normalizeSongText(mainArtist(b.artist)));
  if (!aa || !ba) return true;
  return aa === ba || aa.includes(ba) || ba.includes(aa) || nameSimilarity(aa, ba) >= 0.5;
}

function usableVote(v: EngineVote): boolean {
  const t = clean(v.title);
  if (!t || t.length < 2) return false;
  if (/^(unknown|untitled|n\/?a|none|null)$/i.test(t)) return false;
  if (FILE_ID_RE.test(t) && !/[a-z]{3}/i.test(t)) return false;
  return true;
}

interface Group {
  title: string;
  artist: string;
  votes: EngineVote[];
  score: number;
  /** Independent signal types that named this song (fingerprint / lyrics / metadata / ai / hint). */
  families: EnsembleEngineKind[];
  familyWeights: Map<EnsembleFamily, number>;
}

function groupScore(votes: EngineVote[], conflictFamilies: Set<EnsembleFamily>): { score: number; families: EnsembleEngineKind[]; familyWeights: Map<EnsembleFamily, number> } {
  const familyWeights = new Map<EnsembleFamily, number>();
  for (const v of votes) {
    const info = ENGINE_BY_ID.get(v.engine);
    if (!info) continue;
    const conf = Math.max(0, Math.min(1, Number(v.confidence) || 0));
    let w = info.weight * conf;
    // an engine that also named a different song (same family contradicting itself) is halved
    if (conflictFamilies.has(info.family)) w *= 0.5;
    familyWeights.set(info.family, Math.max(familyWeights.get(info.family) || 0, w));
  }
  let miss = 1;
  for (const w of familyWeights.values()) miss *= 1 - w;
  let score = 1 - miss;
  // lyrics that match what is sung confirm the song; lyrics that clearly do not lower it
  const lyricMatches = votes.map((v) => v.lyricMatch).filter((m): m is number => typeof m === 'number');
  const bestLyric = lyricMatches.length ? Math.max(...lyricMatches) : null;
  if (bestLyric != null) {
    if (bestLyric >= 0.6) score = Math.min(1, score + (1 - score) * 0.5);
    else if (bestLyric < 0.3) score *= 0.6;
  }
  const kinds = [...new Set(votes.map((v) => ENGINE_BY_ID.get(v.engine)!.kind))];
  return { score: Number(score.toFixed(4)), families: kinds, familyWeights };
}

/**
 * Weighted consensus of every engine's vote:
 *   - votes naming the same song are grouped (title + artist, normalised);
 *   - each engine votes once (its most confident answer); three Shazam configurations share one
 *     provider family, so a contradiction inside it is halved rather than counted twice;
 *   - every agreeing engine adds evidence as 1 − Π(1 − w), so three lyric / catalogue databases
 *     naming the right song outweigh one wrong fingerprint;
 *   - a song is Verified only when two different signal TYPES agree (e.g. a fingerprint + a lyric
 *     or catalogue match), or a fingerprint + lyrics that match what is sung; one fingerprint alone
 *     is Likely; lyrics that clearly do not match what is sung drop it to Low; never 100 %.
 */
export function voteSongEnsemble(rawVotes: ReadonlyArray<EngineVote>, opts: { pinned?: boolean } = {}): EnsembleVerdict | null {
  const votes = rawVotes.filter((v) => v && ENGINE_BY_ID.has(v.engine) && usableVote(v));
  if (votes.length === 0) return null;

  // one vote per engine (the most confident one; a lyric match breaks ties)
  const perEngine = new Map<EnsembleEngineId, EngineVote>();
  for (const v of votes) {
    const prev = perEngine.get(v.engine);
    const better = !prev || v.confidence > prev.confidence || (v.confidence === prev.confidence && (v.lyricMatch ?? -1) > (prev.lyricMatch ?? -1));
    if (better) perEngine.set(v.engine, v);
  }
  const deduped = [...perEngine.values()];

  // which provider families named more than one different song (self-contradiction)
  const familiesByKey = new Map<string, Set<EnsembleFamily>>();
  const keyOf = (v: EngineVote) => ensembleSongKey(v.title, v.artist);
  for (const v of deduped) {
    const info = ENGINE_BY_ID.get(v.engine)!;
    const k = keyOf(v);
    const set = familiesByKey.get(k) || new Set<EnsembleFamily>();
    set.add(info.family);
    familiesByKey.set(k, set);
  }
  const familyKeys = new Map<EnsembleFamily, Set<string>>();
  for (const v of deduped) {
    const f = ENGINE_BY_ID.get(v.engine)!.family;
    const set = familyKeys.get(f) || new Set<string>();
    set.add(keyOf(v));
    familyKeys.set(f, set);
  }
  const conflictFamilies = new Set<EnsembleFamily>();
  for (const [f, keys] of familyKeys) if (keys.size > 1) conflictFamilies.add(f);

  // group by song
  const groups: Group[] = [];
  for (const v of deduped) {
    const g = groups.find((x) => sameEnsembleSong(x, v));
    if (g) g.votes.push(v);
    else groups.push({ title: clean(v.title), artist: clean(v.artist), votes: [v], score: 0, families: [], familyWeights: new Map() });
  }
  for (const g of groups) {
    const s = groupScore(g.votes, conflictFamilies);
    g.score = s.score;
    g.families = s.families;
    g.familyWeights = s.familyWeights;
    // representative name: the most trusted fingerprint engine's spelling, else the highest-confidence vote
    const rep =
      g.votes.find((v) => v.engine === 'shazam') ||
      g.votes.find((v) => isFingerprintEngine(v.engine)) ||
      [...g.votes].sort((a, b) => (ENGINE_BY_ID.get(b.engine)?.weight || 0) * b.confidence - (ENGINE_BY_ID.get(a.engine)?.weight || 0) * a.confidence)[0];
    if (rep) {
      g.title = clean(rep.title);
      if (clean(rep.artist)) g.artist = clean(rep.artist);
    }
  }
  const rank = (g: Group) => g.score + g.families.length * 0.01 + (g.votes.some((v) => isFingerprintEngine(v.engine)) ? 0.005 : 0);
  groups.sort((a, b) => rank(b) - rank(a));
  const best = groups[0];
  const winningKey = keyOf(best.votes[0]);
  const agrees = (v: EngineVote) => sameEnsembleSong(v, best);

  const votesOut: EngineVoteResult[] = deduped
    .map((v) => {
      const info = ENGINE_BY_ID.get(v.engine)!;
      const isAgree = agrees(v);
      const conflict = isAgree && conflictFamilies.has(info.family);
      return {
        ...v,
        baseWeight: info.weight,
        weight: Number((info.weight * Math.max(0, Math.min(1, v.confidence)) * (conflict ? 0.5 : 1)).toFixed(4)),
        agrees: isAgree,
      };
    })
    .sort((a, b) => Number(b.agrees) - Number(a.agrees) || b.weight - a.weight);

  const agreeing = votesOut.filter((v) => v.agrees);
  const engines = [...new Set(agreeing.map((v) => v.engine))];
  const families = best.families;
  const hasFingerprint = agreeing.some((v) => isFingerprintEngine(v.engine));
  const lyricMatch = agreeing.map((v) => v.lyricMatch).filter((m): m is number => typeof m === 'number');
  const bestLyric = lyricMatch.length ? Math.max(...lyricMatch) : null;

  let confidence: EnsembleConfidence;
  let score = best.score;
  const lyricsMismatch = bestLyric != null && bestLyric < 0.3;
  if (opts.pinned) {
    confidence = 'verified';
    score = 1;
  } else if (lyricsMismatch) {
    // the engines may agree on a name, but the words actually sung are not in that song's lyrics
    confidence = 'low';
    score = Math.min(0.4, score);
  } else if (families.length >= 2 || (hasFingerprint && bestLyric != null && bestLyric >= 0.5)) {
    confidence = 'verified';
    score = Math.max(0.85, Math.min(0.99, score));
  } else if (families.length === 1 && (hasFingerprint || best.score >= 0.55 || (bestLyric != null && bestLyric >= 0.6))) {
    confidence = 'likely';
    score = Math.max(0.45, Math.min(0.84, score));
  } else {
    confidence = 'low';
    score = Math.min(0.4, score);
  }

  const labels = engines.map((id) => engineLabel(id));
  let note: string;
  if (opts.pinned) note = 'Pinned by you.';
  else if (confidence === 'verified') {
    if (families.length >= 2) note = `Verified: ${labels.slice(0, 3).join(' + ')}${labels.length > 3 ? ` + ${labels.length - 3} more` : ''} agree on this song.`;
    else note = `Verified: ${labels[0]} matched the audio and the lyrics match what is sung.`;
  } else if (lyricsMismatch && confidence === 'low') {
    note = `Low confidence: the lyrics of ${labels[0] || 'the suggested song'} do not match what is sung.`;
  } else if (confidence === 'likely') {
    note = `Likely: ${labels[0] || 'one engine'} named this song; no second independent engine confirmed it yet.`;
  } else {
    note = `Low confidence: only ${labels.slice(0, 2).join(' + ') || 'one source'} suggested it.`;
  }

  const winner = agreeing.find((v) => v.coverArt) || agreeing[0];
  const shazamVote = agreeing.find((v) => v.engine === 'shazam' || v.engine === 'shazam-speed' || v.engine === 'shazam-alt');
  return {
    title: best.title,
    artist: best.artist,
    confidence,
    score: Number(score.toFixed(3)),
    families,
    engines,
    votes: votesOut,
    ...(winner?.coverArt ? { coverArt: winner.coverArt } : {}),
    ...(winner?.lrclibId ? { lrclibId: winner.lrclibId } : {}),
    ...(shazamVote?.songSecAtWindow != null ? { songSecAtWindow: shazamVote.songSecAtWindow } : {}),
    ...(shazamVote?.speed != null ? { speed: shazamVote.speed } : {}),
    note,
    alternatives: groups.slice(1, 4).map((g) => ({
      title: g.title,
      artist: g.artist,
      score: Number(g.score.toFixed(3)),
      engines: [...new Set(g.votes.map((v) => v.engine))],
    })),
  };
}

/** Engines that did not produce a vote, with the reason, for the "engines tried" list. */
export interface EngineRunStatus {
  engine: EnsembleEngineId;
  ok: boolean;
  detail?: string;
}

/** One line for the UI: "Verified: Los del Río – Macarena (Shazam + LRCLIB + iTunes)". */
export function describeEnsemble(v: Pick<EnsembleVerdict, 'title' | 'artist' | 'confidence' | 'engines'> | null | undefined): string {
  if (!v || !v.title) return 'Song not identified';
  const name = `${v.artist ? `${v.artist} – ` : ''}${v.title}`;
  const tier = v.confidence === 'verified' ? 'Verified' : v.confidence === 'likely' ? 'Likely' : 'Best guess (low confidence)';
  return `${tier}: ${name}${v.engines.length ? ` (${v.engines.map((e) => engineLabel(e)).join(', ')})` : ''}`;
}
