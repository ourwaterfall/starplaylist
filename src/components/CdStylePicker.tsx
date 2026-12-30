/**
 * "CD style" picker for sir.erok v2: 16 disc and media types — the classic printed disc in the
 * line-art case, the X-ray glass reference, and 14 different physical objects (cassette tape,
 * MiniDisc, mini CD sleeve, vinyl LP, 7" single, picture disc, digipak, slim case, tyvek envelope,
 * spindle stack, wallet sleeve, floppy disk, tape reel, 8-track cartridge). Each tile is a small
 * live-rendered preview (utils/sirErokV2CdArt.ts cdStyleThumb, cached).
 */
import React from 'react';
import { EROK2_CD_STYLES, type Erok2CdStyle } from '../utils/sirErokV2Style';
import { cdStyleThumb } from '../utils/sirErokV2CdArt';
import { panelHint } from './styleControls';

interface Props {
  value: Erok2CdStyle;
  onChange: (v: Erok2CdStyle) => void;
  testId?: string;
}

export const CdStylePicker: React.FC<Props> = ({ value, onChange, testId = 'sirerokv2-cd-style' }) => {
  const refs = React.useRef<Record<string, HTMLCanvasElement | null>>({});
  const draw = React.useCallback(() => {
    for (const st of EROK2_CD_STYLES) {
      const cv = refs.current[st.id];
      const ctx = cv?.getContext('2d');
      if (!cv || !ctx) continue;
      const thumb = cdStyleThumb(st.id, cv.width, '#FFFFFF');
      ctx.clearRect(0, 0, cv.width, cv.height);
      if (thumb) ctx.drawImage(thumb as unknown as CanvasImageSource, 0, 0);
    }
  }, []);
  React.useEffect(() => {
    draw();
    // every tile shows the built-in print on its label / disc once it has loaded
    window.addEventListener('cadence-art-ready', draw);
    return () => window.removeEventListener('cadence-art-ready', draw);
  }, [draw]);
  const sel = EROK2_CD_STYLES.find((s) => s.id === value) ?? EROK2_CD_STYLES[0];
  return (
    <div data-testid={testId}>
      <div role="radiogroup" aria-label="CD style" className="grid grid-cols-4 gap-1.5">
        {EROK2_CD_STYLES.map((st) => {
          const on = st.id === value;
          return (
            <button
              key={st.id}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={st.label}
              title={st.hint}
              data-testid={`${testId}-${st.id}`}
              onClick={() => onChange(st.id)}
              className={`flex flex-col items-center gap-1 rounded-xl p-1 pb-1.5 border transition-colors ${
                on ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-[var(--border-subtle)] bg-[var(--bg-input)] hover:border-[var(--accent)]/60'
              }`}
            >
              <canvas
                ref={(el) => {
                  refs.current[st.id] = el;
                }}
                width={112}
                height={112}
                className="w-full aspect-square rounded-lg block"
                aria-hidden="true"
              />
              <span className={`block text-[10px] leading-tight text-center ${on ? 'text-[var(--text-primary)] font-semibold' : 'text-[var(--text-secondary)]'}`}>{st.label}</span>
            </button>
          );
        })}
      </div>
      <p className={`${panelHint} mt-1.5`} data-testid={`${testId}-hint`}>
        <b>{sel.label}:</b> {sel.hint}
      </p>
    </div>
  );
};

export default CdStylePicker;
