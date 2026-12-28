/**
 * Song finder that tries hard, on free sources only (2026-12-27).
 *
 * The user: "make it actually look up the songs and pin the exact lyrics ... the ai agent finds the
 * actual song and puts in full effort". Live test that day (no Gemini key on the server): the Gemini
 * song agent failed, and with it the Shazam fingerprint result was thrown away, so 2 of 5 real clips
 * (Nicki Minaj "Beez In the Trap", Jessie J "Flashlight") came out "Unknown Artist" with misheard
 * words even though Shazam recognised both.
 *
 * This finder runs every free signal side by side and votes:
 *   - the name the user typed (or corrected on the card): pinned, always wins;
 *   - the pipeline's own answer (Gemini agent / stream), with its confidence;
 *   - Shazam (fingerprints made in the browser, matched by the server), which also gives WHERE the
 *     clip sits in the song and its speed;
 *   - the heard words searched as lyrics (NetEase lyric search + LRCLIB full-text search);
 *   - the file name / TikTok caption in the file name.
 * The leading candidate is then checked against the heard words (how many of them its lyrics
 * contain); lyrics that do not contain what is sung lower the confidence.
 *
 * Network goes through an injected fetch (the app passes the rate-guarded one); everything else is
 * pure so it can be tested with recorded answers.
 */
import { languageFromHint, lyricsMatchSong, songLanguage, stripAlternatingTranslation, stripTranslationRows } from './lyricLanguage';
import { heardCoverage } from './lyricsSources';
import { parseSyncedLrc, type LrcEntry } from './syncCore';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type SongSignal = 'user' | 'pipeline' | 'shazam' | 'lyrics-search' | 'lrclib-search' | 'file-name';

export interface SongVote {
  signal: SongSignal;
  title: string;
  artist: string;
  /** How much this signal is trusted on its own (0..1). */
  weight: number;
  /** Shazam: song time at the clip's first sample, and the clip's speed vs the release. */
  songSecAtClipStart?: number;
  speed?: number;
  durationSec?: number;
}

export interface ReferenceLyrics {
  source: string;
  title: string;
  artist: string;
  /** Synced entries (song time), when the source had timestamps. */
  entries: LrcEntry[] | null;
  /** Plain text lines (always set when lyrics were found). */
  plain: string[];
  /** Share of the heard words these lyrics contain, in order (0..1); null when nothing was heard. */
  coverage: number | null;
  /** The source timed every word (its LRC keeps the line starts). */
  wordLevel?: boolean;
}

export interface FoundSong {
  title: string;
  artist: string;
  /** 0..1 */
  confidence: number;
  /** The signals that agreed on this song. */
  signals: SongSignal[];
  songSecAtClipStart?: number;
  speed?: number;
  /** Other songs that got votes (for the "wrong song?" picker). */
  alternatives: Array<{ title: string; artist: string; confidence: number }>;
}

/* ------------------------------------------------------------------------------------------ */
/* Pure helpers                                                                                 */
/* ------------------------------------------------------------------------------------------ */

const EDIT_TAG_RE = /\s*[([][^)\]]*(feat\.?|ft\.?|with|remix|sped up|slowed|from|version|remaster|edit|live)[^)\]]*[)\]]/gi;

/** Comparable song key: base title (no "(feat. …)", "[Remix …]", "- From …") + first artist word. */
export function songKey(title: string, artist: string): string {
  const t = String(title || '')
    .replace(EDIT_TAG_RE, ' ')
    .replace(/\s+-\s+.*$/, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\u00c0-\uffff]+/g, '');
  const a = String(artist || '')
    .toLowerCase()
    .split(/,|&| and | x | feat\.?| ft\.?/)[0]
    .replace(/[^a-z0-9\u00c0-\uffff]+/g, '');
  return `${t}|${a}`;
}

/** A title made of digits / hex ids ("1000032475 04c54b123d8f") is a file id, not a song name. */
export function looksLikeFileId(s: string): boolean {
  const t = String(s || '').trim();
  if (!t) return true;
  // downloader names and hex / number ids carry no song name
  const rest = t
    .replace(/\b(snaptik|ssstik|snaptick|tiktok|musicaldown|savetik|dot|tech|com|net|video|audio|recording|vid|img|download|mp3|mp4|720p|1080p|60fps|16x9|9x16)\b/gi, ' ')
    .replace(/\b[0-9a-f]{6,}\b/gi, ' ')
    .replace(/\b\d+\b/g, ' ')
    .replace(/[^a-z\u00c0-\uffff]+/gi, '');
  return rest.length < 2;
}

