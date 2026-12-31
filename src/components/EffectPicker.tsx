/**
 * Effect picker (2026-12-26, the user: "if I press one of the effects it should show its settings, like
 * add a settings button next to that effect. And before I select an effect, show a preview of that
 * effect"). A list of rows, each:
 *
 *   [live preview thumbnail = Preview in the player]  name / hint  [on-off switch or radio]  [gear]
 *
 * The switch (or radio) and the gear are two separate finger-sized buttons: the switch adds / removes
 * the effect (a mix keeps its last one), the gear opens that row's settings right under it (one row at
 * a time). Tapping the thumbnail plays that option in the live player for a few seconds (livePreview.ts)
 * without changing anything saved.
 *
 * Generic: any style can pass rows with its own thumbnail renderer and settings.
 *
 * Thumbnails stay light on a budget phone: one shared animation loop at ~15 fps draws only the
 * thumbnails on screen (IntersectionObserver; a closed section or panel is off screen), round robin
 * within a per-tick time budget, through one shared offscreen canvas, and stops when none is visible or
 * the page is hidden. Each frame is a pure function of the clock. With reduced motion a still frame.
 */
import React, { useEffect, useId, useRef, useState } from 'react';
import { Play, RotateCcw, Settings2, Square } from 'lucide-react';
import { drawRound, gearNext, toggleLocked } from '../utils/effectPicker';
import { panelHint } from './styleControls';

/** Draws one thumbnail frame into ctx (w x h device px) for the clock reading nowMs. */
export type ThumbRender = (ctx: CanvasRenderingContext2D, w: number, h: number, nowMs: number) => void;

export interface PickerRow {
  id: string;
  label: string;
  hint?: string;
  /** A short line under the name (e.g. 'Hidden while Closing bars is on — Show symbols'); not the hint in the sheet. */
  note?: React.ReactNode;
  /** In the mix / the picked one. */
  on: boolean;
  /** The thumbnail (none = no thumbnail). */
  render?: ThumbRender;
  /** The row's settings, opened by its gear (none = no gear). Called only while open (or mounted closed). */
  settings?: () => React.ReactNode;
  /** Plays this option in the live player; `previewing` = it is playing now (the thumbnail shows Stop). */
  onPreview?: () => void;
  previewing?: boolean;
  /** Whole-effect reset: the row (its on/off state and all its settings) differs from the style's default. */
  canReset?: boolean;
  /** Resets this whole effect only (nothing else changes). */
  onReset?: () => void;
  /** Test id of the reset button (default: `${testId}-reset-${id}`). */
  resetTestId?: string;
}

// ---- shared thumbnail loop ------------------------------------------------------------------------------

const FPS = 15;
const BUDGET_MS = 8;
interface Entry {
  canvas: HTMLCanvasElement;
  render: { current: ThumbRender | undefined };
  visible: boolean;
  drawn: boolean;
}
const entries = new Set<Entry>();
let raf = 0;
let lastTick = 0;
let cursor = 0;
let shared: HTMLCanvasElement | null = null;
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const pageHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

/** Draws one thumbnail through the shared offscreen canvas; returns the ms it took. */
function drawEntry(e: Entry, now: number): number {
  const t0 = performance.now();
  const r = e.render.current;
  const w = e.canvas.width;
  const h = e.canvas.height;
  if (!r || w < 2 || h < 2) return 0;
  if (!shared) shared = document.createElement('canvas');
  if (shared.width !== w || shared.height !== h) {
    shared.width = w;
    shared.height = h;
  }
  const sc = shared.getContext('2d');
  const dc = e.canvas.getContext('2d', { alpha: false });
  if (!sc || !dc) return 0;
  try {
    sc.save();
    r(sc, w, h, now);
    sc.restore();
    dc.drawImage(shared, 0, 0);
    e.drawn = true;
  } catch (err) {
    // a thumbnail never breaks the panel
    if (!e.drawn) console.warn('effect preview thumbnail', err);
    e.drawn = true;
  }
  return performance.now() - t0;
}

