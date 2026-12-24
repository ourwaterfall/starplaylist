/**
 * The AI tab (2026-12-24, the user: "a powerful and completely free, no usage/quota limits AI agent
 * and chat that can do anything"). A chat with an agent that runs on this device (WebLLM on WebGPU,
 * transformers.js on WASM): no key, no quota, no cost. It changes style settings, switches styles,
 * imports audio, listens to the song (local Whisper), fixes lyric words / missing words / timing,
 * exports captions, makes thumbnails, guesses the song and looks things up on free public sources.
 * Every project change is a proposal with an Apply button (and Undo).
 *
 * Lazy-loaded (React.lazy in App.tsx): none of this, and none of the model runtimes, is in the
 * main bundle; the runtimes come from jsDelivr only when a model is used.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Bot, Check, Cpu, Download, FileText, Image as ImageIcon, Loader2, Music, Search, Send, Settings2, Sparkles, Square, Trash2, Undo2, Upload, Wand2, X } from 'lucide-react';
import type { LyricAnimationStyle, LyricLine, LyricProject, LyricStyleConfig } from '../../types/studio';
import { ANIMATION_STYLES } from '../../data/presets';
import { presetDefaults } from '../../utils/styleSettings';
import { createSafeId, shiftAllLines, stretchAllLines } from '../../utils/lyrics';
import { saveOrShareFile } from '../../utils/saveFile';
import { getLocalWhisperModel, setLocalWhisperModel, transcribeLocally, localWhisperSupported } from '../../utils/localWhisper';
import { linesFromTranscript } from '../../utils/lyricAlign';
import { buildSystemPrompt, parseAgentReply, retryHint, TOOL_SPECS, type ToolName } from '../../utils/agent/toolProtocol';
import {
  buildCatalog,
  customModelFromId,
  deviceFit,
  filterCatalog,
  formatMB,
  recommendChatModel,
  CURATED_TRANSFORMERS,
  IMAGE_MODEL_ID,
  type CatalogModel,
  type DeviceInfo,
  type FitVerdict,
  type ModelKind,
  type WebLlmRecord,
} from '../../utils/agent/modelCatalog';
import { applyLyricsChanges, diffLyrics, diffSummary, type LineChange } from '../../utils/agent/lyricsDiff';
import { alignLinesToHeard, buildImprovePrompt, chunk, closestOfficialLine, heardForLine, missingLineCandidates, parseImproveReply, proposedTexts, type HeardWord, type ImproveItem } from '../../utils/agent/lyricsAgent';
import { buildCaptionFile, normalizeCaptionFormat } from '../../utils/agent/captions';
import { inverseStylePatch, matchStyle, settingHints, summarizeStyle, validateStylePatch, type StyleChange } from '../../utils/agent/styleTools';
import { guessSongFromLyrics, lrclibSearch, webLookup, type LookupResult, type SongGuess } from '../../utils/agent/webLookup';
import { canvasToBlob, capturePreviewFrame, renderThumbnail, thumbnailSize } from '../../utils/agent/thumbnail';
import * as llm from '../../utils/agent/localLlmClient';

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
  /** Decodes the project's audio (same path the app's AI features use). */
  loadAudio: () => Promise<{ audioBuffer?: AudioBuffer; durationSec: number }>;
  /** The app's full "AI: find song + sync" (Shazam / LRCLIB / server models). */
  onRunFindSong?: () => void;
  onToast?: (text: string, tone?: 'info' | 'error') => void;
}

/* ------------------------------------------------------------------------------------------ */
/* Saved settings                                                                              */
/* ------------------------------------------------------------------------------------------ */

const PREFS_KEY = 'starplaylist.aiAgent.v1';
interface AgentPrefs {
  modelId: string;
  temperature: number;
  contextWindow: number;
  maxTokens: number;
  useGemini: boolean;
  custom: CatalogModel[];
}
const DEFAULT_PREFS: AgentPrefs = { modelId: '', temperature: 0.3, contextWindow: 4096, maxTokens: 512, useGemini: false, custom: [] };
function loadPrefs(): AgentPrefs {
  try {
    const raw = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') as Partial<AgentPrefs>;
    return { ...DEFAULT_PREFS, ...raw, custom: Array.isArray(raw.custom) ? raw.custom : [] };
  } catch {
    return DEFAULT_PREFS;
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
  | { type: 'models'; models: CatalogModel[] }
  | { type: 'needModel'; model: CatalogModel | null };

interface ChatItem {
  id: string;
  role: 'user' | 'assistant' | 'tool';
  text: string;
  card?: Card;
  pending?: boolean;
  error?: boolean;
}

const uid = () => Math.random().toString(36).slice(2, 10);
const shortName = (id: string) => (id.includes('/') ? id.split('/').pop()! : id);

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

function Switch({ label, hint, checked, onChange, testId }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} data-testid={testId} onClick={() => onChange(!checked)} className="ui-switch-row w-full min-h-11 py-1.5 flex items-center justify-between gap-3 text-left rounded-md">
      <span className="min-w-0">
        <span className="block text-xs font-medium text-[var(--text-secondary)]">{label}</span>
        {hint && <span className="block text-[10.5px] leading-snug text-[var(--text-muted)]">{hint}</span>}
      </span>
      <span aria-hidden="true" className="ui-switch" data-on={checked ? 'true' : 'false'}>
        <span className="ui-switch-fill" />
        <span className="ui-switch-knob" />
      </span>
    </button>
  );
}