/** Combine votes: independent signals add up (1 - Π(1 - w)); the user's own name always wins. */
export function voteSongs(votes: ReadonlyArray<SongVote>): FoundSong | null {
  const groups = new Map<string, SongVote[]>();
  for (const v of votes) {
    if (!v.title || looksLikeFileId(v.title)) continue;
    const k = songKey(v.title, v.artist);
    groups.set(k, [...(groups.get(k) || []), v]);
  }
  if (!groups.size) return null;
  const scored = [...groups.values()].map((vs) => {
    const bySignal = new Map<SongSignal, number>();
    for (const v of vs) bySignal.set(v.signal, Math.max(bySignal.get(v.signal) || 0, Math.max(0, Math.min(1, v.weight))));
    let miss = 1;
    for (const w of bySignal.values()) miss *= 1 - w;
    const user = vs.find((v) => v.signal === 'user');
    const conf = user ? 1 : 1 - miss;
    // the display name: the user's, else Shazam's (official spelling), else the most trusted vote
    const named = user || vs.find((v) => v.signal === 'shazam') || vs.slice().sort((a, b) => b.weight - a.weight)[0];
    const sz = vs.find((v) => v.signal === 'shazam' && Number.isFinite(v.songSecAtClipStart));
    return {
      title: named.title,
      artist: named.artist || vs.find((v) => v.artist)?.artist || '',
      confidence: Math.round(conf * 1000) / 1000,
      signals: [...bySignal.keys()],
      ...(sz ? { songSecAtClipStart: sz.songSecAtClipStart, speed: sz.speed } : {}),
      user: Boolean(user),
    };
  });
  // a sure Shazam fingerprint match beats name / lyric-search votes (they can't tell a cover with the same
  // lyrics from the original: e2e run 2026-12-27, Rihanna's "Diamonds" lost to a "Diamond" cover at 0.96)
  // Only for a same-named song (a cover / version): a Shazam match with another title is often a
  // remix or sample of the clip's song (e2e: Beauty And A Beat clip -> Shazam "Fallin In Love" remix).
  scored.sort((a, b) => Number(b.user) - Number(a.user) || b.confidence - a.confidence);
  const sz = scored.find((r) => r.signals.includes('shazam') && r.confidence >= 0.8);
  if (sz && !scored[0].user && scored[0] !== sz && !scored[0].signals.includes('shazam')) {
    const stems = (t: string) => new Set(String(t).toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2).map((w) => w.replace(/s$/, '')));
    const a = stems(sz.title);
    const b = stems(scored[0].title);
    if ([...b].some((w) => a.has(w))) scored.splice(scored.indexOf(sz), 1), scored.unshift(sz);
  }
  const [best, ...rest] = scored;
  const { user: _u, ...out } = best;
  return { ...out, alternatives: rest.slice(0, 4).map((r) => ({ title: r.title, artist: r.artist, confidence: r.confidence })) };
}

/** Adjust the confidence by how much of what is sung the song's lyrics contain. */
export function confidenceWithLyrics(found: FoundSong, coverage: number | null, heardWords: number): number {
  if (coverage == null || heardWords < 6) return found.confidence;
  if (found.signals.includes('user')) return found.confidence;
  // strong lyric match confirms; a weak one (another song / version / misheard) lowers it
  if (coverage >= 0.6) return Math.min(1, found.confidence + (1 - found.confidence) * 0.6);
  if (coverage >= 0.35) return found.confidence;
  return found.confidence * (found.signals.includes('shazam') ? 0.85 : 0.5);
}

/**
 * A backing-vocal echo in brackets inside a sung line is dropped ("You look like an angel (look like
 * an angel)" -> "You look like an angel"): the transcriber rarely hears it, and pinning it made the
 * line start 3 s early and steal the next line's words (user recording, Devil In Disguise,
 * 2026-12-27). A line that is only a bracketed part keeps its words, without the brackets.
 */
