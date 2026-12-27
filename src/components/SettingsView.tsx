import React from 'react';
import { BuildBadge } from './BuildBadge';
import { Check, LogOut } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { AspectRatio, LyricStyleConfig, ThemeId, ThemeMeta, UserPreferences } from '../types/studio';
import { normalizeThemeId } from '../theme/accentThemes';
import { THEMES } from '../data/presets';
import { SongProviderPicker } from './SongProviderPicker';
import { IceStarButton } from './ui/IceEffects';
import { Crystal } from './ui';
import { ApiKeysSection } from './ApiKeysSection';
import { getAmbientPref, setAmbientPref } from '../utils/ambientField';
import { getMotionPref, isCalmMotion, setMotionPref, type MotionPref } from '../utils/motionPref';
import { readIntroSetting, writeIntroSetting, type IntroSetting } from '../utils/introTiming';
import { resolveProviderPrefs, saveLocalProviderPrefs, type KeyStatus } from '../utils/providerClient';

interface SettingsViewProps {
  preferences: UserPreferences;
  currentProjectStyle: LyricStyleConfig;
  user: User | null;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => void;
  onSaveCurrentStyleAsDefault: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  defaultSavedFlash: boolean;
  /** Called when API keys change, so the provider pickers update which models need a key. */
  onApiKeysChanged?: (k: KeyStatus) => void;
}

const THEME_GROUPS: Array<{ id: ThemeMeta['group']; label: string }> = [
  { id: 'signature', label: 'Signature' },
  { id: 'rainbow', label: 'Rainbow' },
  { id: 'unique', label: 'Unique' },
];

