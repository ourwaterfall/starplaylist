import React from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { DOCK_MAX, DOCK_MIN, DOCK_PRESETS, dockAfterDrag, dockVars, nearestPreset, type DockPreset } from '../utils/stageSize';

/**
 * The slim bar under the docked phone preview: S / M / L sizes, a handle to drag the preview taller or
 * shorter, and full screen. While dragging, the new height is written straight onto the stage (a CSS
 * variable, no React render per move); it is saved when the finger lifts.
 */
export const StageSizeBar: React.FC<{
  stageRef: React.RefObject<HTMLDivElement | null>;
  dockH: number;
  onDockH: (h: number) => void;
  onFullscreen: () => void;
}> = ({ stageRef, dockH, onDockH, onFullscreen }) => {
  const picked = nearestPreset(DOCK_PRESETS, dockH);
  const exact = DOCK_PRESETS[picked] === dockH;
  const drag = React.useRef<{ y: number; h: number; id: number; last: number } | null>(null);

  const writeVar = (h: number) => {
    const el = stageRef.current;
    if (!el) return;
    const v = dockVars(h);
    el.style.setProperty('--dock-h', v.h);
    el.style.setProperty('--dock-h-tall', v.tall);
    el.style.setProperty('--dock-w', v.w);
  };
  const onDown = (e: React.PointerEvent<HTMLDivElement>) => {
    drag.current = { y: e.clientY, h: dockH, id: e.pointerId, last: dockH };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.currentTarget.dataset.dragging = '1';
  };
  const onMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const h = dockAfterDrag(d.h, e.clientY - d.y, window.innerHeight);
    if (h !== d.last) {
      d.last = h;
      writeVar(h);
    }
  };
  const onUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    delete e.currentTarget.dataset.dragging;
    onDockH(d.last);
  };
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      onDockH(dockH + (e.key === 'ArrowDown' ? 10 : -10));
    }
  };

  return (
    <div className="stage-size-bar" data-testid="stage-size-bar">
      <div className="stage-size-seg" role="radiogroup" aria-label="Preview size">
        {(Object.keys(DOCK_PRESETS) as DockPreset[]).map((k) => (
          <button
            key={k}
            type="button"
            role="radio"
            aria-checked={exact && picked === k}
            aria-label={`Preview size ${k === 'S' ? 'small' : k === 'M' ? 'medium' : 'large'}`}
            data-testid={`stage-size-${k}`}
            onClick={() => onDockH(DOCK_PRESETS[k])}
          >
            {k}
          </button>
        ))}
      </div>
      <div
        className="stage-resize-handle"
        role="slider"
        tabIndex={0}
        aria-label="Drag to make the preview bigger or smaller"
        aria-valuemin={DOCK_MIN}
        aria-valuemax={DOCK_MAX}
        aria-valuenow={dockH}
        aria-valuetext={`${dockH}% of the normal size`}
        data-testid="stage-resize-handle"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onKeyDown={onKey}
      >
        <span aria-hidden="true" />
      </div>
      <button type="button" className="stage-full-btn" aria-label="Full screen preview" data-testid="stage-fullscreen" onClick={onFullscreen}>
        <Maximize2 className="w-3.5 h-3.5" />
        <span>Full</span>
      </button>
    </div>
  );
};

/** The close button of the full-screen preview. */
export const StageFullscreenExit: React.FC<{ onExit: () => void }> = ({ onExit }) => {
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onExit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onExit]);
  return (
    <button type="button" className="pip-keep stage-full-exit" aria-label="Exit full screen" data-testid="stage-fullscreen-exit" onClick={onExit}>
      <Minimize2 className="w-4 h-4" />
    </button>
  );
};