export function withoutBackingVocals(line: string): string {
  // a stage note wrapped in asterisks ("*Speed up!*", NetEase's Odetari LRC, e2e 2026-12-27) is not sung
  const t = String(line || '').replace(/\*[^*\n]{1,40}\*/g, ' ').trim();
  const rest = t.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
  if (/[\p{L}\p{N}]/u.test(rest)) return rest;
  return t.replace(/[()]/g, '').replace(/\s+/g, ' ').trim();
}

/** Synced lines with real timestamps: mostly distinct times, increasing, spread over the song. */
export function lrcTimesPlausible(entries: ReadonlyArray<{ time: number; text: string }>): boolean {
  const sung = entries.filter((e) => e.text && e.text.trim());
  if (sung.length < 3) return sung.length > 0;
  const times = sung.map((e) => e.time);
  const distinct = new Set(times.map((t) => Math.round(t * 10))).size;
  let back = 0;
  for (let i = 1; i < times.length; i++) if (times[i] < times[i - 1] - 0.05) back++;
  const span = Math.max(...times) - Math.min(...times);
  return distinct >= Math.max(3, sung.length * 0.6) && back <= sung.length * 0.1 && span >= sung.length * 0.4;
}

/** Plain text lines of a lyrics body (section headers / tags / blank lines removed). */
export function plainLyricLines(text: string): string[] {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*\[[^\]]*\]\s*/g, '').trim())
    .filter((l) => l && !/^\(?(verse|chorus|hook|bridge|intro|outro|pre-chorus|refrain)[^)]*\)?:?$/i.test(l));
}

/* ------------------------------------------------------------------------------------------ */
/* Network (through the injected, rate-guarded fetch)                                          */
/* ------------------------------------------------------------------------------------------ */

