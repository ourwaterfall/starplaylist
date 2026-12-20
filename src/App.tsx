import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Check,
  Clapperboard,
  Download,
  FolderOpen,
  Palette,
  Pause,
  Play,
  Redo2,
  Save,
  Settings2,
  SkipBack,
  Undo2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  LyricAnimationStyle,
  AppSection,
  AspectRatio,
  CloudSyncState,
  LeftInspectorTab,
  LyricLine,
  LyricProject,
  LyricStyleConfig,
  ThemeId,
  UserPreferences,
  UserPreset,
} from './types/studio';
import { DEFAULT_PREFERENCES, DEFAULT_STYLE_CONFIG, THEMES, createDemoProject } from './data/presets';
import {
  clamp,
  createSafeId,
  distributeWordsProportionally,
  findActiveLyric,
  formatTimecode,
  mergeLyricLines,
  normalizeLyricLines,
  shiftAllLines,
  splitLyricLine,
} from './utils/lyrics';
import { extractAudioAndWaveform, encodeAudioSliceToWav, generateDemoAmbientWav } from './utils/audioExtract';
import {
  formatFetchErrorMessage,
  isNetworkFetchError,
  isRetryableHttpStatus,
  MAX_TRANSCRIBE_CHUNK_BYTES,
} from './utils/transcriptionPlan';
import {
  normalizeProjectStyles,
  patchActiveStyle,
  referencedPhotoIds,
  resetActiveStyle,
  switchProjectStyle,
} from './utils/styleSettings';
import { createAssetId, deleteAsset, loadAsset, saveAsset } from './utils/assetStore';
import { addUserFont, restoreUserFonts, type UserFont } from './utils/fontStore';
import { disposePhoto, PHOTO_MAX_EDGE, preparePhoto, type PreparedPhoto } from './utils/photoBackdrop';
import { deleteLocalMediaBlob, listLocalMediaIds, loadLocalMediaBlob, saveLocalMediaBlob } from './utils/audioStore';
import { advanceClockTime } from './utils/playbackClock';
import { styleUsesVideoBackdrop } from './utils/ilhamStyle';
import {
  auth,
  deleteCloudPreset,
  deleteCloudProject,
  listenCloudPresets,
  listenCloudProjects,
  listCloudProjects,
  loadCloudPresets,
  loadCloudPreferences,
  saveCloudPreferences,
  saveCloudPreset,
  saveCloudProject,
  signInWithGoogle,
  signOutUser,
} from './firebase';
import { PreviewCanvas } from './components/PreviewCanvas';
import { WaveformTimeline } from './components/WaveformTimeline';
import { LyricsInspector } from './components/LyricsInspector';
import { ImportModal } from './components/ImportModal';
import { ProjectsView } from './components/ProjectsView';
import { SettingsView } from './components/SettingsView';
import { ExportView } from './components/ExportView';

const LS_PROJECTS_KEY = 'cadence_projects_v2';
const LS_ACTIVE_ID_KEY = 'cadence_active_project_v2';
const LS_PREFS_KEY = 'cadence_preferences_v2';