function tick(now: number) {
  raf = 0;
  if (pageHidden()) return;
  const vis = [...entries].filter((e) => e.visible);
  if (!vis.length) return;
  if (reducedMotion()) {
    // a still frame each, once (a fixed moment of the loop)
    for (const e of vis) if (!e.drawn) drawEntry(e, 1300);
    return;
  }
  if (now - lastTick >= 1000 / FPS - 2) {
    lastTick = now;
    cursor = drawRound(vis.length, cursor, BUDGET_MS, (i) => drawEntry(vis[i], now));
  }
  raf = requestAnimationFrame(tick);
}

function wake() {
  if (!raf && typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(tick);
}
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', wake);

/** A live thumbnail canvas (CSS w x h), drawn by the shared loop while it is on screen. */
export function EffectThumb(p: { render: ThumbRender; w: number; h: number; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const renderRef = useRef<ThumbRender | undefined>(p.render);
  renderRef.current = p.render;
  const entryRef = useRef<Entry | null>(null);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    cv.width = Math.round(p.w * dpr);
    cv.height = Math.round(p.h * dpr);
    const e: Entry = { canvas: cv, render: renderRef, visible: false, drawn: false };
    entryRef.current = e;
    entries.add(e);
    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver((list) => {
        for (const it of list) e.visible = it.isIntersecting;
        if (e.visible) wake();
      });
      io.observe(cv);
    } else {
      e.visible = true;
      wake();
    }
    return () => {
      io?.disconnect();
      entries.delete(e);
      entryRef.current = null;
    };
  }, [p.w, p.h]);
  // new settings: a still frame (reduced motion) is drawn again
  useEffect(() => {
    if (entryRef.current) {
      entryRef.current.drawn = false;
      wake();
    }
  }, [p.render]);
  return <canvas ref={ref} aria-hidden="true" data-label={p.label} style={{ width: p.w, height: p.h }} className="block rounded-[5px] bg-black/40" />;
}

// ---- the list --------------------------------------------------------------------------------------------

