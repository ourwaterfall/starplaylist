/**
 * The AI tab (2026-12-24). The user first asked for "a powerful and completely free, no usage/quota
 * limits AI agent and chat that can do anything", then: "don't do local models; use models from the
 * web that are completely free, no setup needed, no cost". So nothing is downloaded to the device:
 *
 *   1. Gemini through the app's own server key (default; signed-in users, per-user rate limit)
 *   2. Pollinations Classic, no key, from the browser (1 reply / 45 s per network)
 *   3. AI Horde, no key, community GPUs (queues)
 *
 * "Auto" falls back down that order on a limit or an error and says so in one short line. The agent
 * changes style settings, switches styles, imports audio, listens to the song (the app's Gemini
 * transcription), fixes lyric words / missing words / timing, exports captions, makes thumbnails,
 * guesses the song and looks things up on free public sources. Every project change is a proposal
 * with an Apply button (and Undo).
 *
 * Lazy-loaded (React.lazy in App.tsx): none of this is in the main bundle.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Bot, Check, Cloud, Download, FileText, Image as ImageIcon, Info, Loader2, Music, RefreshCw, Search, Send, Settings2, Sparkles, Square, Undo2, Upload, Wand2 } from 'lucide-react';
import type { LyricAnimationStyle, LyricLine, LyricProject, LyricStyleConfig } from '../../types/studio';
import { ANIMATION_STYLES } from '../../data/presets';
import { presetDefaults } from '../../utils/styleSettings';
import { createSafeId, shiftAllLines, stretchAllLines } from '../../utils/lyrics';
import { saveOrShareFile } from '../../utils/saveFile';
import { linesFromTranscript } from '../../utils/lyricAlign';
import { providerAuthHeaders } from '../../utils/providerClient';
import { buildSystemPrompt, parseAgentReply, retryHint, TOOL_SPECS, type ToolName } from '../../utils/agent/toolProtocol';
import {
  DEFAULT_ORDER,
  PROVIDER_LABEL,
  POLLINATIONS_IMAGE_MODEL,
  POLLINATIONS_TEXT_MODEL,
  pickHordeImageModels,
  pickHordeTextModel,
  type CloudModel,
  type ModelKind,
  type ProviderId,
} from '../../utils/agent/cloudCatalog';
import { formatWait, type ChatMessage } from '../../utils/agent/cloudFallback';
import { geminiModels, hordeModels, type NetDeps } from '../../utils/agent/cloudProviders';
import { createCloudAgent, DEFAULT_CLOUD_PREFS, normalizeOrder, providersFor, type CloudPrefs } from '../../utils/agent/cloudAgent';
import { applyLyricsChanges, diffLyrics, diffSummary, type LineChange } from '../../utils/agent/lyricsDiff';
import { alignLinesToHeard, buildImprovePrompt, chunk, closestOfficialLine, heardForLine, missingLineCandidates, parseImproveReply, proposedTexts, type HeardWord, type ImproveItem } from '../../utils/agent/lyricsAgent';
import { buildCaptionFile, normalizeCaptionFormat } from '../../utils/agent/captions';
import { inverseStylePatch, matchStyle, settingHints, summarizeStyle, validateStylePatch, type StyleChange } from '../../utils/agent/styleTools';
import { guessSongFromLyrics, lrclibSearch, webLookup, type LookupResult, type SongGuess } from '../../utils/agent/webLookup';
import { canvasToBlob, capturePreviewFrame, renderThumbnail, thumbnailSize } from '../../utils/agent/thumbnail';

export interface AiAgentPanelProps {
  project: LyricProject;
  hasLocalMedia: boolean;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  onSwitchStyle: (id: LyricAnimationStyle) => void;
  onUpdateMeta: (patch: Partial<LyricProject>) => void;
  onOpenImport: () => void;
  /** Replaces the lyrics as ONE undo step (App pushes the history first). */
  onReplaceLyrics: (lines: LyricLine[]) => void;
  /** The app's lyric Undo. */
  onUndoLyrics: () => void;
  /** Listens to the project's song with the app's Gemini transcription (/api/transcribe); timed words. */
  transcribe: (onStage?: (label: string) => void) => Promise<HeardWord[]>;
  /** The app's full "AI: find song + sync" (Shazam / LRCLIB / server models). */
  onRunFindSong?: () => void;
  onToast?: (text: string, tone?: 'info' | 'error') => void;
}

/* ------------------------------------------------------------------------------------------ */
/* Saved settings                                                                              */
/* ------------------------------------------------------------------------------------------ */

const PREFS_KEY = 'starplaylist.aiAgent.v2';
function loadPrefs(): CloudPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') as Partial<CloudPrefs>;
    const mode = raw.mode === 'auto' || (DEFAULT_ORDER as string[]).includes(String(raw.mode)) ? (raw.mode as CloudPrefs['mode']) : 'auto';
    return {
      ...DEFAULT_CLOUD_PREFS,
      ...raw,
      mode,
      order: normalizeOrder(raw.order),
      hordeImageModels: Array.isArray(raw.hordeImageModels) ? raw.hordeImageModels.map(String).slice(0, 3) : [],
      temperature: Number.isFinite(raw.temperature) ? Math.min(1.2, Math.max(0, Number(raw.temperature))) : DEFAULT_CLOUD_PREFS.temperature,
      maxTokens: [256, 512, 1024, 2048].includes(Number(raw.maxTokens)) ? Number(raw.maxTokens) : DEFAULT_CLOUD_PREFS.maxTokens,
    };
  } catch {
    return { ...DEFAULT_CLOUD_PREFS };
  }
}

/* ------------------------------------------------------------------------------------------ */
/* Chat items                                                                                  */
/* ------------------------------------------------------------------------------------------ */

type Card =
  | { type: 'style'; changes: StyleChange[]; rejected: Array<{ key: string; reason: string }>; patch: Partial<LyricStyleConfig>; inverse?: Partial<LyricStyleConfig>; state: 'pending' | 'applied' | 'undone' }
  | { type: 'switch'; styleId: LyricAnimationStyle; label: string; from: LyricAnimationStyle; state: 'pending' | 'applied' | 'undone' }
  | { type: 'upload' }
  | { type: 'lyrics'; title: string; changes: LineChange[]; build: () => LyricLine[]; state: 'pending' | 'applied' | 'undone'; baseKey?: string }
  | { type: 'meta'; guesses: SongGuess[]; note: string; prev: { title: string; artist: string }; applied?: number }
  | { type: 'captions'; name: string; mime: string; text: string }
  | { type: 'thumbnail'; url: string; blob: Blob; aiPrompt?: string; title: string; subtitle: string; lyric: string }
  | { type: 'lookup'; result: LookupResult }
  | { type: 'transcript'; text: string; words: number }
  | { type: 'models'; models: CloudModel[] };

interface ChatItem {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  text: string;
  card?: Card;
  pending?: boolean;
  error?: boolean;
  /** A short provider note ("Gemini is at its free limit, using Pollinations."). */
  notice?: boolean;
}

const uid = () => Math.random().toString(36).slice(2, 10);

/**
 * Scrolls the nearest ancestor that really scrolls (the phone page, the desktop inspector) so the
 * end of the panel (newest message + the message box) is on screen. Vertical only: scrollIntoView
 * also nudged the phone layout sideways.
 */
