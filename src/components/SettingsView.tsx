import React from 'react';
import { Check, LogOut } from 'lucide-react';
import type { User } from 'firebase/auth';
import type { AspectRatio, LyricStyleConfig, ThemeId, UserPreferences } from '../types/studio';
import { THEMES } from '../data/presets';

interface SettingsViewProps {
  preferences: UserPreferences;
  currentProjectStyle: LyricStyleConfig;
  user: User | null;
  onUpdatePreferences: (patch: Partial<UserPreferences>) => void;
  onSaveCurrentStyleAsDefault: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  defaultSavedFlash: boolean;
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
}) => {
  return (
    <main className="flex-1 overflow-y-auto studio-scroll section-enter">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 pt-6 pb-10 sm:py-10 space-y-5">
        <div className="pb-2">
          <h1 className="text-[26px] sm:text-[30px] leading-tight font-extrabold tracking-[-0.025em] text-[var(--text-primary)]">Settings</h1>
          <p className="text-sm text-[var(--text-secondary)] mt-1.5 max-w-2xl leading-relaxed">
            Customize your studio workspace theme and default lyric settings. Everything saves automatically.
          </p>
        </div>

        {/* Workspace Themes */}
        <section className="ui-card p-4 sm:p-5 space-y-4">
          <div>
            <h2 className="text-base font-bold tracking-tight">Studio theme</h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Choose the lighting palette for the editor interface.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {THEMES.map((theme) => {
              const active = preferences.theme === theme.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onUpdatePreferences({ theme: theme.id as ThemeId })}
                  className={`text-left p-4 rounded-xl border transition-colors bg-[var(--bg-surface)] ${
                    active ? 'border-[var(--accent)]' : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-1.5">
                      {theme.swatches.map((hex, i) => (
                        <span
                          key={i}
                          className="w-5 h-5 rounded-full border border-black/15"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                    {active && <Check className="w-4 h-4 text-[var(--accent)]" />}
                  </div>
                  <div className="text-sm font-medium text-[var(--text-primary)]">{theme.label}</div>
                  <div className="text-xs text-[var(--text-muted)] mt-1 leading-snug">{theme.description}</div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Saved Lyric & Export Defaults */}
        <section className="ui-card p-4 sm:p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold tracking-tight">Default lyric preferences</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Applied automatically whenever you transcribe a new song or video.
              </p>
            </div>
            <button
              type="button"
              onClick={onSaveCurrentStyleAsDefault}
              className="px-3.5 py-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap shrink-0"
            >
              {defaultSavedFlash ? 'Default style saved' : 'Use current project style as default'}
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="pref-aspect" className="text-xs text-[var(--text-secondary)] block">
                Default aspect ratio
              </label>
              <select
                id="pref-aspect"
                value={preferences.defaultAspectRatio}
                onChange={(e) => onUpdatePreferences({ defaultAspectRatio: e.target.value as AspectRatio })}
                className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
              >
                <option value="16:9">16:9 Landscape</option>
                <option value="4:3">4:3 Classic</option>
                <option value="9:16">9:16 Vertical Reels</option>
                <option value="1:1">1:1 Square</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="pref-res" className="text-xs text-[var(--text-secondary)] block">
                Default export resolution
              </label>
              <select
                id="pref-res"
                value={preferences.defaultExportResolution}
                onChange={(e) => onUpdatePreferences({ defaultExportResolution: e.target.value as '720p' | '1080p' })}
                className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
              >
                <option value="1080p">1080p Full HD</option>
                <option value="720p">720p HD</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="pref-fps" className="text-xs text-[var(--text-secondary)] block">
                Default frame rate
              </label>
              <select
                id="pref-fps"
                value={preferences.defaultExportFps}
                onChange={(e) => onUpdatePreferences({ defaultExportFps: Number(e.target.value) as 24 | 30 | 60 })}
                className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
              >
                <option value={24}>24 fps (Cinema)</option>
                <option value={30}>30 fps (Standard)</option>
                <option value={60}>60 fps (Smooth)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="pref-offset" className="text-xs text-[var(--text-secondary)] block">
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
                className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-mono-time text-[var(--text-primary)]"
              />
            </div>
          </div>

          <label className="flex items-center justify-between gap-4 p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
            <div>
              <div className="text-sm font-medium">Auto-save projects and lyric settings</div>
              <div className="text-xs text-[var(--text-muted)] mt-0.5">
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
        <section className="ui-card p-4 sm:p-5 space-y-4">
          <h2 className="text-base font-bold tracking-tight">Google account & cloud sync</h2>
          <div className="p-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            {user ? (
              <>
                <div className="flex items-center gap-3 min-w-0">
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={user.displayName || 'User'}
                      referrerPolicy="no-referrer"
                      className="w-10 h-10 rounded-full object-cover border border-[var(--border-subtle)]"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] flex items-center justify-center text-sm font-semibold">
                      {(user.displayName || user.email || 'U')[0].toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{user.displayName || 'Signed-in Creator'}</div>
                    <div className="text-xs text-[var(--text-muted)] truncate">{user.email}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="px-3.5 py-2 rounded-md border border-[var(--border-strong)] text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </>
            ) : (
              <>
                <div>
                  <div className="text-sm font-medium">Sign in to back up all projects</div>
                  <div className="text-xs text-[var(--text-muted)] mt-0.5">
                    Keep your AI-transcribed lyrics, styling presets, themes, and preferences synced in the cloud.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onSignIn}
                  className="px-4 py-2 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-medium hover:opacity-90 whitespace-nowrap shrink-0"
                >
                  Continue with Google
                </button>
              </>
            )}
          </div>
        </section>

        {/* Keyboard shortcuts */}
        <section className="ui-card p-4 sm:p-5 space-y-3">
          <h2 className="text-base font-bold tracking-tight">Keyboard shortcuts</h2>
          <div className="divide-y divide-[var(--border-subtle)] border border-[var(--border-subtle)] rounded-xl bg-[var(--bg-surface)]">
            {SHORTCUTS.map((s) => (
              <div key={s.key} className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs">
                <span className="text-[var(--text-secondary)]">{s.action}</span>
                <kbd className="font-mono-time px-2 py-0.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-primary)]">
                  {s.key}
                </kbd>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
};