const FIT_LABEL: Record<FitVerdict, string> = { fits: 'Fits this device', tight: 'Tight fit', 'too-big': 'Too big here', unsupported: 'Needs WebGPU / f16' };
const FIT_CLASS: Record<FitVerdict, string> = {
  fits: 'text-[var(--success)] border-[color-mix(in_srgb,var(--success)_40%,transparent)]',
  tight: 'text-[var(--accent)] border-[color-mix(in_srgb,var(--accent)_40%,transparent)]',
  'too-big': 'text-[var(--danger)] border-[color-mix(in_srgb,var(--danger)_40%,transparent)]',
  unsupported: 'text-[var(--text-muted)] border-[var(--border-subtle)]',
};

function Badge({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return <span className={`inline-flex items-center h-5 px-1.5 rounded-full border text-[10px] leading-none whitespace-nowrap ${className || 'border-[var(--border-subtle)] text-[var(--text-muted)]'}`}>{children}</span>;
}

const btn = 'ui-btn ui-btn-pill !min-h-8 !h-8 !px-3 !text-xs';

/* ------------------------------------------------------------------------------------------ */
/* Panel                                                                                       */
/* ------------------------------------------------------------------------------------------ */

export default function AiAgentPanel(props: AiAgentPanelProps) {
  const { project } = props;
  const [tab, setTab] = useState<Tab>('chat');
  const [prefs, setPrefsState] = useState<AgentPrefs>(() => loadPrefs());
  const setPrefs = useCallback((patch: Partial<AgentPrefs>) => {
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

  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [webllmList, setWebllmList] = useState<WebLlmRecord[]>([]);
  const [catalogError, setCatalogError] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [cached, setCached] = useState<Record<string, boolean>>({});
  const [storage, setStorage] = useState<{ usedMB: number; quotaMB: number } | null>(null);
  const [loadedId, setLoadedId] = useState('');
  const [loading, setLoading] = useState<{ id: string; pct: number; text: string } | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const stopRef = useRef(false);
  /** A message typed before any model was loaded: sent once one is. */
  const pendingRef = useRef('');
  const transcriptRef = useRef<{ projectId: string; mediaKey: string; words: HeardWord[]; text: string } | null>(null);
  const projectRef = useRef(project);
  projectRef.current = project;
  const listRef = useRef<HTMLDivElement | null>(null);

  const catalog = useMemo(() => buildCatalog(webllmList, prefs.custom), [webllmList, prefs.custom]);
  // on a WebGPU device, wait for the live WebLLM list before recommending (else a slower ONNX pick flashes up)
  const recommended = useMemo(() => {
    if (!device) return null;
    if (device.webgpu && !webllmList.length && !catalogError) return null;
    return recommendChatModel(catalog, device);
  }, [catalog, device, webllmList.length, catalogError]);
  const chosen = useMemo(() => catalog.find((m) => m.id === prefs.modelId) || recommended, [catalog, prefs.modelId, recommended]);

  useEffect(() => {
    let alive = true;
    void llm.detectDevice().then((d) => alive && setDevice(d));
    void llm.storageEstimate().then((s) => alive && setStorage(s));
    return () => {
      alive = false;
    };
  }, []);

  const refreshCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError('');
    try {
      const custom = prefs.custom.filter((m) => m.custom).map((m) => ({ model: m.custom!.model, model_id: m.id, model_lib: m.custom!.model_lib, vram_required_MB: m.vramMB }));
      if (custom.length) await llm.setCustomWebLlmModels(custom);
      setWebllmList(await llm.fetchWebLlmCatalog());
    } catch (err) {
      setCatalogError(`Could not load the WebLLM model list${err instanceof Error && /fetch|network|import/i.test(err.message) ? ' (offline or blocked)' : ''}. The ONNX models below still work.`);
    } finally {
      setCatalogLoading(false);
    }
  }, [prefs.custom]);

  // the catalog is read the first time the Models tab (or a model) is needed
  const catalogAsked = useRef(false);
  useEffect(() => {
    if (catalogAsked.current) return;
    if (tab === 'models' || device?.webgpu) {
      catalogAsked.current = true;
      void refreshCatalog();
    }
  }, [tab, device, refreshCatalog]);

  const refreshCached = useCallback(async (models: CatalogModel[]) => {
    try {
      const res = await llm.cachedModels(models.filter((m) => m.kind === 'chat').map((m) => ({ runtime: m.runtime, modelId: m.id })));
      setCached((c) => ({ ...c, ...res }));
      setStorage(await llm.storageEstimate());
    } catch {
      /* cache API blocked */
    }
  }, []);

  useEffect(() => {
    if (tab !== 'models' || !catalog.length) return;
    const ids = catalog.filter((m) => m.kind === 'chat' && (m.runtime === 'transformers' || (device ? deviceFit(m, device) !== 'unsupported' : false)));
    void refreshCached(ids);
  }, [tab, catalog, device, refreshCached]);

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

  /* ---------------------------------------------------------------- models ---------------- */

  const ensureModel = useCallback(
    async (m: CatalogModel | null): Promise<boolean> => {
      if (!m) return false;
      if (loadedId === m.id) return true;
      setLoading({ id: m.id, pct: 0, text: 'Starting…' });
      try {
        await llm.loadModel(m.runtime, m.id, (p) => setLoading({ id: m.id, pct: p.pct, text: p.text }), m.runtime === 'webllm' ? Math.min(prefs.contextWindow, m.contextWindow || 4096) : undefined);
        setLoadedId(m.id);
        setCached((c) => ({ ...c, [m.id]: true }));
        if (prefs.modelId !== m.id) setPrefs({ modelId: m.id });
        void llm.storageEstimate().then(setStorage);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        props.onToast?.(`Could not start ${m.id}: ${msg.slice(0, 140)}`, 'error');
        llm.resetLlmWorker();
        setLoadedId('');
        return false;
      } finally {
        setLoading(null);
      }
    },
    [loadedId, prefs.contextWindow, prefs.modelId, setPrefs, props]
  );

  const removeModel = useCallback(
    async (m: CatalogModel) => {
      try {
        if (m.kind === 'image') await llm.deleteImageModel();
        else await llm.deleteModel(m.runtime === 'webllm' ? 'webllm' : 'transformers', m.id);
        if (loadedId === m.id) setLoadedId('');
        setCached((c) => ({ ...c, [m.id]: false }));
        setStorage(await llm.storageEstimate());
        props.onToast?.(`Deleted ${m.id} from this device`);
      } catch (err) {
        props.onToast?.(`Could not delete: ${err instanceof Error ? err.message : err}`, 'error');
      }
    },
    [loadedId, props]
  );

  /* ---------------------------------------------------------------- model calls ----------- */

  const callModel = useCallback(
    async (messages: llm.ChatMessage[], onToken?: (t: string) => void, temperature = prefs.temperature): Promise<string> => {
      if (prefs.useGemini) {
        try {
          const r = await fetch('/api/agent-chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages, temperature }) });
          const j = (await r.json()) as { text?: string; error?: string };
          if (r.ok && j.text) {
            onToken?.(j.text);
            return j.text;
          }
          if (!loadedId) throw new Error(j.error || 'Gemini is not available right now');
        } catch (err) {
          if (!loadedId) throw err;
        }
      }
      if (!loadedId) throw new Error('NO_MODEL');
      return llm.chatStream(messages, { temperature, maxTokens: prefs.maxTokens, onToken });
    },
    [prefs.useGemini, prefs.temperature, prefs.maxTokens, loadedId]
  );

  const haveBrain = Boolean(loadedId) || prefs.useGemini;

  /* ---------------------------------------------------------------- audio / Whisper ------- */

  const ensureTranscript = useCallback(async (): Promise<{ words: HeardWord[]; text: string }> => {
    const p = projectRef.current;
    const key = `${p.mediaId || ''}|${p.durationSec}|${getLocalWhisperModel()}`;
    if (transcriptRef.current && transcriptRef.current.projectId === p.id && transcriptRef.current.mediaKey === key) return transcriptRef.current;
    if (!props.hasLocalMedia) throw new Error('This project has no audio on this device yet. Import the song first.');
    if (!localWhisperSupported()) throw new Error('This browser cannot run the on-device listener.');
    setStatus('Preparing audio…');
    const audio = await props.loadAudio();
    if (!audio.audioBuffer) throw new Error('Could not decode the song audio.');
    const dur = audio.audioBuffer.duration;
    const words: HeardWord[] = [];
    // in 2-minute parts so a phone never holds a whole song's samples at 16 kHz twice
    const part = 120;
    for (let s = 0; s < dur; s += part) {
      if (stopRef.current) throw new Error('Stopped');
      const e = Math.min(dur, s + part + 1);
      const parsed = await transcribeLocally({
        audioBuffer: audio.audioBuffer,
        startSec: s,
        endSec: e,
        language: p.language,
        title: p.title,
        artist: p.artist,
        onProgress: (label) => setStatus(`${label}${dur > part ? ` (part ${Math.floor(s / part) + 1} of ${Math.ceil(dur / part)})` : ''}`),
      }).catch((err: unknown) => {
        if (err instanceof Error && /heard no sung words/i.test(err.message)) return null;
        throw err;
      });
      for (const l of parsed?.lines || []) for (const w of l.words || []) if (w.start < part || e >= dur) words.push({ text: w.text, start: w.start + s, end: w.end + s });
    }
    words.sort((a, b) => a.start - b.start);
    const t = { projectId: p.id, mediaKey: key, words, text: words.map((w) => w.text).join(' ') };
    transcriptRef.current = t;
    setStatus('');
    return t;
  }, [props]);

  /* ---------------------------------------------------------------- tools ----------------- */

  const styleOptions = useMemo(() => ANIMATION_STYLES.map((s) => ({ id: s.id, label: s.label })), []);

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
          if (!t.words.length) return { result: 'Whisper heard no sung words in this song.' };
          const lines = p.lyrics;
          const dur = p.durationSec || (t.words.length ? t.words[t.words.length - 1].end + 2 : 0);
          if (!lines.some((l) => l.text.trim())) {
            const heardLines = linesFromTranscript(t.words);
            const changes = diffLyrics([], heardLines.map((l) => l.text));
            return {
              result: `the project had no lyrics; proposed ${heardLines.length} lines from what Whisper heard. The user must tap Apply.`,
              card: { type: 'lyrics', title: `${heardLines.length} lines heard on this device`, changes, build: () => heardLines.map((l) => ({ id: createSafeId('line'), text: l.text, start: l.start, end: l.end, words: l.words })), state: 'pending' },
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
              /* offline: Whisper only */
            }
          }
          const edits = new Map<number, string>();
          if (haveBrain) {
            const all: ImproveItem[] = lines
              .map((l, i) => ({ i, text: l.text, heard: heardForLine(t.words, l).map((w) => w.text).join(' '), official: official.length ? closestOfficialLine(l.text, official) : undefined, locked: l.locked }))
              .filter((x) => x.text.trim() && !x.locked)
              .map(({ locked: _l, ...x }) => x);
            const batches = chunk(all, 8);
            for (let b = 0; b < batches.length; b++) {
              if (stopRef.current) break;
              setStatus(`Checking lyrics ${b + 1} of ${batches.length}…`);
              const reply = await callModel(
                [
                  { role: 'system', content: 'You are a careful lyric editor. You reply with JSON only.' },
                  { role: 'user', content: buildImprovePrompt(batches[b], String(args.instructions || '')) },
                ],
                undefined,
                0.1
              ).catch(() => '');
              for (const [i, text] of parseImproveReply(reply, batches[b])) edits.set(i, text);
            }
            setStatus('');
          }
          const missing = missingLineCandidates(lines, t.words);
          const texts = proposedTexts(lines, edits, missing);
          const changes = diffLyrics(lines.map((l) => l.text), texts);
          const s = diffSummary(changes);
          if (!s.edited && !s.added && !s.removed) return { result: `checked ${lines.length} lines against what Whisper heard${official.length ? ' and the LRCLIB lyrics' : ''}: nothing to fix.` };
          const hints = new Map(missing.map((m) => [m.text, { start: m.start, end: m.end }]));
          return {
            result: `proposed ${s.edited} edited lines and ${s.added} missing lines (${s.wordsChanged} words). The user must review and tap Apply.${haveBrain ? '' : ' (No AI model loaded: only missing lines were checked.)'}`,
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
          if (!r.matched) return { result: 'none of the lyric words were heard by Whisper; timing not changed. Try improve_lyrics first.' };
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
          const card = await makeThumb({ title, subtitle, lyric, aiPrompt: args.prompt ? String(args.prompt) : undefined, background: capturePreviewFrame() });
          return { result: `made a ${card.title} thumbnail from the current video frame. The user can download it${args.prompt ? ' or tap "AI background" to draw the picture on this device' : ''}.`, card };
        }
        case 'identify_song': {
          const t = await ensureTranscript();
          if (t.words.length < 6) return { result: 'Whisper heard too few words to search the lyrics.' };
          setStatus('Searching LRCLIB…');
          const guesses = await guessSongFromLyrics(t.text, p.durationSec);
          setStatus('');
          const note = guesses.length ? 'A guess from the words heard on this device, matched against LRCLIB lyrics.' : 'No lyrics on LRCLIB matched what was heard.';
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
          const d = device || { webgpu: false, shaderF16: false, memoryGB: null, mobile: true };
          const list = filterCatalog(catalog.length ? catalog : [...CURATED_TRANSFORMERS], { query: String(args.query || ''), kind: 'chat', fitsOnly: true }, d).slice(0, 6);
          return { result: `${list.length} chat models fit this device; recommended ${recommended?.id || 'none'}.`, card: { type: 'models', models: list } };
        }
      }
      return { result: 'unknown tool' };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [ensureTranscript, haveBrain, callModel, styleOptions, device, catalog, recommended]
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

  /* ---------------------------------------------------------------- the agent loop -------- */

  const send = useCallback(
    async (text: string) => {
      const msg = text.trim();
      if (!msg || busy) return;
      setInput('');
      push({ role: 'user', text: msg });
      if (!haveBrain) {
        pendingRef.current = msg;
        push({ role: 'assistant', text: recommended ? `To chat I need a free on-device model. ${shortName(recommended.id)} fits this device (about ${formatMB(recommended.downloadMB)} to download once, then it works offline with no limits).` : 'Checking what this device can run…', card: { type: 'needModel', model: recommended } });
        return;
      }
      setBusy(true);
      stopRef.current = false;
      const p = projectRef.current;
      const sys = buildSystemPrompt({
        projectTitle: p.title,
        projectArtist: p.artist,
        styleLabel: ANIMATION_STYLES.find((s) => s.id === p.style.animationStyle)?.label || p.style.animationStyle,
        lineCount: p.lyrics.length,
        durationSec: p.durationSec,
        hasAudio: props.hasLocalMedia,
        settingHints: settingHints(p.style),
        styleNames: ANIMATION_STYLES.map((s) => s.label),
      });
      // the last few turns as plain text (small context windows)
      const history: llm.ChatMessage[] = items
        .filter((x) => (x.role === 'user' || x.role === 'assistant') && x.text && !x.pending && !x.error)
        .slice(-6)
        .map((x) => ({ role: x.role as 'user' | 'assistant', content: x.text.slice(0, 400) }));
      const convo: llm.ChatMessage[] = [{ role: 'system', content: sys }, ...history, { role: 'user', content: msg }];
      let retried = false;
      try {
        for (let step = 0; step < 5; step++) {
          if (stopRef.current) break;
          const bubble = push({ role: 'assistant', text: '', pending: true });
          let streamed = '';
          const reply = await callModel(convo, (t) => {
            streamed += t;
            const shown = streamed.trimStart();
            patchItem(bubble, { text: shown.startsWith('{') || shown.startsWith('```') || shown.startsWith('<think') ? '' : shown });
          });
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
          convo.push({ role: 'assistant', content: JSON.stringify({ tool: parsed.tool, args: parsed.args }) }, { role: 'user', content: `Tool result (${parsed.tool}): ${out.result.slice(0, 900)}\nNow reply with {"final": "..."} for the user, or call another tool.` });
        }
      } catch (err) {
        const m = err instanceof Error ? err.message : String(err);
        push({ role: 'assistant', text: m === 'NO_MODEL' ? 'Load a model first (Models tab).' : `Something went wrong: ${m}`, error: true });
        if (/out of memory|device lost|crash/i.test(m)) {
          llm.resetLlmWorker();
          setLoadedId('');
        }
      } finally {
        setBusy(false);
        setStatus('');
        setItems((xs) => xs.filter((x) => !(x.pending && x.role === 'assistant' && !x.text)).map((x) => (x.pending ? { ...x, pending: false } : x)));
      }
    },
    [busy, haveBrain, recommended, props.hasLocalMedia, items, push, patchItem, callModel, runTool]
  );

  useEffect(() => {
    if (!loadedId || !pendingRef.current || busy) return;
    const m = pendingRef.current;
    pendingRef.current = '';
    setItems((xs) => xs.filter((x) => !(x.role === 'user' && x.text === m)).filter((x) => x.card?.type !== 'needModel'));
    void send(m);
  }, [loadedId, busy, send]);

  /** Quick actions call a tool straight away (no model needed for most). */
  const quick = useCallback(
    async (tool: ToolName, args: Record<string, unknown>, label: string) => {
      if (busy) return;
      setBusy(true);
      stopRef.current = false;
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
      }
    },
    [busy, push, patchItem, runTool]
  );

  const stop = useCallback(() => {
    stopRef.current = true;
    void llm.abortChat();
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

  const fitOf = (m: CatalogModel): FitVerdict => (device ? deviceFit(m, device) : 'fits');

  return (
    <div className="flex flex-col" data-testid="ai-agent-panel">
      <div className="px-3 pt-3 pb-2 space-y-2 border-b border-[var(--border-subtle)]">
        <div className="ui-seg ui-seg-ind w-full h-9" style={{ '--seg-n': 3, '--seg-i': ['chat', 'models', 'settings'].indexOf(tab), display: 'flex' } as React.CSSProperties} role="tablist" aria-label="AI sections">
          <span className="ui-seg-puck" aria-hidden="true" />
          {(
            [
              ['chat', 'Chat', Bot],
              ['models', 'Models', Cpu],
              ['settings', 'Settings', Settings2],
            ] as const
          ).map(([id, label, Icon]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} data-testid={`ai-tab-${id}`} onClick={() => setTab(id)} className="flex-1 min-w-0 inline-flex items-center justify-center gap-1 !text-xs">
              <Icon className="w-3.5 h-3.5" aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
        <ModelStatusLine device={device} chosen={chosen} loadedId={loadedId} loading={loading} useGemini={prefs.useGemini} onLoad={() => void ensureModel(chosen)} />
      </div>

      {tab === 'chat' && (
        <>
          <div ref={listRef} className="px-3 py-3 space-y-2.5 min-h-[180px]" aria-live="polite" data-testid="ai-chat-list">
            {items.length === 0 && (
              <div className="text-[12px] leading-relaxed text-[var(--text-muted)] space-y-2" data-testid="ai-chat-empty">
                <p className="text-[var(--text-secondary)] font-medium flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" /> Free AI that runs on this device
                </p>
                <p>No account, no key, no limits. Ask me to change the look (“make the text bigger and gold”), fix the lyrics, re-time the words, make captions or a thumbnail, or find the song.</p>
              </div>
            )}
            {items.map((it) => (
              <ChatRow key={it.id} item={it} onApply={applyCard} onUndo={undoCard} onUpload={props.onOpenImport} onLoadModel={(m) => void ensureModel(m)} onOpenModels={() => setTab('models')}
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
                  if (c?.type !== 'thumbnail') return;
                  setBusy(true);
                  try {
                    const blob = await llm.generateImage(`${c.aiPrompt || `album cover art for the song ${c.title}`}, cinematic, high detail, no text`, (pr) => setStatus(pr.text || `Drawing… ${pr.pct}%`));
                    const img = await createImageBitmap(blob);
                    const next = await makeThumb({ title: c.title, subtitle: c.subtitle, lyric: c.lyric, aiPrompt: c.aiPrompt, background: img });
                    patchItem(it.id, { card: next });
                  } catch (err) {
                    props.onToast?.(`AI picture failed: ${err instanceof Error ? err.message : err}`, 'error');
                  } finally {
                    setBusy(false);
                    setStatus('');
                  }
                }}
                canAiImage={Boolean(device?.webgpu && device.shaderF16)}
              />
            ))}
            {status && (
              <p className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5" data-testid="ai-status">
                <Loader2 className="w-3 h-3 animate-spin" /> {status}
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
          device={device}
          catalog={catalog}
          recommended={recommended}
          cached={cached}
          storage={storage}
          loadedId={loadedId}
          loading={loading}
          chosenId={chosen?.id || ''}
          catalogLoading={catalogLoading}
          catalogError={catalogError}
          fitOf={fitOf}
          onUse={(m) => {
            if (m.kind === 'speech') {
              setLocalWhisperModel(m.id);
              transcriptRef.current = null;
              props.onToast?.(`${m.id.split('/')[1]} will listen to your songs (downloads on first use)`);
              setPrefsState((x) => ({ ...x }));
              return;
            }
            if (m.kind === 'image') {
              props.onToast?.('The image model is used by “Thumbnail → AI background”.');
              return;
            }
            void ensureModel(m);
          }}
          onDelete={(m) => void removeModel(m)}
          onAddCustom={(id, lib) => {
            const m = customModelFromId(id, webllmList, lib || undefined);
            if (!m) {
              props.onToast?.('Use a Hugging Face id like owner/Model-1B-q4f16_1-MLC (MLC needs a model library URL unless it matches a built-in model).', 'error');
              return;
            }
            setPrefs({ custom: [...prefs.custom.filter((c) => c.id !== m.id), m] });
            if (m.custom) void llm.setCustomWebLlmModels([...prefs.custom, m].filter((c) => c.custom).map((c) => ({ model: c.custom!.model, model_id: c.id, model_lib: c.custom!.model_lib, vram_required_MB: c.vramMB })));
            props.onToast?.(`Added ${m.id}`);
          }}
          onRemoveCustom={(m) => setPrefs({ custom: prefs.custom.filter((c) => c.id !== m.id) })}
          whisperId={getLocalWhisperModel()}
          customIds={new Set(prefs.custom.map((c) => c.id))}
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
            <span className="text-[11px] text-[var(--text-muted)]">Context length (memory per chat)</span>
            <select className="ui-field w-full !h-9 text-xs" value={prefs.contextWindow} onChange={(e) => setPrefs({ contextWindow: Number(e.target.value) })} aria-label="Context length">
              {[1024, 2048, 4096, 8192].map((n) => (
                <option key={n} value={n}>
                  {n.toLocaleString()} tokens{n === 4096 ? ' (default)' : n <= 2048 ? ' (less memory)' : ' (needs more memory)'}
                </option>
              ))}
            </select>
            <span className="block text-[10.5px] text-[var(--text-muted)]">Applies the next time a model starts.</span>
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] text-[var(--text-muted)]">Longest reply</span>
            <select className="ui-field w-full !h-9 text-xs" value={prefs.maxTokens} onChange={(e) => setPrefs({ maxTokens: Number(e.target.value) })} aria-label="Longest reply">
              {[256, 512, 1024, 2048].map((n) => (
                <option key={n} value={n}>
                  {n} tokens
                </option>
              ))}
            </select>
          </label>
          <Switch
            label="Use Gemini when available"
            hint="Off by default. When on, chat goes to the app's Gemini (free tier, has daily limits) and falls back to the on-device model."
            checked={prefs.useGemini}
            onChange={(v) => setPrefs({ useGemini: v })}
            testId="ai-use-gemini"
          />
          <div className="space-y-2 pt-3 border-t border-[var(--border-subtle)]">
            <button type="button" className={`${btn} ui-btn-secondary`} onClick={() => void llm.unloadModel().then(() => setLoadedId(''))} disabled={!loadedId}>
              Free memory (unload model)
            </button>
            <button
              type="button"
              className={`${btn} ui-btn-danger ml-2`}
              onClick={async () => {
                const ids = Object.entries(cached).filter(([, v]) => v).map(([k]) => k);
                for (const id of ids) {
                  const m = catalog.find((x) => x.id === id);
                  if (m) await llm.deleteModel(m.runtime, m.id).catch(() => undefined);
                }
                await llm.deleteImageModel().catch(() => undefined);
                setCached({});
                setLoadedId('');
                setStorage(await llm.storageEstimate());
                props.onToast?.('Deleted the downloaded chat and image models from this device');
              }}
            >
              Delete downloaded models
            </button>
            {storage && <p className="text-[10.5px] text-[var(--text-muted)]">This site uses {formatMB(storage.usedMB)} of {formatMB(storage.quotaMB)} available storage.</p>}
          </div>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------ */

function ModelStatusLine(p: { device: DeviceInfo | null; chosen: CatalogModel | null; loadedId: string; loading: { id: string; pct: number; text: string } | null; useGemini: boolean; onLoad: () => void }) {
  if (!p.device) return <p className="text-[11px] text-[var(--text-muted)]">Checking this device…</p>;
  if (p.loading)
    return (
      <div className="space-y-1" data-testid="ai-model-progress">
        <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
          <span className="truncate">{p.loading.text || `Loading ${p.loading.id}`}</span>
          <span className="font-mono-time shrink-0 ml-2">{p.loading.pct}%</span>
        </div>
        <div className="h-1.5 rounded-full bg-[var(--bg-raised)] overflow-hidden">
          <div className="h-full bg-[var(--accent)] transition-[width]" style={{ width: `${p.loading.pct}%` }} />
        </div>
      </div>
    );
  return (
    <div className="flex items-center justify-between gap-2 text-[11px]" data-testid="ai-model-status">
      <span className="min-w-0 truncate text-[var(--text-muted)]">
        {p.loadedId ? (
          <>
            <Check className="inline w-3 h-3 text-[var(--success)] mr-1" />
            {p.loadedId}
          </>
        ) : !p.device.webgpu ? (
          <>
            <AlertTriangle className="inline w-3 h-3 text-[var(--accent)] mr-1" />
            No WebGPU here: small models run on the CPU (slower).
          </>
        ) : (
          `Model: ${p.chosen?.id || '—'}${p.useGemini ? ' · Gemini on' : ''}`
        )}
      </span>
      {!p.loadedId && p.chosen && (
        <button type="button" onClick={p.onLoad} className={`${btn} ui-btn-primary shrink-0`} data-testid="ai-load-model">
          <Download className="w-3 h-3" /> {formatMB(p.chosen.downloadMB)}
        </button>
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
  onLoadModel: (m: CatalogModel) => void;
  onOpenModels: () => void;
  onUseGuess: (g: SongGuess, i: number) => void;
  onUndoGuess: () => void;
  onRunFindSong?: () => void;
  onAiBackground: () => void;
  canAiImage: boolean;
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
          <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
            {item.pending ? <Loader2 className="w-3 h-3 animate-spin" /> : item.error ? <AlertTriangle className="w-3 h-3" /> : <Wand2 className="w-3 h-3 text-[var(--accent)]" />}
            <span className="truncate">{item.text}</span>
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
            {p.canAiImage && (
              <button type="button" className={`${btn} ui-btn-secondary`} onClick={p.onAiBackground} title="Draws a picture on this device with Janus-Pro-1B (about 1.9 GB the first time)">
                <ImageIcon className="w-3 h-3" /> AI background (beta)
              </button>
            )}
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
            <div key={m.id} className="flex items-center justify-between gap-2">
              <span className="truncate">{m.id}</span>
              <span className="text-[var(--text-muted)] shrink-0">{formatMB(m.downloadMB)}</span>
            </div>
          ))}
          <button type="button" onClick={p.onOpenModels} className={`${btn} ui-btn-ghost !px-0`}>
            Open the full model list
          </button>
        </div>
      );
    case 'needModel':
      return (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {c.model && (
            <button type="button" onClick={() => p.onLoadModel(c.model!)} className={`${btn} ui-btn-primary`} data-testid="ai-need-model-load">
              <Download className="w-3 h-3" /> Download {formatMB(c.model.downloadMB)} & start
            </button>
          )}
          <button type="button" onClick={p.onOpenModels} className={`${btn} ui-btn-ghost`}>
            Pick another model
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

function ModelsView(p: {
  device: DeviceInfo | null;
  catalog: CatalogModel[];
  recommended: CatalogModel | null;
  cached: Record<string, boolean>;
  storage: { usedMB: number; quotaMB: number } | null;
  loadedId: string;
  loading: { id: string; pct: number } | null;
  chosenId: string;
  catalogLoading: boolean;
  catalogError: string;
  fitOf: (m: CatalogModel) => FitVerdict;
  onUse: (m: CatalogModel) => void;
  onDelete: (m: CatalogModel) => void;
  onAddCustom: (id: string, lib: string) => void;
  onRemoveCustom: (m: CatalogModel) => void;
  whisperId: string;
  customIds: Set<string>;
}) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<ModelKind | 'all'>('chat');
  const [fitsOnly, setFitsOnly] = useState(true);
  const [limit, setLimit] = useState(40);
  const [customId, setCustomId] = useState('');
  const [customLib, setCustomLib] = useState('');
  const d = p.device || { webgpu: false, shaderF16: false, memoryGB: null, mobile: true };
  const list = useMemo(() => filterCatalog(p.catalog.length ? p.catalog : CURATED_TRANSFORMERS, { query, kind, fitsOnly }, d), [p.catalog, query, kind, fitsOnly, d]);
  return (
    <div className="p-3 space-y-3" data-testid="ai-models">
      <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap gap-1.5" data-testid="ai-device-info">
        <Badge className={d.webgpu ? 'text-[var(--success)] border-[color-mix(in_srgb,var(--success)_40%,transparent)]' : 'text-[var(--danger)] border-[color-mix(in_srgb,var(--danger)_40%,transparent)]'}>{d.webgpu ? 'WebGPU ✓' : 'No WebGPU'}</Badge>
        {d.webgpu && <Badge>{d.shaderF16 ? 'f16 ✓' : 'no f16 (q4f32 builds)'}</Badge>}
        <Badge>{d.memoryGB ? `${d.memoryGB}+ GB RAM` : 'RAM unknown'}</Badge>
        {p.storage && p.storage.usedMB >= 1 && <Badge>{formatMB(p.storage.usedMB)} stored</Badge>}
      </div>
      {!d.webgpu && (
        <p className="text-[11px] leading-snug text-[var(--text-secondary)] rounded-lg border border-[var(--border-subtle)] p-2" data-testid="ai-no-webgpu">
          This browser has no WebGPU, so the fast WebLLM models can't run here. The small ONNX models still work on the CPU (slower). On Android, use an up-to-date Chrome for WebGPU.
        </p>
      )}
      {p.recommended && (
        <div className="rounded-xl border border-[color-mix(in_srgb,var(--accent)_30%,var(--border-subtle))] p-2.5 space-y-1" data-testid="ai-recommended">
          <p className="text-[10px] uppercase tracking-wide text-[var(--accent)]">Recommended for this device</p>
          <ModelRow m={p.recommended} {...p} />
        </div>
      )}
      <div className="space-y-2">
        <input className="ui-field w-full !h-9 text-xs" placeholder="Search models (qwen, llama, whisper…)" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search models" />
        <div className="flex flex-wrap gap-1.5">
          {(['chat', 'speech', 'image', 'all'] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`ui-chip h-7 px-2.5 rounded-full border text-[11px] ${kind === k ? 'border-[var(--accent)] text-[var(--accent)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'}`}>
              {k === 'chat' ? 'Chat' : k === 'speech' ? 'Lyrics (Whisper)' : k === 'image' ? 'Images' : 'All'}
            </button>
          ))}
        </div>
        <Switch label="Only models that fit this device" checked={fitsOnly} onChange={setFitsOnly} />
      </div>
      {p.catalogLoading && (
        <p className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5">
          <Loader2 className="w-3 h-3 animate-spin" /> Reading the latest WebLLM model list…
        </p>
      )}
      {p.catalogError && <p className="text-[11px] text-[var(--danger)]">{p.catalogError}</p>}
      <p className="text-[10.5px] text-[var(--text-muted)]">
        {list.length} models · all free and unlimited, downloaded once to this device. Sizes are approximate.
      </p>
      <div className="space-y-1.5" data-testid="ai-model-list">
        {list.slice(0, limit).map((m) => (
          <div key={m.id} className="rounded-xl border border-[var(--border-subtle)] p-2">
            <ModelRow m={m} {...p} />
          </div>
        ))}
        {list.length > limit && (
          <button type="button" className={`${btn} ui-btn-ghost w-full`} onClick={() => setLimit((l) => l + 60)}>
            Show more ({list.length - limit})
          </button>
        )}
      </div>
      <div className="space-y-1.5 pt-3 border-t border-[var(--border-subtle)]">
        <p className="text-xs font-medium text-[var(--text-secondary)]">Add a model from Hugging Face</p>
        <input className="ui-field w-full !h-9 text-xs" placeholder="owner/Model-1B-Instruct-q4f16_1-MLC or an ONNX repo" value={customId} onChange={(e) => setCustomId(e.target.value)} aria-label="Hugging Face model id" />
        <input className="ui-field w-full !h-9 text-xs" placeholder="MLC model library .wasm URL (optional)" value={customLib} onChange={(e) => setCustomLib(e.target.value)} aria-label="Model library URL" />
        <button
          type="button"
          className={`${btn} ui-btn-secondary`}
          disabled={!customId.trim()}
          onClick={() => {
            p.onAddCustom(customId.trim(), customLib.trim());
            setCustomId('');
            setCustomLib('');
          }}
        >
          Add model
        </button>
      </div>
    </div>
  );
}

function ModelRow(p: { m: CatalogModel } & Parameters<typeof ModelsView>[0]) {
  const { m } = p;
  const fit = p.fitOf(m);
  const isLoaded = p.loadedId === m.id || (m.kind === 'speech' && p.whisperId === m.id);
  const isLoading = p.loading?.id === m.id;
  const isCached = p.cached[m.id];
  const usable = fit !== 'unsupported';
  return (
    <div className="space-y-1" data-testid="ai-model-row">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12px] font-medium text-[var(--text-primary)] break-all leading-snug">{m.id.includes('/') ? m.id.split('/')[1] : m.id}</p>
          <p className="text-[10.5px] text-[var(--text-muted)]">
            {m.family}
            {m.paramsB ? ` · ${m.paramsB < 1 ? `${Math.round(m.paramsB * 1000)}M` : `${m.paramsB}B`}` : ''} · {m.quant} · {m.runtime === 'webllm' ? 'WebLLM' : 'ONNX'}
            {m.note ? ` · ${m.note}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {(isCached || p.customIds.has(m.id)) && (
            <button type="button" aria-label={`Delete ${m.id}`} title={isCached ? 'Delete the download' : 'Remove from list'} onClick={() => (isCached ? p.onDelete(m) : p.onRemoveCustom(m))} className="ui-icon-btn w-8 h-8 inline-flex items-center justify-center text-[var(--text-muted)]">
              {isCached ? <Trash2 className="w-3.5 h-3.5" /> : <X className="w-3.5 h-3.5" />}
            </button>
          )}
          <button type="button" disabled={!usable || isLoading || isLoaded} onClick={() => p.onUse(m)} className={`${btn} ${isLoaded ? 'ui-btn-ghost' : isCached ? 'ui-btn-secondary' : 'ui-btn-primary'}`}>
            {isLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : isLoaded ? <Check className="w-3 h-3" /> : isCached ? null : <Download className="w-3 h-3" />}
            {isLoaded ? 'In use' : isCached || m.kind !== 'chat' ? 'Use' : formatMB(m.downloadMB)}
          </button>
        </div>
      </div>
      <div className="flex flex-wrap gap-1">
        <Badge className={FIT_CLASS[fit]}>{FIT_LABEL[fit]}</Badge>
        <Badge>↓ {formatMB(m.downloadMB)}</Badge>
        <Badge>RAM {formatMB(m.vramMB)}</Badge>
        <Badge>{m.speed}</Badge>
        <Badge>{m.quality}</Badge>
        {m.contextWindow > 0 && <Badge>{Math.round(m.contextWindow / 1024)}k ctx</Badge>}
        {m.id === IMAGE_MODEL_ID && <Badge>beta</Badge>}
      </div>
    </div>
  );
}
