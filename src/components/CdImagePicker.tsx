/**
 * "CD image" for the CD styles (primo v1 CD, thunderclouds v1, riri v1): one photo, stored on this
 * device, printed on the disc and spinning with it in the preview, the export and the thumbnails.
 * Without one the disc shows the first background photo, else a built-in print (utils/cdImage.ts).
 */
import React from 'react';
import { Trash2, Upload } from 'lucide-react';
import { getCdDefaultArt } from '../utils/cdImage';
import { panelHint } from './styleControls';

export type CdImageSource = 'own' | 'photo' | 'default';

interface Props {
  testId: string;
  /** Which picture the disc shows now. */
  source: CdImageSource;
  /** Thumbnail of the photo the disc shows (own CD image or the fallback photo). */
  thumb?: React.ReactNode;
  preparing?: boolean;
  onPick: (file: File) => void;
  onClear: () => void;
  /** Removes the fallback photo the disc shows (only when that photo belongs to the disc). */
  onRemoveFallback?: () => void;
}

/** The built-in print, drawn once into a small round preview. */
const DefaultThumb: React.FC = () => {
  const ref = React.useRef<HTMLCanvasElement | null>(null);
  React.useEffect(() => {
    const c = ref.current;
    const art = getCdDefaultArt();
    const ctx = c?.getContext('2d');
    if (!c || !ctx || !art) return;
    ctx.drawImage(art as CanvasImageSource, 0, 0, c.width, c.height);
  }, []);
  return <canvas ref={ref} width={96} height={96} className="absolute inset-0 w-full h-full" aria-hidden="true" />;
};

export const CdImagePicker: React.FC<Props> = ({ testId, source, thumb, preparing = false, onPick, onClear, onRemoveFallback }) => (
  <div className="flex items-center gap-2.5" data-testid={testId}>
    <div className="relative w-16 h-16 shrink-0 rounded-full overflow-hidden border border-[var(--border-subtle)] bg-black">
      {source === 'default' ? <DefaultThumb /> : thumb}
      <span className="absolute left-1/2 top-1/2 w-5 h-5 -ml-2.5 -mt-2.5 rounded-full bg-black border-2 border-white/70" aria-hidden="true" />
    </div>
    <div className="min-w-0 flex-1 space-y-1.5">
      <p className={panelHint}>
        {source === 'own'
          ? 'Your CD image is printed on the disc and spins with it (preview and export).'
          : source === 'photo'
            ? 'The disc shows your first background photo. Add a CD image to print a different picture.'
            : 'No picture yet: the disc shows a built-in print. Add a CD image to put your own on it.'}
      </p>
      <div className="flex gap-1.5">
        <label className="flex-1 h-10 rounded-full border border-dashed border-[var(--accent)]/70 bg-[var(--accent-soft)] hover:border-solid transition-colors text-xs font-medium text-[var(--text-primary)] flex items-center justify-center gap-1.5 cursor-pointer">
          <Upload className="w-3.5 h-3.5" />
          {source === 'own' ? 'Replace CD image' : 'Add CD image'}
          <input
            type="file"
            accept="image/*"
            aria-label="Upload CD image"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) onPick(f);
            }}
          />
        </label>
        {(source === 'own' || (source === 'photo' && onRemoveFallback)) && (
          <button
            type="button"
            aria-label={source === 'own' ? 'Remove CD image' : 'Remove disc photo'}
            onClick={source === 'own' ? onClear : onRemoveFallback}
            className="w-10 h-10 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:text-[var(--danger)] transition-colors flex items-center justify-center"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      {preparing && (
        <div className="text-[10.5px] text-[var(--text-secondary)]" role="status" aria-live="polite">
          Preparing picture…
        </div>
      )}
    </div>
  </div>
);
