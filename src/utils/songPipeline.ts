/**
 * Stage 1 of "find song" with every provider: identify the song AND get its actual lyrics, before
 * any other processing; word timing / sync runs last (Stage 3, in the transcribe + sync step).
 *
 *   1a  Shazam audio fingerprint (when enabled)            — fast, before Gemini listens
 *   1b  Gemini listens + LRCLIB / Google Search verify      — the existing agent (songIdentify.ts)
 *   1c  Genius search on the heard lines and the found name
 *   1d  cross-verify: two providers agreeing = verified
 *   1e  lyrics in the chosen order (Auto: LRCLIB synced → Genius → Shazam → Gemini web), each
 *       accepted only when its words match what is sung (when enough was heard to compare)
 *
 * Pure orchestration: every network call is injected (server.ts wires the real ones; tests mock).
 */
import { inOrderOverlap, buildVerificationSnippet, lyricWords } from './songVerify.ts';
import type { IdentifyOutcome, SongIdentity } from './songIdentify.ts';
import {
  crossVerify,
  identifyOrder,
  lyricsOrder,
  sameSong,
  type CrossVerdict,
  type LyricsVersion,
  type ProviderCandidate,
  type ProviderId,
  type SongProviderPrefs,
} from './songProviders.ts';

export interface StageOneDeps {
  /** 1a — Shazam (null: no match / not available). */
  shazam?: () => Promise<{ match: ProviderCandidate | null; lyrics: string | null; tried: number; error?: string; offsetSec?: number; sample?: { atSec: number; speed: number } } | null>;
  /** 1b — the existing Gemini/LRCLIB/web agent; receives the Shazam candidate as a hint. */
  agent: (hint: ProviderCandidate | null) => Promise<IdentifyOutcome>;
  /** 1c — Genius candidates for heard lines / a name. */
  genius?: (lines: string[], name: { title: string; artist: string } | null) => Promise<ProviderCandidate[]>;
  /** 1e — lyrics versions of a named song from one provider. */
  lyrics: (provider: ProviderId, song: { title: string; artist: string; candidates: ProviderCandidate[]; shazamLyrics: string | null; agent: IdentifyOutcome }) => Promise<LyricsVersion[]>;
  onStage?: (stage: string, label: string) => void;
  /** Stop starting new provider calls after this time (ms since epoch). */
  deadline?: number;
}

export interface StageOneResult {
  identity: SongIdentity;
  agent: IdentifyOutcome;
  verdict: CrossVerdict | null;
  candidates: ProviderCandidate[];
  lyrics: LyricsVersion | null;
  lyricsTried: ProviderId[];
  foundBy: ProviderId | null;
  /** songSecAtClipStart: where the clip starts in the song (Shazam's match offset), when it matched. */
  shazam: { tried: number; matched: boolean; speed?: number; error?: string; songSecAtClipStart?: number } | null;
  /** Order the steps actually ran in (for the UI log and tests). */
  trace: string[];
}

/** Share of heard words found in order in a lyrics text (null when too little was heard). */
export function lyricsMatchScore(heard: string, lyrics: string): number | null {
  const snippet = buildVerificationSnippet(heard);
  if (lyricWords(snippet).length < 6) return null;
  return Number(inOrderOverlap(snippet, lyrics).toFixed(3));
}

function identityFromVerdict(base: SongIdentity, v: CrossVerdict, providers: ProviderId[]): SongIdentity {
  return {
    ...base,
    title: v.title,
    artist: v.artist,
    confidence: v.confidence,
    score: v.confidence === 'verified' ? Math.max(base.score, 0.9) : v.confidence === 'likely' ? Math.max(0.6, Math.min(base.score, 0.8)) : base.score,
    method: providers.length >= 2 ? 'providers' : providers[0] === 'shazam' ? 'shazam' : providers[0] === 'genius' ? 'genius' : base.method,
    note: v.note,
  };
}

/** Rank: verified > likely > low. */
const CONF_RANK = { verified: 2, likely: 1, low: 0 } as const;

