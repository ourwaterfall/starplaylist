/**
 * Glass TikTok watermark settings (Watermark group), shared by every style that draws it
 * (glassWatermark.ts: GLASS_WM_STYLES). Every knob lives in `style.glassWm` (one Firestore field).
 */
import type { LyricStyleConfig } from '../types/studio';
import { GLASS_WM_DEFAULT_USER, GLASS_WM_RANGES, glassWmSettings, hasGlassWatermark, type GlassWmPlace, type GlassWmSettings } from '../utils/glassWatermark';
import { PSection, PSeg, PSlider, ToggleSection, panelInput } from './styleControls';

export function GlassWatermarkSection(p: { style: LyricStyleConfig; onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void }) {
  if (!hasGlassWatermark(p.style.animationStyle)) return null;
  const s = glassWmSettings(p.style);
  const set = (patch: Partial<GlassWmSettings>) => p.onUpdateStyle({ glassWm: { ...s, ...patch } });
  return (
    <PSection group="watermark" title="Glass TikTok watermark" order={20} testId="glass-watermark-section" keywords="tiktok glass handle username sweep shine logo">
      <ToggleSection
        label="Glass TikTok watermark"
        hint="TikTok note in a glass ring with your handle, near the lyrics, with a light sweep."
        checked={s.on}
        onChange={(v) => set({ on: v })}
        testId="glass-watermark-toggle"
      >
        <div className="space-y-3">
          <div className="space-y-1">
            <label htmlFor="glass-wm-user" className="text-[11px] text-[var(--text-muted)]">
              Username
            </label>
            <input
              id="glass-wm-user"
              type="text"
              aria-label="Glass watermark username"
              maxLength={32}
              value={s.user}
              placeholder={GLASS_WM_DEFAULT_USER}
              onChange={(e) => set({ user: e.target.value })}
              className={panelInput}
            />
            <p className="text-[11px] leading-snug text-[var(--text-muted)]">Drawn in Arial Narrow (the bundled look-alike where Arial Narrow is not installed). Blank shows {GLASS_WM_DEFAULT_USER}.</p>
          </div>
          <PSeg<GlassWmPlace>
            label="Placement"
            value={s.place}
            options={[
              ['auto', 'Near the text'],
              ['below', 'Under'],
              ['above', 'Over'],
            ]}
            onChange={(v) => set({ place: v })}
          />
          <div className="grid grid-cols-2 gap-3">
            <PSlider label="Size" value={s.size} min={GLASS_WM_RANGES.size[0]} max={GLASS_WM_RANGES.size[1]} unit="%" onChange={(v) => set({ size: v })} />
            <PSlider label="Opacity" value={s.opacity} min={GLASS_WM_RANGES.opacity[0]} max={GLASS_WM_RANGES.opacity[1]} unit="%" onChange={(v) => set({ opacity: v })} />
          </div>
          <ToggleSection label="Light sweep" hint="A shine runs across the ring and the handle when a line comes in." checked={s.sweep} onChange={(v) => set({ sweep: v })} small>
            <PSlider label="Sweep speed" value={s.sweepSpeed} min={GLASS_WM_RANGES.sweepSpeed[0]} max={GLASS_WM_RANGES.sweepSpeed[1]} unit="%" onChange={(v) => set({ sweepSpeed: v })} />
          </ToggleSection>
        </div>
      </ToggleSection>
    </PSection>
  );
}

