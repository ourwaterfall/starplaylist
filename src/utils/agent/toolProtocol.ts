/**
 * The AI tab agent's tool protocol (2026-12-24, the user: "a powerful and completely free AI agent
 * and chat that can do anything"). One protocol for every free cloud model the tab uses (Gemini,
 * Pollinations, AI Horde community models): small models are bad at native function calling, and
 * one shared JSON protocol keeps a single tool layer, so the agent speaks:
 *
 *   {"tool": "set_settings", "args": {"changes": {"fontSize": 72}}}   call one tool
 *   {"final": "Done! I made the text bigger."}                         answer the user
 *
 * Plain prose (no JSON at all) counts as a final answer, so a model that forgets the protocol
 * still answers. The parser is forgiving: code fences, text around the JSON, single quotes,
 * trailing commas, `name`/`arguments` (OpenAI style) and `action`/`parameters` all parse.
 * Pure (tested in toolProtocol.test.ts).
 */

export type ToolName =
  | 'get_settings'
  | 'set_settings'
  | 'switch_style'
  | 'upload_audio'
  | 'transcribe'
  | 'improve_lyrics'
  | 'adjust_timing'
  | 'create_captions'
  | 'make_thumbnail'
  | 'identify_song'
  | 'web_lookup'
  | 'list_models';

export interface ToolSpec {
  name: ToolName;
  /** One line for the system prompt (small context windows: keep it short). */
  description: string;
  /** Argument names and their meaning, for the prompt; `?` marks optional. */
  args: Record<string, string>;
  /** Changes the project: the agent shows a proposal with Apply instead of changing it at once. */
  needsConfirm: boolean;
}

export const TOOL_SPECS: readonly ToolSpec[] = [
  { name: 'get_settings', description: 'read the current video style and its settings', args: { 'keys?': 'list of setting names to read' }, needsConfirm: false },
  { name: 'set_settings', description: 'change settings of the current style (e.g. fontSize, activeColor, glowIntensity)', args: { changes: 'object of setting name -> new value' }, needsConfirm: true },
  { name: 'switch_style', description: 'switch the video style', args: { style: 'style name or id' }, needsConfirm: true },
  { name: 'upload_audio', description: 'let the user pick a song/audio file to import', args: {}, needsConfirm: true },
  { name: 'transcribe', description: 'listen to the song (Gemini) and return the heard words', args: {}, needsConfirm: false },
  { name: 'improve_lyrics', description: 'fix misheard words and add missing words using what Gemini hears', args: { 'instructions?': 'extra notes from the user' }, needsConfirm: true },
  { name: 'adjust_timing', description: 'fix lyric timing', args: { mode: 'shift | stretch | offset | align', 'seconds?': 'for shift (+ later, - earlier)', 'factor?': 'for stretch', 'ms?': 'for offset' }, needsConfirm: true },
  { name: 'create_captions', description: 'export captions/subtitles', args: { format: 'srt | vtt | lrc | word-vtt | enhanced-lrc' }, needsConfirm: false },
  { name: 'make_thumbnail', description: 'make a cover/thumbnail image', args: { 'title?': 'big text', 'subtitle?': 'small text', 'prompt?': 'AI background picture description' }, needsConfirm: false },
  { name: 'identify_song', description: 'find the song title and artist', args: {}, needsConfirm: false },
  { name: 'web_lookup', description: 'search free public sources', args: { source: 'lrclib | wikipedia | musicbrainz', query: 'search text' }, needsConfirm: false },
  { name: 'list_models', description: 'show the free cloud AI models', args: { 'query?': 'filter' }, needsConfirm: false },
];

export const TOOL_NAMES: ReadonlySet<string> = new Set(TOOL_SPECS.map((t) => t.name));

export type AgentReply =
  | { kind: 'tool'; tool: ToolName; args: Record<string, unknown>; raw: string }
  | { kind: 'final'; text: string; raw: string }
  | { kind: 'invalid'; error: string; raw: string };

