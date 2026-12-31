import { onActiveBeats } from '../utils/beatStore';
import { onActiveVocalOnsets } from '../utils/vocalOnsetStore';
import { onSyllableTimingChange } from '../utils/syllableTiming';
import React, { useEffect, useRef } from 'react';
import { loadFontsPaced } from '../utils/fontLoadQueue';
import { fontsForAnimationStyle } from '../utils/styleFontLoads';
import type { LyricProject } from '../types/studio';
import { renderLyricFrame } from '../utils/canvasRenderer';
import { getLivePreview, previewAnchor, previewClock } from '../utils/livePreview';
import { computeAdaptivePreviewBudget } from '../utils/playbackClock';
import { computeEffectiveDurationSec } from '../utils/lyrics';
import type { PreparedPhoto } from '../utils/photoBackdrop';
import { onMovingBackdropUpdate } from '../utils/movingBackdrop';
import { isPreviewSuspended, onPreviewResume } from '../utils/previewSuspend';
import { governorAfterFrame, governorOnStyle, governorWantsSharperStill, initialGovernor } from '../utils/previewGovernor';
import { PixiPreviewStage } from '../utils/pixiPreview';

interface PreviewCanvasProps {
  project: LyricProject;
  currentTimeRef: React.MutableRefObject<number>;
  isPlaying: boolean;
  backdropVideoRef: React.MutableRefObject<HTMLVideoElement | null>;
  /** Prepared background photos (ilham v1). */
  backdropPhotosRef?: React.MutableRefObject<PreparedPhoto[]>;
  /** Bumped when the photo list changes, to force a redraw while paused. */
  backdropPhotosVersion?: number;
  canvasExportRef: React.MutableRefObject<HTMLCanvasElement | null>;
  /** Phone layout: size the monitor by the aspect ratio instead of filling the stage. */
  compact?: boolean;
}

const ASPECT_BASE: Record<LyricProject['aspectRatio'], { w: number; h: number }> = {
  '16:9': { w: 1280, h: 720 },
  '4:3': { w: 1024, h: 768 },
  '1:1': { w: 960, h: 960 },
  '9:16': { w: 720, h: 1280 },
};