function loadLocalProjects(): LyricProject[] {
  try {
    // Clear legacy v1 seed demo lyrics once
    localStorage.removeItem('cadence_projects_v1');
    localStorage.removeItem('cadence_active_project_v1');
    const raw = localStorage.getItem(LS_PROJECTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((proj) => normalizeProjectStyles(proj) as LyricProject);
  } catch {
    return [];
  }
}

function loadLocalPrefs(): UserPreferences {
  try {
    const raw = localStorage.getItem(LS_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    const validTheme = THEMES.some((t) => t.id === parsed.theme) ? (parsed.theme as ThemeId) : 'obsidian';
    return {
      ...DEFAULT_PREFERENCES,
      ...parsed,
      theme: validTheme,
      defaultStyle: {
        ...DEFAULT_PREFERENCES.defaultStyle,
        ...(parsed.defaultStyle || {}),
      },
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

const NAV_ITEMS: Array<{ id: AppSection; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'studio', label: 'Studio', Icon: Clapperboard },
  { id: 'projects', label: 'Projects', Icon: FolderOpen },
  { id: 'settings', label: 'Settings', Icon: Settings2 },
  { id: 'export', label: 'Export', Icon: Download },
];

/** True on desktop-width screens (Tailwind `lg`), where the studio keeps its side-by-side layout. */
function useIsDesktopLayout(): boolean {
  const query = '(min-width: 1024px)';
  const [matches, setMatches] = useState(() =>
    typeof window === 'undefined' || !window.matchMedia ? true : window.matchMedia(query).matches
  );
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mql = window.matchMedia(query);
    const onChange = () => setMatches(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  return matches;
}

const TransportTimecode: React.FC<{
  currentTimeRef: React.MutableRefObject<number>;
  durationSec: number;
  subscribeTime: (cb: (t: number) => void) => () => void;
}> = React.memo(({ currentTimeRef, durationSec, subscribeTime }) => {
  const spanRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const apply = (t: number) => {
      if (spanRef.current) spanRef.current.textContent = formatTimecode(t, true);
    };
    apply(currentTimeRef.current);
    return subscribeTime(apply);
  }, [currentTimeRef, subscribeTime]);

  return (
    <div className="font-mono-time text-xs text-[var(--text-primary)] ml-2 tabular-nums">
      <span ref={spanRef}>{formatTimecode(currentTimeRef.current, true)}</span>
      <span className="text-[var(--text-muted)]"> / {formatTimecode(durationSec, true)}</span>
    </div>
  );
});

export default function App() {
  // Initial deterministic hydration
  const initialData = useMemo(() => {
    const local = loadLocalProjects();
    const list = local.length > 0 ? local : [createDemoProject('local')];
    const savedActive = localStorage.getItem(LS_ACTIVE_ID_KEY);
    const active = list.find((p) => p.id === savedActive)?.id || list[0].id;
    return { list, active, prefs: loadLocalPrefs() };
  }, []);

  const [section, setSection] = useState<AppSection>('studio');
  const [inspectorTab, setInspectorTab] = useState<LeftInspectorTab>('lyrics');
  const [projects, setProjects] = useState<LyricProject[]>(initialData.list);
  const [activeProjectId, setActiveProjectId] = useState<string>(initialData.active);
  const [preferences, setPreferences] = useState<UserPreferences>(initialData.prefs);
  const [presets, setPresets] = useState<UserPreset[]>([]);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(initialData.list[0]?.lyrics[0]?.id || null);
  const [importOpen, setImportOpen] = useState(false);

  // Auth & cloud sync
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [syncState, setSyncState] = useState<CloudSyncState>('local');
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);
  const [defaultSavedFlash, setDefaultSavedFlash] = useState(false);
  const [justSavedFlash, setJustSavedFlash] = useState(false);
  const [storedMediaIds, setStoredMediaIds] = useState<Set<string>>(() => new Set());

  // Playback & media refs
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const backdropVideoRef = useRef<HTMLVideoElement | null>(null);
  const canvasExportRef = useRef<HTMLCanvasElement | null>(null);
  const currentTimeRef = useRef<number>(0);
  const activeMediaUrlRef = useRef<string | null>(null);
  const activeVideoUrlRef = useRef<string | null>(null);
  const loadedMediaProjectRef = useRef<string | null>(null);
  const timeSubscribersRef = useRef<Set<(t: number) => void>>(new Set());

  const [isPlaying, setIsPlaying] = useState(false);
  const [activeLineId, setActiveLineId] = useState<string | null>(null);
  const [volume, setVolume] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [hasLocalMedia, setHasLocalMedia] = useState(true);
  const [isRefining, setIsRefining] = useState(false);

  const isPlayingRef = useRef(false);
  const activeLineIdRef = useRef<string | null>(null);
  const volumeRef = useRef(0.85);
  const isMutedRef = useRef(false);
  const playbackRateRef = useRef(1);
  const durationSecRef = useRef(42);
  const playbackModeRef = useRef<'audio' | 'clock'>('audio');
  const lastClockMsRef = useRef<number>(0);
  const lastAudioSampleRef = useRef<number>(-1);
  const audioStallStartMsRef = useRef<number>(0);

  // Undo / redo history for lyrics edits
  const [history, setHistory] = useState<LyricLine[][]>([]);
  const [redoStack, setRedoStack] = useState<LyricLine[][]>([]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0],
    [projects, activeProjectId]
  );
  const usesVideoBackdrop = activeProject ? styleUsesVideoBackdrop(activeProject.style) : false;

  // Background photos of the active style, decoded + pre-scaled once (cached by asset id).
  // Decoded one at a time straight to a capped size (see photoBackdrop.ts), so a batch of 12 MP+
  // phone photos never sits in memory at full size (that blacked out budget Android phones).
  const backdropPhotosRef = useRef<PreparedPhoto[]>([]);
  const preparedPhotoCacheRef = useRef<Map<string, PreparedPhoto>>(new Map());
  const [backdropPhotosVersion, setBackdropPhotosVersion] = useState(0);
  const [photosPreparing, setPhotosPreparing] = useState(0);
  // riri v1 puts only the FIRST photo on its disc, ungraded (its own tint grades it): prepared under
  // a separate cache key so the night-graded copy of another style is never reused.
  const discMode = activeProject?.style.animationStyle === 'riri-v1';
  const discStyleRef = useRef<{ riri: boolean; ids: string[] }>({ riri: false, ids: [] });
  discStyleRef.current = { riri: discMode, ids: activeProject?.style.backgroundPhotoIds ?? [] };
  const photoIdsKey =
    (discMode ? 'disc:' : '') +
    (discMode ? (activeProject?.style.backgroundPhotoIds ?? []).slice(0, 1) : activeProject?.style.backgroundPhotoIds ?? []).join('|');
  useEffect(() => {
    let cancelled = false;
    const disc = photoIdsKey.startsWith('disc:');
    const idsPart = disc ? photoIdsKey.slice(5) : photoIdsKey;
    const ids = idsPart ? idsPart.split('|') : [];
    const cacheKey = (id: string) => (disc ? `disc:${id}` : id);
    const load = async () => {
      const out: PreparedPhoto[] = [];
      const missing = ids.filter((id) => !preparedPhotoCacheRef.current.has(cacheKey(id)));
      if (missing.length) setPhotosPreparing(missing.length);
      let failed = 0;
      for (const id of ids) {
        let prepared = preparedPhotoCacheRef.current.get(cacheKey(id));
        if (!prepared) {
          const asset = await loadAsset(id);
          if (cancelled) return;
          if (!asset?.blob) continue;
          try {
            prepared = disc
              ? await preparePhoto(id, asset.blob, 1200, false)
              : await preparePhoto(id, asset.blob, ids.length > 6 ? 1600 : PHOTO_MAX_EDGE);
          } catch (err) {
            console.warn('Background photo could not be decoded:', err);
            failed++;
            continue;
          } finally {
            if (!cancelled) setPhotosPreparing((n) => Math.max(0, n - 1));
          }
          preparedPhotoCacheRef.current.set(cacheKey(id), prepared);
          // Show each photo as soon as it is ready and let the UI breathe between decodes.
          backdropPhotosRef.current = [...out, prepared];
          setBackdropPhotosVersion((v) => v + 1);
          await new Promise((r) => setTimeout(r, 0));
        }
        if (cancelled) return;
        out.push(prepared);
      }
      if (cancelled) return;
      backdropPhotosRef.current = out;
      setPhotosPreparing(0);
      // Free decoded photos no longer used by the active style (after the renderer stopped using them).
      for (const [key, photo] of Array.from(preparedPhotoCacheRef.current.entries())) {
        if (!ids.map(cacheKey).includes(key)) {
          preparedPhotoCacheRef.current.delete(key);
          disposePhoto(photo);
        }
      }
      setBackdropPhotosVersion((v) => v + 1);
      if (failed) showToast(failed === 1 ? 'One photo could not be read (try JPG or PNG)' : `${failed} photos could not be read (try JPG or PNG)`, 'error');
    };
    void load().catch((err) => {
      console.error('Background photos failed to load:', err);
      setPhotosPreparing(0);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photoIdsKey]);

  const activeLyricsRef = useRef<LyricLine[]>(activeProject?.lyrics || []);
  const activeOffsetMsRef = useRef<number>(activeProject?.timingOffsetMs || 0);
  activeLyricsRef.current = activeProject?.lyrics || [];
  activeOffsetMsRef.current = activeProject?.timingOffsetMs || 0;

  isPlayingRef.current = isPlaying;
  volumeRef.current = volume;
  isMutedRef.current = isMuted;
  playbackRateRef.current = playbackRate;
  durationSecRef.current = activeProject?.durationSec || 42;

  const subscribeTime = useCallback((cb: (t: number) => void) => {
    timeSubscribersRef.current.add(cb);
    return () => {
      timeSubscribersRef.current.delete(cb);
    };
  }, []);

  const notifyTime = useCallback((t: number) => {
    currentTimeRef.current = t;
    timeSubscribersRef.current.forEach((cb) => cb(t));
    const matched = findActiveLyric(activeLyricsRef.current, t, activeOffsetMsRef.current);
    const nextActiveId = matched.line?.id || null;
    if (nextActiveId !== activeLineIdRef.current) {
      activeLineIdRef.current = nextActiveId;
      setActiveLineId(nextActiveId);
    }
  }, []);

  const getCurrentTime = useCallback(() => currentTimeRef.current, []);

  const showToast = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setToast({ text, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 3600);
  }, []);

  const prefsRef = useRef(preferences);
  const projectsRef = useRef(projects);
  const activeProjectIdRef = useRef(activeProjectId);
  const pendingLocalPrefsRef = useRef(false);
  const pendingLocalProjectsRef = useRef(false);
  const isFirstMountPrefsRef = useRef(true);
  const isFirstMountProjectsRef = useRef(true);
  prefsRef.current = preferences;
  projectsRef.current = projects;
  activeProjectIdRef.current = activeProjectId;

  const writeLocalProjectsSnapshot = useCallback((list: LyricProject[], targetActiveId: string) => {
    try {
      const stripped = list.map((p) => ({
        ...p,
        style: {
          ...p.style,
          customBackdropDataUrl: undefined,
        },
        styleSettings: Object.fromEntries(
          Object.entries(p.styleSettings || {}).map(([k, v]) => [k, { ...v, customBackdropDataUrl: undefined }])
        ),
      }));
      localStorage.setItem(LS_PROJECTS_KEY, JSON.stringify(stripped));
      localStorage.setItem(LS_ACTIVE_ID_KEY, targetActiveId);
      pendingLocalProjectsRef.current = false;
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const flushLocalSnapshots = useCallback(() => {
    try {
      if (pendingLocalPrefsRef.current) {
        localStorage.setItem(LS_PREFS_KEY, JSON.stringify(prefsRef.current));
        pendingLocalPrefsRef.current = false;
      }
      if (pendingLocalProjectsRef.current) {
        writeLocalProjectsSnapshot(projectsRef.current, activeProjectIdRef.current);
      }
    } catch {
      // ignore storage quota errors
    }
  }, [writeLocalProjectsSnapshot]);

  useEffect(() => {
    window.addEventListener('beforeunload', flushLocalSnapshots);
    window.addEventListener('pagehide', flushLocalSnapshots);
    return () => {
      window.removeEventListener('beforeunload', flushLocalSnapshots);
      window.removeEventListener('pagehide', flushLocalSnapshots);
    };
  }, [flushLocalSnapshots]);

  // Apply theme attribute & .dark class ONLY when theme actually changes
  useEffect(() => {
    const meta = THEMES.find((t) => t.id === preferences.theme) || THEMES[0];
    document.documentElement.setAttribute('data-theme', meta.id);
    if (meta.isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [preferences.theme]);

  useEffect(() => {
    if (isFirstMountPrefsRef.current) {
      isFirstMountPrefsRef.current = false;
      return;
    }
    pendingLocalPrefsRef.current = true;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(LS_PREFS_KEY, JSON.stringify(preferences));
        pendingLocalPrefsRef.current = false;
      } catch {
        // ignore storage quota errors
      }
    }, 320);
    return () => window.clearTimeout(timer);
  }, [preferences]);

  // Persist local project snapshots safely (debounced so rapid slider drags stay 60fps)
  useEffect(() => {
    if (isFirstMountProjectsRef.current) {
      isFirstMountProjectsRef.current = false;
      return;
    }
    pendingLocalProjectsRef.current = true;
    const timer = window.setTimeout(() => {
      writeLocalProjectsSnapshot(projects, activeProjectId);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [projects, activeProjectId, writeLocalProjectsSnapshot]);

  // Refresh local IndexedDB audio/video availability when projects list changes
  useEffect(() => {
    let cancelled = false;
    void listLocalMediaIds().then((ids) => {
      if (!cancelled) setStoredMediaIds(new Set(ids));
    });
    return () => {
      cancelled = true;
    };
  }, [projects]);

  // Firebase Auth listener & cloud hydration
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setSyncState('local');
        setPresets([]);
        return;
      }

      setSyncState('saving');
      try {
        const [cloudPrefs, cloudProjects, cloudPresets] = await Promise.all([
          loadCloudPreferences(nextUser.uid),
          listCloudProjects(nextUser.uid),
          loadCloudPresets(nextUser.uid),
        ]);
        setPresets(cloudPresets);

        if (cloudPrefs) {
          lastSavedPrefStampRef.current = String(cloudPrefs.updatedAt || '');
          setPreferences((prev) => ({
            ...prev,
            ...cloudPrefs,
            defaultStyle: {
              ...prev.defaultStyle,
              ...(cloudPrefs.defaultStyle || {}),
            },
          }));
        } else {
          await saveCloudPreferences(nextUser.uid, preferences);
          lastSavedPrefStampRef.current = String(preferences.updatedAt || '');
        }

        const cloudMap = new Map<string, LyricProject>();
        cloudProjects.forEach((p) => {
          cloudMap.set(p.id, normalizeProjectStyles(p) as LyricProject);
        });

        const toUpload: LyricProject[] = [];
        const localSnapshot = projectsRef.current;
        const merged = new Map<string, LyricProject>(cloudMap);
        localSnapshot.forEach((p) => {
          const existing = cloudMap.get(p.id);
          const normalized = normalizeProjectStyles({
            ...p,
            ownerId: nextUser.uid,
          }) as LyricProject;
          const isRealUserWork = p.sourceType !== 'demo' || p.lyrics.length > 0;
          if ((!existing && isRealUserWork) || (existing && p.updatedAt > existing.updatedAt + 1500)) {
            merged.set(p.id, normalized);
            toUpload.push(normalized);
          } else if (!existing && cloudMap.size === 0) {
            merged.set(p.id, normalized);
          }
        });

        if (toUpload.length > 0) {
          await Promise.all(toUpload.map((proj) => saveCloudProject(nextUser.uid, proj)));
        }

        if (merged.size > 0) {
          const nextList = Array.from(merged.values()).sort((a, b) => b.updatedAt - a.updatedAt);
          nextList.forEach((p) => {
            if (p.id === activeProjectIdRef.current) {
              lastSavedStampRef.current = `${p.id}:${p.updatedAt}`;
            }
          });
          setProjects(nextList);
        }
        setSyncState('saved');
      } catch {
        setSyncState('error');
      }
    });
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Real-time cloud project sync listener while signed in
  useEffect(() => {
    if (!authReady || !user || !preferences.autoSaveEnabled) return;
    const unsub = listenCloudProjects(
      user.uid,
      (remoteProjects) => {
        if (remoteProjects.length === 0) return;
        setProjects((localList) => {
          let changed = false;
          const byId = new Map(localList.map((p) => [p.id, p]));
          remoteProjects.forEach((remote) => {
            const existing = byId.get(remote.id);
            const normalizedRemote = normalizeProjectStyles(remote) as LyricProject;
            if (!existing || remote.updatedAt > existing.updatedAt + 1500) {
              // Firestore documents cap lyrics at 300 lines; keep fuller local lyrics (up to 7,500)
              const keepLocalLyrics = existing && existing.lyrics.length > normalizedRemote.lyrics.length;
              byId.set(
                remote.id,
                keepLocalLyrics ? { ...normalizedRemote, lyrics: existing.lyrics } : normalizedRemote
              );
              if (remote.id === activeProjectIdRef.current) {
                lastSavedStampRef.current = `${normalizedRemote.id}:${normalizedRemote.updatedAt}`;
              }
              changed = true;
            }
          });
          if (!changed) return localList;
          return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
        });
      },
      () => {
        setSyncState('error');
      }
    );
    return () => unsub();
  }, [authReady, user, preferences.autoSaveEnabled]);

  // Real-time cloud preset listener while signed in
  useEffect(() => {
    if (!authReady || !user) return;
    const unsub = listenCloudPresets(
      user.uid,
      (remotePresets) => {
        setPresets(remotePresets);
      },
      () => {
        // presets listener errors are non-fatal
      }
    );
    return () => unsub();
  }, [authReady, user]);

  // Debounced cloud auto-save for active project
  const cloudSaveTimerRef = useRef<number | null>(null);
  const lastSavedStampRef = useRef<string>('');
  useEffect(() => {
    if (!authReady || !user || !preferences.autoSaveEnabled || !activeProject) return;
    const stamp = `${activeProject.id}:${activeProject.updatedAt}`;
    if (stamp === lastSavedStampRef.current) return;

    if (cloudSaveTimerRef.current) window.clearTimeout(cloudSaveTimerRef.current);
    setSyncState('saving');
    cloudSaveTimerRef.current = window.setTimeout(async () => {
      try {
        await saveCloudProject(user.uid, activeProject);
        lastSavedStampRef.current = stamp;
        setSyncState('saved');
      } catch {
        setSyncState('error');
      }
    }, 1500);

    return () => {
      if (cloudSaveTimerRef.current) window.clearTimeout(cloudSaveTimerRef.current);
    };
  }, [activeProject, authReady, user, preferences.autoSaveEnabled]);

  // Debounced cloud auto-save for preferences
  const prefSaveTimerRef = useRef<number | null>(null);
  const lastSavedPrefStampRef = useRef<string>('');
  useEffect(() => {
    if (!authReady || !user || !preferences.autoSaveEnabled) return;
    const stamp = String(preferences.updatedAt || '');
    if (stamp && stamp === lastSavedPrefStampRef.current) return;
    if (prefSaveTimerRef.current) window.clearTimeout(prefSaveTimerRef.current);
    setSyncState('saving');
    prefSaveTimerRef.current = window.setTimeout(async () => {
      try {
        await saveCloudPreferences(user.uid, preferences);
        lastSavedPrefStampRef.current = stamp;
        setSyncState('saved');
      } catch {
        setSyncState('error');
        showToast('Could not sync preferences to cloud. Saved locally.', 'error');
      }
    }, 900);
    return () => {
      if (prefSaveTimerRef.current) window.clearTimeout(prefSaveTimerRef.current);
    };
  }, [preferences, authReady, user, showToast]);

  // Attach media blob (demo ambient synth OR IndexedDB stored audio/video)
  const attachMediaBlob = useCallback(async (projectId: string, blob: Blob, isVideoBackdrop: boolean) => {
    const audioEl = audioElRef.current;
    if (!audioEl) return;

    audioEl.pause();
    playbackModeRef.current = 'audio';
    if (activeMediaUrlRef.current) {
      URL.revokeObjectURL(activeMediaUrlRef.current);
      activeMediaUrlRef.current = null;
    }
    const url = URL.createObjectURL(blob);
    activeMediaUrlRef.current = url;
    audioEl.src = url;
    audioEl.load();
    loadedMediaProjectRef.current = projectId;
    setHasLocalMedia(true);

    if (isVideoBackdrop && backdropVideoRef.current) {
      if (activeVideoUrlRef.current) URL.revokeObjectURL(activeVideoUrlRef.current);
      const vUrl = URL.createObjectURL(blob);
      activeVideoUrlRef.current = vUrl;
      backdropVideoRef.current.src = vUrl;
      backdropVideoRef.current.muted = true;
      backdropVideoRef.current.load();
    }
  }, []);

  useEffect(() => {
    if (!activeProject || loadedMediaProjectRef.current === activeProject.id) return;
    let cancelled = false;

    const load = async () => {
      isPlayingRef.current = false;
      setIsPlaying(false);
      notifyTime(0);

      if (activeProject.sourceType === 'demo') {
        const demoWav = await generateDemoAmbientWav(activeProject.durationSec || 42);
        if (!cancelled) await attachMediaBlob(activeProject.id, demoWav, false);
        return;
      }

      const stored = await loadLocalMediaBlob(activeProject.id);
      if (cancelled) return;
      if (stored?.blob) {
        await attachMediaBlob(
          activeProject.id,
          stored.blob,
          activeProject.sourceType === 'video' && styleUsesVideoBackdrop(activeProject.style)
        );
      } else {
        setHasLocalMedia(false);
        playbackModeRef.current = 'clock';
        loadedMediaProjectRef.current = activeProject.id;
        if (audioElRef.current) {
          audioElRef.current.pause();
          audioElRef.current.removeAttribute('src');
        }
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [activeProject, attachMediaBlob, notifyTime]);

  // Switching an already-loaded video project to a style that draws the video (e.g. ilham v1)
  // attaches the stored video to the hidden backdrop element without reloading the audio.
  useEffect(() => {
    if (!activeProject || !usesVideoBackdrop || activeProject.sourceType !== 'video') return;
    if (loadedMediaProjectRef.current !== activeProject.id) return;
    const vid = backdropVideoRef.current;
    if (!vid || vid.getAttribute('src')) return;
    let cancelled = false;
    void loadLocalMediaBlob(activeProject.id).then((stored) => {
      if (cancelled || !stored?.blob || !backdropVideoRef.current) return;
      if (activeVideoUrlRef.current) URL.revokeObjectURL(activeVideoUrlRef.current);
      const vUrl = URL.createObjectURL(stored.blob);
      activeVideoUrlRef.current = vUrl;
      backdropVideoRef.current.src = vUrl;
      backdropVideoRef.current.muted = true;
      backdropVideoRef.current.load();
      try {
        backdropVideoRef.current.currentTime = currentTimeRef.current;
      } catch {
        // metadata not loaded yet; playback sync will catch up
      }
      if (isPlayingRef.current) void backdropVideoRef.current.play().catch(() => undefined);
    });
    return () => {
      cancelled = true;
    };
  }, [activeProject?.id, activeProject?.sourceType, usesVideoBackdrop, hasLocalMedia]);

  // Sync native audio playhead (or clock fallback) directly to subscribers with zero React re-render storm
  useEffect(() => {
    let raf = 0;
    let lastNotifyMs = 0;

    const tick = (now: number) => {
      if (isPlayingRef.current) {
        const audio = audioElRef.current;
        const dur = Math.max(0.5, durationSecRef.current || 42);

        if (playbackModeRef.current === 'audio' && audio && audio.src && !audio.error) {
          if (audio.ended) {
            notifyTime(dur);
            isPlayingRef.current = false;
            setIsPlaying(false);
            backdropVideoRef.current?.pause();
          } else if (!audio.paused) {
            const t = audio.currentTime;
            if (Math.abs(t - lastAudioSampleRef.current) > 0.001) {
              lastAudioSampleRef.current = t;
              audioStallStartMsRef.current = 0;
              currentTimeRef.current = t;
              if (now - lastNotifyMs > 32) {
                notifyTime(t);
                lastNotifyMs = now;
              }
            } else if (audio.readyState >= 3 && !audio.seeking) {
              // Only fall back to clock if audio clock truly cannot advance for >1000ms despite buffered data
              if (audioStallStartMsRef.current === 0) audioStallStartMsRef.current = now;
              else if (now - audioStallStartMsRef.current > 1000) {
                playbackModeRef.current = 'clock';
                lastClockMsRef.current = now;
              }
            }
            const vid = backdropVideoRef.current;
            if (vid && usesVideoBackdrop && Math.abs(vid.currentTime - t) > 0.3) {
              vid.currentTime = t;
            }
          } else if (lastClockMsRef.current > 0 && now - lastClockMsRef.current > 900) {
            playbackModeRef.current = 'clock';
            lastClockMsRef.current = now;
          }
        } else {
          const prevMs = lastClockMsRef.current || now;
          const deltaSec = Math.max(0, (now - prevMs) / 1000);
          lastClockMsRef.current = now;
          const step = advanceClockTime(currentTimeRef.current, deltaSec, dur, playbackRateRef.current);
          currentTimeRef.current = step.nextTimeSec;
          if (step.ended || now - lastNotifyMs > 32) {
            notifyTime(step.nextTimeSec);
            lastNotifyMs = now;
          }
          if (step.ended) {
            isPlayingRef.current = false;
            setIsPlaying(false);
            backdropVideoRef.current?.pause();
          }
        }
      } else {
        lastClockMsRef.current = 0;
        audioStallStartMsRef.current = 0;
        lastAudioSampleRef.current = -1;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [usesVideoBackdrop, notifyTime]);

  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.muted = isMuted;
      audioElRef.current.volume = isMuted ? 0 : volume;
      audioElRef.current.playbackRate = playbackRate;
    }
    if (backdropVideoRef.current) {
      backdropVideoRef.current.playbackRate = playbackRate;
    }
  }, [volume, isMuted, playbackRate]);

  const handleTogglePlay = useCallback(async () => {
    if (isPlayingRef.current) {
      audioElRef.current?.pause();
      backdropVideoRef.current?.pause();
      isPlayingRef.current = false;
      setIsPlaying(false);
      return;
    }

    const dur = Math.max(0.5, durationSecRef.current || 42);
    if (currentTimeRef.current >= dur - 0.08) {
      notifyTime(0);
    }

    const audio = audioElRef.current;
    const canTryAudio = Boolean(audio && audio.src && !audio.error);

    if (canTryAudio && audio) {
      audio.muted = isMutedRef.current;
      audio.volume = isMutedRef.current ? 0 : volumeRef.current;
      audio.playbackRate = playbackRateRef.current;

      try {
        if (Math.abs(audio.currentTime - currentTimeRef.current) > 0.12) {
          audio.currentTime = clamp(currentTimeRef.current, 0, Math.max(0, dur - 0.05));
        }
      } catch {
        // ignore if audio metadata is still loading
      }

      playbackModeRef.current = 'audio';
      audioStallStartMsRef.current = 0;
      lastAudioSampleRef.current = audio.currentTime;
      lastClockMsRef.current = performance.now();
      isPlayingRef.current = true;
      setIsPlaying(true);

      try {
        await audio.play();
        if (usesVideoBackdrop && backdropVideoRef.current?.src) {
          backdropVideoRef.current.currentTime = audio.currentTime;
          void backdropVideoRef.current.play().catch(() => undefined);
        }
      } catch {
        playbackModeRef.current = 'clock';
        lastClockMsRef.current = performance.now();
      }
      return;
    }

    playbackModeRef.current = 'clock';
    lastClockMsRef.current = performance.now();
    isPlayingRef.current = true;
    setIsPlaying(true);
  }, [usesVideoBackdrop, notifyTime]);

  const handleSeek = useCallback((timeSec: number, commitAudio = true) => {
    const safe = clamp(timeSec, 0, Math.max(0.5, durationSecRef.current || 1));
    lastClockMsRef.current = performance.now();
    audioStallStartMsRef.current = 0;
    notifyTime(safe);

    if (commitAudio && audioElRef.current && audioElRef.current.src && !audioElRef.current.error) {
      try {
        audioElRef.current.currentTime = safe;
        lastAudioSampleRef.current = safe;
      } catch {
        // ignore if metadata not yet loaded
      }
    }
    if (commitAudio && backdropVideoRef.current && backdropVideoRef.current.src) {
      try {
        backdropVideoRef.current.currentTime = safe;
      } catch {
        // ignore
      }
    }
  }, [notifyTime]);

  const pauseMainPlayback = useCallback(() => {
    audioElRef.current?.pause();
    backdropVideoRef.current?.pause();
    isPlayingRef.current = false;
    setIsPlaying(false);
  }, []);

  // Mutators with timestamp updates
  const updateActiveProject = useCallback(
    (updater: (prev: LyricProject) => LyricProject) => {
      setProjects((list) =>
        list.map((p) => {
          if (p.id !== activeProjectId) return p;
          const next = updater(p);
          return { ...next, updatedAt: Date.now() };
        })
      );
    },
    [activeProjectId]
  );

  // ---- Cloud-synced style presets --------------------------------------------------------
  const presetSaveTimerRef = useRef<number | null>(null);
  const presetsRef = useRef<UserPreset[]>([]);
  presetsRef.current = presets;

  const handleSavePreset = useCallback(
    async (name: string, style: LyricStyleConfig, aspectRatio?: AspectRatio) => {
      if (!user) {
        showToast('Sign in with Google to save presets to the cloud.', 'error');
        return;
      }
      const now = Date.now();
      const next: UserPreset = {
        id: createSafeId('preset'),
        ownerId: user.uid,
        name,
        style,
        aspectRatio,
        createdAt: now,
        updatedAt: now,
      };
      setPresets((prev) => [next, ...prev]);
      try {
        const saved = await saveCloudPreset(user.uid, next);
        setPresets((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
        showToast(`Preset "${saved.name}" saved to cloud`);
      } catch {
        showToast('Preset saved locally — sign in to sync to cloud.', 'error');
      }
    },
    [user, showToast]
  );

  const handleUpdatePreset = useCallback(
    async (presetId: string, name: string, style: LyricStyleConfig, aspectRatio?: AspectRatio) => {
      if (!user) {
        showToast('Sign in with Google to update presets in the cloud.', 'error');
        return;
      }
      const now = Date.now();
      const existing = presetsRef.current.find((p) => p.id === presetId);
      const next: UserPreset = {
        id: presetId,
        ownerId: user.uid,
        name,
        style,
        aspectRatio,
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      setPresets((prev) => prev.map((p) => (p.id === presetId ? next : p)));
      try {
        const saved = await saveCloudPreset(user.uid, next);
        setPresets((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
        showToast(`Preset "${saved.name}" updated`);
      } catch {
        showToast('Preset updated locally — sign in to sync to cloud.', 'error');
      }
    },
    [user, showToast]
  );

  const handleDeletePreset = useCallback(
    async (presetId: string) => {
      if (!user) return;
      setPresets((prev) => prev.filter((p) => p.id !== presetId));
      try {
        await deleteCloudPreset(user.uid, presetId);
        showToast('Preset deleted');
      } catch {
        showToast('Preset deleted locally — sync may lag.', 'error');
      }
    },
    [user, showToast]
  );

  const handleApplyPreset = useCallback(
    (preset: UserPreset) => {
      if (!activeProject) return;
      const nextStyle = { ...preset.style, animationStyle: preset.style.animationStyle || 'kinetic-flip' };
      updateActiveProject((p) => ({
        ...p,
        style: nextStyle,
        styleSettings: p.styleSettings ?? {},
        ...(preset.aspectRatio ? { aspectRatio: preset.aspectRatio } : {}),
        updatedAt: Date.now(),
      }));
      showToast(`Applied preset "${preset.name}"`);
    },
    [activeProject, updateActiveProject, showToast]
  );

  // Debounced cloud auto-save for presets (when the local list changes via save/update/delete)
  useEffect(() => {
    if (!authReady || !user) return;
    if (presetSaveTimerRef.current) window.clearTimeout(presetSaveTimerRef.current);
    presetSaveTimerRef.current = window.setTimeout(async () => {
      // Presets are saved individually via saveCloudPreset; this effect ensures
      // the local list is the source of truth. No bulk write needed.
    }, 500);
    return () => {
      if (presetSaveTimerRef.current) window.clearTimeout(presetSaveTimerRef.current);
    };
  }, [presets, authReady, user]);

  const pushHistory = useCallback((snapshot?: LyricLine[]) => {
    const base = snapshot || activeProject?.lyrics;
    if (!base) return;
    setHistory((h) => [...h.slice(-39), structuredClone(base)]);
    setRedoStack([]);
  }, [activeProject?.lyrics]);

  const handleUndo = useCallback(() => {
    if (history.length === 0 || !activeProject) return;
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setRedoStack((r) => [...r, structuredClone(activeProject.lyrics)]);
    updateActiveProject((p) => ({ ...p, lyrics: prev }));
  }, [activeProject, history, updateActiveProject]);

  const handleRedo = useCallback(() => {
    if (redoStack.length === 0 || !activeProject) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setHistory((h) => [...h, structuredClone(activeProject.lyrics)]);
    updateActiveProject((p) => ({ ...p, lyrics: next }));
  }, [activeProject, redoStack, updateActiveProject]);

  const handleUpdateLine = useCallback(
    (id: string, patch: Partial<LyricLine>) => {
      updateActiveProject((p) => ({
        ...p,
        lyrics: p.lyrics.map((ln) => (ln.id === id ? { ...ln, ...patch } : ln)),
      }));
    },
    [updateActiveProject]
  );

  const handleUpdateLineTiming = useCallback(
    (id: string, start: number, end: number) => {
      updateActiveProject((p) => ({
        ...p,
        lyrics: p.lyrics.map((ln) =>
          ln.id === id
            ? { ...ln, start, end, words: distributeWordsProportionally(ln.text, start, end) }
            : ln
        ),
      }));
    },
    [updateActiveProject]
  );

  const handleAddLine = useCallback(
    (atTimeSec: number) => {
      if (!activeProject) return;
      pushHistory();
      let proposedStart = atTimeSec;
      const overlapping = activeProject.lyrics.find(
        (l) => proposedStart >= l.start - 0.05 && proposedStart < l.end - 0.05
      );
      if (overlapping) {
        proposedStart = Math.max(...activeProject.lyrics.map((l) => l.end));
      }
      const start = Number(clamp(proposedStart, 0, Math.max(0, activeProject.durationSec - 1)).toFixed(2));
      const end = Number(clamp(start + 3.2, start + 0.5, activeProject.durationSec).toFixed(2));
      const newLine: LyricLine = {
        id: createSafeId('ln'),
        text: 'New lyric line',
        start,
        end,
        words: distributeWordsProportionally('New lyric line', start, end),
      };
      updateActiveProject((p) => ({
        ...p,
        lyrics: [...p.lyrics, newLine].sort((a, b) => a.start - b.start),
      }));
      setSelectedLineId(newLine.id);
    },
    [activeProject, pushHistory, updateActiveProject]
  );

  const handleDeleteLine = useCallback(
    (id: string) => {
      pushHistory();
      updateActiveProject((p) => ({
        ...p,
        lyrics: p.lyrics.filter((ln) => ln.id !== id),
      }));
      if (selectedLineId === id) setSelectedLineId(null);
    },
    [pushHistory, selectedLineId, updateActiveProject]
  );

  const handleClearAllLines = useCallback(() => {
    if (!activeProject || activeProject.lyrics.length === 0) return;
    pushHistory();
    updateActiveProject((p) => ({ ...p, lyrics: [] }));
    setSelectedLineId(null);
    showToast('Cleared all lyrics');
  }, [activeProject, pushHistory, showToast, updateActiveProject]);

  const handleSplitLine = useCallback(
    (id: string) => {
      if (!activeProject) return;
      const target = activeProject.lyrics.find((ln) => ln.id === id);
      if (!target) return;
      pushHistory();
      const inside = currentTimeRef.current > target.start + 0.25 && currentTimeRef.current < target.end - 0.25;
      const [a, b] = splitLyricLine(target, inside ? currentTimeRef.current : undefined);
      updateActiveProject((p) => ({
        ...p,
        lyrics: p.lyrics.flatMap((ln) => (ln.id === id ? [a, b] : [ln])),
      }));
      setSelectedLineId(b.id);
    },
    [activeProject, pushHistory, updateActiveProject]
  );

  const handleMergeWithNext = useCallback(
    (id: string) => {
      if (!activeProject) return;
      const idx = activeProject.lyrics.findIndex((ln) => ln.id === id);
      if (idx === -1 || idx >= activeProject.lyrics.length - 1) return;
      pushHistory();
      const merged = mergeLyricLines(activeProject.lyrics[idx], activeProject.lyrics[idx + 1]);
      updateActiveProject((p) => {
        const next = [...p.lyrics];
        next.splice(idx, 2, merged);
        return { ...p, lyrics: next };
      });
      setSelectedLineId(merged.id);
    },
    [activeProject, pushHistory, updateActiveProject]
  );

  const handleShiftAll = useCallback(
    (deltaSec: number) => {
      if (!activeProject) return;
      pushHistory();
      updateActiveProject((p) => ({
        ...p,
        lyrics: shiftAllLines(p.lyrics, deltaSec, p.durationSec),
      }));
    },
    [activeProject, pushHistory, updateActiveProject]
  );

  const prefSyncTimerRef = useRef<number | null>(null);
  const pendingStylePatchRef = useRef<Partial<LyricStyleConfig>>({});

  /** Remembers the current style's own settings as the default for new projects (no photos / big images). */
  const queueDefaultStyleSync = useCallback(() => {
    if (prefSyncTimerRef.current) window.clearTimeout(prefSyncTimerRef.current);
    prefSyncTimerRef.current = window.setTimeout(() => {
      const current = projectsRef.current.find((p) => p.id === activeProjectIdRef.current);
      if (!current) return;
      const snapshot: LyricStyleConfig = { ...current.style, backgroundPhotoIds: [] };
      delete snapshot.customBackdropDataUrl;
      setPreferences((prev) => ({ ...prev, defaultStyle: snapshot, updatedAt: Date.now() }));
    }, 420);
  }, []);

  // Edits only ever change the ACTIVE style's own settings (see utils/styleSettings.ts).
  const handleUpdateStyle = useCallback(
    (patch: Partial<LyricStyleConfig>) => {
      updateActiveProject((p) => patchActiveStyle(p, patch));
      queueDefaultStyleSync();
    },
    [updateActiveProject, queueDefaultStyleSync]
  );

  const handleSwitchStyle = useCallback(
    (id: LyricAnimationStyle) => {
      updateActiveProject((p) => switchProjectStyle(p, id));
      queueDefaultStyleSync();
    },
    [updateActiveProject, queueDefaultStyleSync]
  );

  const handleResetStyle = useCallback(() => {
    updateActiveProject((p) => resetActiveStyle(p));
    queueDefaultStyleSync();
    showToast('Style reset to its defaults');
  }, [updateActiveProject, queueDefaultStyleSync, showToast]);

  // ---- Background photos (stored locally like the media store) -------------------------
  const handleAddPhotos = useCallback(
    async (files: File[]) => {
      const images = files.filter((f) => /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|heif|avif|gif)$/i.test(f.name));
      if (images.length === 0) {
        showToast('Choose image files (JPG, PNG, WebP)', 'error');
        return;
      }
      const ids: string[] = [];
      for (const file of images.slice(0, discStyleRef.current.riri ? 1 : 12)) {
        const id = createAssetId('photo');
        const ok = await saveAsset({ id, kind: 'photo', blob: file, name: file.name, mimeType: file.type || 'image/jpeg', savedAt: Date.now() });
        if (ok) ids.push(id);
      }
      if (ids.length === 0) {
        showToast('Could not store the photos on this device', 'error');
        return;
      }
      if (discStyleRef.current.riri) {
        // riri v1 has ONE disc picture: a new one replaces the old one
        const replaced = [...discStyleRef.current.ids.filter((x) => x !== ids[0]), ...ids.slice(1)];
        updateActiveProject((p) => patchActiveStyle(p, { backgroundPhotoIds: [ids[0]] }));
        // free stored files nothing uses any more (the replaced disc picture, extra picks)
        window.setTimeout(() => {
          for (const photoId of replaced) {
            const stillUsed = projectsRef.current.some((proj) => referencedPhotoIds(proj).has(photoId));
            if (!stillUsed) void deleteAsset(photoId);
          }
        }, 600);
        showToast('Disc picture updated');
        return;
      }
      updateActiveProject((p) =>
        patchActiveStyle(p, { backgroundPhotoIds: [...(p.style.backgroundPhotoIds ?? []), ...ids].slice(0, 12) })
      );
      showToast(ids.length === 1 ? 'Photo added' : `${ids.length} photos added`);
    },
    [showToast, updateActiveProject]
  );

  const handleRemovePhoto = useCallback(
    (photoId: string) => {
      updateActiveProject((p) =>
        patchActiveStyle(p, { backgroundPhotoIds: (p.style.backgroundPhotoIds ?? []).filter((x) => x !== photoId) })
      );
      // Delete the stored file only when no project / style still uses it.
      window.setTimeout(() => {
        const stillUsed = projectsRef.current.some((proj) => referencedPhotoIds(proj).has(photoId));
        if (!stillUsed) void deleteAsset(photoId);
      }, 600);
    },
    [updateActiveProject]
  );

  const handleMovePhoto = useCallback(
    (photoId: string, delta: -1 | 1) => {
      updateActiveProject((p) => {
        const list = [...(p.style.backgroundPhotoIds ?? [])];
        const i = list.indexOf(photoId);
        const j = i + delta;
        if (i < 0 || j < 0 || j >= list.length) return p;
        [list[i], list[j]] = [list[j], list[i]];
        return patchActiveStyle(p, { backgroundPhotoIds: list });
      });
    },
    [updateActiveProject]
  );

  // ---- Uploaded fonts ------------------------------------------------------------------
  const [userFonts, setUserFonts] = useState<UserFont[]>([]);
  useEffect(() => {
    let active = true;
    void restoreUserFonts().then((fonts) => {
      if (active) setUserFonts(fonts);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleUploadFont = useCallback(
    async (file: File) => {
      try {
        const font = await addUserFont(file);
        setUserFonts((prev) => [...prev, font]);
        handleUpdateStyle({ customFontFamily: font.family });
        showToast(`Font "${font.label}" loaded`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not load that font', 'error');
      }
    },
    [handleUpdateStyle, showToast]
  );

  const handleUpdateMeta = useCallback(
    (patch: Partial<LyricProject>) => {
      updateActiveProject((p) => {
        const next = { ...p, ...patch };
        // The ratio belongs to the active style too, so switching styles away and back keeps it.
        if (patch.aspectRatio) next.style = { ...p.style, aspectRatio: patch.aspectRatio };
        return next;
      });
      if (preferences.autoSaveEnabled && (patch.aspectRatio !== undefined || patch.timingOffsetMs !== undefined)) {
        if (prefSyncTimerRef.current) window.clearTimeout(prefSyncTimerRef.current);
        prefSyncTimerRef.current = window.setTimeout(() => {
          setPreferences((prev) => ({
            ...prev,
            ...(patch.aspectRatio !== undefined ? { defaultAspectRatio: patch.aspectRatio } : {}),
            ...(patch.timingOffsetMs !== undefined ? { defaultTimingOffsetMs: patch.timingOffsetMs } : {}),
            updatedAt: Date.now(),
          }));
        }, 420);
      }
    },
    [preferences.autoSaveEnabled, updateActiveProject]
  );

  const handleUpdatePreferences = useCallback((patch: Partial<UserPreferences>) => {
    setPreferences((prev) => ({
      ...prev,
      ...patch,
      updatedAt: Date.now(),
    }));
  }, []);

  const handleCycleTheme = useCallback(() => {
    const idx = THEMES.findIndex((t) => t.id === preferences.theme);
    const next = THEMES[(idx + 1) % THEMES.length];
    handleUpdatePreferences({ theme: next.id });
    showToast(`Theme: ${next.label}`);
  }, [handleUpdatePreferences, preferences.theme, showToast]);

  const handleProjectCreated = useCallback(
    async (newProject: LyricProject, mediaBlob: Blob, rawVideoFile?: File) => {
      const normalizedProject = normalizeProjectStyles({
        ...newProject,
        ownerId: user?.uid || newProject.ownerId || 'local',
        styleSettings: newProject.styleSettings ?? {},
      }) as LyricProject;
      await saveLocalMediaBlob(normalizedProject.id, rawVideoFile || mediaBlob, (rawVideoFile || mediaBlob).type);
      setStoredMediaIds((prev) => new Set(prev).add(normalizedProject.id));
      loadedMediaProjectRef.current = normalizedProject.id;
      isPlayingRef.current = false;
      setIsPlaying(false);
      notifyTime(0);

      const nextList = [
        normalizedProject,
        ...projectsRef.current.filter(
          (p) => !(p.id === 'project_untitled' && p.sourceType === 'demo' && p.lyrics.length === 0)
        ),
      ];
      setProjects(nextList);
      setActiveProjectId(normalizedProject.id);
      setSelectedLineId(normalizedProject.lyrics[0]?.id || null);
      setHistory([]);
      setRedoStack([]);
      setSection('studio');
      setInspectorTab('lyrics');
      writeLocalProjectsSnapshot(nextList, normalizedProject.id);

      await attachMediaBlob(normalizedProject.id, rawVideoFile || mediaBlob, Boolean(rawVideoFile));

      if (user) {
        setSyncState('saving');
        try {
          await saveCloudProject(user.uid, normalizedProject);
          lastSavedStampRef.current = `${normalizedProject.id}:${normalizedProject.updatedAt}`;
          setSyncState('saved');
        } catch {
          setSyncState('error');
        }
      }

      showToast(`"${normalizedProject.title}" ready with ${normalizedProject.lyrics.length} synced lines`);
    },
    [attachMediaBlob, notifyTime, showToast, user, writeLocalProjectsSnapshot]
  );

  const handleSaveProjectNow = useCallback(async () => {
    if (!activeProject) return;
    const now = Date.now();
    const updatedProj: LyricProject = {
      ...activeProject,
      ownerId: user?.uid || activeProject.ownerId || 'local',
      updatedAt: now,
    };
    const nextList = projectsRef.current.map((p) => (p.id === updatedProj.id ? updatedProj : p));
    setProjects(nextList);
    writeLocalProjectsSnapshot(nextList, updatedProj.id);

    if (user) {
      setSyncState('saving');
      try {
        await saveCloudProject(user.uid, updatedProj);
        lastSavedStampRef.current = `${updatedProj.id}:${updatedProj.updatedAt}`;
        setSyncState('saved');
        setJustSavedFlash(true);
        window.setTimeout(() => setJustSavedFlash(false), 1800);
        showToast('Project saved & synced to cloud');
      } catch {
        setSyncState('error');
        showToast('Saved locally — cloud sync paused', 'error');
      }
    } else {
      setJustSavedFlash(true);
      window.setTimeout(() => setJustSavedFlash(false), 1800);
      showToast('Project saved locally — sign in with Google to sync across devices');
    }
  }, [activeProject, showToast, user, writeLocalProjectsSnapshot]);

  const handleRefineWithAi = useCallback(async () => {
    if (!activeProject) return;
    setIsRefining(true);
    try {
      const stored = await loadLocalMediaBlob(activeProject.id);
      let audioBlob: Blob | null = stored?.blob || null;
      if (!audioBlob && activeProject.sourceType === 'demo') {
        audioBlob = await generateDemoAmbientWav(activeProject.durationSec);
      }
      if (!audioBlob) {
        throw new Error('Original audio is not stored locally in this browser.');
      }

      // Keep upload compact (<= 6 MB) to prevent reverse-proxy drops / "Failed to fetch"
      let uploadBlob = audioBlob;
      let energyHintsPayload: string | undefined;
      if (audioBlob.type.startsWith('video/') || audioBlob.size > MAX_TRANSCRIBE_CHUNK_BYTES) {
        const file = new File([audioBlob], activeProject.sourceFileName || 'track.mp4', { type: audioBlob.type });
        const extracted = await extractAudioAndWaveform(file);
        energyHintsPayload = JSON.stringify(extracted.energyHints);
        if (extracted.extractedWavBlob.size > MAX_TRANSCRIBE_CHUNK_BYTES) {
          const safeRate = Math.max(
            8000,
            Math.min(16000, Math.floor((MAX_TRANSCRIBE_CHUNK_BYTES * 0.88) / Math.max(1, extracted.durationSec * 2)))
          );
          uploadBlob = await encodeAudioSliceToWav(extracted.audioBuffer, 0, extracted.durationSec, safeRate);
        } else {
          uploadBlob = extracted.extractedWavBlob;
        }
      }

      const buildTranscribeForm = () => {
        const form = new FormData();
        const baseName = activeProject.sourceFileName || 'track';
        const ext = uploadBlob.type.includes('mp3') || uploadBlob.type.includes('mpeg')
          ? 'mp3'
          : uploadBlob.type.includes('mp4') || uploadBlob.type.includes('m4a')
            ? 'm4a'
            : uploadBlob.type.includes('ogg')
              ? 'ogg'
              : uploadBlob.type.includes('webm')
                ? 'webm'
                : 'wav';
        form.append('audio', uploadBlob, `${baseName}.${ext}`);
        form.append('mimeType', uploadBlob.type || 'audio/wav');
        form.append('durationSec', String(activeProject.durationSec));
        form.append('fileName', activeProject.sourceFileName || 'track');
        if (activeProject.title.trim()) form.append('titleHint', activeProject.title.trim());
        if (activeProject.artist.trim()) form.append('artistHint', activeProject.artist.trim());
        if (activeProject.language.trim()) form.append('languageHint', activeProject.language.trim());
        const existingLyrics = activeProject.lyrics.map((l) => l.text).join('\n');
        if (existingLyrics.trim()) form.append('existingLyrics', existingLyrics.trim());
        if (energyHintsPayload) form.append('energyHints', energyHintsPayload);
        return form;
      };

      let payload: {
        error?: string;
        result?: {
          title?: string;
          artist?: string;
          album?: string;
          genre?: string;
          language?: string;
          mood?: string;
          bpm?: number;
          isIdentified?: boolean;
          lines?: Array<{ text?: string; section?: string; start?: number; end?: number; words?: Array<{ text?: string; start?: number; end?: number }> }>;
        };
        lrclib?: unknown;
        stageUsed?: string;
      } = {};
      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const resp = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { Accept: 'application/json' },
            body: buildTranscribeForm(),
          });
          const respCt = (resp.headers.get('content-type') || '').toLowerCase();
          if (respCt.includes('text/html')) {
            throw new Error('Your session returned a web page instead of the transcription API. Please refresh and try again.');
          }
          payload = (await resp.json().catch(() => ({}))) as typeof payload;
          if (!resp.ok || !payload.result) {
            const err = new Error(payload.error || 'AI transcription failed.');
            if (isRetryableHttpStatus(resp.status) && attempt < 2) {
              lastErr = err;
              await new Promise((r) => window.setTimeout(r, 900 * (attempt + 1)));
              continue;
            }
            throw err;
          }
          lastErr = undefined;
          break;
        } catch (err) {
          lastErr = err;
          if (isNetworkFetchError(err) && attempt < 2) {
            await new Promise((r) => window.setTimeout(r, 900 * (attempt + 1)));
            continue;
          }
          throw err;
        }
      }
      if (lastErr) throw lastErr;
      if (!payload.result?.lines) {
        throw new Error('The AI returned no synced lyric lines.');
      }
      const result = payload.result;

      pushHistory();
      const aligned = normalizeLyricLines(result.lines!, activeProject.durationSec);
      updateActiveProject((p) => {
        const next = { ...p, lyrics: aligned, updatedAt: Date.now() };
        // Apply song identity discovered by the AI agent (title / artist / metadata from web search)
        if (result.title) next.title = result.title;
        if (result.artist) next.artist = result.artist;
        if (result.album) next.album = result.album;
        if (result.genre) next.genre = result.genre;
        if (result.language) next.language = result.language;
        if (result.mood) next.mood = result.mood;
        if (typeof result.bpm === 'number' && result.bpm > 0) next.bpm = result.bpm;
        return next;
      });
      showToast(`AI agent transcribed & synced ${aligned.length} lines${result.isIdentified ? ` · identified: "${result.title}"` : ''}`);
    } catch (err) {
      showToast(formatFetchErrorMessage(err, 'AI lyrics agent'), 'error');
    } finally {
      setIsRefining(false);
    }
  }, [activeProject, pushHistory, showToast, updateActiveProject]);

  const handleDuplicateProject = useCallback(
    async (id: string) => {
      const target = projects.find((p) => p.id === id);
      if (!target) return;
      const now = Date.now();
      const copy: LyricProject = {
        ...structuredClone(target),
        id: createSafeId('proj'),
        ownerId: user?.uid || target.ownerId || 'local',
        title: `${target.title} (Copy)`.slice(0, 160),
        createdAt: now,
        updatedAt: now,
      };
      const existingMedia = await loadLocalMediaBlob(target.id);
      if (existingMedia?.blob) {
        await saveLocalMediaBlob(copy.id, existingMedia.blob, existingMedia.mimeType);
        setStoredMediaIds((prev) => new Set(prev).add(copy.id));
      }
      setProjects((list) => [copy, ...list]);
      if (user) {
        void saveCloudProject(user.uid, copy).catch(() => undefined);
      }
      showToast(`Duplicated "${target.title}"`);
    },
    [projects, showToast, user]
  );

  const handleDeleteProject = useCallback(
    async (id: string) => {
      const remaining = projects.filter((p) => p.id !== id);
      if (remaining.length === 0) {
        const fresh = createDemoProject(user?.uid || 'local');
        setProjects([fresh]);
        setActiveProjectId(fresh.id);
      } else {
        setProjects(remaining);
        if (activeProjectId === id) {
          setActiveProjectId(remaining[0].id);
        }
      }
      await deleteLocalMediaBlob(id);
      if (user) {
        await deleteCloudProject(user.uid, id).catch(() => undefined);
      }
      showToast('Project deleted');
    },
    [activeProjectId, projects, showToast, user]
  );

  const handleSignIn = useCallback(async () => {
    try {
      await signInWithGoogle();
      showToast('Signed in with Google — cloud auto-save active');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled.';
      if (!/popup-closed-by-user/i.test(msg)) {
        showToast(msg, 'error');
      }
    }
  }, [showToast]);

  const handleSignOut = useCallback(async () => {
    await signOutUser();
    showToast('Signed out');
  }, [showToast]);

  const handleSelectLineFromInspector = useCallback(
    (id: string, seek?: boolean) => {
      setSelectedLineId(id);
      if (seek) {
        const target = activeLyricsRef.current.find((l) => l.id === id);
        if (target) handleSeek(target.start, true);
      }
    },
    [handleSeek]
  );

  const handleOpenImport = useCallback(() => setImportOpen(true), []);

  const handleTriggerRefine = useCallback(() => {
    void handleRefineWithAi();
  }, [handleRefineWithAi]);

  const handleCommitHistory = useCallback(() => {
    pushHistory();
  }, [pushHistory]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingText =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable);

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        if (isEditingText) return;
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }

      if (isEditingText || importOpen || section !== 'studio') return;

      if (e.code === 'Space') {
        e.preventDefault();
        void handleTogglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        handleSeek(currentTimeRef.current - 2);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        handleSeek(currentTimeRef.current + 2);
      } else if (e.key.toLowerCase() === 'm' && selectedLineId && activeProject) {
        const line = activeProject.lyrics.find((l) => l.id === selectedLineId);
        if (line) {
          pushHistory();
          const start = Number(clamp(currentTimeRef.current, 0, Math.max(0, line.end - 0.25)).toFixed(2));
          handleUpdateLineTiming(line.id, start, line.end);
          showToast(`Stamped start at ${formatTimecode(start, true)}`);
        }
      } else if (e.key.toLowerCase() === 's' && selectedLineId) {
        e.preventDefault();
        handleSplitLine(selectedLineId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeProject,
    handleRedo,
    handleSeek,
    handleSplitLine,
    handleTogglePlay,
    handleUndo,
    handleUpdateLineTiming,
    importOpen,
    pushHistory,
    section,
    selectedLineId,
    showToast,
  ]);

  const syncLabel = !user
    ? 'Local save'
    : syncState === 'saving'
      ? 'Saving…'
      : syncState === 'error'
        ? 'Sync paused'
        : 'Saved to cloud';

  const isDesktopLayout = useIsDesktopLayout();
  const currentThemeMeta = THEMES.find((t) => t.id === preferences.theme) || THEMES[0];

  // Studio pieces shared by the desktop (side-by-side) and phone (stacked) layouts.
  const renderInspector = (className = '') =>
    activeProject ? (
      <LyricsInspector
        activeTab={inspectorTab}
        onTabChange={setInspectorTab}
        project={activeProject}
        activeLineId={activeLineId}
        getCurrentTime={getCurrentTime}
        selectedLineId={selectedLineId}
        hasLocalMedia={hasLocalMedia}
        isRefining={isRefining}
        onSelectLine={handleSelectLineFromInspector}
        onUpdateLine={handleUpdateLine}
        onAddLine={handleAddLine}
        onClearAllLines={handleClearAllLines}
        onDeleteLine={handleDeleteLine}
        onSplitLine={handleSplitLine}
        onMergeWithNext={handleMergeWithNext}
        onShiftAll={handleShiftAll}
        onUpdateStyle={handleUpdateStyle}
        onSwitchStyle={handleSwitchStyle}
        onResetStyle={handleResetStyle}
        backgroundPhotos={backdropPhotosRef.current}
        backgroundPhotosVersion={backdropPhotosVersion}
        photosPreparing={photosPreparing}
        onAddPhotos={(files) => void handleAddPhotos(files)}
        onRemovePhoto={handleRemovePhoto}
        onMovePhoto={handleMovePhoto}
        userFonts={userFonts}
        onUploadFont={(file) => void handleUploadFont(file)}
        onUpdateMeta={handleUpdateMeta}
        onOpenImport={handleOpenImport}
        onRefineWithAi={handleTriggerRefine}
        onCommitHistory={handleCommitHistory}
        className={className}
      />
    ) : null;

  const renderTransport = () =>
    activeProject ? (
      <div className="h-12 px-3 lg:px-5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-2 lg:gap-4 shrink-0">
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            aria-label="Jump to start"
            onClick={() => handleSeek(0, true)}
            className="p-1.5 rounded-md text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <SkipBack className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label={isPlaying ? 'Pause playback' : 'Play playback'}
            onClick={() => void handleTogglePlay()}
            className="w-8 h-8 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] flex items-center justify-center hover:opacity-90 transition-opacity"
          >
            {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
          </button>
          <TransportTimecode
            currentTimeRef={currentTimeRef}
            durationSec={activeProject.durationSec}
            subscribeTime={subscribeTime}
          />
        </div>

        <div className="hidden md:flex items-center gap-2 text-xs text-[var(--text-muted)]">
          <span>Space play</span>
          <span aria-hidden="true">·</span>
          <span>M stamp line</span>
          <span aria-hidden="true">·</span>
          <span>S split</span>
        </div>

        <div className="flex items-center gap-2 lg:gap-3 shrink-0">
          <select
            aria-label="Playback speed"
            value={playbackRate}
            onChange={(e) => setPlaybackRate(Number(e.target.value))}
            className="h-7 px-1.5 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] font-mono-time text-[var(--text-secondary)]"
          >
            <option value={0.5}>0.5×</option>
            <option value={0.75}>0.75×</option>
            <option value={1}>1.0×</option>
            <option value={1.25}>1.25×</option>
            <option value={1.5}>1.5×</option>
          </select>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              aria-label={isMuted ? 'Unmute audio' : 'Mute audio'}
              onClick={() => setIsMuted((m) => !m)}
              className="p-1 rounded text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <input
              type="range"
              aria-label="Playback volume"
              min={0}
              max={1}
              step={0.02}
              value={isMuted ? 0 : volume}
              onChange={(e) => {
                setIsMuted(false);
                setVolume(Number(e.target.value));
              }}
              className="w-20 studio-slider hidden sm:block"
            />
          </div>
        </div>
      </div>
    ) : null;

  const renderTimeline = () =>
    activeProject ? (
      <WaveformTimeline
        peaks={activeProject.waveformPeaks}
        durationSec={activeProject.durationSec}
        currentTimeRef={currentTimeRef}
        subscribeTime={subscribeTime}
        lyrics={activeProject.lyrics}
        selectedLineId={selectedLineId}
        activeLineId={activeLineId}
        onSeek={handleSeek}
        onSelectLine={setSelectedLineId}
      />
    ) : null;

  return (
    <div className="app-shell w-full flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Hidden native media elements (zero AudioContext hijacking for rock-solid sound) */}
      <audio
        ref={audioElRef}
        preload="auto"
        onPlaying={() => {
          if (isPlayingRef.current) {
            playbackModeRef.current = 'audio';
            audioStallStartMsRef.current = 0;
          }
        }}
        onTimeUpdate={(e) => {
          const el = e.currentTarget;
          if (isPlayingRef.current && !el.paused && playbackModeRef.current !== 'audio') {
            playbackModeRef.current = 'audio';
            audioStallStartMsRef.current = 0;
          }
        }}
        onEnded={() => {
          isPlayingRef.current = false;
          setIsPlaying(false);
          backdropVideoRef.current?.pause();
        }}
        onError={() => {
          playbackModeRef.current = 'clock';
          lastClockMsRef.current = performance.now();
        }}
        className="hidden"
      />
      <video ref={backdropVideoRef} muted playsInline loop className="hidden" />

      {/* Top Bar Contract: 3 clean zones separated by gap-8 */}
      <header className="h-12 lg:h-14 px-3 sm:px-5 max-lg:pt-[env(safe-area-inset-top)] max-lg:box-content border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] flex items-center justify-between gap-3 sm:gap-8 shrink-0">
        {/* Zone 1: Single-line brand wordmark */}
        <a
          href="#studio"
          onClick={(e) => {
            e.preventDefault();
            setSection('studio');
          }}
          className="text-base sm:text-lg font-bold tracking-tight text-[var(--text-primary)] whitespace-nowrap shrink-0"
        >
          Cadence
        </a>

        {/* Zone 2: 4 concise single-line nav links */}
        <nav aria-label="Primary navigation" className="flex items-center gap-1 sm:gap-6 h-full min-w-0 overflow-x-auto no-scrollbar">
          {NAV_ITEMS.map((item) => {
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                aria-label={item.label}
                title={item.label}
                onClick={() => setSection(item.id)}
                className={`h-full relative px-2 sm:px-0 text-sm font-medium transition-colors whitespace-nowrap shrink-0 inline-flex items-center ${
                  active
                    ? 'text-[var(--text-primary)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                }`}
              >
                <item.Icon className="w-[18px] h-[18px] sm:hidden" aria-hidden="true" />
                <span className="hidden sm:inline">{item.label}</span>
                {active && (
                  <span className="absolute bottom-0 inset-x-0 h-[2px] bg-[var(--accent)]" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: 1 primary action (Google sign-in or avatar trigger) */}
        <div className="flex items-center shrink-0">
          {user ? (
            <button
              type="button"
              onClick={() => setSection('settings')}
              className="flex items-center gap-2 py-1 px-2 rounded-md hover:bg-[var(--bg-surface-hover)] transition-colors whitespace-nowrap shrink-0"
              aria-label="Open account and theme settings"
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Account'}
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 rounded-full object-cover border border-[var(--border-subtle)]"
                />
              ) : (
                <span className="w-6 h-6 rounded-full bg-[var(--accent-soft)] text-[var(--accent)] text-[11px] font-semibold flex items-center justify-center">
                  {(user.displayName || user.email || 'U')[0].toUpperCase()}
                </span>
              )}
              <span className="text-xs font-medium text-[var(--text-primary)] hidden sm:inline">
                {user.displayName?.split(' ')[0] || 'Account'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleSignIn}
              aria-label="Sign in with Google"
              className="px-3 sm:px-4 py-1.5 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
            >
              <span className="sm:hidden">Sign in</span>
              <span className="hidden sm:inline">Sign in with Google</span>
            </button>
          )}
        </div>
      </header>

      {/* Main content area */}
      {section === 'studio' && activeProject && (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Studio workspace sub-toolbar */}
          <div className="h-11 px-2 sm:px-4 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] flex items-center justify-between gap-2 sm:gap-4 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {projects.length > 1 ? (
                <select
                  aria-label="Switch saved project"
                  value={activeProject.id}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setActiveProjectId(nextId);
                    const nextProj = projects.find((p) => p.id === nextId);
                    setSelectedLineId(nextProj?.lyrics[0]?.id || null);
                  }}
                  className="h-7 min-w-0 max-w-[200px] sm:max-w-[240px] px-2 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] truncate"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="text-sm font-medium text-[var(--text-primary)] truncate">
                  {activeProject.title}
                </span>
              )}
              {activeProject.artist && (
                <>
                  <span aria-hidden="true" className="text-[var(--text-muted)] hidden sm:inline">·</span>
                  <span className="text-xs text-[var(--text-muted)] truncate hidden sm:inline">
                    {activeProject.artist}
                  </span>
                </>
              )}
              <span aria-hidden="true" className="text-[var(--text-muted)] hidden md:inline">·</span>
              <span className="text-xs text-[var(--text-muted)] whitespace-nowrap hidden md:inline">
                {syncLabel}
              </span>
            </div>

            <div className="flex items-center gap-1 sm:gap-2 shrink-0 min-w-0 overflow-x-auto no-scrollbar">
              {/* Save project CTA */}
              <button
                type="button"
                aria-label="Save project"
                onClick={() => void handleSaveProjectNow()}
                title="Save project"
                className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap shrink-0"
              >
                {justSavedFlash ? (
                  <Check className="w-3.5 h-3.5 text-[var(--accent)]" />
                ) : (
                  <Save className="w-3.5 h-3.5 text-[var(--accent)]" />
                )}
                <span className="hidden sm:inline">{justSavedFlash ? 'Saved' : 'Save project'}</span>
              </button>

              {/* Aspect Ratio switcher (compact select on phones) */}
              <select
                aria-label="Aspect ratio"
                value={activeProject.aspectRatio}
                onChange={(e) => handleUpdateMeta({ aspectRatio: e.target.value as AspectRatio })}
                className="sm:hidden h-7 px-1 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[11px] font-mono-time text-[var(--text-secondary)] shrink-0"
              >
                {(['16:9', '4:3', '9:16', '1:1'] as AspectRatio[]).map((ratio) => (
                  <option key={ratio} value={ratio}>
                    {ratio}
                  </option>
                ))}
              </select>
              <div className="hidden sm:flex items-center p-0.5 rounded-md bg-[var(--bg-surface)] border border-[var(--border-subtle)]">
                {(['16:9', '4:3', '9:16', '1:1'] as AspectRatio[]).map((ratio) => (
                  <button
                    key={ratio}
                    type="button"
                    aria-label={`Set aspect ratio ${ratio}`}
                    aria-pressed={activeProject.aspectRatio === ratio}
                    onClick={() => handleUpdateMeta({ aspectRatio: ratio })}
                    className={`px-2 py-1 text-[11px] font-mono-time rounded transition-colors whitespace-nowrap shrink-0 ${
                      activeProject.aspectRatio === ratio
                        ? 'bg-[var(--bg-surface-raised)] text-[var(--text-primary)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
                    }`}
                  >
                    {ratio}
                  </button>
                ))}
              </div>

              {/* Undo / Redo */}
              <div className="flex items-center shrink-0">
                <button
                  type="button"
                  aria-label="Undo edit"
                  disabled={history.length === 0}
                  onClick={handleUndo}
                  className="p-1.5 rounded hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)] disabled:opacity-30"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Redo edit"
                  disabled={redoStack.length === 0}
                  onClick={handleRedo}
                  className="p-1.5 rounded hover:bg-[var(--bg-surface-hover)] text-[var(--text-secondary)] disabled:opacity-30"
                >
                  <Redo2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Quick theme switcher */}
              <button
                type="button"
                onClick={handleCycleTheme}
                aria-label={`Switch theme (current: ${currentThemeMeta.label})`}
                title={`Switch theme (${currentThemeMeta.label})`}
                className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
              >
                <Palette className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span className="hidden md:inline">{currentThemeMeta.label}</span>
              </button>

              {/* Upload audio / video primary studio CTA */}
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                aria-label="Import media"
                title="Import media"
                className="inline-flex items-center gap-1.5 px-2 sm:px-3 py-1.5 rounded-md bg-[var(--bg-surface-raised)] border border-[var(--border-strong)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span className="hidden sm:inline">Import media</span>
              </button>
            </div>
          </div>

          {isDesktopLayout ? (
            <>
              {/* Center workspace split */}
              <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
                {renderInspector()}

                {/* Preview Stage + Transport */}
                <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-[radial-gradient(ellipse_at_center,var(--bg-surface)_0%,var(--bg-canvas)_75%)]">
                  <PreviewCanvas
                    project={activeProject}
                    currentTimeRef={currentTimeRef}
                    isPlaying={isPlaying}
                    backdropVideoRef={backdropVideoRef}
                    backdropPhotosRef={backdropPhotosRef}
                    backdropPhotosVersion={backdropPhotosVersion}
                    canvasExportRef={canvasExportRef}
                  />

                  {/* Transport Bar */}
                  {renderTransport()}
                </main>
              </div>

              {/* Interactive Smooth Scrubber Timeline */}
              {renderTimeline()}
            </>
          ) : (
            /* Phone layout: preview + transport + scrubber on top, inspector below; the page scrolls. */
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain studio-scroll">
              <div className="mobile-stage z-20 bg-[radial-gradient(ellipse_at_center,var(--bg-surface)_0%,var(--bg-canvas)_75%)] border-b border-[var(--border-subtle)]">
                <PreviewCanvas
                  compact
                  project={activeProject}
                  currentTimeRef={currentTimeRef}
                  isPlaying={isPlaying}
                  backdropVideoRef={backdropVideoRef}
                  backdropPhotosRef={backdropPhotosRef}
                  backdropPhotosVersion={backdropPhotosVersion}
                  canvasExportRef={canvasExportRef}
                />
                {renderTransport()}
                {renderTimeline()}
              </div>
              {renderInspector('border-r-0 min-h-[60dvh]')}
            </div>
          )}
        </div>
      )}

      {section === 'projects' && (
        <ProjectsView
          projects={projects}
          activeProjectId={activeProjectId}
          storedMediaIds={storedMediaIds}
          isSignedIn={Boolean(user)}
          onOpenProject={(id) => {
            setActiveProjectId(id);
            const proj = projects.find((p) => p.id === id);
            setSelectedLineId(proj?.lyrics[0]?.id || null);
            setSection('studio');
          }}
          onDuplicateProject={handleDuplicateProject}
          onDeleteProject={(id) => void handleDeleteProject(id)}
          onNewImport={() => setImportOpen(true)}
        />
      )}

      {section === 'settings' && activeProject && (
        <SettingsView
          preferences={preferences}
          presets={presets}
          currentProjectStyle={activeProject.style}
          user={user}
          onUpdatePreferences={handleUpdatePreferences}
          onSaveCurrentStyleAsDefault={() => {
            const cleanStyle = { ...activeProject.style };
            delete cleanStyle.customBackdropDataUrl;
            handleUpdatePreferences({
              defaultStyle: cleanStyle,
              defaultAspectRatio: activeProject.aspectRatio,
              defaultTimingOffsetMs: activeProject.timingOffsetMs,
            });
            setDefaultSavedFlash(true);
            setTimeout(() => setDefaultSavedFlash(false), 2000);
            showToast('Saved current lyric styling as default');
          }}
          onSavePreset={(name, style, aspectRatio) => void handleSavePreset(name, style, aspectRatio)}
          onUpdatePreset={(presetId, name, style, aspectRatio) =>
            void handleUpdatePreset(presetId, name, style, aspectRatio)
          }
          onDeletePreset={(presetId) => void handleDeletePreset(presetId)}
          onApplyPreset={(preset) => void handleApplyPreset(preset)}
          onSignIn={() => void handleSignIn()}
          onSignOut={() => void handleSignOut()}
          defaultSavedFlash={defaultSavedFlash}
        />
      )}

      {section === 'export' && activeProject && (
        <ExportView
          project={activeProject}
          preferences={preferences}
          audioElementRef={audioElRef}
          backdropVideoRef={backdropVideoRef}
          backdropPhotosRef={backdropPhotosRef}
          onPauseMainPlayback={pauseMainPlayback}
        />
      )}

      {/* Upload Audio / Video-to-Audio AI Modal */}
      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        defaultStyle={preferences.defaultStyle}
        defaultAspectRatio={preferences.defaultAspectRatio}
        defaultTimingOffsetMs={preferences.defaultTimingOffsetMs}
        ownerId={user?.uid || 'local'}
        onProjectCreated={handleProjectCreated}
      />

      {/* Quiet status toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-lg border text-xs font-medium shadow-lg ${
            toast.tone === 'error'
              ? 'bg-[var(--bg-surface-raised)] border-[var(--danger)] text-[var(--danger)]'
              : 'bg-[var(--bg-surface-raised)] border-[var(--border-strong)] text-[var(--text-primary)]'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
