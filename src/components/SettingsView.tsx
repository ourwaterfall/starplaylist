import React from 'react';
import { Check, LogOut } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { AspectRatio, LyricStyleConfig, ThemeId, UserPreferences } from '../types/studio';
import { THEMES } from '../data/presets';
import { SongProviderPicker } from './SongProviderPicker';
import { IceButton, IceCard } from './ui/IceEffects';
import { ApiKeysSection } from './ApiKeysSection';
import { getAmbientPref, setAmbientPref } from '../utils/ambientField';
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

/** A short, readable ID from the account's uid ("CDN 4F2A 9C1E 07BD"). */
export function creatorId(uid: string): string {
  const hex = Array.from(uid || 'cadence')
    .reduce((h, c) => (Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0), 2166136261)
    .toString(16)
    .toUpperCase()
    .padStart(8, '0');
  const tail = (uid || '').replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase().padStart(4, '0');
  return `CDN ${hex.slice(0, 4)} ${hex.slice(4, 8)} ${tail}`;
}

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
  const field =
    'ui-field !h-10 text-[13px]';
  const fieldLabel = 'text-xs font-medium text-[var(--text-secondary)] block';
  return (
    <main className="flex-1 overflow-y-auto studio-scroll">
      <div className="ui-page !max-w-4xl space-y-6 sm:space-y-8 ui-fade">
        <div className="space-y-2">
          <span className="ui-eyebrow">Settings</span>
          <h1 className="ui-page-title">Settings & Themes</h1>
          <p className="ui-page-lead">
            Customize your studio workspace theme and default lyric settings. Everything saves automatically.
          </p>
        </div>

        {/* Workspace Themes */}
        <section className="space-y-4">
          <div>
            <h2 className="ui-section-title">Studio theme</h2>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Choose the lighting palette for the editor interface.
            </p>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 ui-stagger">
            {THEMES.map((theme) => {
              const active = preferences.theme === theme.id;
              const [canvas, surface, accent] = theme.swatches;
              return (
                <button
                  key={theme.id}
                  type="button"
                  data-tilt
                  aria-pressed={active}
                  onClick={() => onUpdatePreferences({ theme: theme.id as ThemeId })}
                  className={`group text-left p-2 rounded-2xl border bg-[var(--bg-surface)] shadow-[var(--hl)] transition-[border-color,box-shadow,transform] duration-200 active:scale-[0.98] ${
                    active
                      ? 'border-[color-mix(in_srgb,var(--accent)_65%,transparent)] shadow-[0_0_0_3px_var(--accent-soft)]'
                      : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  {/* a miniature of the studio in this theme */}
                  <span
                    aria-hidden="true"
                    className="relative block h-20 sm:h-24 rounded-xl overflow-hidden ring-1 ring-inset ring-black/10"
                    style={{ backgroundColor: canvas }}
                  >
                    <span className="absolute inset-x-0 top-0 h-4 flex items-center gap-1 px-2" style={{ backgroundColor: surface }}>
                      <span className="w-2 h-2 rounded-[3px]" style={{ backgroundColor: accent }} />
                      <span className="w-6 h-1 rounded-full opacity-40" style={{ backgroundColor: theme.isDark ? '#fff' : '#000' }} />
                    </span>
                    <span className="absolute left-2 top-6 bottom-2 w-[30%] rounded-md" style={{ backgroundColor: surface }}>
                      <span className="block mx-1.5 mt-1.5 h-1 rounded-full opacity-30" style={{ backgroundColor: theme.isDark ? '#fff' : '#000' }} />
                      <span className="block mx-1.5 mt-1 h-1 w-2/3 rounded-full opacity-20" style={{ backgroundColor: theme.isDark ? '#fff' : '#000' }} />
                    </span>
                    <span className="absolute right-2 top-6 left-[calc(30%+14px)] bottom-6 rounded-md" style={{ backgroundColor: theme.isDark ? '#000' : '#dfe7f1', boxShadow: `0 0 18px -6px ${accent}` }} />
                    <span className="absolute right-2 bottom-2 left-[calc(30%+14px)] h-2 flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full" style={{ backgroundColor: accent }} />
                      <span className="flex-1 h-0.5 rounded-full" style={{ background: `linear-gradient(90deg, ${accent} 40%, ${theme.isDark ? '#ffffff33' : '#00000022'} 40%)` }} />
                    </span>
                  </span>
                  <span className="flex items-start justify-between gap-2 px-1.5 pt-2.5 pb-1">
                    <span className="min-w-0">
                      <span className="block text-[13px] font-semibold text-[var(--text-primary)]">{theme.label}</span>
                      <span className="block text-[11px] text-[var(--text-muted)] mt-0.5 leading-snug">{theme.description}</span>
                    </span>
                    <span
                      className={`w-5 h-5 shrink-0 rounded-full flex items-center justify-center transition-[background-color,transform,opacity] duration-200 ${
                        active ? 'bg-[var(--accent)] text-[var(--accent-ink)] scale-100 opacity-100' : 'scale-75 opacity-0'
                      }`}
                    >
                      <Check className="w-3 h-3" strokeWidth={3} />
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Motion & depth: the 3D background */}
        <AmbientSetting />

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
                <option value={30}>30 fps (Standard)</option>
                <option value={60}>60 fps (Smooth)</option>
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
              <div className="w-full flex flex-col sm:flex-row items-center gap-5 sm:gap-8" data-testid="account-card">
                {/* the account as a blue-steel card: tilt it, it catches the light */}
                <IceCard
                  name={user.displayName || 'Signed-in Creator'}
                  role={user.email || 'Cadence creator'}
                  badge="Google account"
                  status="Synced"
                  idLabel="Creator ID"
                  idValue={creatorId(user.uid)}
                  width={300}
                  height={400}
                />
                <div className="flex flex-col items-center sm:items-start gap-3 text-center sm:text-left min-w-0">
                  <p className="text-sm text-[var(--text-secondary)] leading-relaxed max-w-[34ch]">
                    Projects, presets, themes and settings sync to this account on every device.
                  </p>
                  <IceButton size="sm" tone="glass" onClick={onSignOut} className="!h-10 shrink-0">
                    <LogOut className="w-3.5 h-3.5" />
                    Sign out
                  </IceButton>
                </div>
              </div>
            ) : (
              <>
                <div>
                  <div className="text-sm font-semibold">Sign in to back up all projects</div>
                  <div className="text-xs text-[var(--text-muted)] mt-0.5">
                    Keep your AI-transcribed lyrics, styling presets, themes, and preferences synced in the cloud.
                  </div>
                </div>
                <IceButton size="sm" onClick={onSignIn} className="!h-10 shrink-0 !font-semibold">
                  Continue with Google
                </IceButton>
              </>
            )}
          </div>
        </section>

        {/* Song & lyrics providers */}
        <section className="space-y-3" data-testid="settings-song-providers">
          <div>
            <h2 className="ui-section-title">Song & lyrics providers</h2>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Who finds the song, where its lyrics come from, and which model writes down the sung words. Auto finds the song first (Shazam → Genius → LRCLIB → Gemini web), then its lyrics (LRCLIB synced → Genius → Shazam → Gemini web), and does the word timing last.
            </p>
          </div>
          <div className="ui-card !rounded-2xl p-4 sm:p-5">
            <SongProviderPicker
              prefs={songProviders}
              keys={keys ? { groq: keys.groq?.available, replicate: keys.replicate?.available, genius: keys.genius?.available, openrouter: keys.openrouter?.available, sambanova: keys.sambanova?.available } : null}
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
            A slow field of light moving behind the app. It stops while a video plays or exports, and stays still when your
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
