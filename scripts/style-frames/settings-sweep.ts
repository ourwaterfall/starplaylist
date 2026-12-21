/**
 * Dev check: does every setting a style's panel exposes actually change what the style draws?
 *
 * For one style, renders a strip of frames with the style's defaults, then again with each setting
 * changed (booleans flipped, numbers scaled, colours swapped, enum strings set to each other option
 * of their TypeScript union) and records whether any frame's pixels changed. A setting that changes
 * nothing is tried again on an "everything on" base (every switch in its group turned on, every
 * mode set away from off/none), because many settings only matter while their effect is on.
 *
 *   CANVAS_MOD=/path/to/node_modules/@napi-rs/canvas npx tsx scripts/style-frames/settings-sweep.ts <style> [out.json]
 *
 * Nothing here ships in the app.
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setScratchCanvasFactory } from '../../src/utils/scratchCanvas';
import { presetDefaults } from '../../src/utils/styleSettings';
import { NESTED_SETTINGS, TOP_LEVEL_FAMILIES, TOP_LEVEL_INTERNAL } from '../../src/data/settingsCoverage';
import { EVX_DEFAULTS } from '../../src/utils/evxStyle';
import { KENN_DEFAULTS } from '../../src/utils/kennStyle';
import { NATLUS_DEFAULTS } from '../../src/utils/natlusStyle';
import { OP2_DEFAULTS } from '../../src/utils/ourplaylist2Style';
import { OURPLAYLIST_DEFAULTS } from '../../src/utils/ourplaylistStyle';
import { PRIMO_DEFAULTS } from '../../src/utils/primoStyle';
import { RIRI3_DEFAULTS } from '../../src/utils/riri3Style';
import { RIRI_DEFAULTS } from '../../src/utils/ririStyle';
import { THUNDER1_DEFAULTS } from '../../src/utils/thunder1Style';
import { THUNDER2_DEFAULTS } from '../../src/utils/thunder2Style';
import { ILHAM_V1_GLOW_DEFAULTS, ILHAM_V2_DEFAULTS, ILHAM_V2_NEW_DEFAULTS, RIRI_V2_DEFAULTS, ilhamFxSettings } from '../../src/utils/ilhamFx';
import { DEEP_GLOW_DEFAULTS } from '../../src/utils/deepGlow';
import { WORD_FINISHER_DEFAULTS } from '../../src/utils/wordFinisher';
import type { LyricAnimationStyle, LyricLine } from '../../src/types/studio';
import { line, lyricSet } from './lyrics';

const req = createRequire(import.meta.url);
const napi = req(process.env.CANVAS_MOD || '@napi-rs/canvas');
const { createCanvas, GlobalFonts } = napi;
const F = new URL('../../public/fonts/', import.meta.url).pathname;
for (const [file, fam] of [
  ['LiberationSansNarrow-Regular.ttf', 'Arial Narrow'],
  ['LiberationSansNarrow-Bold.ttf', 'Liberation Sans Narrow'],
  ['LiberationSans-Regular.woff2', 'Cadence Arial'],
  ['LiberationSans-Bold.woff2', 'Cadence Arial'],
  ['LeagueGothic-Regular.woff2', 'League Gothic'],
  ['Onest-VF.woff2', 'Onest'],
  ['Allison-Regular.woff2', 'Allison'],
  ['BerkshireSwash-Regular.woff2', 'Berkshire Swash'],
  ['PlayfairDisplay-VF.woff2', 'Playfair Display'],
  ['Archivo-ExtraCondensedExtraBold.woff', 'Op2 Lines'],
  ['Anton-Regular.woff', 'Op2 Big'],
  ['Italianno-Regular.woff2', 'Thunder Script'],
  ['CormorantGaramond-Bold.woff2', 'Thunder Serif'],
  ['Sacramento-Regular.ttf', 'Thunder1 Hand'],
  ['CedarvilleCursive-Regular.ttf', 'Primo Hand'],
]) {
  try {
    GlobalFonts.registerFromPath(F + file, fam);
  } catch {
    /* optional font */
  }
}
setScratchCanvasFactory((w, h) => createCanvas(w, h));
// offscreen scene canvases (Fractal Warp, Deep glow) are made with document.createElement
(globalThis as { document?: unknown }).document ??= { createElement: () => createCanvas(2, 2) };
(globalThis as { OffscreenCanvas?: unknown }).OffscreenCanvas = undefined;