function revealPanelBottom(from: HTMLElement | null) {
  const panel = from?.closest('[data-testid="ai-agent-panel"]') as HTMLElement | null;
  if (!panel) return;
  let sc: HTMLElement | null = panel.parentElement;
  while (sc && !(sc.scrollHeight > sc.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
  if (!sc) return;
  const delta = panel.getBoundingClientRect().bottom - sc.getBoundingClientRect().bottom;
  if (delta > 0) sc.scrollTo({ top: sc.scrollTop + delta + 8, behavior: 'smooth' });
}
/** Which lyrics a suggestion was made for (ids + texts), so a stale one is never applied. */
const lyricsKey = (lines: readonly LyricLine[]) => lines.map((l) => `${l.id}:${l.text}`).join('\n');

type Tab = 'chat' | 'models' | 'settings';

/* ------------------------------------------------------------------------------------------ */
/* Small UI bits                                                                               */
/* ------------------------------------------------------------------------------------------ */

function Badge({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <span className={`inline-flex items-center h-5 px-1.5 rounded-full border text-[10px] leading-none whitespace-nowrap ${className || 'border-[var(--border-subtle)] text-[var(--text-muted)]'}`}>{children}</span>;
}

const btn = 'ui-btn ui-btn-pill !min-h-8 !h-8 !px-3 !text-xs';

interface Catalog {
  geminiText: CloudModel[];
  geminiImage: CloudModel[];
  geminiDefault: string;
  geminiError: string;
  hordeText: CloudModel[];
  hordeImage: CloudModel[];
  hordeError: string;
  loading: boolean;
  loadedAt: number;
}
const EMPTY_CATALOG: Catalog = { geminiText: [], geminiImage: [], geminiDefault: '', geminiError: '', hordeText: [], hordeImage: [], hordeError: '', loading: false, loadedAt: 0 };

/* ------------------------------------------------------------------------------------------ */
/* Panel                                                                                       */
/* ------------------------------------------------------------------------------------------ */

export default function AiAgentPanel(props: AiAgentPanelProps) {
  const { project } = props;
  const [tab, setTab] = useState<Tab>('chat');
  const [prefs, setPrefsState] = useState<CloudPrefs>(() => loadPrefs());
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const setPrefs = useCallback((patch: Partial<CloudPrefs>) => {
    setPrefsState((p) => {
      const next = { ...p, ...patch };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(next));
      } catch {
        /* storage blocked */
      }
      return next;
    });
  }, []);

  const [catalog, setCatalog] = useState<Catalog>(EMPTY_CATALOG);
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const [items, setItems] = useState<ChatItem[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [wait, setWait] = useState<{ provider: ProviderId; s: number } | null>(null);
  const [lastUsed, setLastUsed] = useState<{ provider: ProviderId; model: string } | null>(null);
  const [, setTick] = useState(0);
  const stopRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const transcriptRef = useRef<{ projectId: string; mediaKey: string; words: HeardWord[]; text: string } | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const listRef = useRef<HTMLDivElement | null>(null);

  // one agent per panel: it keeps each provider's cooldown for the session
  const agent = useMemo(() => {
    const net: NetDeps = {
      fetch: (url, init) => fetch(url, { ...init, signal: init?.signal ?? abortRef.current?.signal }),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    };
    return createCloudAgent({
      net,
      authHeaders: providerAuthHeaders,
      hordeDefaultTextModel: () => pickHordeTextModel(catalogRef.current.hordeText)?.id,
      hordeDefaultImageModels: () => pickHordeImageModels(catalogRef.current.hordeImage),
    });
  }, []);

  const refreshCatalog = useCallback(async () => {
    setCatalog((c) => ({ ...c, loading: true }));
    const net: NetDeps = { fetch: (u, i) => fetch(u, i), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) };
    const [g, ht, hi] = await Promise.allSettled([geminiModels(net, providerAuthHeaders), hordeModels('text', net), hordeModels('image', net)]);
    const msg = (r: PromiseSettledResult<unknown>) => (r.status === 'rejected' ? (r.reason instanceof Error ? r.reason.message : String(r.reason)) : '');
    setCatalog({
      geminiText: g.status === 'fulfilled' ? g.value.text : [],
      geminiImage: g.status === 'fulfilled' ? g.value.image : [],
      geminiDefault: g.status === 'fulfilled' ? g.value.defaultText : '',
      geminiError: msg(g),
      hordeText: ht.status === 'fulfilled' ? ht.value : [],
      hordeImage: hi.status === 'fulfilled' ? hi.value : [],
      hordeError: msg(ht) || msg(hi),
      loading: false,
      loadedAt: Date.now(),
    });
  }, []);

  // the live lists load when the tab opens (small JSON: the key's Gemini models, Horde's status)
  useEffect(() => {
    void refreshCatalog();
  }, [refreshCatalog]);

  // a saved Gemini model the key no longer offers falls back to the server's pick
  useEffect(() => {
    if (prefs.geminiModel && catalog.geminiText.length && !catalog.geminiText.some((m) => m.id === prefs.geminiModel)) setPrefs({ geminiModel: '' });
  }, [catalog.geminiText, prefs.geminiModel, setPrefs]);

  // the Models tab shows live cooldowns
  useEffect(() => {
    if (tab !== 'models') return;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [tab]);

  // keep the newest message in sight (the page scrolls; the list has no scroller of its own)
  const lastCount = useRef(0);
  useEffect(() => {
    if (items.length === lastCount.current) return;
    lastCount.current = items.length;
    revealPanelBottom(listRef.current);
  }, [items]);

  const push = useCallback((it: Omit<ChatItem, 'id'>) => {
    const id = uid();
    setItems((xs) => [...xs, { ...it, id }]);
    return id;
  }, []);
  const patchItem = useCallback((id: string, patch: Partial<ChatItem>) => setItems((xs) => xs.map((x) => (x.id === id ? { ...x, ...patch } : x))), []);
  const patchCard = useCallback(<T extends Card>(id: string, patch: Partial<T>) => setItems((xs) => xs.map((x) => (x.id === id && x.card ? { ...x, card: { ...x.card, ...patch } as Card } : x))), []);

  /* ---------------------------------------------------------------- model calls ----------- */

  const callbacks = useMemo(
    () => ({
      onNotice: (text: string) => push({ role: 'tool', text, notice: true }),
      onWait: (provider: ProviderId, s: number) => setWait(s > 0 ? { provider, s } : null),
      onProgress: (text: string) => setStatus(text),
      isStopped: () => stopRef.current,
    }),
    [push]
  );

  const callModel = useCallback(
    async (messages: ChatMessage[], temperature?: number): Promise<string> => {
      const p = prefsRef.current;
      const r = await agent.chat(messages, p, callbacks, temperature ?? p.temperature);
      const c = catalogRef.current;
      setLastUsed({ provider: r.provider, model: r.provider === 'gemini' ? p.geminiModel || c.geminiDefault || 'Gemini' : r.provider === 'pollinations' ? 'openai-fast' : p.hordeTextModel || pickHordeTextModel(c.hordeText)?.label || 'community model' });
      setWait(null);
      return r.text;
    },
    [agent, callbacks]
  );

  /**
   * After a tool made a card: is another model call worth it? Only when Gemini answers next. On
   * Pollinations (one reply / 45 s) or AI Horde (queue) the card speaks for itself, so the turn ends
   * with a short line instead of a wait for a summary.
   */
  const summaryIsCheap = useCallback(() => agent.nextProvider(prefsRef.current) === 'gemini', [agent]);

  /* ---------------------------------------------------------------- listening (Gemini) ---- */

  const ensureTranscript = useCallback(async (): Promise<{ words: HeardWord[]; text: string }> => {
    const p = projectRef.current;
    const key = `${p.mediaId || ''}|${p.durationSec}`;
    if (transcriptRef.current && transcriptRef.current.projectId === p.id && transcriptRef.current.mediaKey === key) return transcriptRef.current;
    if (!props.hasLocalMedia && !p.mediaId) throw new Error('This project has no audio yet. Import the song first.');
    setStatus('Listening to the song with Gemini…');
    const words = (await props.transcribe((label) => setStatus(label))).slice().sort((a, b) => a.start - b.start);
    const t = { projectId: p.id, mediaKey: key, words, text: words.map((w) => w.text).join(' ') };
    transcriptRef.current = t;
    setStatus('');
    return t;
  }, [props]);

  /* ---------------------------------------------------------------- tools ----------------- */

  const styleOptions = useMemo(() => ANIMATION_STYLES.map((s) => ({ id: s.id, label: s.label })), []);

  const allModels = useMemo<CloudModel[]>(
    () => [...catalog.geminiText, ...catalog.geminiImage, POLLINATIONS_TEXT_MODEL, POLLINATIONS_IMAGE_MODEL, ...catalog.hordeText, ...catalog.hordeImage],
    [catalog]
  );

  const makeThumb = useCallback(
    async (o: { title: string; subtitle: string; lyric: string; aiPrompt?: string; background: CanvasImageSource | null }): Promise<Extract<Card, { type: 'thumbnail' }>> => {
      const p = projectRef.current;
      const s = p.style;
      const size = thumbnailSize(p.aspectRatio);
      const c = renderThumbnail({
        ...size,
        background: o.background,
        bgFrom: s.gradientFrom || s.solidColor || '#0A0E15',
        bgTo: s.gradientTo || s.solidColor || '#000000',
        fg: /^#|rgb/.test(s.activeColor) ? s.activeColor : '#FFFFFF',
        accent: /^#|rgb/.test(s.accentColor) ? s.accentColor : '#7CC8FF',
        title: o.title,
        subtitle: o.subtitle,
        lyric: o.lyric,
        fontFamily: s.customFontFamily || s.fontFamily,
      });
      const blob = await canvasToBlob(c, 'image/jpeg', 0.9);
      return { type: 'thumbnail', url: URL.createObjectURL(blob), blob, aiPrompt: o.aiPrompt, title: o.title, subtitle: o.subtitle, lyric: o.lyric };
    },
    []
  );

  /** A cloud picture for a thumbnail: Gemini's image model (when the key has one) → Pollinations → AI Horde. */
  const aiPicture = useCallback(
    async (prompt: string): Promise<ImageBitmap> => {
      const p = prefsRef.current;
      const hasGeminiImage = catalogRef.current.geminiImage.length > 0;
      const order = providersFor(p).filter((x) => x !== 'gemini' || hasGeminiImage);
      const imgPrefs: CloudPrefs = { ...p, mode: 'auto', order: order.length ? order : normalizeOrder(p.order).filter((x) => x !== 'gemini') };
      const size = thumbnailSize(projectRef.current.aspectRatio);
      setStatus('Drawing the picture…');
      const r = await agent.image(prompt, size, imgPrefs, callbacks);
      setWait(null);
      setLastUsed({ provider: r.provider, model: r.provider === 'gemini' ? catalogRef.current.geminiImage[0]?.id || 'Gemini image' : r.provider === 'pollinations' ? 'sana' : 'Horde image model' });
      return createImageBitmap(r.blob);
    },
    [agent, callbacks]
  );

  const runTool = useCallback(
    async (tool: ToolName, args: Record<string, unknown>): Promise<{ result: string; card?: Card; text?: string }> => {
      const p = projectRef.current;
      switch (tool) {
        case 'get_settings': {
          const keys = Array.isArray(args.keys) ? (args.keys as unknown[]).map(String) : undefined;
          const label = ANIMATION_STYLES.find((s) => s.id === p.style.animationStyle)?.label || p.style.animationStyle;
          return { result: `style "${label}": ${JSON.stringify(summarizeStyle(p.style, keys, 1200))}` };
        }
        case 'set_settings': {
          const changes = (args.changes && typeof args.changes === 'object' ? args.changes : args) as Record<string, unknown>;
          const v = validateStylePatch(p.style, presetDefaults(p.style.animationStyle), changes);
          if (!v.changes.length) return { result: `nothing to change${v.rejected.length ? `; rejected: ${v.rejected.map((r) => `${r.key} (${r.reason})`).join(', ')}` : ''}` };
          return {
            result: `proposed ${v.changes.map((c) => `${c.key}=${JSON.stringify(c.to)}`).join(', ')}${v.rejected.length ? `; rejected: ${v.rejected.map((r) => `${r.key} (${r.reason})`).join(', ')}` : ''}. The user must tap Apply.`,
            card: { type: 'style', changes: v.changes, rejected: v.rejected, patch: v.patch, state: 'pending' },
          };
        }
        case 'switch_style': {
          const m = matchStyle(styleOptions, args.style ?? args.name ?? args.id);
          if (!m) return { result: `no style called "${String(args.style ?? '')}". Styles: ${styleOptions.map((s) => s.label).join(', ')}` };
          return { result: `proposed switching to ${m.label}. The user must tap Apply.`, card: { type: 'switch', styleId: m.id as LyricAnimationStyle, label: m.label, from: p.style.animationStyle, state: 'pending' } };
        }
        case 'upload_audio':
          return { result: 'showed the user a button to choose an audio file (the browser needs their tap).', card: { type: 'upload' } };
        case 'transcribe': {
          const t = await ensureTranscript();
          return { result: t.words.length ? `heard ${t.words.length} words: ${t.text.slice(0, 600)}` : 'heard no sung words', card: { type: 'transcript', text: t.text, words: t.words.length } };
        }
        case 'improve_lyrics': {
          const t = await ensureTranscript();
          if (!t.words.length) return { result: 'Gemini heard no sung words in this song.' };
          const lines = p.lyrics;
          const dur = p.durationSec || (t.words.length ? t.words[t.words.length - 1].end + 2 : 0);
          if (!lines.some((l) => l.text.trim())) {
            const heardLines = linesFromTranscript(t.words);
            const changes = diffLyrics([], heardLines.map((l) => l.text));
            return {
              result: `the project had no lyrics; proposed ${heardLines.length} lines from what Gemini heard. The user must tap Apply.`,
              card: { type: 'lyrics', title: `${heardLines.length} lines heard`, changes, build: () => heardLines.map((l) => ({ id: createSafeId('line'), text: l.text, start: l.start, end: l.end, words: l.words })), state: 'pending' },
            };
          }
          // official lyrics (LRCLIB, free) when the song is known
          let official: string[] = [];
          const title = /^untitled/i.test(p.title) ? '' : p.title;
          if (title) {
            try {
              const hits = await lrclibSearch({ title, artist: /^unknown/i.test(p.artist) ? '' : p.artist });
              const best = hits.find((h) => h.plainLyrics);
              if (best?.plainLyrics) official = best.plainLyrics.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
            } catch {
              /* offline: heard words only */
            }
          }
          const edits = new Map<number, string>();
          const all: ImproveItem[] = lines
            .map((l, i) => ({ i, text: l.text, heard: heardForLine(t.words, l).map((w) => w.text).join(' '), official: official.length ? closestOfficialLine(l.text, official) : undefined, locked: l.locked }))
            .filter((x) => x.text.trim() && !x.locked)
            .map(({ locked: _l, ...x }) => x);
          // cloud models take bigger batches than the old phone models (fewer calls = fewer limits)
          const batches = chunk(all, 24);
          let modelFailed = false;
          for (let b = 0; b < batches.length; b++) {
            if (stopRef.current) break;
            setStatus(`Checking lyrics ${b + 1} of ${batches.length}…`);
            const reply = await callModel(
              [
                { role: 'system', content: 'You are a careful lyric editor. You reply with JSON only.' },
                { role: 'user', content: buildImprovePrompt(batches[b], String(args.instructions || '')) },
              ],
              0.1
            ).catch(() => {
              modelFailed = true;
              return '';
            });
            for (const [i, text] of parseImproveReply(reply, batches[b])) edits.set(i, text);
            if (modelFailed) break;
          }
          setStatus('');
          const missing = missingLineCandidates(lines, t.words);
          const texts = proposedTexts(lines, edits, missing);
          const changes = diffLyrics(lines.map((l) => l.text), texts);
          const s = diffSummary(changes);
          if (!s.edited && !s.added && !s.removed) return { result: `checked ${lines.length} lines against what Gemini heard${official.length ? ' and the LRCLIB lyrics' : ''}: nothing to fix.${modelFailed ? ' (The AI editor did not answer; only missing lines were checked.)' : ''}` };
          const hints = new Map(missing.map((m) => [m.text, { start: m.start, end: m.end }]));
          return {
            result: `proposed ${s.edited} edited lines and ${s.added} missing lines (${s.wordsChanged} words). The user must review and tap Apply.${modelFailed ? ' (The AI editor did not answer for every line.)' : ''}`,
            card: { type: 'lyrics', title: `${s.edited} fixed · ${s.added} added`, baseKey: lyricsKey(lines), changes, build: () => applyLyricsChanges(projectRef.current.lyrics, changes, () => createSafeId('line'), dur, (txt) => hints.get(txt)), state: 'pending' },
          };
        }
        case 'adjust_timing': {
          const mode = String(args.mode || 'align').toLowerCase();
          const dur = p.durationSec || 0;
          if (mode.startsWith('offset')) {
            const ms = Math.round(Number(args.ms ?? (Number(args.seconds) || 0) * 1000));
            if (!Number.isFinite(ms) || !ms) return { result: 'give ms (e.g. 150 = words later, -150 = earlier)' };
            const before = p.lyrics.map((l) => l.text);
            return {
              result: `proposed a ${ms} ms timing offset. The user must tap Apply.`,
              card: { type: 'lyrics', title: `Timing offset ${ms > 0 ? '+' : ''}${ms} ms`, changes: diffLyrics(before, before), build: () => shiftAllLines(projectRef.current.lyrics, ms / 1000, dur), state: 'pending' },
            };
          }
          if (mode.startsWith('shift')) {
            const sec = Number(args.seconds ?? (Number(args.ms) || 0) / 1000);
            if (!Number.isFinite(sec) || !sec) return { result: 'give seconds to shift (+ later, - earlier)' };
            const before = p.lyrics.map((l) => l.text);
            return { result: `proposed shifting every line by ${sec} s. The user must tap Apply.`, card: { type: 'lyrics', title: `Shift all lines ${sec > 0 ? '+' : ''}${sec} s`, changes: diffLyrics(before, before), build: () => shiftAllLines(projectRef.current.lyrics, sec, dur), state: 'pending' } };
          }
          if (mode.startsWith('stretch')) {
            const f = Number(args.factor);
            if (!Number.isFinite(f) || f < 0.5 || f > 2) return { result: 'give factor between 0.5 and 2 (1.02 = 2% later towards the end)' };
            const before = p.lyrics.map((l) => l.text);
            return { result: `proposed stretching timing by ${f}. The user must tap Apply.`, card: { type: 'lyrics', title: `Stretch timing ×${f}`, changes: diffLyrics(before, before), build: () => stretchAllLines(projectRef.current.lyrics, f, dur), state: 'pending' } };
          }
          const t = await ensureTranscript();
          const r = alignLinesToHeard(p.lyrics, t.words, dur);
          if (!r.matched) return { result: 'none of the lyric words were heard; timing not changed. Try improve_lyrics first.' };
          const before = p.lyrics.map((l) => l.text);
          const aligned = r.lines;
          const baseKey = lyricsKey(p.lyrics);
          return {
            result: `aligned to the audio: ${r.matched} of ${r.total} words heard, ${r.linesMoved} lines re-timed. The user must tap Apply.`,
            card: { type: 'lyrics', title: `Re-timed ${r.linesMoved} lines on the heard words (${Math.round((100 * r.matched) / Math.max(1, r.total))}% heard)`, changes: diffLyrics(before, before), build: () => aligned, state: 'pending', baseKey },
          };
        }
        case 'create_captions': {
          const fmt = normalizeCaptionFormat(args.format);
          if (!p.lyrics.some((l) => l.text.trim())) return { result: 'there are no lyrics to make captions from yet.' };
          const f = buildCaptionFile(p, fmt);
          return { result: `made ${f.name} (${p.lyrics.filter((l) => l.text.trim()).length} cues). The user can tap Download.`, card: { type: 'captions', ...f } };
        }
        case 'make_thumbnail': {
          const title = String(args.title || p.title || 'Untitled').slice(0, 80);
          const subtitle = String(args.subtitle ?? (/^unknown/i.test(p.artist) ? '' : p.artist)).slice(0, 80);
          const lyric = String(args.lyric ?? (p.lyrics.find((l) => l.text.trim().split(/\s+/).length >= 4)?.text || '')).slice(0, 120);
          const aiPrompt = args.prompt ? String(args.prompt).slice(0, 400) : undefined;
          let background: CanvasImageSource | null = null;
          let note = 'from the current video frame';
          if (aiPrompt) {
            try {
              background = await aiPicture(`${aiPrompt}, cinematic album cover art, high detail, no text`);
              note = 'with a free AI picture';
            } catch (err) {
              note = `from the video frame (the AI picture failed: ${err instanceof Error ? err.message.slice(0, 120) : err})`;
            }
          }
          const card = await makeThumb({ title, subtitle, lyric, aiPrompt, background: background || capturePreviewFrame() });
          return { result: `made a ${card.title} thumbnail ${note}. The user can download it or tap "AI background" for a new picture.`, card };
        }
        case 'identify_song': {
          const t = await ensureTranscript();
          if (t.words.length < 6) return { result: 'too few words were heard to search the lyrics.' };
          setStatus('Searching LRCLIB…');
          const guesses = await guessSongFromLyrics(t.text, p.durationSec);
          setStatus('');
          const note = guesses.length ? 'A guess from the words Gemini heard, matched against LRCLIB lyrics.' : 'No lyrics on LRCLIB matched what was heard.';
          return {
            result: guesses.length ? `best guesses (from lyric text, may be wrong): ${guesses.slice(0, 3).map((g) => `${g.title} by ${g.artist} (${Math.round(g.score * 100)}% words match)`).join('; ')}` : 'no match found from the lyrics',
            card: { type: 'meta', guesses, note, prev: { title: p.title, artist: p.artist } },
          };
        }
        case 'web_lookup': {
          const r = await webLookup(String(args.source || 'lrclib'), String(args.query || args.q || ''));
          return { result: r.items.length ? `${r.source}: ${r.items.slice(0, 4).map((i) => `${i.title} (${i.detail})`).join('; ')}` : `${r.source}: nothing found`, card: { type: 'lookup', result: r } };
        }
        case 'list_models': {
          const q = String(args.query || '').toLowerCase();
          const list = allModels.filter((m) => !q || `${m.id} ${m.provider} ${m.kind}`.toLowerCase().includes(q)).slice(0, 8);
          return { result: `${allModels.length} free cloud models (Gemini, Pollinations, AI Horde); order ${providersFor(prefsRef.current).join(' → ')}.`, card: { type: 'models', models: list } };
        }
      }
      return { result: 'unknown tool' };
    },
    [ensureTranscript, callModel, styleOptions, allModels, makeThumb, aiPicture]
  );

  /* ---------------------------------------------------------------- the agent loop -------- */

  const send = useCallback(
    async (text: string) => {
      const msg = text.trim();
      if (!msg || busy) return;
      setInput('');
      push({ role: 'user', text: msg });
      setBusy(true);
      stopRef.current = false;
      abortRef.current = new AbortController();
      const p = projectRef.current;
      const sys = buildSystemPrompt({
        projectTitle: p.title,
        projectArtist: p.artist,
        styleLabel: ANIMATION_STYLES.find((s) => s.id === p.style.animationStyle)?.label || p.style.animationStyle,
        lineCount: p.lyrics.length,
        durationSec: p.durationSec,
        hasAudio: props.hasLocalMedia || Boolean(p.mediaId),
        settingHints: settingHints(p.style),
        styleNames: ANIMATION_STYLES.map((s) => s.label),
      });
      // the last turns as plain text (trimMessages fits them to each provider's prompt limit)
      const history: ChatMessage[] = items
        .filter((x) => (x.role === 'user' || x.role === 'assistant') && x.text && !x.pending && !x.error)
        .slice(-8)
        .map((x) => ({ role: x.role as 'user' | 'assistant', content: x.text.slice(0, 1200) }));
      const convo: ChatMessage[] = [{ role: 'system', content: sys }, ...history, { role: 'user', content: msg }];
      let retried = false;
      try {
        for (let step = 0; step < 5; step++) {
          if (stopRef.current) break;
          const bubble = push({ role: 'assistant', text: '', pending: true });
          const reply = await callModel(convo);
          const parsed = parseAgentReply(reply);
          if (parsed.kind === 'invalid') {
            if (!retried) {
              retried = true;
              setItems((xs) => xs.filter((x) => x.id !== bubble));
              convo.push({ role: 'assistant', content: reply.slice(0, 600) }, { role: 'user', content: retryHint(parsed.error) });
              continue;
            }
            patchItem(bubble, { text: reply.trim() || 'Sorry, I could not work that out. Try one of the quick actions below.', pending: false });
            break;
          }
          if (parsed.kind === 'final') {
            patchItem(bubble, { text: parsed.text, pending: false });
            break;
          }
          setItems((xs) => xs.filter((x) => x.id !== bubble));
          const spec = TOOL_SPECS.find((t) => t.name === parsed.tool)!;
          const toolItem = push({ role: 'tool', text: `${spec.description}…`, pending: true });
          let out: { result: string; card?: Card };
          try {
            out = await runTool(parsed.tool, parsed.args);
            patchItem(toolItem, { text: spec.description, pending: false, card: out.card });
          } catch (err) {
            const m = err instanceof Error ? err.message : String(err);
            out = { result: `failed: ${m}` };
            patchItem(toolItem, { text: `${spec.description}: ${m}`, pending: false, error: true });
          }
          // the card speaks for itself: no rate-limited wait just for a summary
          if (out.card && !summaryIsCheap()) {
            push({ role: 'assistant', text: out.card.type === 'style' || out.card.type === 'switch' || out.card.type === 'lyrics' ? 'Here it is: check it and tap Apply.' : 'Here it is.' });
            break;
          }
          convo.push({ role: 'assistant', content: JSON.stringify({ tool: parsed.tool, args: parsed.args }) }, { role: 'user', content: `Tool result (${parsed.tool}): ${out.result.slice(0, 1500)}\nNow reply with {"final": "..."} for the user, or call another tool.` });
        }
      } catch (err) {
        const m = err instanceof Error ? err.message : String(err);
        if (m !== 'Stopped' && !/abort/i.test(m)) push({ role: 'assistant', text: `The free AI could not answer: ${m.slice(0, 240)}`, error: true });
      } finally {
        setBusy(false);
        setStatus('');
        setWait(null);
        abortRef.current = null;
        setItems((xs) => xs.filter((x) => !(x.pending && x.role === 'assistant' && !x.text)).map((x) => (x.pending ? { ...x, pending: false } : x)));
      }
    },
    [busy, props.hasLocalMedia, items, push, patchItem, callModel, runTool, summaryIsCheap]
  );

  /** Quick actions call a tool straight away (most need no model). */
  const quick = useCallback(
    async (tool: ToolName, args: Record<string, unknown>, label: string) => {
      if (busy) return;
      setBusy(true);
      stopRef.current = false;
      abortRef.current = new AbortController();
      push({ role: 'user', text: label });
      const spec = TOOL_SPECS.find((t) => t.name === tool)!;
      const id = push({ role: 'tool', text: `${spec.description}…`, pending: true });
      try {
        const out = await runTool(tool, args);
        patchItem(id, { text: out.card ? spec.description : out.result, pending: false, card: out.card });
      } catch (err) {
        patchItem(id, { text: `${spec.description}: ${err instanceof Error ? err.message : err}`, pending: false, error: true });
      } finally {
        setBusy(false);
        setStatus('');
        setWait(null);
        abortRef.current = null;
      }
    },
    [busy, push, patchItem, runTool]
  );

  const stop = useCallback(() => {
    stopRef.current = true;
    abortRef.current?.abort();
  }, []);

  /* ---------------------------------------------------------------- card actions ---------- */

  const applyCard = useCallback(
    (item: ChatItem) => {
      const c = item.card;
      if (!c) return;
      if (c.type === 'style') {
        const inverse = inverseStylePatch(projectRef.current.style, c.patch);
        props.onUpdateStyle(c.patch);
        patchCard(item.id, { state: 'applied', inverse });
      } else if (c.type === 'switch') {
        props.onSwitchStyle(c.styleId);
        patchCard(item.id, { state: 'applied' });
      } else if (c.type === 'lyrics') {
        if (c.baseKey && c.baseKey !== lyricsKey(projectRef.current.lyrics)) {
          props.onToast?.('The lyrics changed since this was suggested. Ask again for a fresh suggestion.', 'error');
          return;
        }
        props.onReplaceLyrics(c.build());
        patchCard(item.id, { state: 'applied' });
      }
    },
    [props, patchCard]
  );

  const undoCard = useCallback(
    (item: ChatItem) => {
      const c = item.card;
      if (!c) return;
      if (c.type === 'style' && c.inverse) props.onUpdateStyle(c.inverse);
      else if (c.type === 'switch') props.onSwitchStyle(c.from);
      else if (c.type === 'lyrics') props.onUndoLyrics();
      patchCard(item.id, { state: 'undone' });
    },
    [props, patchCard]
  );

  /* ---------------------------------------------------------------- render ---------------- */

  const order = providersFor(prefs);

  return (
    <div className="flex flex-col" data-testid="ai-agent-panel">
      <div className="px-3 pt-3 pb-2 space-y-2 border-b border-[var(--border-subtle)]">
        <div className="ui-seg ui-seg-ind w-full h-9" style={{ '--seg-n': 3, '--seg-i': ['chat', 'models', 'settings'].indexOf(tab), display: 'flex' } as React.CSSProperties} role="tablist" aria-label="AI sections">
          <span className="ui-seg-puck" aria-hidden="true" />
          {(
            [
              ['chat', 'Chat', Bot],
              ['models', 'Models', Cloud],
              ['settings', 'Settings', Settings2],
            ] as const
          ).map(([id, label, Icon]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} data-testid={`ai-tab-${id}`} onClick={() => setTab(id)} className="flex-1 min-w-0 inline-flex items-center justify-center gap-1 !text-xs">
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 text-[11px]" data-testid="ai-model-status">
          <span className="min-w-0 truncate text-[var(--text-muted)]">
            {wait ? (
              <>
                <Loader2 className="inline w-3 h-3 animate-spin mr-1" />
                {PROVIDER_LABEL[wait.provider]} ready in {formatWait(wait.s)}
              </>
            ) : lastUsed ? (
              <>
                <Check className="inline w-3 h-3 text-[var(--success)] mr-1" />
                {PROVIDER_LABEL[lastUsed.provider]} · {lastUsed.model}
              </>
            ) : (
              <>
                <Cloud className="inline w-3 h-3 text-[var(--accent)] mr-1" />
                {prefs.mode === 'auto' ? `Auto: ${order.map((p) => PROVIDER_LABEL[p]).join(' → ')}` : PROVIDER_LABEL[prefs.mode]}
              </>
            )}
          </span>
          <span className="shrink-0 text-[10px] text-[var(--text-muted)]">Free · no setup</span>
        </div>
      </div>

      {tab === 'chat' && (
        <>
          <div ref={listRef} className="px-3 py-3 space-y-2.5 min-h-[180px]" aria-live="polite" data-testid="ai-chat-list">
            {items.length === 0 && (
              <div className="text-[12px] leading-relaxed text-[var(--text-muted)] space-y-2" data-testid="ai-chat-empty">
                <p className="text-[var(--text-secondary)] font-medium flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" /> Free cloud AI, nothing to set up
                </p>
                <p>No key, no download, no cost. Ask me to change the look (“make the text bigger and gold”), fix the lyrics, re-time the words, make captions or a thumbnail, or find the song.</p>
              </div>
            )}
            {items.map((it) => (
              <ChatRow
                key={it.id}
                item={it}
                onApply={applyCard}
                onUndo={undoCard}
                onUpload={props.onOpenImport}
                onOpenModels={() => setTab('models')}
                onUseGuess={(g, i) => {
                  const c = it.card;
                  if (c?.type !== 'meta') return;
                  props.onUpdateMeta({ title: g.title, artist: g.artist });
                  patchCard(it.id, { applied: i });
                }}
                onUndoGuess={() => {
                  const c = it.card;
                  if (c?.type !== 'meta') return;
                  props.onUpdateMeta({ title: c.prev.title, artist: c.prev.artist });
                  patchCard(it.id, { applied: undefined });
                }}
                onRunFindSong={props.onRunFindSong}
                onAiBackground={async () => {
                  const c = it.card;
                  if (c?.type !== 'thumbnail' || busy) return;
                  setBusy(true);
                  stopRef.current = false;
                  abortRef.current = new AbortController();
                  try {
                    const img = await aiPicture(`${c.aiPrompt || `album cover art for the song ${c.title}${c.subtitle ? ` by ${c.subtitle}` : ''}`}, cinematic, high detail, no text`);
                    const next = await makeThumb({ title: c.title, subtitle: c.subtitle, lyric: c.lyric, aiPrompt: c.aiPrompt, background: img });
                    patchItem(it.id, { card: next });
                  } catch (err) {
                    const m = err instanceof Error ? err.message : String(err);
                    if (m !== 'Stopped') props.onToast?.(`AI picture failed: ${m.slice(0, 160)}`, 'error');
                  } finally {
                    setBusy(false);
                    setStatus('');
                    setWait(null);
                    abortRef.current = null;
                  }
                }}
              />
            ))}
            {(status || wait) && (
              <p className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5" data-testid="ai-status">
                <Loader2 className="w-3 h-3 animate-spin shrink-0" /> {wait ? `Free limit: ${PROVIDER_LABEL[wait.provider]} answers again in ${wait.s} s…` : status}
              </p>
            )}
          </div>
          {/* the composer stays at the bottom of the screen while the page scrolls (phones) */}
          <div className="sticky bottom-0 z-10 px-3 pt-2 pb-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] space-y-2">
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar pb-0.5" data-testid="ai-quick-actions">
              {(
                [
                  ['identify_song', {}, 'Find song', Search],
                  ['improve_lyrics', {}, 'Fix lyrics', Wand2],
                  ['adjust_timing', { mode: 'align' }, 'Sync timing', Music],
                  ['create_captions', { format: 'srt' }, 'Captions', FileText],
                  ['make_thumbnail', {}, 'Thumbnail', ImageIcon],
                  ['upload_audio', {}, 'Upload audio', Upload],
                ] as const
              ).map(([tool, args, label, Icon]) => (
                <button key={tool} type="button" disabled={busy} onClick={() => void quick(tool as ToolName, args as Record<string, unknown>, label)} className="ui-chip shrink-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-full border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] disabled:opacity-50">
                  <Icon className="w-3 h-3" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>
            <form
              className="flex items-end gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                void send(input);
              }}
            >
              <textarea
                aria-label="Message the AI"
                data-testid="ai-input"
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void send(input);
                  }
                }}
                placeholder="Ask anything…"
                className="ui-field flex-1 min-w-0 !min-h-10 !h-auto max-h-28 py-2 text-[13px] resize-none"
              />
              {busy ? (
                <button type="button" onClick={stop} aria-label="Stop" className="ui-btn ui-btn-secondary ui-btn-pill !h-10 !w-10 !px-0 shrink-0">
                  <Square className="w-4 h-4" />
                </button>
              ) : (
                <button type="submit" aria-label="Send" disabled={!input.trim()} data-testid="ai-send" className="ui-btn ui-btn-primary ui-btn-pill !h-10 !w-10 !px-0 shrink-0">
                  <Send className="w-4 h-4" />
                </button>
              )}
            </form>
          </div>
        </>
      )}

      {tab === 'models' && (
        <ModelsView
          prefs={prefs}
          catalog={catalog}
          onRefresh={() => void refreshCatalog()}
          cooldown={(p, k) => agent.cooldownLeft(p, k)}
          disabled={(p, k) => agent.isDisabled(p, k)}
          onMode={(mode) => setPrefs({ mode })}
          onMove={(p, dir) => {
            const o = normalizeOrder(prefs.order);
            const i = o.indexOf(p);
            const j = i + dir;
            if (j < 0 || j >= o.length) return;
            [o[i], o[j]] = [o[j], o[i]];
            setPrefs({ order: o });
          }}
          onUse={(m) => {
            const o = normalizeOrder(prefs.order).filter((x) => x !== m.provider);
            const patch: Partial<CloudPrefs> = { order: [m.provider, ...o] };
            if (m.provider === 'gemini' && m.kind === 'text') patch.geminiModel = m.id;
            if (m.provider === 'horde' && m.kind === 'text') patch.hordeTextModel = m.id;
            if (m.provider === 'horde' && m.kind === 'image') patch.hordeImageModels = [m.id];
            if (prefs.mode !== 'auto' && prefs.mode !== m.provider) patch.mode = m.provider;
            setPrefs(patch);
            props.onToast?.(`${m.label} (${PROVIDER_LABEL[m.provider]}) is used first now${prefs.mode === 'auto' ? '; Auto still falls back to the others' : ''}.`);
          }}
        />
      )}

      {tab === 'settings' && (
        <div className="p-3 space-y-4" data-testid="ai-settings">
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-[var(--text-muted)]">Creativity (temperature)</span>
              <span className="font-mono-time text-[var(--text-secondary)]">{prefs.temperature.toFixed(2)}</span>
            </div>
            <input type="range" min={0} max={1.2} step={0.05} value={prefs.temperature} onChange={(e) => setPrefs({ temperature: Number(e.target.value) })} className="w-full studio-slider" aria-label="Temperature" />
            <p className="text-[10.5px] text-[var(--text-muted)]">Low = careful and exact (best for tools). High = more playful chat.</p>
          </div>
          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--text-muted)]">Longest reply</span>
            <select className="ui-field w-full !h-9 text-xs" value={prefs.maxTokens} onChange={(e) => setPrefs({ maxTokens: Number(e.target.value) })} aria-label="Longest reply">
              {[256, 512, 1024, 2048].map((n) => (
                <option key={n} value={n}>
                  {n} tokens{n === 1024 ? ' (default)' : ''}
                </option>
              ))}
            </select>
            <span className="block text-[10.5px] text-[var(--text-muted)]">AI Horde replies stop at 512.</span>
          </label>
          <div className="space-y-1.5 pt-3 border-t border-[var(--border-subtle)] text-[10.5px] leading-snug text-[var(--text-muted)]">
            <p className="text-xs font-medium text-[var(--text-secondary)]">What is sent where</p>
            <p>Gemini: your messages and the project's settings go to the app's server and Google's Gemini (signed-in users).</p>
            <p>Pollinations and AI Horde: your messages go straight from this browser to those free public services. AI Horde runs on volunteers' computers, so don't send anything private.</p>
            <p>Listening to the song uses the app's Gemini transcription.</p>
          </div>
          <button
            type="button"
            className={`${btn} ui-btn-secondary`}
            onClick={() => {
              setPrefs({ ...DEFAULT_CLOUD_PREFS, order: [...DEFAULT_ORDER] });
              props.onToast?.('AI settings reset: Auto, Gemini → Pollinations → AI Horde');
            }}
          >
            Reset AI settings
          </button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */

function ChatRow(p: {
  item: ChatItem;
  onApply: (it: ChatItem) => void;
  onUndo: (it: ChatItem) => void;
  onUpload: () => void;
  onOpenModels: () => void;
  onUseGuess: (g: SongGuess, i: number) => void;
  onUndoGuess: () => void;
  onRunFindSong?: () => void;
  onAiBackground: () => void;
}) {
  const { item } = p;
  const mine = item.role === 'user';
  const c = item.card;
  return (
    <div className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
      <div
        className={`max-w-[92%] min-w-0 rounded-2xl px-3 py-2 text-[12.5px] leading-relaxed break-words ${
          mine
            ? 'bg-[color-mix(in_srgb,var(--accent)_18%,var(--bg-raised))] text-[var(--text-primary)]'
            : item.role === 'tool'
              ? 'bg-transparent border border-[var(--border-subtle)] text-[var(--text-secondary)] w-full'
              : 'bg-[var(--bg-raised)] text-[var(--text-primary)]'
        } ${item.error ? '!border-[var(--danger)] text-[var(--danger)]' : ''}`}
      >
        {item.role === 'tool' && (
          <div className="flex items-start gap-1.5 text-[11px] text-[var(--text-muted)]">
            <span className="shrink-0 mt-[1px]">
              {item.pending ? <Loader2 className="w-3 h-3 animate-spin" /> : item.error ? <AlertTriangle className="w-3 h-3" /> : item.notice ? <Info className="w-3 h-3" /> : <Wand2 className="w-3 h-3 text-[var(--accent)]" />}
            </span>
            <span className={item.notice ? 'min-w-0' : 'truncate'}>{item.text}</span>
          </div>
        )}
        {item.role !== 'tool' && (item.text || (item.pending ? <Loader2 className="w-3.5 h-3.5 animate-spin opacity-70" /> : null))}
        {c && <CardView {...p} card={c} />}
      </div>
    </div>
  );
}

function ApplyBar(p: { state: 'pending' | 'applied' | 'undone'; onApply: () => void; onUndo: () => void; testId?: string }) {
  if (p.state === 'applied')
    return (
      <div className="flex items-center gap-2 pt-2">
        <span className="text-[11px] text-[var(--success)] inline-flex items-center gap-1">
          <Check className="w-3 h-3" /> Applied
        </span>
        <button type="button" onClick={p.onUndo} className={`${btn} ui-btn-ghost`}>
          <Undo2 className="w-3 h-3" /> Undo
        </button>
      </div>
    );
  if (p.state === 'undone') return <p className="pt-2 text-[11px] text-[var(--text-muted)]">Undone</p>;
  return (
    <div className="pt-2">
      <button type="button" onClick={p.onApply} className={`${btn} ui-btn-primary`} data-testid={p.testId}>
        <Check className="w-3 h-3" /> Apply
      </button>
    </div>
  );
}

function CardView(p: Parameters<typeof ChatRow>[0] & { card: Card }) {
  const { card: c, item } = p;
  const fmt = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v));
  switch (c.type) {
    case 'style':
      return (
        <div className="mt-2 space-y-1 text-[11.5px]" data-testid="ai-card-style">
          {c.changes.map((ch) => (
            <div key={ch.key} className="flex items-center gap-1.5 min-w-0">
              <span className="text-[var(--text-muted)] truncate">{ch.key}</span>
              <span className="text-[var(--text-muted)] line-through truncate">{fmt(ch.from)}</span>
              <span>→</span>
              {typeof ch.to === 'string' && /^#|^rgb/.test(ch.to) && <span className="w-3 h-3 rounded-full border border-[var(--border-subtle)] shrink-0" style={{ background: ch.to }} />}
              <span className="text-[var(--text-primary)] font-medium truncate">{fmt(ch.to)}</span>
            </div>
          ))}
          {c.rejected.length > 0 && <p className="text-[10.5px] text-[var(--text-muted)]">Skipped: {c.rejected.map((r) => `${r.key} (${r.reason})`).join(', ')}</p>}
          <ApplyBar state={c.state} onApply={() => p.onApply(item)} onUndo={() => p.onUndo(item)} testId="ai-apply-style" />
        </div>
      );
    case 'switch':
      return (
        <div className="mt-2">
          <p className="text-[11.5px]">
            Switch style to <b>{c.label}</b>
          </p>
          <ApplyBar state={c.state} onApply={() => p.onApply(item)} onUndo={() => p.onUndo(item)} />
        </div>
      );
    case 'upload':
      return (
        <div className="mt-2">
          <button type="button" onClick={p.onUpload} className={`${btn} ui-btn-primary`} data-testid="ai-upload-audio">
            <Upload className="w-3 h-3" /> Choose audio file
          </button>
        </div>
      );
    case 'lyrics':
      return <LyricsDiffCard item={item} card={c} onApply={() => p.onApply(item)} onUndo={() => p.onUndo(item)} />;
    case 'transcript':
      return (
        <details className="mt-1.5 text-[11.5px]">
          <summary className="cursor-pointer text-[var(--text-muted)]">Heard {c.words} words</summary>
          <p className="mt-1 text-[var(--text-secondary)] max-h-40 overflow-y-auto">{c.text || '(nothing)'}</p>
        </details>
      );
    case 'meta':
      return (
        <div className="mt-2 space-y-1.5 text-[11.5px]" data-testid="ai-card-song">
          <p className="text-[10.5px] text-[var(--text-muted)]">{c.note}</p>
          {c.guesses.slice(0, 4).map((g, i) => (
            <div key={`${g.title}-${i}`} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate">
                <b>{g.title}</b> · {g.artist} <span className="text-[var(--text-muted)]">({Math.round(g.score * 100)}%)</span>
              </span>
              {c.applied === i ? (
                <button type="button" onClick={p.onUndoGuess} className={`${btn} ui-btn-ghost shrink-0`}>
                  <Undo2 className="w-3 h-3" /> Undo
                </button>
              ) : (
                <button type="button" onClick={() => p.onUseGuess(g, i)} className={`${btn} ui-btn-secondary shrink-0`}>
                  Use
                </button>
              )}
            </div>
          ))}
          {p.onRunFindSong && (
            <button type="button" onClick={p.onRunFindSong} className={`${btn} ui-btn-ghost !px-0`}>
              <Sparkles className="w-3 h-3" /> Run the full “Find song + sync” (uses the app's online services)
            </button>
          )}
        </div>
      );
    case 'captions':
      return (
        <div className="mt-2 space-y-1.5" data-testid="ai-card-captions">
          <pre className="text-[10.5px] leading-snug max-h-28 overflow-auto rounded-lg bg-[var(--bg-base)] p-2 whitespace-pre-wrap">{c.text.slice(0, 600)}</pre>
          <button type="button" className={`${btn} ui-btn-primary`} onClick={() => void saveOrShareFile(new File([c.text], c.name, { type: c.mime }))}>
            <Download className="w-3 h-3" /> Download {c.name}
          </button>
        </div>
      );
    case 'thumbnail':
      return (
        <div className="mt-2 space-y-1.5" data-testid="ai-card-thumbnail">
          <img src={c.url} alt="Thumbnail" className="w-full rounded-lg border border-[var(--border-subtle)]" />
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={`${btn} ui-btn-primary`} onClick={() => void saveOrShareFile(new File([c.blob], `${(c.title || 'thumbnail').replace(/[\\/:*?"<>|]+/g, '')}.jpg`, { type: 'image/jpeg' }))}>
              <Download className="w-3 h-3" /> Download
            </button>
            <button type="button" className={`${btn} ui-btn-secondary`} onClick={p.onAiBackground} data-testid="ai-thumb-ai-bg" title="Draws a picture with a free cloud AI (Gemini, Pollinations or AI Horde)">
              <ImageIcon className="w-3 h-3" /> AI background
            </button>
          </div>
        </div>
      );
    case 'lookup':
      return (
        <ul className="mt-2 space-y-1 text-[11.5px]">
          {c.result.items.length === 0 && <li className="text-[var(--text-muted)]">Nothing found on {c.result.source}.</li>}
          {c.result.items.map((r, i) => (
            <li key={i} className="min-w-0">
              {r.url ? (
                <a href={r.url} target="_blank" rel="noreferrer" className="text-[var(--accent)] underline-offset-2 hover:underline">
                  {r.title}
                </a>
              ) : (
                r.title
              )}
              {r.detail && <span className="text-[var(--text-muted)]"> · {r.detail}</span>}
            </li>
          ))}
        </ul>
      );
    case 'models':
      return (
        <div className="mt-2 space-y-1 text-[11.5px]">
          {c.models.map((m) => (
            <div key={`${m.provider}:${m.kind}:${m.id}`} className="flex items-center justify-between gap-2">
              <span className="truncate">{m.label}</span>
              <span className="text-[var(--text-muted)] shrink-0">
                {PROVIDER_LABEL[m.provider]} · {m.kind}
              </span>
            </div>
          ))}
          <button type="button" onClick={p.onOpenModels} className={`${btn} ui-btn-ghost !px-0`}>
            Open the full model list
          </button>
        </div>
      );
  }
}

function LyricsDiffCard({ item: _item, card, onApply, onUndo }: { item: ChatItem; card: Extract<Card, { type: 'lyrics' }>; onApply: () => void; onUndo: () => void }) {
  const [all, setAll] = useState(false);
  const changed = card.changes.filter((c) => c.kind !== 'same');
  const shown = all ? changed : changed.slice(0, 12);
  return (
    <div className="mt-2 space-y-1.5 text-[11.5px]" data-testid="ai-card-lyrics">
      <p className="font-medium text-[var(--text-primary)]">{card.title}</p>
      {changed.length > 0 && (
        <div className="max-h-64 overflow-y-auto space-y-1 rounded-lg bg-[var(--bg-base)] p-2">
          {shown.map((c, i) => (
            <div key={i} className="leading-snug">
              <span className="text-[10px] uppercase tracking-wide text-[var(--text-muted)] mr-1">{c.kind === 'add' ? '+ new' : c.kind === 'del' ? '− removed' : '~'}</span>
              {c.words.map((w, k) => (
                <span key={k} className={w.op === 'add' ? 'text-[var(--success)] font-medium' : w.op === 'del' ? 'text-[var(--danger)] line-through opacity-80' : 'text-[var(--text-secondary)]'}>
                  {w.text}{' '}
                </span>
              ))}
            </div>
          ))}
          {changed.length > shown.length && (
            <button type="button" className="text-[11px] text-[var(--accent)]" onClick={() => setAll(true)}>
              Show all {changed.length} changes
            </button>
          )}
        </div>
      )}
      <ApplyBar state={card.state} onApply={onApply} onUndo={onUndo} testId="ai-apply-lyrics" />
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */

/* ------------------------------------------------------------------------------------------ */

function ModelsView(p: {
  prefs: CloudPrefs;
  catalog: Catalog;
  onRefresh: () => void;
  cooldown: (p: ProviderId, kind: 'text' | 'image') => number;
  disabled: (p: ProviderId, kind: 'text' | 'image') => boolean;
  onMode: (mode: CloudPrefs['mode']) => void;
  onMove: (p: ProviderId, dir: -1 | 1) => void;
  onUse: (m: CloudModel) => void;
}) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<ModelKind | 'all'>('all');
  const [hordeLimit, setHordeLimit] = useState(8);
  const { catalog: c, prefs } = p;
  const order = normalizeOrder(prefs.order);
  const match = (m: CloudModel) => (kind === 'all' || m.kind === kind) && (!query.trim() || `${m.id} ${m.label}`.toLowerCase().includes(query.trim().toLowerCase()));
  const hordeDefault = pickHordeTextModel(c.hordeText)?.id;
  const inUse = (m: CloudModel): boolean => {
    if (m.provider === 'gemini') return m.kind === 'text' ? (prefs.geminiModel || c.geminiDefault) === m.id : c.geminiImage[0]?.id === m.id;
    if (m.provider === 'pollinations') return true;
    if (m.kind === 'text') return (prefs.hordeTextModel || hordeDefault) === m.id;
    return prefs.hordeImageModels.includes(m.id);
  };
  const groups: Array<{ provider: ProviderId; models: CloudModel[]; error?: string; blurb: string }> = [
    {
      provider: 'gemini',
      models: [...c.geminiText, ...c.geminiImage].filter(match),
      error: c.geminiError,
      blurb: 'The app’s own Gemini key, read live from Google. Free tier: per-minute and daily limits; at the limit Auto moves on.',
    },
    {
      provider: 'pollinations',
      models: [POLLINATIONS_TEXT_MODEL, POLLINATIONS_IMAGE_MODEL].filter(match),
      blurb: 'No key. Called from this browser, so the limit is yours alone: 1 reply every 45 s per network, about 100 a day.',
    },
    {
      provider: 'horde',
      // the model(s) in use first, then the live list (busiest first)
      models: [...c.hordeText, ...c.hordeImage].filter(match).sort((a, b) => Number(inUse(b)) - Number(inUse(a))),
      error: c.hordeError,
      blurb: 'No key. Volunteers’ GPUs: free, but anonymous requests wait in a queue (seconds for text, often minutes for pictures).',
    },
  ];
  const sorted = [...groups].sort((a, b) => order.indexOf(a.provider) - order.indexOf(b.provider));
  const coolLabel = (prov: ProviderId) => {
    const t = p.cooldown(prov, 'text');
    if (p.disabled(prov, 'text')) return <Badge className="text-[var(--danger)] border-[color-mix(in_srgb,var(--danger)_40%,transparent)]">unavailable now</Badge>;
    if (t > 0) return <Badge className="text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_40%,transparent)]">ready in {formatWait(t)}</Badge>;
    return <Badge className="text-[var(--success)] border-[color-mix(in_srgb,var(--success)_40%,transparent)]">ready</Badge>;
  };
  return (
    <div className="p-3 space-y-3" data-testid="ai-models">
      <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] p-2.5" data-testid="ai-provider-order">
        <p className="text-xs font-medium text-[var(--text-secondary)]">Which AI answers</p>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="AI provider mode">
          {(['auto', ...DEFAULT_ORDER] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={prefs.mode === m}
              data-testid={`ai-mode-${m}`}
              onClick={() => p.onMode(m)}
              className={`ui-chip h-7 px-2.5 rounded-full border text-[11px] ${prefs.mode === m ? 'border-[var(--accent)] text-[var(--accent)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'}`}
            >
              {m === 'auto' ? 'Auto' : PROVIDER_LABEL[m]}
            </button>
          ))}
        </div>
        {prefs.mode === 'auto' ? (
          <>
            <p className="text-[10.5px] text-[var(--text-muted)]">Auto tries these in order and moves on when one is at its limit or fails.</p>
            <ol className="space-y-1">
              {order.map((prov, i) => (
                <li key={prov} className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="min-w-0 truncate">
                    {i + 1}. {PROVIDER_LABEL[prov]}
                  </span>
                  <span className="flex items-center gap-1 shrink-0">
                    {coolLabel(prov)}
                    <button type="button" aria-label={`Move ${PROVIDER_LABEL[prov]} up`} disabled={i === 0} onClick={() => p.onMove(prov, -1)} className="ui-icon-btn w-8 h-8 inline-flex items-center justify-center disabled:opacity-30">
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" aria-label={`Move ${PROVIDER_LABEL[prov]} down`} disabled={i === order.length - 1} onClick={() => p.onMove(prov, 1)} className="ui-icon-btn w-8 h-8 inline-flex items-center justify-center disabled:opacity-30">
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </span>
                </li>
              ))}
            </ol>
          </>
        ) : (
          <p className="text-[10.5px] text-[var(--text-muted)]">Only {PROVIDER_LABEL[prefs.mode]} answers; when it is at its limit the chat waits for it.</p>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex gap-1.5">
          <input className="ui-field flex-1 min-w-0 !h-9 text-xs" placeholder="Search models (flash, llama, sdxl…)" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search models" />
          <button type="button" onClick={p.onRefresh} disabled={c.loading} aria-label="Refresh the model lists" className="ui-btn ui-btn-secondary ui-btn-pill !h-9 !w-9 !px-0 shrink-0">
            {c.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          </button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(['all', 'text', 'image'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`ui-chip h-7 px-2.5 rounded-full border text-[11px] ${kind === k ? 'border-[var(--accent)] text-[var(--accent)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'}`}>
              {k === 'all' ? 'All' : k === 'text' ? 'Chat' : 'Pictures'}
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-3" data-testid="ai-model-list">
        {sorted.map((g) => {
          const list = g.provider === 'horde' ? g.models.slice(0, hordeLimit) : g.models;
          return (
            <section key={g.provider} className="space-y-1.5" data-testid={`ai-provider-${g.provider}`}>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-[var(--text-secondary)]">{PROVIDER_LABEL[g.provider]}</p>
                {coolLabel(g.provider)}
              </div>
              <p className="text-[10.5px] leading-snug text-[var(--text-muted)]">{g.blurb}</p>
              {g.error && <p className="text-[10.5px] text-[var(--danger)] break-words">{g.error}</p>}
              {c.loading && !g.models.length && g.provider !== 'pollinations' && (
                <p className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
                  <Loader2 className="w-3 h-3 animate-spin" /> Reading the live list…
                </p>
              )}
              {list.map((m) => (
                <ModelRow key={`${m.provider}:${m.kind}:${m.id}`} m={m} inUse={inUse(m)} onUse={() => p.onUse(m)} canPick={!(m.provider === 'gemini' && m.kind === 'image') && m.provider !== 'pollinations'} />
              ))}
              {g.provider === 'horde' && g.models.length > hordeLimit && (
                <button type="button" className={`${btn} ui-btn-ghost w-full`} onClick={() => setHordeLimit((l) => l + 20)}>
                  Show more ({g.models.length - hordeLimit})
                </button>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function ModelRow({ m, inUse, onUse, canPick }: { m: CloudModel; inUse: boolean; onUse: () => void; canPick: boolean }) {
  return (
    <div className="rounded-xl border border-[var(--border-subtle)] p-2 space-y-1" data-testid="ai-model-row">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12px] font-medium text-[var(--text-primary)] break-all leading-snug">{m.label}</p>
          <p className="text-[10.5px] text-[var(--text-muted)] leading-snug">{m.limits}</p>
        </div>
        <button type="button" onClick={onUse} className={`${btn} ${inUse ? 'ui-btn-ghost' : 'ui-btn-secondary'} shrink-0`} title={canPick ? 'Use this model first' : 'Use this provider first'}>
          {inUse && <Check className="w-3 h-3" />}
          {inUse ? 'In use' : 'Use'}
        </button>
      </div>
      <div className="flex flex-wrap gap-1">
        <Badge>{PROVIDER_LABEL[m.provider]}</Badge>
        <Badge>{m.kind === 'text' ? 'chat' : 'picture'}</Badge>
        <Badge>{m.speed}</Badge>
        {typeof m.workers === 'number' && <Badge>{m.workers} worker{m.workers === 1 ? '' : 's'}</Badge>}
        {typeof m.etaSec === 'number' && m.etaSec > 0 && <Badge>wait ~{formatWait(m.etaSec)}</Badge>}
        {m.note && <Badge>{m.note}</Badge>}
      </div>
    </div>
  );
}