const SHORTCUTS = [
  { key: 'Space', action: 'Play or pause preview' },
  { key: '← / →', action: 'Seek backward or forward 2 seconds' },
  { key: 'M', action: 'Stamp current playhead as selected line start' },
  { key: 'S', action: 'Split selected line at playhead' },
  { key: 'Cmd/Ctrl + Z', action: 'Undo lyric timing or text edit' },
  { key: 'Cmd/Ctrl + Shift + Z', action: 'Redo edit' },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  preferences,
  user,
  onUpdatePreferences,
  onSaveCurrentStyleAsDefault,
  onSignIn,
  onSignOut,
  defaultSavedFlash,
  onApiKeysChanged,
}) => {
  const [keys, setKeys] = React.useState<KeyStatus | null>(null);
  const songProviders = resolveProviderPrefs(preferences.songProviders);
  const currentTheme = normalizeThemeId(preferences.theme);
  const field =
    'ui-field !h-10 text-[13px]';
  const fieldLabel = 'text-xs font-medium text-[var(--text-secondary)] block';
  return (
    <main className="flex-1 overflow-y-auto studio-scroll">
      <div className="ui-page !max-w-4xl space-y-6 sm:space-y-8 ui-fade">
        <div className="relative flex items-start justify-between gap-4 pb-6 border-b border-[var(--border-subtle)] max-sm:pr-24">
          <div className="space-y-2 min-w-0">
            <span className="ui-eyebrow">Settings</span>
            <h1 className="ui-page-title">Settings &amp; <em>Themes</em></h1>
            <p className="ui-page-lead">
              Customize your studio workspace theme and default lyric settings. Everything saves automatically.
            </p>
          </div>
          <Crystal variant="badge" className="page-crystal" />
        </div>

        {/* Workspace Themes: Black Ice's black glass, lit in any colour */}
        <section className="space-y-5" aria-labelledby="theme-title">
          <div className="flex items-end justify-between gap-3">
            <div>
              <h2 id="theme-title" className="ui-section-title">Studio theme</h2>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                The same black glass, lit in the colour you pick. Changes the whole interface (never your videos).
              </p>
            </div>
            <span className="text-[11px] text-[var(--text-muted)] tabular-nums shrink-0">{THEMES.length} themes</span>
          </div>
          {THEME_GROUPS.map((g) => {
            const list = THEMES.filter((t) => t.group === g.id);
            if (list.length === 0) return null;
            return (
              <div key={g.id} className="space-y-2.5">
                <h3 className="ui-eyebrow">{g.label}</h3>
                <div
                  role="radiogroup"
                  aria-label={`${g.label} themes`}
                  className={g.id === 'signature' ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5' : 'theme-grid grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2 sm:gap-2.5'}
                >
                  {list.map((theme) => {
                    const active = currentTheme === theme.id;
                    const accent = theme.swatches[2];
                    const second = theme.second ?? accent;
                    return (
                      <button
                        key={theme.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        aria-label={`${theme.label}: ${theme.description}`}
                        data-testid={`theme-${theme.id}`}
                        onClick={() => onUpdatePreferences({ theme: theme.id as ThemeId })}
                        className={`theme-tile group ${g.id === 'signature' ? 'theme-tile--wide' : ''}`}
                        data-active={active ? 'true' : 'false'}
                        data-tilt={g.id === 'signature' ? '' : undefined}
                        style={{ '--tile-accent': accent, '--tile-second': second } as React.CSSProperties}
                      >
                        <span aria-hidden="true" className="theme-tile-orb">
                          <span className="theme-tile-glint" />
                          <span className={`theme-tile-check ${active ? 'is-on' : ''}`}>
                            <Check className="w-3 h-3" strokeWidth={3} />
                          </span>
                        </span>
                        <span className="theme-tile-text">
                          <span className="theme-tile-name">{theme.label}</span>
                          <span className="theme-tile-desc">{theme.description}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </section>

        {/* Motion & depth: how much the interface moves, and the 3D background */}
        <ReduceMotionSetting />
        <AmbientSetting />

        {/* the opening intro when the app opens */}
        <IntroSettingCard />

        {/* Saved Lyric & Export Defaults */}
        <section className="ui-card !rounded-2xl p-4 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="ui-section-title">Default lyric preferences</h2>
              <p className="text-xs text-[var(--text-muted)] mt-1">
                Applied automatically whenever you transcribe a new song or video.
              </p>
            </div>
            <button
              type="button"
              onClick={onSaveCurrentStyleAsDefault}
              className="ui-btn ui-btn-secondary ui-btn-pill !h-10 shrink-0"
            >
              {defaultSavedFlash && <Check className="w-3.5 h-3.5 text-[var(--success)] ui-pop" />}
              {defaultSavedFlash ? 'Default style saved' : 'Use current project style as default'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="pref-aspect" className={fieldLabel}>
                Default aspect ratio
              </label>
              <select
                id="pref-aspect"
                value={preferences.defaultAspectRatio}
                onChange={(e) => onUpdatePreferences({ defaultAspectRatio: e.target.value as AspectRatio })}
                className={field}
              >
                <option value="16:9">16:9 Landscape</option>
                <option value="4:3">4:3 Classic</option>
                <option value="9:16">9:16 Vertical Reels</option>
                <option value="1:1">1:1 Square</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="pref-res" className={fieldLabel}>
                Default export resolution
              </label>
              <select
                id="pref-res"
                value={preferences.defaultExportResolution}
                onChange={(e) => onUpdatePreferences({ defaultExportResolution: e.target.value as '720p' | '1080p' })}
                className={field}
              >
                <option value="1080p">1080p Full HD</option>
                <option value="720p">720p HD</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="pref-fps" className={fieldLabel}>
                Default frame rate
              </label>
              <select
                id="pref-fps"
                value={preferences.defaultExportFps}
                onChange={(e) => onUpdatePreferences({ defaultExportFps: Number(e.target.value) as 24 | 30 | 60 })}
                className={field}
              >
                <option value={24}>24 fps (Cinema)</option>
                <option value={30}>30 fps</option>
                <option value={60}>60 fps (Smooth, default)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="pref-offset" className={fieldLabel}>
                Default timing offset (ms)
              </label>
              <input
                id="pref-offset"
                type="number"
                min={-5000}
                max={5000}
                step={25}
                value={preferences.defaultTimingOffsetMs}
                onChange={(e) => onUpdatePreferences({ defaultTimingOffsetMs: Number(e.target.value) || 0 })}
                className={`${field} font-mono-time`}
              />
            </div>
          </div>

          <label className="flex items-center justify-between gap-4 p-4 rounded-xl bg-[color-mix(in_srgb,var(--text-primary)_3%,transparent)] ring-1 ring-[var(--border-subtle)] cursor-pointer">
            <div>
              <div className="text-[13px] font-semibold">Auto-save projects and lyric settings</div>
              <div className="text-xs text-[var(--text-muted)] mt-0.5 leading-relaxed">
                Saves edits continuously to local storage and syncs to your Google account when signed in.
              </div>
            </div>
            <input
              type="checkbox"
              checked={preferences.autoSaveEnabled}
              onChange={(e) => onUpdatePreferences({ autoSaveEnabled: e.target.checked })}
              className="accent-[var(--accent)] w-4 h-4 rounded shrink-0"
            />
          </label>
        </section>

        {/* Google Account */}
        <section className="space-y-3">
          <h2 className="ui-section-title">Google account & cloud sync</h2>
          <div className="ui-card !rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            {user ? (
              <>
                <div className="flex items-center gap-3.5 min-w-0">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'User'}
                      referrerPolicy="no-referrer"
                      className="w-12 h-12 rounded-full object-cover ring-2 ring-[var(--border-strong)]"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-full bg-[linear-gradient(135deg,var(--accent-soft),color-mix(in_srgb,var(--accent)_30%,transparent))] ring-1 ring-[color-mix(in_srgb,var(--accent)_35%,transparent)] text-[var(--accent)] flex items-center justify-center text-base font-bold">
                      {(user.displayName || user.email || 'U')[0].toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-[15px] font-semibold truncate">{user.displayName || 'Signed-in Creator'}</div>
                    <div className="text-xs text-[var(--text-muted)] truncate">{user.email}</div>
                  </div>
                </div>
                <IceStarButton tone="quiet" onClick={onSignOut} className="!h-10 !py-0 !px-4 shrink-0 text-[13px]">
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </IceStarButton>
              </>
            ) : (
              <>
                <div>
                  <div className="text-sm font-semibold">Sign in to back up all projects</div>
                  <div className="text-xs text-[var(--text-muted)] mt-0.5">
                    Keep your AI-transcribed lyrics, styling presets, themes, and preferences synced in the cloud.
                  </div>
                </div>
                <IceStarButton onClick={onSignIn} className="!h-10 !py-0 !px-5 shrink-0 text-[13px] !font-semibold">
                  Continue with Google
                </IceStarButton>
              </>
            )}
          </div>
        </section>

        {/* Song & lyrics providers */}
        <section className="space-y-3" data-testid="settings-song-providers">
          <div>
            <h2 className="ui-section-title">Song & lyrics providers</h2>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Who finds the song, where its lyrics come from, and which model writes down the sung words (free models first by default; Gemini only when none of them can). Auto finds the song first (Shazam → Genius → LRCLIB → Gemini web), then its lyrics (LRCLIB synced → Genius → Shazam → Gemini web), and does the word timing last.
            </p>
          </div>
          <div className="ui-card !rounded-2xl p-4 sm:p-5">
            <SongProviderPicker
              prefs={songProviders}
              keys={keys ? Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, Boolean(v?.available)])) : null}
              onChange={(next) => {
                saveLocalProviderPrefs(next);
                onUpdatePreferences({ songProviders: next });
              }}
            />
          </div>
        </section>

        <ApiKeysSection
          signedIn={Boolean(user)}
          onChanged={(k) => {
            setKeys(k);
            onApiKeysChanged?.(k);
          }}
        />

        {/* Keyboard shortcuts */}
        <section className="space-y-3">
          <h2 className="ui-section-title">Keyboard shortcuts</h2>
          <div className="ui-card !rounded-2xl divide-y divide-[var(--border-subtle)] overflow-hidden">
            {SHORTCUTS.map((s) => (
              <div key={s.key} className="px-4 sm:px-5 py-3 flex items-center justify-between gap-4 text-[13px]">
                <span className="text-[var(--text-secondary)]">{s.action}</span>
                <kbd className="kbd !h-6 !px-2 !text-xs shrink-0">{s.key}</kbd>
              </div>
            ))}
          </div>
        </section>

        <p className="text-[11px] text-[var(--text-muted)] flex items-center gap-2 pb-2">
          App version <BuildBadge />
        </p>
      </div>
    </main>
  );
};

/** Settings → Motion & depth: turns the moving 3D background on / off (kept on this device). */
const AmbientSetting: React.FC = () => {
  const [on, setOn] = React.useState<boolean>(() => getAmbientPref());
  return (
    <section className="ui-card !rounded-2xl p-4 sm:p-5">
      <label className="flex items-center justify-between gap-4 cursor-pointer">
        <span className="min-w-0">
          <span className="block ui-section-title">3D ambient background</span>
          <span className="block text-xs text-[var(--text-muted)] mt-1 leading-relaxed max-w-[60ch]">
            A slow tunnel of blue light lines turning behind the app. It stops while a video plays or exports, and stays still when your
            device asks for reduced motion. Kept on this device.
          </span>
        </span>
        <input
          type="checkbox"
          checked={on}
          aria-label="3D ambient background"
          data-testid="ambient-toggle"
          onChange={(e) => {
            setOn(e.target.checked);
            setAmbientPref(e.target.checked);
          }}
        />
      </label>
    </section>
  );
};

const MOTION_OPTIONS: Array<{ id: MotionPref; label: string; hint: string }> = [
  { id: 'auto', label: 'Auto', hint: 'On for phones, tablets & previews' },
  { id: 'reduce', label: 'On', hint: 'Everything stays still' },
  { id: 'full', label: 'Off', hint: 'Full motion everywhere' },
];

/** Settings → Reduce motion: auto (default), on or off. Kept on this device (src/utils/motionPref.ts). */
export const ReduceMotionSetting: React.FC = () => {
  const [value, setValue] = React.useState<MotionPref>(() => getMotionPref());
  const [calmNow, setCalmNow] = React.useState<boolean>(() => isCalmMotion());
  return (
    <section className="ui-card !rounded-2xl p-4 sm:p-5 space-y-3" data-testid="reduce-motion-setting">
      <div className="min-w-0">
        <h2 id="reduce-motion-title" className="ui-section-title">Reduce motion</h2>
        <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed max-w-[60ch]">
          Stops screen swings, entrance animations, glass blur and the moving 3D star and background, so nothing flickers or jumps.
          Same colours and look, just still. The video preview and your exports are not affected. Kept on this device.
        </p>
      </div>
      <div role="radiogroup" aria-labelledby="reduce-motion-title" className="grid grid-cols-3 gap-2">
        {MOTION_OPTIONS.map((o) => {
          const on = value === o.id;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={on}
              data-testid={`reduce-motion-${o.id}`}
              onClick={() => {
                setValue(o.id);
                setMotionPref(o.id);
                setCalmNow(isCalmMotion());
              }}
              className={`rounded-xl px-3 py-2.5 text-left ring-1 transition-colors ${
                on
                  ? 'ring-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]'
                  : 'ring-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--text-primary)_3%,transparent)]'
              }`}
            >
              <span className="block text-[13px] font-semibold">{o.label}</span>
              <span className="block text-[11px] text-[var(--text-muted)] mt-0.5">{o.hint}</span>
            </button>
          );
        })}
      </div>
      <p className="text-[11px] text-[var(--text-muted)]" data-testid="reduce-motion-status">
        {calmNow ? 'Motion is reduced on this device right now.' : 'Full motion on this device right now.'}
      </p>
    </section>
  );
};

const INTRO_OPTIONS: Array<{ id: IntroSetting; label: string; hint: string }> = [
  { id: 'full', label: 'Full', hint: 'About 3 seconds' },
  { id: 'short', label: 'Short', hint: 'About 1.5 seconds' },
  { id: 'off', label: 'Off', hint: 'Straight in' },
];

/** Opening intro: full (default), short or off. Kept on this device; read by index.html at launch. */
export const IntroSettingCard: React.FC = () => {
  const [value, setValue] = React.useState<IntroSetting>(() => readIntroSetting());
  return (
    <section className="ui-card !rounded-2xl p-4 sm:p-5 space-y-3" data-testid="intro-setting">
      <div className="min-w-0">
        <h2 id="intro-setting-title" className="ui-section-title">Opening intro</h2>
        <p className="text-xs text-[var(--text-muted)] mt-1 leading-relaxed max-w-[60ch]">
          The ourstarplaylist intro that plays when the app opens. Tap it to skip. With reduced motion on your device it only fades. Kept on
          this device.
        </p>
      </div>
      <div role="radiogroup" aria-labelledby="intro-setting-title" className="grid grid-cols-3 gap-2">
        {INTRO_OPTIONS.map((o) => {
          const on = value === o.id;
          return (
            <button
              key={o.id}
              type="button"
              role="radio"
              aria-checked={on}
              data-testid={`intro-setting-${o.id}`}
              onClick={() => {
                setValue(o.id);
                writeIntroSetting(o.id);
              }}
              className={`rounded-xl px-3 py-2.5 text-left ring-1 transition-colors ${
                on
                  ? 'ring-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_14%,transparent)]'
                  : 'ring-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--text-primary)_3%,transparent)]'
              }`}
            >
              <span className="block text-[13px] font-semibold">{o.label}</span>
              <span className="block text-[11px] text-[var(--text-muted)] mt-0.5">{o.hint}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
};