if (!(globalThis as { gc?: unknown }).gc) console.warn('run with NODE_OPTIONS=--expose-gc (native canvas memory)');
const style = process.argv[2] as LyricAnimationStyle;
const outFile = process.argv[3];
const LYRICS_FOR: Record<string, string> = {
  'evxlyrics-v1': 'evx',
  'natlusmd-v1': 'nat',
  'thunderclouds-v1': 'thunder1',
  'thunderclouds-v2': 'thunder',
  'primo-v1': 'primo',
  'ourplaylist-v2': 'op2',
};
const baseLyrics: LyricLine[] = lyricSet(process.env.LYRICS_SET || LYRICS_FOR[style]);
const songEnd = Math.min(22, Math.max(8, ...baseLyrics.map((l) => l.end)));
// after an instrumental gap (gap dots), one line with a word the censor blurs and a long word
// (syllable reveals), so those settings have something to act on
const lyrics: LyricLine[] = [...baseLyrics.filter((l) => l.start < songEnd), line('this shit is unbelievable tonight', songEnd + 3.5, 0.7)];
const lastEnd = songEnd + 8;
const sampleWords = lyrics.flatMap((l) => (l.words ?? []).map((w) => w.text.replace(/[^\p{L}']/gu, ''))).filter((w) => w.length > 2).slice(0, 6).join(', ');
let W = 384;
let H = 216;
const TIMES: number[] = [];
for (let t = 0.3; t < lastEnd; t += 0.61) TIMES.push(Number(t.toFixed(2)));

const NESTED_DEFAULTS: Record<string, Record<string, unknown>> = {
  kenn: KENN_DEFAULTS as never,
  natlus: NATLUS_DEFAULTS as never,
  evx: EVX_DEFAULTS as never,
  ourplaylist: OURPLAYLIST_DEFAULTS as never,
  ourplaylist2: OP2_DEFAULTS as never,
  primo: PRIMO_DEFAULTS as never,
  riri3: RIRI3_DEFAULTS as never,
  riri: RIRI_DEFAULTS as never,
  thunder1: THUNDER1_DEFAULTS as never,
  thunder2: THUNDER2_DEFAULTS as never,
  ilhamFx: { ...ILHAM_V1_GLOW_DEFAULTS, ...ILHAM_V2_DEFAULTS, ...ILHAM_V2_NEW_DEFAULTS, ...RIRI_V2_DEFAULTS } as never,
  deepGlow: DEEP_GLOW_DEFAULTS as never,
  finisher: WORD_FINISHER_DEFAULTS as never,
};

const { renderLyricFrame } = await import('../../src/utils/canvasRenderer');
await (await import('../../src/utils/thunder1Lazy')).preloadThunder1();

type Cfg = Record<string, unknown>;
const frameCanvases = new Map<string, { getContext: (k: '2d') => CanvasRenderingContext2D }>();
function frameCtx(): CanvasRenderingContext2D {
  const k = `${W}x${H}`;
  if (!frameCanvases.has(k)) frameCanvases.set(k, createCanvas(W, H));
  return frameCanvases.get(k)!.getContext('2d');
}
const stripCache = new Map<string, string[]>();
async function hashFrames(st: Cfg, times: number[] = TIMES, stopIfDiffers?: string[]): Promise<string[]> {
  // full strips of the same settings (the bases, again for every setting) are rendered once
  const ck = stopIfDiffers ? '' : `${W}x${H}|${times.join(',')}|${JSON.stringify(st)}`;
  if (ck && stripCache.has(ck)) return stripCache.get(ck)!;
  const res = await hashFramesRaw(st, times, stopIfDiffers);
  if (ck) stripCache.set(ck, res);
  return res;
}
async function hashFramesRaw(st: Cfg, times: number[], stopIfDiffers?: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const t of times) {
    if (stopIfDiffers && out.length && out[out.length - 1] !== stopIfDiffers[out.length - 1]) break;
    const ctx = frameCtx();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.filter = 'none';
    ctx.clearRect(0, 0, W, H);
    try {
      renderLyricFrame({ ctx, width: W, height: H, currentTimeSec: t, durationSec: lastEnd + 2, title: 'Title', artist: 'Artist', lyrics, style: st, timingOffsetMs: 0, renderQuality: 'export' } as never);
    } catch (e) {
      out.push('ERR:' + (e as Error).message);
      continue;
    }
    out.push(createHash('sha1').update(ctx.getImageData(0, 0, W, H).data).digest('hex').slice(0, 12));
  }
  // native canvas memory is invisible to V8's GC heuristics: collect after every strip (NODE_OPTIONS=--expose-gc)
  (globalThis as { gc?: () => void }).gc?.();
  // ...and give native finalizers a turn of the event loop to free it
  await new Promise((r) => setImmediate(r));
  return out;
}
const differs = (a: string[], b: string[]) => a.some((h, i) => h !== b[i]);

// ---- enum options from the TypeScript sources -------------------------------------------------
const SRC = ['src/types/studio.ts', ...readdirTs('src/utils')].map((f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8')).join('\n');
function readdirTs(dir: string): string[] {
  const { readdirSync } = req('node:fs');
  return (readdirSync(new URL(`../../${dir}`, import.meta.url)) as string[]).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => `${dir}/${f}`);
}
const unionOf = (txt: string) => [...txt.matchAll(/'([^']*)'/g)].map((m) => m[1]);
function enumOptions(key: string): string[] {
  const m = SRC.match(new RegExp(`\\n\\s+${key}\\??:\\s*([^;\\n]+)`));
  if (!m) return [];
  const t = m[1].trim();
  if (t.includes("'")) return unionOf(t);
  const alias = t.replace(/\[\]$/, '').replace(/^Partial<|>$/g, '');
  if (!/^[A-Za-z0-9_]+$/.test(alias)) return [];
  const a = SRC.match(new RegExp(`export type ${alias}\\s*=([\\s\\S]*?);`));
  return a ? unionOf(a[1]) : [];
}

const PALETTE_ARRAYS: Record<string, string> = { natlus: 'NATLUS', evx: 'EVX', kenn: 'KENN', ourplaylist2: 'OP2', riri3: 'RIRI3' };
function paletteIds(field: string | null): string[] {
  const name = field ? PALETTE_ARRAYS[field] : undefined;
  if (!name) return [];
  const block = SRC.match(new RegExp(`export const ${name}_PALETTES[^=]*=\\s*\\[([\\s\\S]*?)\\n\\];`))?.[1] ?? '';
  return [...block.matchAll(/id:\s*'([^']+)'/g)].map((m) => m[1]);
}
let currentField: string | null = null;
function variants(key: string, v: unknown): unknown[] {
  if (key === 'palette' && typeof v === 'string') return [...paletteIds(currentField).filter((x) => x !== v).slice(0, 4), 'custom'];
  if (typeof v === 'boolean') return [!v];
  if (typeof v === 'number') {
    return [...new Set([v * 1.6 + 0.37, v * 0.45, v + 1, v - 1, v + 10, v + 50, 0, v === 0 ? 1 : -v, ...(/ms$|sec$|time|delay|lead/i.test(key) ? [v + 250, v + 0.6] : [])])].filter((x) => x !== v);
  }
  if (typeof v === 'string') {
    if (/^#[0-9a-f]{3,8}$/i.test(v)) return [v.toLowerCase() === '#00ff88' ? '#ff2200' : '#00ff88'];
    const opts = enumOptions(key).filter((o) => o !== v);
    if (opts.length) return opts;
    if (/words?$/i.test(key)) return [sampleWords, sampleWords.split(', ')[1] ?? 'me'];
    if (/text|label|handle|title|name|custom/i.test(key)) return [v ? v + ' XQ' : 'XQ HANDLE'];
    if (/font/i.test(key)) return ['League Gothic', 'Playfair Display'];
    return [];
  }
  if (v === undefined || v === null) {
    const opts = enumOptions(key);
    if (opts.length) return opts;
    if (/text|handle|label/i.test(key)) return ['XQ HANDLE'];
    if (/color|colour/i.test(key)) return ['#00ff88'];
  }
  return [];
}

/** Every switch on and every mode away from off/none, so dependent settings take effect. */
function allOn(obj: Record<string, unknown>): Record<string, unknown> {
  const o: Record<string, unknown> = { ...obj };
  if (typeof o.palette === 'string' && Object.keys(o).some((k) => /^(bg|text|ink|paper|fg|colou?r)/i.test(k) && typeof o[k] === 'string' && /^#/.test(String(o[k])))) o.palette = 'custom';
  for (const [k, v] of Object.entries(o)) {
    if (typeof v === 'boolean' && /enable|enabled|on$|^show|^use|^auto|flash|blur|glow|warp|shake|grain|flicker|tilt|invert/i.test(k)) o[k] = true;
    if (typeof v === 'string' && (v === 'off' || v === 'none')) {
      const opts = enumOptions(k).filter((x) => x !== 'off' && x !== 'none');
      if (opts.length) o[k] = opts[0];
    }
    if (typeof v === 'number' && v === 0 && /intensity|amount|strength|opacity|size|mix|blur/i.test(k)) o[k] = 0.6;
    if (typeof v === 'string' && v.trim() === '' && /^wm|watermark|handle/i.test(k) && /text|handle/i.test(k)) o[k] = 'XQ HANDLE';
    if (typeof v === 'string' && /^wm.*mode$|watermarkMode/i.test(k) && enumOptions(k).includes('always')) o[k] = 'always';
  }
  return o;
}

const fam = Object.entries(TOP_LEVEL_FAMILIES).find(([, f]) => f.styles.includes(style));
if (!fam) throw new Error(`no family for ${style}`);
const [famName, family] = fam;
const base = presetDefaults(style) as unknown as Cfg;
const nestedFields = NESTED_SETTINGS.map((n) => n.field).filter((f) => !f.includes('.') && family.exposed.includes(f));

interface Row {
  key: string;
  changes: boolean;
  how: 'default' | 'effect-on' | 'dense' | 'full-size' | 'none' | 'untested';
  tried: unknown[];
}
const rows: Row[] = [];
// resumable: rows already in the out file are kept and their settings skipped
const { existsSync } = req('node:fs');
const done = new Set<string>();
if (outFile && existsSync(outFile)) for (const r of JSON.parse(readFileSync(outFile, 'utf8')).rows as Row[]) (rows.push(r), done.add(r.key));
function save(partial = true) {
  if (outFile) writeFileSync(outFile, JSON.stringify({ style, family: famName, deterministic, partial, rows }, null, 1));
}
// heavy styles (full-frame glow / video grades): smaller frames, every other time, a lighter dense look, no full-size pass
const t0 = performance.now();
await hashFrames(base, TIMES.slice(0, 4));
const msPerFrame = (performance.now() - t0) / 4;
const heavy = msPerFrame > 25;
if (heavy) {
  W = 256;
  H = 144;
  const keep = TIMES.filter((_, i) => i % 2 === 0);
  TIMES.length = 0;
  TIMES.push(...keep);
}
const baseHash = await hashFrames(base);
const deterministic = process.env.SWEEP_SKIP_DET ? true : !differs(baseHash, await hashFramesRaw(base, TIMES));

// SWEEP_CHUNK=i/n: only every n-th setting starting at i (run the chunks side by side, then merge)
const [chunkI, chunkN] = (process.env.SWEEP_CHUNK || '0/1').split('/').map(Number);
let keyIndex = -1;
async function test(key: string, path: string | null, value: unknown, makeCfg: (b: Cfg, val: unknown) => Cfg, bases: Array<[Row['how'], Cfg]>) {
  keyIndex++;
  if (keyIndex % chunkN !== chunkI) return;
  if (done.has(path ? `${path}.${key}` : key)) return;
  const before = rows.length;
  try {
    await testOne(key, path, value, makeCfg, bases);
  } finally {
    if (rows.length > before) save();
  }
}
async function testOne(key: string, path: string | null, value: unknown, makeCfg: (b: Cfg, val: unknown) => Cfg, bases: Array<[Row['how'], Cfg]>) {
  if (process.env.SWEEP_DEBUG) console.log(key, Math.round(process.memoryUsage().rss / 1e6), "MB");
  const tries = variants(key, value);
  if (tries.length === 0) {
    rows.push({ key: path ? `${path}.${key}` : key, changes: false, how: 'untested', tried: [] });
    return;
  }
  for (const [how, b] of bases) {
    const bh = b === base ? baseHash : await hashFrames(b);
    for (const t of how === 'default' ? tries.slice(0, 5) : tries.slice(0, 3)) {
      if (differs(bh, await hashFrames(makeCfg(b, t), TIMES, bh))) {
        rows.push({ key: path ? `${path}.${key}` : key, changes: true, how, tried: [t] });
        return;
      }
    }
  }
  // dense look: every 0.12 s on the default base (timing settings and rare per-word events)
  {
    const dense: number[] = [];
    for (let t = 0.2; t < lastEnd; t += heavy ? 0.3 : 0.12) dense.push(Number(t.toFixed(2)));
    const [, b0] = bases[0];
    const bh = await hashFrames(b0, dense);
    if (heavy) {
      rows.push({ key: path ? `${path}.${key}` : key, changes: false, how: 'none', tried: tries });
      return;
    }
    for (const t of tries.slice(0, 3)) {
      if (differs(bh, await hashFrames(makeCfg(b0, t), dense, bh))) {
        rows.push({ key: path ? `${path}.${key}` : key, changes: true, how: 'dense', tried: [t] } as Row);
        return;
      }
    }
  }
  // last try: a full-size frame (finishes that scale with the frame, e.g. a sub-pixel softness)
  const [, onB] = bases[bases.length - 1];
  if (heavy) {
    rows.push({ key: path ? `${path}.${key}` : key, changes: false, how: 'none', tried: tries });
    return;
  }
  W = 1280;
  H = 720;
  try {
    const few = TIMES.filter((_, i) => i % 3 === 1);
    const bh = await hashFrames(onB, few);
    for (const t of tries.slice(0, 4)) {
      if (differs(bh, await hashFrames(makeCfg(onB, t), few, bh))) {
        rows.push({ key: path ? `${path}.${key}` : key, changes: true, how: 'full-size', tried: [t] } as Row);
        return;
      }
    }
  } finally {
    W = heavy ? 256 : 384;
    H = heavy ? 144 : 216;
  }
  rows.push({ key: path ? `${path}.${key}` : key, changes: false, how: 'none', tried: tries });
}

// nested settings (the style's own group + shared deep glow / finisher)
for (const field of nestedFields) {
  const n = NESTED_SETTINGS.find((x) => x.field === field)!;
  // ilhamFx is shared by three styles with their own defaults: start from this style's resolved settings
  const own = field === 'ilhamFx' ? (ilhamFxSettings(base as never) as unknown as Record<string, unknown>) : {};
  const defaults = { ...(NESTED_DEFAULTS[field] ?? {}), ...own, ...((base[field] as object) ?? {}) } as Record<string, unknown>;
  const onBase: Cfg = { ...base, [field]: allOn(defaults) };
  if (field === 'finisher') (onBase.finisher as Record<string, unknown>).mode = 'line-end';
  currentField = field;
  for (const [k, v] of Object.entries(defaults)) {
    if (k in n.internal) continue;
    // a colour that only applies in a custom colour mode is tried in that mode
    const pre: Record<string, unknown> =
      /colou?r$/i.test(k) && typeof defaults.colorMode === 'string'
        ? { colorMode: 'custom' }
        : typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) && typeof defaults.palette === 'string'
          ? { palette: 'custom' }
          : field === 'finisher' && k === 'custom'
            ? { mode: 'line-end', symbol: 'custom' }
            : field === 'finisher' && k === 'keepMark'
              ? { mode: 'typing' }
              : {};
    await test(k, field, v, (b, val) => ({ ...b, [field]: { ...((b[field] as object) ?? defaults), [k]: val } }), [
      ['default', { ...base, [field]: { ...defaults, ...pre } }],
      ['effect-on', { ...onBase, [field]: { ...(onBase[field] as object), ...pre } }],
    ]);
  }
}
// top-level settings the panel exposes
currentField = null;
const onTop: Cfg = allOn(base);
for (const k of family.exposed) {
  if (nestedFields.includes(k) || k in TOP_LEVEL_INTERNAL) continue;
  if (k === 'customFontFamily') continue; // only used with an uploaded font file
  await test(k, null, base[k], (b, val) => ({ ...b, [k]: val }), [
    ['default', base],
    ['effect-on', onTop],
  ]);
}

const result = {
  style,
  family: famName,
  deterministic,
  total: rows.length,
  changes: rows.filter((r) => r.changes).length,
  noChange: rows.filter((r) => !r.changes && r.how === 'none').map((r) => r.key),
  untested: rows.filter((r) => r.how === 'untested').map((r) => r.key),
  partial: false,
  rows,
};
if (outFile) writeFileSync(outFile, JSON.stringify(result, null, 1));
console.log(`${style} (${msPerFrame.toFixed(0)} ms/frame${heavy ? ', heavy' : ''}): ${result.changes}/${result.total} change the render; no change: ${result.noChange.length}; untested: ${result.untested.length}; deterministic=${deterministic}`);