async function getJson(f: FetchLike, url: string, init?: RequestInit, timeoutMs = 12_000, signal?: AbortSignal): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const r = await f(url, { ...init, signal: ctrl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

const q = encodeURIComponent;

export interface FindSongInput {
  fetchFn: FetchLike;
  /** Heard words in order (any model). */
  heardText: string;
  fileName?: string;
  titleHint?: string;
  artistHint?: string;
  durationSec: number;
  /** Shazam fingerprints made from the decoded audio (providerClient.shazamSamplesFromAudioBuffer). */
  shazamSamples?: unknown[];
  /** A Shazam answer the pipeline already has (skips asking again). */
  shazam?: { title: string; artist: string; songSecAtClipStart?: number; speed?: number } | null;
  /** The pipeline's own answer. */
  pipeline?: { title: string; artist: string; confidence: number } | null;
  /** File-name parser (songSearch.parseSongHintFromFileName); injected to keep this module light. */
  parseFileName?: (name: string) => { title: string; artist: string };
  signal?: AbortSignal;
  onStage?: (label: string) => void;
}

/** First words worth searching as lyrics (no "oh / yeah" fillers), at most `n`. */
export function lyricSnippet(heard: string, n = 9): string {
  const words = String(heard || '')
    .toLowerCase()
    .replace(/[^a-z0-9'\u00c0-\uffff\s]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^(oh|ooh|ah|yeah|uh|mm|la|na|hey|yo)$/.test(w));
  // the middle of a clip is usually sung clearest
  const from = words.length > n + 4 ? Math.floor((words.length - n) / 3) : 0;
  return words.slice(from, from + n).join(' ');
}

export async function findSong(p: FindSongInput): Promise<{ found: FoundSong | null; votes: SongVote[]; tried: string[] }> {
  const f = p.fetchFn;
  const votes: SongVote[] = [];
  const tried: string[] = [];
  if (p.titleHint?.trim() && !looksLikeFileId(p.titleHint)) votes.push({ signal: 'user', title: p.titleHint.trim(), artist: (p.artistHint || '').trim(), weight: 1 });
  if (p.pipeline?.title && !looksLikeFileId(p.pipeline.title)) votes.push({ signal: 'pipeline', title: p.pipeline.title, artist: p.pipeline.artist, weight: Math.max(0.2, Math.min(0.9, p.pipeline.confidence)) });
  const jobs: Array<Promise<void>> = [];
  // Shazam
  if (p.shazam?.title) {
    votes.push({ signal: 'shazam', title: p.shazam.title, artist: p.shazam.artist, weight: 0.85, songSecAtClipStart: p.shazam.songSecAtClipStart, speed: p.shazam.speed });
  } else if (p.shazamSamples?.length) {
    tried.push('Shazam');
    jobs.push(
      (async () => {
        const j = (await getJson(f, '/api/providers/shazam', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ samples: p.shazamSamples!.slice(0, 6) }) }, 30_000, p.signal)) as {
          match?: { title?: string; artist?: string; speed?: number } | null;
          offsetSec?: number;
          sample?: { atSec: number; speed: number };
        } | null;
        if (j?.match?.title) {
          const speed = j.match.speed || 1;
          const at = Number.isFinite(j.offsetSec) && j.sample ? Number(((j.offsetSec as number) - j.sample.atSec * speed).toFixed(3)) : undefined;
          votes.push({ signal: 'shazam', title: j.match.title, artist: j.match.artist || '', weight: 0.85, songSecAtClipStart: at, speed });
        }
      })()
    );
  }
  // heard words as lyrics: NetEase lyric search (+ name sources) through the server, and LRCLIB full text
  const snippet = lyricSnippet(p.heardText);
  if (snippet.split(' ').length >= 4) {
    tried.push('Lyric search');
    jobs.push(
      (async () => {
        const j = (await getJson(f, `/api/free-lyrics/search?heard=${q(p.heardText.slice(0, 600))}&duration=${Math.round(p.durationSec)}`, undefined, 15_000, p.signal)) as { hits?: Array<{ hit: { title: string; artist: string; durationSec?: number }; score: number; coverage?: number }> } | null;
        const top = j?.hits?.[0];
        if (top?.hit?.title) votes.push({ signal: 'lyrics-search', title: top.hit.title, artist: top.hit.artist, weight: top.coverage != null ? Math.min(0.75, top.coverage) : 0.35 });
      })()
    );
    tried.push('LRCLIB search');
    jobs.push(
      (async () => {
        const j = (await getJson(f, `/api/providers/lrclib/search?q=${q(snippet)}`, undefined, 12_000, p.signal)) as { tracks?: Array<{ trackName: string; artistName: string; plainLyrics?: string | null; duration?: number }> } | null;
        let best: { t: { trackName: string; artistName: string }; cov: number } | null = null;
        for (const t of (j?.tracks || []).slice(0, 8)) {
          const cov = t.plainLyrics ? heardCoverage(p.heardText, t.plainLyrics) : 0;
          if (!best || cov > best.cov) best = { t, cov };
        }
        if (best && best.cov >= 0.3) votes.push({ signal: 'lrclib-search', title: best.t.trackName, artist: best.t.artistName, weight: Math.min(0.7, best.cov * 0.9) });
      })()
    );
  }
  // file name / TikTok caption
  if (p.fileName && p.parseFileName) {
    const h = p.parseFileName(p.fileName);
    if (h.title && !looksLikeFileId(h.title)) votes.push({ signal: 'file-name', title: h.title, artist: h.artist, weight: h.artist ? 0.45 : 0.25 });
  }
  p.onStage?.('Looking the song up (Shazam, lyric search, LRCLIB)…');
  await Promise.all(jobs.map((j) => j.catch(() => undefined)));
  return { found: voteSongs(votes), votes, tried };
}

/**
 * How much a source is trusted beyond how well it reads like the heard words: LRCLIB +0.06 (another
 * source's lyrics with its ad-libs written as lines read a few % closer to what is heard but are worse:
 * NetEase's Odetari split "Rage / Love / Lust" with a "*Speed up!*" note), censored words ("a**") -0.05.
 * Also the lead LRCLIB keeps in the pin stage's heard-text tie-break (round 3: Kugou's clean "Get Low",
 * "Drop dat BODY", with its "you scared" ad-lib lines, out-read LRCLIB by 0.11 there).
 */
export function referenceTrust(r: Pick<ReferenceLyrics, 'source' | 'plain'>): number {
  const censored = r.plain.some((l) => /\p{L}\*{2,}/u.test(l));
  return (r.source === 'LRCLIB' ? 0.06 : 0) - (censored ? 0.05 : 0);
}

/**
 * The song's lyrics from every free source that answers (LRCLIB synced / plain, NetEase, Kugou, QQ,
 * lyrics.ovh, Genius when the server can reach it), the version containing the most of what is
 * sung first; synced lyrics are preferred when they match as well.
 */
export async function fetchReferenceLyrics(p: { fetchFn: FetchLike; title: string; artist: string; durationSec?: number; heardText?: string; languageHint?: string; signal?: AbortSignal }): Promise<{ best: ReferenceLyrics | null; all: ReferenceLyrics[]; tried: string[] }> {
  const f = p.fetchFn;
  const all: ReferenceLyrics[] = [];
  const tried: string[] = ['LRCLIB', 'NetEase / Kugou / QQ / lyrics.ovh', 'Genius'];
  const heard = String(p.heardText || '');
  const add = (source: string, title: string, artist: string, syncedIn: string | null | undefined, plainIn: string | null | undefined, wordLevel = false) => {
    // bilingual answers (the original row + its translation on the same timestamp, or alternating
    // lines): the original only (2026-12-28, lyricLanguage.ts)
    const synced = syncedIn ? stripTranslationRows(syncedIn, languageFromHint(p.languageHint)) : syncedIn;
    const plain = plainIn ? stripAlternatingTranslation(plainIn, languageFromHint(p.languageHint)) : plainIn;
    const parsed = synced ? parseSyncedLrc(synced).filter((e) => Number.isFinite(e.time)).map((e) => ({ ...e, text: withoutBackingVocals(e.text) })) : null;
    let entries = parsed;
    // "synced" lyrics whose lines all share a few timestamps are plain text in LRC dress (Megalobiz
    // gave Devil In Disguise every line at [00:00.00], e2e 2026-12-27): treat them as plain
    if (entries && !lrcTimesPlausible(entries)) entries = null;
    // a credit line ("Pro Sound" = the artist, "Lyrics by …") is not sung (LyricsPlus mashup LRC, 2026-12-27)
    const credit = (t: string) => {
      const k = t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
      return Boolean(k) && (k === artist.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') || /^(lyrics|written|composed|produced|music)by/.test(k));
    };
    if (parsed) for (const e of parsed) if (credit(e.text)) e.text = '';
    const lines = (plain ? plainLyricLines(plain) : parsed ? parsed.map((e) => e.text).filter(Boolean) : []).map(withoutBackingVocals).filter((l) => l && !credit(l));
    if (lines.length < 2) return;
    const text = lines.join('\n');
    const hasEntries = Boolean(entries && entries.some((e) => e.text));
    all.push({ source, title, artist, entries: hasEntries ? entries : null, plain: lines, coverage: heard.trim() ? heardCoverage(heard, text) : null, ...(hasEntries && wordLevel ? { wordLevel: true } : {}) });
  };
  const base = p.title.replace(EDIT_TAG_RE, ' ').replace(/\s+-\s+.*$/, '').replace(/\s+/g, ' ').trim();
  const artist0 = p.artist.split(/,|&| feat\.?| ft\.?| x /i)[0].trim();
  // the same song: same base title, and the same first artist when both are known
  const sameSong = (t: string, a: string) => songKey(t, a) === songKey(base, artist0) || songKey(t, '') === songKey(base, '');
  await Promise.all([
    (async () => {
      for (const t of artist0 ? [p.title, base] : []) {
        const j = (await getJson(f, `/api/providers/lrclib/get?track_name=${q(t)}&artist_name=${q(artist0)}${p.durationSec && p.durationSec > 60 ? `&duration=${Math.round(p.durationSec)}` : ''}`, undefined, 12_000, p.signal)) as { track?: { trackName: string; artistName: string; syncedLyrics?: string | null; plainLyrics?: string | null } | null } | null;
        if (j?.track) {
          add('LRCLIB', j.track.trackName, j.track.artistName, j.track.syncedLyrics, j.track.plainLyrics);
          return;
        }
        if (t === base) break;
      }
      const s = (await getJson(f, `/api/providers/lrclib/search?track_name=${q(base)}&artist_name=${q(artist0)}`, undefined, 12_000, p.signal)) as { tracks?: Array<{ trackName: string; artistName: string; syncedLyrics?: string | null; plainLyrics?: string | null }> } | null;
      // the same song only (a search for a mashup / edit title can answer with one of its parts)
      const same = (s?.tracks || []).filter((x) => sameSong(x.trackName, x.artistName));
      const t = same.find((x) => x.syncedLyrics) || same[0];
      if (t) add('LRCLIB', t.trackName, t.artistName, t.syncedLyrics, t.plainLyrics);
    })(),
    (async () => {
      // NetEase / Kugou / QQ / lyrics.ovh through the search (more=0: the extra sources are asked once, below)
      const j = (await getJson(f, `/api/free-lyrics/search?title=${q(base)}&artist=${q(artist0)}${heard ? `&heard=${q(heard.slice(0, 600))}` : ''}&more=0`, undefined, 15_000, p.signal)) as {
        hits?: Array<{ hit: { source?: string; id?: string; title: string; artist: string; durationSec?: number } }>;
        lyrics?: Array<{ source: string; title: string; artist: string; synced: string | null; plain: string | null }>;
      } | null;
      for (const l of (j?.lyrics || []).slice(0, 6)) {
        if (!sameSong(l.title, l.artist)) continue;
        add(l.source, l.title, l.artist, l.synced, l.plain);
      }
      // the extra keyless sources (#239: Megalobiz, LyricsPlus, lrcmux Deezer, music.gru0.dev, popcat, AMLL,
      // BetterLyrics), word-synced ones preferred below; AMLL needs the NetEase id the search found
      const ne = (j?.hits || []).map((h) => h.hit).find((h) => h.source === 'netease' && h.id && sameSong(h.title, h.artist));
      const artistForMore = artist0 || (j?.hits || []).map((h) => h.hit).find((h) => sameSong(h.title, h.artist))?.artist?.split(/,|&/)[0].trim() || '';
      if (!artistForMore) return;
      tried.push('Megalobiz / LyricsPlus / lrcmux / music.gru0.dev / popcat / AMLL / BetterLyrics');
      const m = (await getJson(
        f,
        `/api/free-lyrics/more?title=${q(base)}&artist=${q(artistForMore)}${p.durationSec && p.durationSec > 60 ? `&duration=${Math.round(p.durationSec)}` : ''}${ne?.id && /^\d+$/.test(ne.id) ? `&neteaseId=${ne.id}` : ''}`,
        undefined,
        18_000,
        p.signal
      )) as { found?: Array<{ source: string; title: string; artist: string; synced: string | null; plain: string | null; wordLevel?: boolean }> } | null;
      for (const l of m?.found || []) {
        if (l.title && !sameSong(l.title, l.artist || artistForMore)) continue;
        add(l.source, l.title || base, l.artist || artistForMore, l.synced, l.plain, Boolean(l.wordLevel));
      }
    })(),
    (async () => {
      const s = (await getJson(f, `/api/providers/genius/search?q=${q(`${base} ${artist0}`)}`, undefined, 10_000, p.signal)) as { hits?: Array<{ title: string; artist: string; url: string }> } | null;
      const hit = (s?.hits || []).find((h) => songKey(h.title, h.artist) === songKey(base, artist0)) || null;
      if (!hit) return;
      const l = (await getJson(f, `/api/providers/genius/lyrics?url=${q(hit.url)}`, undefined, 15_000, p.signal)) as { lyrics?: string; text?: string } | null;
      const text = l?.lyrics || l?.text;
      if (text) add('Genius', hit.title, hit.artist, null, text);
    })(),
  ].map((j) => j.catch(() => undefined)));
  // synced beats plain; at equal coverage LRCLIB first, then word-synced (Apple / Deezer / AMLL) before other line-synced sources
  // (2026-12-27) LRCLIB's lead is 0.06 (was 0.02): another source's lyrics with its ad-libs written as
  // lines read a few % closer to what is heard but are worse (NetEase's Odetari split "Rage / Love / Lust"
  // with a "*Speed up!*" note); censored words ("a**") cost 0.05
  const score = (r: ReferenceLyrics) => (r.coverage ?? 0.5) + (r.entries ? 0.08 : 0) + (r.wordLevel ? 0.015 : 0) + referenceTrust(r);
  all.sort((a, b) => score(b) - score(a));
  // only lyrics in the song's own language (2026-12-28): a translated version (Chinese lyrics for an
  // English song) never wins, however well its timing fits. The song's language: a typed one, what was
  // heard, else the candidates' clear majority.
  const lang = songLanguage({ hint: p.languageHint, heard, candidates: all.map((r) => ({ text: r.plain.join('\n'), weight: r.source === 'LRCLIB' ? 1.5 : 1 })), title: p.title, artist: p.artist });
  const fit = all.filter((r) => lyricsMatchSong(r.plain.join('\n'), lang));
  if (fit.length < all.length) tried.push(`${all.length - fit.length} version(s) in another language than the song skipped`);
  return { best: fit[0] || null, all: fit, tried };
}