export async function runStageOne(prefs: SongProviderPrefs, deps: StageOneDeps): Promise<StageOneResult> {
  const idOrder = identifyOrder(prefs);
  const lyOrder = lyricsOrder(prefs);
  const trace: string[] = [];
  const stage = (s: string, label: string) => deps.onStage?.(s, label);
  const timeLeft = () => (deps.deadline ? deps.deadline - Date.now() : Infinity);

  // 1a — Shazam first (also when only its lyrics were chosen)
  let shazamOut: Awaited<ReturnType<NonNullable<StageOneDeps['shazam']>>> = null;
  const shazamIdentifies = idOrder.includes('shazam');
  if ((shazamIdentifies || lyOrder.includes('shazam')) && deps.shazam) {
    stage('recognizing', 'Shazam is listening to the audio…');
    trace.push('shazam');
    shazamOut = await deps.shazam().catch(() => null);
    if (shazamOut?.match) stage('recognizing', `Shazam: ${shazamOut.match.artist ? `${shazamOut.match.artist} – ` : ''}${shazamOut.match.title}`);
  }
  const shazamFound = shazamOut?.match || null;
  const shazamCand = shazamIdentifies ? shazamFound : null;

  // 1b — the existing agent (listens, writes down the sung lines, verifies on LRCLIB / the web)
  trace.push('agent');
  const agent = await deps.agent(shazamCand);
  const heardText = agent.transcript || '';

  // 1c — Genius
  const candidates: ProviderCandidate[] = [];
  if (shazamCand) candidates.push(shazamCand);
  if (agent.lrclibVerified) {
    candidates.push({
      provider: 'lrclib',
      title: agent.lrclibVerified.title,
      artist: agent.lrclibVerified.artist,
      album: agent.lrclibVerified.album,
      lrclibId: agent.lrclibVerified.lrclib?.id,
      durationSec: agent.lrclibVerified.lrclib?.duration,
      hasSyncedLyrics: Boolean(agent.lrclibVerified.syncedLyrics),
      confidence: 0.8,
      via: 'lyrics-match',
    });
  }
  const agentId = agent.identity;
  if (idOrder.includes('gemini') && agentId.title && ['web-lyrics', 'audio-guess'].includes(agentId.method) && agentId.confidence !== 'low') {
    candidates.push({ provider: 'gemini', title: agentId.title, artist: agentId.artist, confidence: agentId.confidence === 'verified' ? 0.8 : 0.5, via: 'web' });
  }
  if (idOrder.includes('genius') && deps.genius && timeLeft() > 15_000) {
    stage('searching', 'Searching Genius for the sung lines…');
    trace.push('genius');
    const lines = heardText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.split(/\s+/).length >= 4);
    const name = shazamCand || (agentId.confidence !== 'low' ? { title: agentId.title, artist: agentId.artist } : null);
    const g = await deps.genius(lines.slice(0, 3), name ? { title: name.title, artist: name.artist } : null).catch(() => []);
    candidates.push(...g);
  }

  // 1d — cross-verify (a specific identify choice uses that provider's answer when it has one)
  const pool = prefs.identify === 'auto' ? candidates : candidates.filter((c) => c.provider === prefs.identify);
  let verdict = crossVerify(pool.length ? pool : candidates);
  let identity = agentId;
  if (verdict) {
    // keep the agent's answer when it is at least as sure and names the same song
    const agentSame = sameSong(verdict, agentId);
    if (!agentSame || CONF_RANK[verdict.confidence] > CONF_RANK[agentId.confidence] || prefs.identify !== 'auto') {
      if (prefs.identify !== 'auto' || CONF_RANK[verdict.confidence] >= CONF_RANK[agentId.confidence]) identity = identityFromVerdict(agentId, verdict, verdict.providers);
    }
  }

  // 1e — the actual lyrics, in the chosen order
  const song = { title: identity.title, artist: identity.artist };
  const shazamLyrics = shazamFound && sameSong(shazamFound, song) ? shazamOut?.lyrics || null : null;
  let chosen: LyricsVersion | null = null;
  const tried: ProviderId[] = [];
  // a low-confidence guess gets lyrics only when a provider named it (they must still match what is sung)
  if (identity.title && (identity.confidence !== 'low' || verdict)) {
    for (const p of lyOrder) {
      if (timeLeft() < 5_000) break;
      tried.push(p);
      trace.push(`lyrics:${p}`);
      stage('official-lyrics', `Getting the lyrics from ${p === 'lrclib' ? 'LRCLIB' : p === 'genius' ? 'Genius' : p === 'shazam' ? 'Shazam' : 'the web'}…`);
      const versions = await deps.lyrics(p, { ...song, candidates, shazamLyrics, agent }).catch(() => [] as LyricsVersion[]);
      const scored = versions.map((v) => ({ ...v, match: v.match ?? lyricsMatchScore(heardText, v.text) }));
      const ok = scored.filter((v) => v.text.trim() && (v.match === null || v.match >= 0.5)).sort((a, b) => Number(b.synced) - Number(a.synced) || (b.match ?? 0) - (a.match ?? 0));
      if (ok[0]) {
        chosen = ok[0];
        break;
      }
    }
  }
  // the lyrics matching what is sung also confirms the song
  if (chosen && chosen.match !== null && chosen.match >= 0.5 && identity.confidence !== 'verified') {
    verdict = crossVerify(candidates.length ? candidates : [{ provider: chosen.provider, title: identity.title, artist: identity.artist, confidence: 0.6 }], true) || verdict;
    if (verdict && sameSong(verdict, identity)) identity = identityFromVerdict(identity, verdict, verdict.providers);
  }

  const foundBy = verdict?.foundBy ?? (shazamCand ? 'shazam' : candidates[0]?.provider ?? null);
  stage('done', `${identity.confidence === 'verified' ? 'Verified' : identity.confidence === 'likely' ? 'Likely' : 'Best guess'}: ${identity.artist ? `${identity.artist} – ` : ''}${identity.title}${chosen ? ` · lyrics from ${chosen.provider}` : ''}`);
  return {
    identity,
    agent,
    verdict,
    candidates,
    lyrics: chosen,
    lyricsTried: tried,
    foundBy,
    shazam: shazamOut
      ? {
          tried: shazamOut.tried,
          matched: Boolean(shazamOut.match),
          speed: shazamOut.match?.speed,
          error: shazamOut.error,
          // the song position of the clip's first second: places the synced lyrics on a clip when the AI cannot listen
          ...(shazamOut.match && Number.isFinite(shazamOut.offsetSec) && shazamOut.sample
            ? { songSecAtClipStart: Number(((shazamOut.offsetSec as number) - shazamOut.sample.atSec * (shazamOut.match.speed || 1)).toFixed(3)) }
            : {}),
        }
      : null,
    trace,
  };
}