export const PreviewCanvas: React.FC<PreviewCanvasProps> = React.memo(({
  project,
  currentTimeRef,
  isPlaying,
  backdropVideoRef,
  backdropPhotosRef,
  backdropPhotosVersion = 0,
  canvasExportRef,
  compact = false,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  // Hosts the visible preview canvas: the PixiJS WebGPU/WebGL canvas once it is ready, otherwise
  // the Canvas 2D fallback canvas below it.
  const stageHostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const projectRef = useRef(project);
  const isPlayingRef = useRef(isPlaying);
  const dirtyRef = useRef<boolean>(true);
  // A moving background (video / GIF) finished loading or seeking: draw the new frame.
  useEffect(
    () =>
      onMovingBackdropUpdate(() => {
        dirtyRef.current = true;
      }),
    []
  );
  // the song's beats arrived (Smart auto invert): draw with them
  useEffect(
    () =>
      onActiveBeats(() => {
        dirtyRef.current = true;
      }),
    []
  );
  // syllable timing changed, or the song's vocal onsets arrived ('Follow vocals'): redraw the steps
  useEffect(() => {
    const dirty = () => {
      dirtyRef.current = true;
    };
    const a = onActiveVocalOnsets(dirty);
    const b = onSyllableTimingChange(dirty);
    return () => {
      a();
      b();
    };
  }, []);
  // covered by the style library: skip drawing, redraw when it closes
  useEffect(
    () =>
      onPreviewResume(() => {
        dirtyRef.current = true;
      }),
    []
  );
  const previewScaleRef = useRef<number>(1);
  const lastFrameCostMsRef = useRef<number>(0);
  const lastDrawTimestampRef = useRef<number>(0);
  const displayBoxRef = useRef<{ w: number; h: number }>({ w: 1280, h: 720 });
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const lastBgReadyRef = useRef<boolean>(false);
  // slow-phone resolution governor (utils/previewGovernor.ts): smaller frames while they are slow
  const governorRef = useRef(initialGovernor());
  // scratch canvas for the governor's smaller frames (scaled onto the on-screen canvas)
  // the running Style-panel preview (its token, and where a paused preview starts)
  const previewRef = useRef<{ token: number; anchor: number } | null>(null);
  const smallRef = useRef<{ canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null>(null);

  projectRef.current = project;
  isPlayingRef.current = isPlaying;

  useEffect(() => {
    dirtyRef.current = true;
  }, [project, isPlaying, backdropPhotosVersion]);

  // Measure actual rendered CSS size of the preview monitor so we don't oversample offscreen pixels
  useEffect(() => {
    // Observe the stage host (always visible) rather than the Canvas 2D fallback canvas, which is
    // hidden while the PixiJS GPU stage is showing.
    const el = stageHostRef.current ?? canvasRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateSize = () => {
      // kenn v1 / natlusmd v1 are pure type on flat colour: render them at a higher device pixel
      // ratio (up to 1.6x, still capped at the native export size) so edges stay crisp on HiDPI screens.
      const styleId = String(projectRef.current?.style?.animationStyle);
      const crispStyle = ['kenn-v1', 'natlusmd-v1', 'evxlyrics-v1', 'evxlyrics-v2'].includes(styleId);
      // sir.erok v1 / rain lyrics v1 only copy cached sprites (~5 ms a frame on a 4x-throttled phone
      // canvas), so they can afford a sharper buffer on HiDPI phones (still capped at the native size)
      const spriteStyle = styleId === 'sir-erok-v1' || styleId === 'sir-erok-v2' || styleId === 'rain-lyrics-v1';
      const rect = el.getBoundingClientRect();
      // the phone preview (compact) is small, so it can afford up to 2x: as sharp as the screen allows
      // within ~1.2 MP, which keeps a full-screen or large preview from costing more than before
      const budgetDpr = rect.width > 0 && rect.height > 0 ? Math.sqrt(1_200_000 / (rect.width * rect.height)) : 1;
      const styleCap = spriteStyle ? 2 : crispStyle ? 1.6 : 1.35;
      const dprCap = Math.min(window.devicePixelRatio || 1, compactRef.current ? Math.max(styleCap, Math.min(2, budgetDpr)) : styleCap);
      if (rect.width > 40 && rect.height > 40) {
        displayBoxRef.current = {
          w: Math.round(rect.width * dprCap),
          h: Math.round(rect.height * dprCap),
        };
        dirtyRef.current = true;
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [project.style?.animationStyle, compact]);

  // Load only the fonts needed by the active animation style through the paced queue so opening
  // the editor or selecting all 50 random fonts never bursts simultaneous .woff2 requests.
  const activeFontKey = fontsForAnimationStyle(project.style, 'preview').join('|');
  useEffect(() => {
    if (!activeFontKey || typeof document === 'undefined' || !document.fonts?.load) return;
    let active = true;
    void loadFontsPaced(activeFontKey.split('|'), {
      isCancelled: () => !active,
      onEachLoaded: () => {
        if (active) dirtyRef.current = true;
      },
    }).then(() => {
      if (active) dirtyRef.current = true;
    });
    return () => {
      active = false;
    };
  }, [activeFontKey]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const host = stageHostRef.current;
    if (!canvas || !host) return;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return;
    canvasExportRef.current = canvas;

    let disposed = false;
    let rafId = 0;
    let lastRenderedMediaTime = -1;
    // A GPU memory spike on a budget phone can drop the canvas context; when the browser restores
    // it the bitmap is blank, so force a redraw (otherwise a paused preview stays black).
    const onRestored = () => {
      dirtyRef.current = true;
    };
    canvas.addEventListener('contextrestored', onRestored);
    canvas.addEventListener('contextlost', onRestored);
    // a lazily loaded player image (riri CD players) arrived: redraw even while paused
    window.addEventListener('cadence-art-ready', onRestored);
    let failures = 0;

    // PixiJS v8 live preview stage (WebGPU preferred, automatic WebGL fallback). It owns the
    // visible canvas and composites the frame rendered by renderLyricFrame on the GPU; until it is
    // ready — or if it cannot start on this device — the Canvas 2D path below draws the preview.
    let pixi: PixiPreviewStage | null = null;
    let pixiStarting = false;
    let pixiUnavailable = false;
    let pixiVisible = false;

    const detachPixi = (reason?: string) => {
      const dead = pixi;
      pixi = null;
      pixiVisible = false;
      pixiUnavailable = true;
      if (dead) {
        try {
          dead.canvas.remove();
        } catch {
          /* already detached */
        }
        try {
          dead.destroy();
        } catch {
          /* already destroyed */
        }
      }
      canvas.style.display = '';
      canvas.setAttribute('data-testid', 'lyric-preview-canvas');
      canvasExportRef.current = canvas;
      dirtyRef.current = true;
      if (reason) console.warn('Pixi preview unavailable, using the Canvas 2D preview:', reason);
    };

    const startPixi = () => {
      if (pixi || pixiStarting || pixiUnavailable || disposed) return;
      pixiStarting = true;
      void PixiPreviewStage.create({ width: 2, height: 2 })
        .then((stage) => {
          pixiStarting = false;
          if (disposed) {
            stage.destroy();
            return;
          }
          stage.canvas.className = canvas.className;
          stage.canvas.style.display = 'none';
          stage.canvas.dataset.previewBackend = stage.backend;
          stage.canvas.setAttribute('aria-label', canvas.getAttribute('aria-label') || 'Live lyric video preview');
          host.appendChild(stage.canvas);
          stage.onLost(() => {
            if (!disposed && pixi === stage) detachPixi('GPU context lost');
          });
          pixi = stage;
          dirtyRef.current = true;
        })
        .catch((err) => {
          pixiStarting = false;
          pixiUnavailable = true;
          if (!disposed) console.warn('Pixi preview unavailable, using the Canvas 2D preview:', err);
        });
    };
    startPixi();

    const draw = (now: number) => {
      try {
        const p = projectRef.current;
        const playing = isPlayingRef.current;
        // a Style-panel "Preview" runs: draw every frame; paused, it plays from the line at the
        // playhead for its few seconds without moving the playhead (nothing is saved)
        const lp = getLivePreview(now);
        if (lp) {
          if (previewRef.current?.token !== lp.token) {
            const off = (p.timingOffsetMs || 0) / 1000;
            previewRef.current = { token: lp.token, anchor: previewAnchor(Array.isArray(p.lyrics) ? p.lyrics : [], currentTimeRef.current - off) + off };
          }
          dirtyRef.current = true;
        } else if (previewRef.current) {
          previewRef.current = null;
          dirtyRef.current = true;
        }
        const mediaTime = lp && !playing && previewRef.current ? previewClock(previewRef.current.anchor, lp, now) : currentTimeRef.current;
        const timeChanged = Math.abs(mediaTime - lastRenderedMediaTime) > 0.002;
        const warpActive = Boolean(p.style.fractalWarpEnabled && (p.style.fractalWarpMagnitude ?? 0) > 0);
        const deepGlowActive = Boolean(p.style.deepGlow?.enabled && (p.style.deepGlow.exposure ?? 1) > 0 && (p.style.deepGlow.radius ?? 0) > 0);
        const rainActive = p.style.raindrops?.enabled === true || p.style.galaxy?.enabled === true;
        const budget = computeAdaptivePreviewBudget(
          lastFrameCostMsRef.current,
          previewScaleRef.current,
          warpActive || deepGlowActive || rainActive || p.style.animationStyle === 'ilham-v1-glow' || p.style.animationStyle === 'ilham-v2' || p.style.animationStyle === 'ilham-v3' || p.style.animationStyle === 'ilham-v5' || p.style.animationStyle === 'riri-v2' ||
            // typography edit v2 / v5: glowing letters + particle fields
            p.style.animationStyle === 'typography-edit-v2' || p.style.animationStyle === 'typography-edit-v5' ||
            // layered styles (offscreen text layer, smear / echo blur passes)
            p.style.animationStyle === 'kenn-v1' || p.style.animationStyle === 'natlusmd-v1' || p.style.animationStyle === 'evxlyrics-v1' || p.style.animationStyle === 'evxlyrics-v2'
        );
        previewScaleRef.current = budget.scale;

        const frameIntervalElapsed =
          budget.minFrameIntervalMs <= 0 ||
          now - lastDrawTimestampRef.current >= budget.minFrameIntervalMs;

        // ilham v1 draws the backdrop video: redraw once its first frame becomes available
        const bgVideo = backdropVideoRef.current;
        const bgReady = Boolean(bgVideo && bgVideo.readyState >= 2 && bgVideo.videoWidth > 0);
        if (bgReady !== lastBgReadyRef.current) {
          lastBgReadyRef.current = bgReady;
          dirtyRef.current = true;
        }

        if (!playing && governorWantsSharperStill(governorRef.current, now)) dirtyRef.current = true;

        const shouldRenderNow =
          !isPreviewSuspended() &&
          (dirtyRef.current ||
          (playing && frameIntervalElapsed) ||
          (timeChanged && frameIntervalElapsed));

        if (shouldRenderNow) {
          lastRenderedMediaTime = mediaTime;
          lastDrawTimestampRef.current = now;
          dirtyRef.current = false;

          const base = ASPECT_BASE[p.aspectRatio] || ASPECT_BASE['16:9'];
          const box = displayBoxRef.current;
          // Fit buffer resolution neatly to on-screen size (min 640px wide/tall, max native base)
          const fitRatio = Math.min(1, Math.max(0.58, Math.max(box.w / base.w, box.h / base.h)));
          governorRef.current = governorOnStyle(governorRef.current, String(p.style.animationStyle), now);
          const govScale = governorRef.current.scale;
          // The on-screen canvas keeps one size (it changes only when the layout does). The
          // governor's smaller frames are drawn into a scratch canvas and scaled up onto it: resizing
          // the on-screen canvas wipes it to black, and a governor stepping while the video played
          // left the preview black / flashing on slower tablets and phones.
          const shownW = Math.round((base.w * fitRatio) / 2) * 2;
          const shownH = Math.round((base.h * fitRatio) / 2) * 2;
          const targetW = Math.round((base.w * fitRatio * govScale) / 2) * 2;
          const targetH = Math.round((base.h * fitRatio * govScale) / 2) * 2;

          const frame = {
            currentTimeSec: mediaTime,
            durationSec: computeEffectiveDurationSec(p.durationSec, p.lyrics) || p.durationSec || 1,
            title: p.title,
            artist: p.artist,
            bpm: p.bpm,
            lyrics: Array.isArray(p.lyrics) ? p.lyrics : [],
            style: p.style,
            timingOffsetMs: p.timingOffsetMs,
            waveformPeaks: p.waveformPeaks,
            previewScale: warpActive ? budget.scale : 1,
            fastSample: playing && warpActive ? budget.fastSample : false,
            backdropVideo: bgVideo,
            backdropPhotos: backdropPhotosRef?.current ?? null,
            isPlaying: playing,
            bgHint: true,
            livePreview: true,
          };

          const t0 = performance.now();
          let presentedOnGpu = false;
          if (pixi) {
            const stage = pixi;
            try {
              // Same renderer, same options: only the destination is the stage's off-screen source
              // canvas, which the PixiJS GPU stage composites onto the visible canvas.
              stage.setSourceSize(targetW, targetH);
              renderLyricFrame({
                ...frame,
                ctx: stage.sourceCtx,
                width: stage.sourceCanvas.width,
                height: stage.sourceCanvas.height,
              });
              stage.present(shownW, shownH);
              presentedOnGpu = true;
              // Only switch canvases after the first successful frame, avoiding an empty stage
              // while Pixi initializes or if its first texture upload fails.
              if (!pixiVisible) {
                stage.canvas.style.display = '';
                stage.canvas.setAttribute('data-testid', 'lyric-preview-canvas');
                canvas.removeAttribute('data-testid');
                canvas.style.display = 'none';
                canvasExportRef.current = stage.canvas;
                pixiVisible = true;
              }
              stage.canvas.setAttribute('aria-label', `Live lyric video preview for ${p.title}`);
            } catch (err) {
              detachPixi(err instanceof Error ? err.message : String(err));
            }
          }
          if (!presentedOnGpu) {
            if (canvas.width !== shownW || canvas.height !== shownH) {
              canvas.width = shownW;
              canvas.height = shownH;
            }
            let drawCtx = ctx;
            if (targetW !== shownW || targetH !== shownH) {
              let small = smallRef.current;
              if (!small) {
                const c = document.createElement('canvas');
                const sctx = c.getContext('2d', { alpha: false });
                small = smallRef.current = sctx ? { canvas: c, ctx: sctx } : null;
              }
              if (small) {
                if (small.canvas.width !== targetW || small.canvas.height !== targetH) {
                  small.canvas.width = targetW;
                  small.canvas.height = targetH;
                }
                drawCtx = small.ctx;
              }
            }

            renderLyricFrame({
              ...frame,
              ctx: drawCtx,
              width: drawCtx.canvas.width,
              height: drawCtx.canvas.height,
            });
            if (drawCtx !== ctx) {
              ctx.save();
              ctx.setTransform(1, 0, 0, 1, 0, 0);
              ctx.globalAlpha = 1;
              ctx.globalCompositeOperation = 'copy';
              ctx.imageSmoothingEnabled = true;
              ctx.imageSmoothingQuality = 'medium';
              ctx.drawImage(drawCtx.canvas, 0, 0, shownW, shownH);
              ctx.restore();
            }
          }
          lastFrameCostMsRef.current = performance.now() - t0;
          governorRef.current = governorAfterFrame(governorRef.current, lastFrameCostMsRef.current, performance.now(), playing);
          // paused: redraw once more when the governor allows a sharper frame
          if (!playing && governorRef.current.scale !== govScale) dirtyRef.current = true;
        }
        failures = 0;
      } catch (err) {
        // Never leave a black frame behind: log once in a while and retry on the next frame.
        if (failures++ % 120 === 0) console.error('Preview frame render error:', err);
        dirtyRef.current = true;
      } finally {
        if (!disposed) {
          rafId = requestAnimationFrame(draw);
        }
      }
    };

    rafId = requestAnimationFrame(draw);
    return () => {
      disposed = true;
      window.removeEventListener('cadence-art-ready', onRestored);
      cancelAnimationFrame(rafId);
      canvas.removeEventListener('contextrestored', onRestored);
      canvas.removeEventListener('contextlost', onRestored);
      if (canvasExportRef.current === canvas || canvasExportRef.current === pixi?.canvas) canvasExportRef.current = null;
      if (pixi) {
        const stage = pixi;
        pixi = null;
        try {
          stage.canvas.remove();
        } catch {
          /* already detached */
        }
        try {
          stage.destroy();
        } catch {
          /* already destroyed */
        }
      }
      canvas.style.display = '';
      canvas.setAttribute('data-testid', 'lyric-preview-canvas');
    };
  }, [currentTimeRef, backdropVideoRef, backdropPhotosRef, canvasExportRef, compact]);

  const aspectClass =
    project.aspectRatio === '9:16'
      ? 'h-full max-h-[660px] aspect-[9/16]'
      : project.aspectRatio === '4:3'
        ? 'h-full max-h-[620px] aspect-[4/3]'
        : project.aspectRatio === '1:1'
          ? 'h-full max-h-[620px] aspect-square'
          : 'w-full max-w-[1060px] aspect-video';

  if (compact) {
    const base = ASPECT_BASE[project.aspectRatio] || ASPECT_BASE['16:9'];
    const stageVars = {
      '--stage-ratio': String(base.w / base.h),
      // the phone preview size the user picked (drag handle / S M L, see utils/stageSize.ts)
      '--stage-max-h': project.aspectRatio === '9:16' ? 'var(--dock-h-tall, 46dvh)' : 'var(--dock-h, 40dvh)',
    } as React.CSSProperties;
    return (
      <div
        ref={containerRef}
        className="mobile-stage-pad w-full shrink-0 flex items-center justify-center px-3 pt-3 pb-3 relative overflow-hidden"
        style={stageVars}
      >
        <div className="mobile-preview-box stage-frame stage-frame-compact">
          <div ref={stageHostRef} className="relative w-full h-full">
            <canvas
              ref={canvasRef}
              data-testid="lyric-preview-canvas"
              className="w-full h-full block"
              aria-label={`Live lyric video preview for ${project.title}`}
            />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="flex-1 min-h-0 w-full flex items-center justify-center p-5 lg:p-8 overflow-hidden relative"
    >
      {/* The plinth: a faint perspective floor and a pool of ice light under the video (static CSS,
          interface only; nothing here is drawn into the video) */}
      <div aria-hidden="true" className="stage-floor" />
      <div className={`${aspectClass} relative`}>
        <div aria-hidden="true" className="stage-pool" />
        <div className="stage-frame absolute inset-0 flex items-center justify-center">
          <div ref={stageHostRef} className="relative w-full h-full">
            <canvas
              ref={canvasRef}
              data-testid="lyric-preview-canvas"
              className="w-full h-full object-contain block"
              aria-label={`Live lyric video preview for ${project.title}`}
            />
          </div>
        </div>
      </div>
    </div>
  );
});