/** Aliases small models use for tool names. */
const TOOL_ALIASES: Record<string, ToolName> = {
  settings: 'get_settings',
  read_settings: 'get_settings',
  get_style: 'get_settings',
  change_settings: 'set_settings',
  update_settings: 'set_settings',
  set_style: 'set_settings',
  set_setting: 'set_settings',
  change_style: 'switch_style',
  use_style: 'switch_style',
  upload: 'upload_audio',
  import_audio: 'upload_audio',
  whisper: 'transcribe',
  fix_lyrics: 'improve_lyrics',
  improve: 'improve_lyrics',
  timing: 'adjust_timing',
  sync: 'adjust_timing',
  captions: 'create_captions',
  export_captions: 'create_captions',
  subtitles: 'create_captions',
  thumbnail: 'make_thumbnail',
  create_thumbnail: 'make_thumbnail',
  create_image: 'make_thumbnail',
  find_song: 'identify_song',
  song_id: 'identify_song',
  search: 'web_lookup',
  web_search: 'web_lookup',
  models: 'list_models',
};

export function normalizeToolName(name: unknown): ToolName | null {
  const n = String(name ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_')
    .replace(/[^a-z_]/g, '');
  if (!n) return null;
  if (TOOL_NAMES.has(n)) return n as ToolName;
  return TOOL_ALIASES[n] ?? null;
}

/** Strips a model's hidden reasoning (<think>…</think>, Qwen3 style) from what the user sees. */
export function stripThinking(text: string): string {
  return String(text || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/i, '')
    .trim();
}

/** Every balanced {...} block in the text, outermost first, in order (strings respected). */
export function findJsonObjects(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = -1;
  let inStr: string | null = null;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || (ch === "'" && depth > 0)) {
      inStr = ch;
      continue;
    }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}' && depth > 0) {
      depth--;
      if (depth === 0 && start >= 0) {
        out.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return out;
}

/** JSON.parse with the repairs small models need: single quotes, trailing commas, bare keys, smart quotes. */
export function looseJsonParse(src: string): unknown {
  try {
    return JSON.parse(src);
  } catch {
    /* repair below */
  }
  let s = src
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/,\s*([}\]])/g, '$1');
  // single-quoted strings -> double-quoted (only when no double quotes are used for strings)
  if (!/"\s*:/.test(s)) s = s.replace(/'((?:[^'\\]|\\.)*)'/g, (_m, inner: string) => JSON.stringify(inner.replace(/\\'/g, "'")));
  // bare keys
  s = s.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)\s*:/g, '$1"$2":');
  // python literals
  s = s.replace(/:\s*True\b/g, ': true').replace(/:\s*False\b/g, ': false').replace(/:\s*None\b/g, ': null');
  return JSON.parse(s);
}

function asArgs(v: unknown): Record<string, unknown> {
  if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  if (typeof v === 'string') {
    try {
      const p = looseJsonParse(v);
      if (p && typeof p === 'object' && !Array.isArray(p)) return p as Record<string, unknown>;
    } catch {
      /* not JSON */
    }
  }
  return {};
}

function fromObject(o: Record<string, unknown>, raw: string): AgentReply | null {
  const finalText = o.final ?? o.answer ?? o.response ?? o.reply ?? o.message;
  const toolField = o.tool ?? o.name ?? o.action ?? o.function ?? o.tool_name;
  if (toolField !== undefined && toolField !== null && String(toolField).trim()) {
    const label = String(toolField).trim();
    if (/^(final|answer|final_answer|respond|reply)$/i.test(label)) {
      const t = finalText ?? (o.args as Record<string, unknown> | undefined)?.text ?? (o.args as Record<string, unknown> | undefined)?.answer;
      if (typeof t === 'string' && t.trim()) return { kind: 'final', text: t.trim(), raw };
    }
    const tool = normalizeToolName(label);
    if (!tool) return { kind: 'invalid', error: `unknown tool "${label}"`, raw };
    return { kind: 'tool', tool, args: asArgs(o.args ?? o.arguments ?? o.parameters ?? o.params ?? o.input ?? {}), raw };
  }
  if (typeof finalText === 'string' && finalText.trim()) return { kind: 'final', text: finalText.trim(), raw };
  // OpenAI-ish {"function_call": {...}} / {"tool_call": {...}}
  const nested = o.function_call ?? o.tool_call;
  if (nested && typeof nested === 'object') return fromObject(nested as Record<string, unknown>, raw);
  return null;
}

/**
 * Repairs a JSON text whose closers are wrong: appends the closing braces / brackets it is missing
 * and swaps a wrong closer for the right one (e.g. `}}]` for `}}}`). Null when a string is left
 * open or it is too far off. Seen from Pollinations' openai-fast on 2026-12-24.
 */