export function EffectPicker(p: {
  label: string;
  testId: string;
  mode: 'multi' | 'single';
  rows: PickerRow[];
  onToggle: (id: string) => void;
  /** Multi: the last row on can't be turned off. */
  keepOne?: boolean;
  thumb: { w: number; h: number };
  /** Rows whose settings stay mounted (hidden) while closed, so settings search finds them. */
  mountClosed?: (id: string) => boolean;
  /** Called when a row's settings open or close. */
  onOpenChange?: (id: string | null) => void;
  /** Rows whose settings show open regardless of the gear (e.g. a settings search matches inside them). */
  forceOpen?: (id: string) => boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const uid = useId();
  const onIds = p.rows.filter((r) => r.on).map((r) => r.id);
  const shown = open && p.rows.some((r) => r.id === open && r.settings) ? open : null;
  return (
    <div role="group" aria-label={p.label} data-testid={p.testId} className="rounded-lg border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]/70 overflow-hidden">
      {p.rows.map((r) => {
        const locked = toggleLocked(p.mode, onIds, r.id, Boolean(p.keepOne));
        const isOpen = shown === r.id || Boolean(r.settings && p.forceOpen?.(r.id));
        const sheetId = `${uid}-${r.id}`;
        const mounted = isOpen || (r.settings && p.mountClosed?.(r.id));
        return (
          <div key={r.id} data-testid={`${p.testId}-row-${r.id}`} data-on={r.on ? '1' : '0'} className={r.on ? 'bg-[var(--accent)]/[0.07]' : ''}>
            <div className="flex items-center gap-2 pl-1.5 pr-1 py-1 min-h-[52px]">
              {r.render &&
                (r.onPreview ? (
                  <button
                    type="button"
                    onClick={r.onPreview}
                    aria-label={r.previewing ? `Stop the ${r.label} preview` : `Preview ${r.label} in the player`}
                    aria-pressed={Boolean(r.previewing)}
                    data-testid={`${p.testId}-preview-${r.id}`}
                    className="relative shrink-0 rounded-md p-0.5 -m-0.5"
                  >
                    <EffectThumb render={r.render} w={p.thumb.w} h={p.thumb.h} label={r.label} />
                    <span className={`absolute right-1 bottom-1 w-[18px] h-[18px] rounded-full flex items-center justify-center ${r.previewing ? 'bg-[var(--accent)] text-black' : 'bg-black/65 text-white'}`}>
                      {r.previewing ? <Square className="w-2 h-2 fill-current" /> : <Play className="w-2.5 h-2.5 fill-current translate-x-[0.5px]" />}
                    </span>
                  </button>
                ) : (
                  <span className="shrink-0">
                    <EffectThumb render={r.render} w={p.thumb.w} h={p.thumb.h} label={r.label} />
                  </span>
                ))}
              <div className="min-w-0 flex-1">
                <span className={`block text-[12.5px] leading-tight line-clamp-2 break-words ${r.on ? 'text-[var(--text-primary)] font-semibold' : 'text-[var(--text-secondary)]'}`}>{r.label}</span>
                {r.note && <div className="mt-0.5 text-[10.5px] leading-snug text-amber-500">{r.note}</div>}
              </div>
              {p.mode === 'multi' ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={r.on}
                  aria-disabled={locked || undefined}
                  aria-label={`${r.label} in the mix`}
                  title={locked ? 'One effect always stays in the mix' : undefined}
                  data-testid={`${p.testId}-toggle-${r.id}`}
                  onClick={() => !locked && p.onToggle(r.id)}
                  className={`shrink-0 w-11 h-10 flex items-center justify-center ${locked ? 'opacity-50' : ''}`}
                >
                  <span className={`relative w-9 h-5 rounded-full transition-colors ${r.on ? 'bg-[var(--accent)]' : 'bg-[var(--bg-input)] border border-[var(--border-strong)]'}`}>
                    <span className={`absolute top-0.5 w-4 h-4 rounded-full shadow transition-all ${r.on ? 'left-[18px] bg-black' : 'left-0.5 bg-[var(--text-muted)]'}`} />
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  role="radio"
                  aria-checked={r.on}
                  aria-label={r.label}
                  data-testid={`${p.testId}-toggle-${r.id}`}
                  onClick={() => p.onToggle(r.id)}
                  className="shrink-0 w-11 h-10 flex items-center justify-center"
                >
                  <span className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${r.on ? 'border-[var(--accent)]' : 'border-[var(--border-strong)]'}`}>
                    {r.on && <span className="w-2.5 h-2.5 rounded-full bg-[var(--accent)]" />}
                  </span>
                </button>
              )}
              {r.settings ? (
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={sheetId}
                  aria-label={`${r.label} settings`}
                  data-testid={`${p.testId}-gear-${r.id}`}
                  onClick={() => {
                    const next = gearNext(open, r.id);
                    setOpen(next);
                    p.onOpenChange?.(next);
                  }}
                  className={`shrink-0 w-10 h-10 rounded-md border flex items-center justify-center transition-colors ${
                    isOpen ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]' : 'border-[var(--border-subtle)] text-[var(--text-muted)]'
                  }`}
                >
                  <Settings2 className="w-4 h-4" aria-hidden="true" />
                </button>
              ) : (
                <span className="shrink-0 w-10" aria-hidden="true" />
              )}
              {r.onReset && r.canReset && (
                <button
                  type="button"
                  aria-label={`Reset ${r.label} effect to default`}
                  title={`Reset ${r.label} to default`}
                  data-testid={r.resetTestId ?? `${p.testId}-reset-${r.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    r.onReset?.();
                  }}
                  className="shrink-0 w-9 h-10 rounded-md border border-[var(--border-subtle)] flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
            {mounted && (
              <div id={sheetId} hidden={!isOpen} data-testid={`${p.testId}-settings-${r.id}`} className="mx-1.5 mb-2 rounded-lg border border-[var(--accent)]/40 bg-[var(--bg-input)]/40 p-2.5 space-y-3">
                {r.hint && <p className={panelHint}>{r.hint}</p>}
                {r.settings?.()}
                {r.onPreview && (
                  <button
                    type="button"
                    onClick={r.onPreview}
                    data-testid={`${p.testId}-play-${r.id}`}
                    className="w-full h-10 rounded-md border border-[var(--border-subtle)] inline-flex items-center justify-center gap-1.5 text-[12px] text-[var(--text-primary)]"
                  >
                    {r.previewing ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                    {r.previewing ? 'Stop preview' : 'Preview in the player'}
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