export function closeJson(text: string): string | null {
  const stack: string[] = [];
  let out = '';
  let inStr = false;
  let esc = false;
  let fixes = 0;
  for (const ch of text) {
    if (inStr) {
      out += ch;
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') stack.push('}');
    else if (ch === '[') stack.push(']');
    else if (ch === '}' || ch === ']') {
      const want = stack.pop();
      if (!want) return null;
      if (want !== ch) {
        if (++fixes > 2) return null;
        out += want;
        continue;
      }
    }
    out += ch;
  }
  if (inStr || stack.length > 3 || (!stack.length && !fixes)) return null;
  return out.replace(/,\s*$/, '') + stack.reverse().join('');
}

/**
 * Reads one model reply. A JSON object with a tool is a tool call; {"final": …} or plain prose is
 * the answer; a JSON-looking reply that names no known tool is invalid (the loop retries once with
 * a short correction, then shows the text as is).
 */
export function parseAgentReply(rawText: string): AgentReply {
  const raw = String(rawText ?? '');
  const text = stripThinking(raw)
    .replace(/```(?:json|JSON)?/g, '')
    .trim();
  if (!text) return { kind: 'invalid', error: 'empty reply', raw };
  const blocks = findJsonObjects(text);
  let sawJson = false;
  for (const b of blocks) {
    let obj: unknown;
    try {
      obj = looseJsonParse(b);
    } catch {
      sawJson = true;
      continue;
    }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) continue;
    sawJson = true;
    const r = fromObject(obj as Record<string, unknown>, raw);
    if (r) return r;
  }
  if (sawJson && blocks.length && text.startsWith('{')) return { kind: 'invalid', error: 'JSON without "tool" or "final"', raw };
  if (text.startsWith('{') && (!blocks.length || sawJson)) {
    // a reply one or two closing braces short (seen from Pollinations' openai-fast, 2026-12-24):
    // close it and read it, instead of spending another rate-limited call on a correction
    const closed = closeJson(text);
    if (closed) {
      try {
        const obj = looseJsonParse(closed);
        if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
          const r = fromObject(obj as Record<string, unknown>, raw);
          if (r) return r;
        }
      } catch {
        /* still unreadable */
      }
    }
    return { kind: 'invalid', error: 'unfinished JSON', raw };
  }
  // prose: drop a leading "Final answer:" label
  return { kind: 'final', text: text.replace(/^(final( answer)?|answer)\s*:\s*/i, '').trim(), raw };
}

export interface AgentContext {
  projectTitle: string;
  projectArtist: string;
  styleLabel: string;
  lineCount: number;
  durationSec: number;
  hasAudio: boolean;
  /** A few style setting names the model may change (keeps the prompt short). */
  settingHints: string[];
  styleNames: string[];
}

/** The system prompt: short (Pollinations allows 16k chars incl. tools; Horde workers ~4k tokens), explicit enough for small models. */
export function buildSystemPrompt(ctx: AgentContext): string {
  const tools = TOOL_SPECS.map((t) => {
    const a = Object.entries(t.args)
      .map(([k, v]) => `${k}: ${v}`)
      .join('; ');
    return `- ${t.name}${a ? ` {${a}}` : ''}: ${t.description}`;
  }).join('\n');
  return [
    'You are the AI helper inside ourstarplaylist, an app that makes lyric videos. You are free for the user (free cloud models).',
    `Project: "${ctx.projectTitle || 'Untitled'}" by ${ctx.projectArtist || 'unknown artist'}; ${ctx.lineCount} lyric lines; ${Math.round(ctx.durationSec)} s; audio ${ctx.hasAudio ? 'loaded' : 'missing'}; style "${ctx.styleLabel}".`,
    'Tools:',
    tools,
    `Settings you can change include: ${ctx.settingHints.slice(0, 24).join(', ')}. Colors are hex like "#ffffff".`,
    `Styles: ${ctx.styleNames.slice(0, 30).join(', ')}.`,
    'To use a tool reply with ONLY one JSON object: {"tool": "<name>", "args": {...}}',
    'When you are done reply with ONLY: {"final": "<short friendly answer>"}',
    'Use one tool at a time. Changes are shown to the user with an Apply button; never claim a change is applied before they tap it.',
  ].join('\n');
}

/** The correction sent back once when a reply could not be read. */
export function retryHint(error: string): string {
  return `Your last reply could not be read (${error}). Reply with ONLY one JSON object: {"tool": "<name>", "args": {...}} or {"final": "<answer>"}.`;
}
