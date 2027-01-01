import { activeBeatsFor, ensureBeats, onActiveBeats, setActiveAudio } from './utils/beatStore';
import { setActiveVocalAudio } from './utils/vocalOnsetStore';
import React, { startTransition, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  Clapperboard,
  Download,
  FolderOpen,
  Globe,
  Loader2,
  Lock,
  LogIn,
  Music2,
  Palette,
  Pause,
  Pin,
  Play,
  Redo2,
  Save,
  Settings2,
  SkipBack,
  Sparkles,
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
  PublicSong,
  SavedStylePreset,
  CommunityPreset,
  ThemeId,
  UserPreferences,
  LyricsTranslateSettings,
} from './types/studio';
import { DEFAULT_PREFERENCES, THEMES, createDemoProject } from './data/presets';
import { exportFpsUpgradedThisSession, upgradeExportFpsDefault, upgradeExportFpsDefaultOnce } from './utils/exportFpsDefault';
import { signalIntroReady } from './utils/introController';
import { applyThemeVars, normalizeThemeId } from './theme/accentThemes';
import {
  clamp,
  cleanStyleForCloudMap,
  computeEffectiveDurationSec,
  createProjectFromPublicSong,
  createSafeId,
  distributeWordsProportionally,
  findActiveLyric,
  formatTimecode,
  mergeLyricLines,
  mergeProjectPreservingLyrics,
  normalizeLyricLines,
  restoreProjectLyricsIfMissing,
  sanitizeLoadedLyricLines,
  shiftAllLines,
  stretchAllLines,
  splitLyricLine,
} from './utils/lyrics';
import {
  decodeBlobToPlayableWav,
  encodeAudioSliceToWav,
  extractAudioAndWaveform,
  generateDemoAmbientWav,
} from './utils/audioExtract';
import { ensurePlayableBlob } from './utils/audioMime';
import {
  formatFetchErrorMessage,
  isNetworkFetchError,
  isRetryableHttpStatus,
  MAX_TRANSCRIBE_CHUNK_BYTES,
} from './utils/transcriptionPlan';
import {
  normalizeProjectStyles,
  patchActiveStyle,
  presetDefaults,
  referencedPhotoIds,
  resetActiveStyle,
  switchProjectStyle,
  knownStyleId,
} from './utils/styleSettings';
import {
  applyCurrentStyle,
  currentStyleSnapshot,
  markUsingCurrentStyle,
  releaseCurrentStyle,
} from './utils/currentStyle';
import { installShellScrollGuard } from './utils/shellScrollGuard';
import { cdImageIdOf, cdImagePatch, discPhotoIds, isCdImageStyle } from './utils/cdImage';
import { op3PhotoIds } from './utils/ourplaylist3Style';
import { createAssetId, deleteAsset, loadAsset, saveAsset } from './utils/assetStore';
import { addUserFont, restoreUserFonts, type UserFont } from './utils/fontStore';
import { disposePhoto, PHOTO_MAX_EDGE, preparePhoto, type PreparedPhoto } from './utils/photoBackdrop';
import { deleteLocalMediaBlob, listLocalMediaIds, loadLocalMediaBlob, saveLocalMediaBlob } from './utils/audioStore';
import { audioKey } from './utils/audioKey';
import { blobMatchesAudioKey, decideAudioBlob, normalizeAudioKey, withPreferredAudio } from './utils/audioIdentity';
import {
  clearAudioHistory,
  describeDuplicateAudio,
  findAudioDuplicates,
  forgetAudioUploadsForProject,
  loadAudioHistory,
  rememberAudioUpload,
  syncAudioHistoryWithProjects,
} from './utils/audioHistory';
import { decideAliasCopy } from './utils/mediaLookup';
import { primeMediaInGesture } from './utils/mediaGesture';
import { isTransientError, requestPersistentStorage, starOutbox } from './stardb';
import { advanceClockTime, backdropResyncAction, smoothAudioTime, type SmoothClock } from './utils/playbackClock';
import { styleUsesVideoBackdrop } from './utils/ilhamStyle';
import {
  auth,
  checkAliasCopyAgainstCloud,
  compareCloudMedia,
  deleteCloudProject,
  deleteCloudStylePreset,
  deletePublicSong,
  fetchPublicMediaBlob,
  uploadCloudMediaBlob,
  listCloudProjects,
  listCommunityPresets,
  listPublicSongs,
  isCloudStorageMissing,
  listenCloudProjects,
  listenPublicSongs,
  presetApi,
  readFirestoreCommunityForMigration,
  readFirestorePresetsForMigration,
  republishCommunityPreset,
  loadCloudPreferences,
  publishPublicSong,
  saveCloudPreferences,
  saveCloudProject,
  saveCloudStylePreset,
  publishCommunityPreset,
  deleteCommunityPreset,
  signInWithGoogle,
  signOutUser,
  uploadPublicMediaFile,
  getFirebaseIdToken,
} from './firebase';
import {
  fetchKeyStatus,
  resolveProviderPrefs,
  saveLocalProviderPrefs,
  providerAuthHeaders,
  setProviderTokenGetter,
  shazamSamplesFromAudioBuffer,
  type KeyStatus,
} from './utils/providerClient';
import { effectiveTranscriptionModel, geminiTranscriptionAllowed, identifyOrder, lyricsOrder, type ApiKeyProvider, type SongProviderPrefs } from './utils/songProviders';
import { guardedFetch, rateGuard } from './utils/rateGuard';
import type { SongRunOverride } from './components/SongAgentPanel';

// provider / transcription calls carry the sign-in so the server can use keys saved in Settings
setProviderTokenGetter(getFirebaseIdToken);
import { canEditStylePreset, mergeStylePresetLists } from './utils/presetMerge';
import { localPresetsToUpload, overlayPendingPresets, refusalReason } from './utils/presetCloud';
import { communityStyleWithCreator, communityToSavedPreset } from './utils/communityPresets';
import { decodeForAnalysis, type LrclibPayload } from './utils/syncPipeline';
import { finalizeSyncV3, finalizeWithOfficialLyrics } from './utils/syncEngineV3';
import { analyzeVocalOnsets, applyRevealLead, type VocalAnalysis } from './utils/audioRefine';
import { countLyricWords } from './utils/deepSyncClient';
import { cleanLyricLinesBrackets, lyricsTextForSync } from './utils/lyricClean';
import { assessLyricsText, assessTimedLyrics, chooseVerifiedLines, cleanLyricsText, cleanTimedLines, enforceOfficialWords, officialLines, readsAsOfficial } from './utils/lyricQuality';
import { EFFORT_TITLE, polishLyrics } from './utils/lyricsPolish';
import { parseSyncedLrc } from './utils/syncCore';
import { describeTimingChange, timingChange } from './utils/precisionSync';
import { finishLyricsToEnd, runAddMissingWords } from './utils/missingWordsClient';
import { grewPastHeard, sungPartOfLyrics } from './utils/sungSection';
import { mergeWithLockedLines } from './utils/lyricLocks';
import { consumeTranscriptionStreamResponse } from './utils/transcribeStream';
import { getAppliedRevealLead, loadSyncSettings, saveSyncEffort, setAppliedRevealLead } from './utils/syncSettings';
import {
  fetchLrclibTrack,
  identifySong,
  loadSongMatch,
  providerMatchFields,
  saveSongMatch,
  type SongMatchInfo,
} from './utils/songAgentClient';
import { scanMultiSong, sectionsForProject, type SectionReport } from './utils/multiSongClient';
import { describeIdentity, isDefaultArtist, isDefaultTitle, mergeOfficialIntoTimedLines, type IdConfidence } from './utils/songIdentify';
import { classifyMediaFile, GALLERY_AUDIO_VIDEO_ACCEPT, MEDIA_FILE_ACCEPT } from './utils/uploadMedia';
import { PreviewCanvas } from './components/PreviewCanvas';
import { WaveformTimeline } from './components/WaveformTimeline';
import { LivePreviewPip, type PipCorner } from './components/LivePreviewPip';
import { StageFullscreenExit, StageSizeBar } from './components/StageSizeBar';
import { clampDock, clampPip, dockVars, loadDockH, loadPipW, saveDockH, savePipW } from './utils/stageSize';
import { IceElectricStar, IceStarButton, IceTechText } from './components/ui/IceEffects';
import { LyricsInspector } from './components/LyricsInspector';
import { ImportModal } from './components/ImportModal';
import { ProjectsView } from './components/ProjectsView';
import { SettingsView } from './components/SettingsView';
import { ExportView } from './components/ExportView';
import { ExportQueueButton } from './components/exportQueue/ExportQueueButton';
import { AmbientField, BrandMark, Crystal, PillNav, Segmented } from './components/ui';
import { CelebrationHost } from './components/ui/CelebrationHost';
import { celebrate } from './utils/celebrate';
import { canViewTransition, transitionDirection, withViewTransition } from './utils/viewTransition';
import { ExportQueueHost } from './components/exportQueue/ExportQueueHost';
import { BatchUploadView } from './components/batch/BatchUploadView';
import { BatchQueueButton } from './components/batch/BatchQueueButton';
import { useBatchState } from './components/batch/useBatchQueue';
import { addFilesToBatch, attachBatchApp, batchQueue, describeSkippedFiles } from './utils/batchImport/browserBatch';
import { hasPinnedOfficialLyrics, loadAutoReview, repinAtSection, repinWithSong, runPinStage, saveAutoReview } from './utils/pinStage';
import { applyTranslation, mergeTranslations, translateLines } from './utils/lyricTranslate';
import { parseSongHintFromFileName } from './utils/songSearch';
import { summarize as summarizeBatch } from './utils/batchImport/queueModel';
import { applyStyle, copySettings, type SettingsGroupId } from './utils/settingsCopy';
import { exportQueue, makeThumbnail } from './utils/exportQueue/browserQueue';
import type { EnqueueItem } from './utils/exportQueue/queueManager';
import { blobsForSnapshot, captureMedia, resolveSongBlob, styleLabelOf, variantSnapshot } from './utils/exportQueue/jobInputs';
import { DEFAULT_EXPORT_QUALITY_PCT, videoBitrate } from './utils/exportPlan';
import { buildBundle, bundleAudioBlob, bundleFileName, bundleToProject, parseBundle, serializeBundle } from './utils/timingBundle';
import { saveOrShareFile } from './utils/saveFile';
import type { ImproveTarget, SyncEffort } from './utils/syncSettings';
import { IMPROVE_TARGET_LABELS } from './utils/syncSettings';
import { LyricsReviewPanel } from './components/LyricsReviewPanel';
import { runLyricsReviewClient, LyricsReviewError, type ReviewEvent } from './utils/lyricsReviewClient';
import { ManualLyricsModal } from './components/ManualLyricsModal';
import { runManualLyricsSync } from './utils/manualLyricsClient';
import { heardWordsForPaste } from './utils/pasteHeardWords';
import { describeRetime, retimeKeepingText, wipesLyrics } from './utils/lyricsTimingGuard';
import { initialReviewState, reduceReviewEvent, type ReviewPanelState } from './utils/lyricsReviewState';
import { undoFix as undoReviewFix, undoFixes as undoReviewFixes, type ReviewFix } from './utils/lyricsReview';

// Apply the device's lyric display settings (hold) before the first frame is drawn.
loadSyncSettings();

const LEGACY_LS_PROJECTS_KEY = 'cadence_projects_v2';
const LEGACY_LS_PREFS_KEY = 'cadence_preferences_v2';
/** The verified song's whole official lyrics (LRCLIB), or '' (5 s at most). */
async function fetchKnownOfficial(projectId: string): Promise<string> {
  const known = loadSongMatch(projectId);
  if (!known?.lrclibId || !(known.confirmed || known.confidence === 'likely')) return '';
  try {
    const ctrl = new AbortController();
    const t = window.setTimeout(() => ctrl.abort(), 5000);
    const r = await fetch(`https://lrclib.net/api/get/${known.lrclibId}`, { signal: ctrl.signal });
    window.clearTimeout(t);
    const j = (await r.json().catch(() => null)) as { plainLyrics?: string | null } | null;
    return String(j?.plainLyrics || '');
  } catch {
    return '';
  }
}

/**
 * Finish to the end (2026-12-23): after any sync, when the lyrics stop part-way while the audio
 * goes on, the unfinished parts are heard again by every model and the words are added. Returns
 * the lines (unchanged when nothing was missing or nothing answered) and how many words it added.
 */
async function completeLyricsToEnd(
  projectId: string,
  lines: LyricLine[],
  audio: { audioBuffer?: AudioBuffer; energyHints?: string },
  durationSec: number,
  meta: { title?: string; artist?: string; fileName?: string; language?: string },
  onStage?: (label: string) => void
): Promise<{ lines: LyricLine[]; wordsAdded: number }> {
  if (!audio.audioBuffer || !lines.length) return { lines, wordsAdded: 0 };
  let vocalPhrases: Array<{ start: number; end: number }> | undefined;
  try {
    vocalPhrases = (JSON.parse(audio.energyHints || '{}') as { vocalPhrases?: Array<{ start: number; end: number }> }).vocalPhrases;
  } catch {
    vocalPhrases = undefined;
  }
  try {
    const out = await finishLyricsToEnd({
      lines,
      audioBuffer: audio.audioBuffer,
      durationSec,
      vocalPhrases,
      officialLyrics: (await fetchKnownOfficial(projectId)) || undefined,
      title: meta.title,
      artist: meta.artist,
      fileName: meta.fileName,
      language: meta.language,
      onStage: (l) => onStage?.(l),
    });
    if (!out || !out.wordsAdded) return { lines, wordsAdded: 0 };
    return { lines: normalizeLyricLines(out.lines as LyricLine[], durationSec), wordsAdded: out.wordsAdded };
  } catch {
    return { lines, wordsAdded: 0 };
  }
}

/** How long opening a video waits for the server to confirm a shared cached copy is its song. */
const ALIAS_CHECK_TIMEOUT_MS = 1200;

const lsProjectsKey = (uid: string) => `cadence_projects_v3_${uid}`;
const lsActiveIdKey = (uid: string) => `cadence_active_project_v3_${uid}`;
const lsPrefsKey = (uid: string) => `cadence_preferences_v3_${uid}`;
/** Old per-account preset cache (read only, so presets cached before are not lost). */
const LEGACY_LS_PRESETS_PREFIX = 'cadence_style_presets_v1_';
/** Older device-wide preset cache (presets were once shared across accounts). Read only, for the copy. */
const LS_SHARED_PRESETS_KEY = 'cadence_style_presets_shared_v2';
/** This account's presets as last read from the database (shown at once on the next visit). */
const lsPresetCacheKey = (uid: string) => `cadence_style_presets_v3_${uid}`;
/** Preset / community ids this device already copied from Firestore / old caches into the database. */
const lsMigratedKey = (uid: string) => `cadence_db_migrated_v1_${uid}`;

function readMigratedIds(uid: string): Set<string> {
  try {
    const raw = localStorage.getItem(lsMigratedKey(uid));
    const list = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

function addMigratedIds(uid: string, ids: string[]): void {
  if (!ids.length) return;
  try {
    const set = readMigratedIds(uid);
    for (const id of ids) set.add(id);
    localStorage.setItem(lsMigratedKey(uid), JSON.stringify(Array.from(set).slice(-5000)));
  } catch {
    // ignore storage quota errors
  }
}

function normalizeLocalLoadedProject(raw: LyricProject, uidOverride?: string): LyricProject {
  const styled = normalizeProjectStyles(uidOverride ? { ...raw, ownerId: uidOverride } : raw) as LyricProject;
  const lyrics = sanitizeLoadedLyricLines(styled.lyrics, Number(styled.durationSec));
  const durationSec = computeEffectiveDurationSec(styled.durationSec, lyrics);
  return {
    ...styled,
    lyrics,
    durationSec,
  };
}

/** True when two versions of a project name a different song (key or media id). */
function preferredAudioChanged(a: LyricProject, b: LyricProject): boolean {
  return (
    (normalizeAudioKey(a.audioKey) || '') !== (normalizeAudioKey(b.audioKey) || '') ||
    (a.mediaId || '') !== (b.mediaId || '')
  );
}

function loadUserLocalProjects(uid: string): LyricProject[] {
  try {
    localStorage.removeItem('cadence_projects_v1');
    localStorage.removeItem('cadence_active_project_v1');
    const raw = localStorage.getItem(lsProjectsKey(uid));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((proj) => normalizeLocalLoadedProject(proj as LyricProject));
      }
    }
    // Migrate legacy single-device v2 projects only when matching uid or 'local'
    const legacyRaw = localStorage.getItem(LEGACY_LS_PROJECTS_KEY);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw);
      if (Array.isArray(legacyParsed)) {
        return legacyParsed
          .filter((proj) => !proj?.ownerId || proj.ownerId === 'local' || proj.ownerId === uid)
          .map((proj) => normalizeLocalLoadedProject(proj as LyricProject, uid));
      }
    }
    return [];
  } catch {
    return [];
  }
}

function loadUserLocalPrefs(uid?: string): UserPreferences {
  try {
    const raw = (uid ? localStorage.getItem(lsPrefsKey(uid)) : null) || localStorage.getItem(LEGACY_LS_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES, ownerId: uid || 'local' };
    const parsed = JSON.parse(raw) as Partial<UserPreferences>;
    const validTheme: ThemeId = normalizeThemeId(parsed.theme);
    return upgradeExportFpsDefaultOnce({
      ...DEFAULT_PREFERENCES,
      ...parsed,
      ownerId: uid || parsed.ownerId || 'local',
      theme: validTheme,
      defaultStyle: {
        ...DEFAULT_PREFERENCES.defaultStyle,
        ...(parsed.defaultStyle || {}),
      },
    }, uid);
  } catch {
    return { ...DEFAULT_PREFERENCES, ownerId: uid || 'local' };
  }
}

/** Presets saved on this device for `uid` that are still waiting in the outbox to reach the cloud. */
function pendingOutboxPresets(uid: string | null | undefined): SavedStylePreset[] {
  if (!uid) return [];
  return starOutbox
    .pending()
    .filter((j) => j.kind === 'preset')
    .map((j) => j.payload as { uid?: string; preset?: SavedStylePreset })
    .filter((p) => p && p.uid === uid && p.preset && typeof p.preset.id === 'string')
    .map((p) => p.preset as SavedStylePreset);
}

/** Presets this account kept only in the old on-device store (before cloud saves). */
function loadOldDevicePresets(uid: string): SavedStylePreset[] {
  try {
    const raw = localStorage.getItem(`${LEGACY_LS_PRESETS_PREFIX}${uid}`);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? (parsed as SavedStylePreset[]) : [];
  } catch {
    return [];
  }
}

/** This account's presets cached on the device (the database's last answer, plus older caches it owns). */
function loadLocalPresetCache(uid: string): SavedStylePreset[] {
  const readList = (raw: string | null): SavedStylePreset[] => {
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as SavedStylePreset[]) : [];
    } catch {
      return [];
    }
  };
  try {
    const current = readList(localStorage.getItem(lsPresetCacheKey(uid)));
    const shared = readList(localStorage.getItem(LS_SHARED_PRESETS_KEY));
    const legacy: SavedStylePreset[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && key.startsWith(LEGACY_LS_PRESETS_PREFIX)) legacy.push(...readList(localStorage.getItem(key)));
    }
    // presets are tied to the Google account that saved them: never show another account's
    return mergeStylePresetLists(current, [...shared, ...legacy]).filter((p) => p.ownerId === uid);
  } catch {
    return [];
  }
}

const NAV_ITEMS: Array<{ id: AppSection; label: string; Icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'studio', label: 'Studio', Icon: Clapperboard },
  { id: 'projects', label: 'Projects', Icon: FolderOpen },
  { id: 'settings', label: 'Settings', Icon: Settings2 },
  { id: 'export', label: 'Export', Icon: Download },
];
/** Screen order for the direction of the 3D page swing (left / right along the nav). */
const SECTION_ORDER: readonly AppSection[] = ['studio', 'projects', 'batch', 'settings', 'export'];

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
    <div className="font-mono-time text-[13px] font-medium text-[var(--text-primary)] ml-2 tabular-nums">
      <span ref={spanRef}>{formatTimecode(currentTimeRef.current, true)}</span>
      <span className="text-[var(--text-muted)] font-normal"> / {formatTimecode(durationSec, true)}</span>
    </div>
  );
});


/** Vocal-band analysis of a track for the sync pipeline (voice checks for lines it adds); null if it cannot decode. */
async function analyzeBlobForSync(blob: Blob): Promise<VocalAnalysis | null> {
  const decoded = await decodeForAnalysis(blob);
  if (!decoded) return null;
  try {
    return analyzeVocalOnsets(decoded.samples, decoded.sampleRate);
  } catch {
    return null;
  }
}

export default function App() {
  const [section, setSection] = useState<AppSection>('studio');
  // Moving between screens from the nav / top bar: the same state change, inside a short 3D swing.
  const sectionRef = useRef(section);
  sectionRef.current = section;
  const goToSection = useCallback((next: AppSection) => {
    const from = sectionRef.current;
    if (next === from) return;
    withViewTransition(() => setSection(next), transitionDirection(SECTION_ORDER, from, next));
  }, []);
  const [inspectorTab, setInspectorTab] = useState<LeftInspectorTab>('lyrics');
  const [projects, setProjects] = useState<LyricProject[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string>('');
  const [preferences, setPreferences] = useState<UserPreferences>(() => loadUserLocalPrefs());
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);

  // Auth, permanent presets, public songs, & cloud sync
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<CloudSyncState>('local');
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);
  // StarDB: saves still on their way to the cloud (kept on this device until they land)
  const [pendingSaves, setPendingSaves] = useState<number>(() => starOutbox.count());
  const queueProjectSave = useCallback((uid: string, projectId: string, err: unknown) => {
    if (isTransientError(err)) starOutbox.enqueue('project', `project:${projectId}`, { uid, projectId });
  }, []);
  const [defaultSavedFlash, setDefaultSavedFlash] = useState(false);
  const [justSavedFlash, setJustSavedFlash] = useState(false);
  const [storedMediaIds, setStoredMediaIds] = useState<Set<string>>(() => new Set());
  const [stylePresets, setStylePresets] = useState<SavedStylePreset[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [presetBusyId, setPresetBusyId] = useState<string | null>(null);
  const [communityPresets, setCommunityPresets] = useState<CommunityPreset[]>([]);
  const [communityError, setCommunityError] = useState<string | null>(null);
  const [communityBusyId, setCommunityBusyId] = useState<string | null>(null);
  const [publicSongs, setPublicSongs] = useState<PublicSong[]>([]);
  const [loadingPublicSongId, setLoadingPublicSongId] = useState<string | null>(null);
  const [publishingProjectId, setPublishingProjectId] = useState<string | null>(null);

  // Playback & media refs
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const backdropVideoRef = useRef<HTMLVideoElement | null>(null);
  const reattachInputRef = useRef<HTMLInputElement | null>(null);
  // "Choose from Files" fallback for the same replace-audio action (file managers that don't offer a gallery picker)
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const canvasExportRef = useRef<HTMLCanvasElement | null>(null);
  const currentTimeRef = useRef<number>(0);
  const activeMediaUrlRef = useRef<string | null>(null);
  const activeMediaBlobRef = useRef<Blob | null>(null);
  const activeVideoUrlRef = useRef<string | null>(null);
  const loadedMediaProjectRef = useRef<string | null>(null);
  const mediaAttemptedProjectRef = useRef<string | null>(null);
  const mediaLoadSeqRef = useRef(0);
  // The load currently running for a project, so a second Play press / effect joins it instead of
  // starting another download that races the first one for the <audio> element.
  const mediaLoadInFlightRef = useRef<{ projectId: string; promise: Promise<boolean> } | null>(null);
  const audioTranscodeAttemptedRef = useRef<Set<string>>(new Set());
  const audioHealedIdsRef = useRef<Set<string>>(new Set());
  /**
   * Bumped every time a project's audio is replaced on purpose (import, replace-audio, transcode,
   * opening a song from the library). Background work (healing, cloud uploads, alias checks) takes
   * the epoch before it starts and writes nothing if the epoch moved on: a slow upload of the old
   * song can never put its blob or media id back over the song the owner just chose.
   */
  const audioEpochRef = useRef<Map<string, number>>(new Map());
  const pendingAttachRef = useRef<{
    projectId: string;
    blob: Blob;
    isVideoBackdrop: boolean;
    mimeHint?: string;
    fileName?: string;
  } | null>(null);
  const timeSubscribersRef = useRef<Set<(t: number) => void>>(new Set());

  const [isPlaying, setIsPlaying] = useState(false);
  const [activeLineId, setActiveLineId] = useState<string | null>(null);
  const [volume, setVolume] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [hasLocalMedia, setHasLocalMedia] = useState(true);
  const [mediaStatus, setMediaStatus] = useState<'idle' | 'loading' | 'ready' | 'missing' | 'error'>('idle');
  const [mediaErrorMsg, setMediaErrorMsg] = useState<string | null>(null);
  const [reattachingAudio, setReattachingAudio] = useState(false);
  const [isRefining, setIsRefining] = useState(false);

  const isPlayingRef = useRef(false);
  /** Non-zero while a Play tap waits for the open video's song to load (see handleTogglePlay). */
  const playPendingRef = useRef(0);
  const playTokenRef = useRef(0);
  const activeLineIdRef = useRef<string | null>(null);
  const volumeRef = useRef(0.85);
  const isMutedRef = useRef(false);
  const playbackRateRef = useRef(1);
  const durationSecRef = useRef(42);
  const playbackModeRef = useRef<'audio' | 'clock'>('audio');
  const lastClockMsRef = useRef<number>(0);
  const lastAudioSampleRef = useRef<number>(-1);
  const smoothClockRef = useRef<SmoothClock | null>(null);
  const lastBackdropSeekMsRef = useRef<number>(-1e9);
  const audioStallStartMsRef = useRef<number>(0);
  const clearedProjectIdsRef = useRef<Set<string>>(new Set());

  // Undo / redo history for lyrics edits
  const [history, setHistory] = useState<LyricLine[][]>([]);
  const [redoStack, setRedoStack] = useState<LyricLine[][]>([]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) || projects[0],
    [projects, activeProjectId]
  );
  // Fold existing projects' audio keys into the upload history once (and remember new ones), so
  // the same audio cannot be uploaded twice until the user clears the audio history.
  useEffect(() => {
    const uid = user?.uid;
    if (!uid) return;
    syncAudioHistoryWithProjects(uid, projects);
  }, [projects, user?.uid]);
  // Detected beats of the active song for the timeline beat marks (worked out once per file and
  // shared with the styles' auto beat invert; updates when the analysis finishes or the style changes)
  const [timelineBeats, setTimelineBeats] = useState<number[] | null>(null);
  useEffect(() => {
    const style = activeProject?.style;
    let stop = false;
    let iv = 0;
    const refresh = () => {
      if (stop) return;
      const b = activeBeatsFor(style);
      if (b && b.length) {
        setTimelineBeats(b);
        return;
      }
      const blob = activeMediaBlobRef.current;
      if (blob) {
        void ensureBeats(blob).then((r) => {
          if (stop || !r || !r.beats.length) return;
          setTimelineBeats(r.beats);
          if (iv) window.clearInterval(iv);
        });
      }
    };
    refresh();
    const off = onActiveBeats(refresh);
    iv = window.setInterval(refresh, 2500);
    return () => {
      stop = true;
      off();
      window.clearInterval(iv);
    };
  }, [activeProject?.style, activeProject?.id]);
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
  // primo v1 (CD case) puts its first photo on a disc the same way
  // thunderclouds v1 puts its first photo on its CD the same way
  // sir.erok v2 puts its CD image / first photo on its disc the same way
  const discMode = isCdImageStyle(activeProject?.style.animationStyle);
  const discStyleRef = useRef<{ riri: boolean; ids: string[] }>({ riri: false, ids: [] });
  discStyleRef.current = { riri: discMode, ids: activeProject?.style.backgroundPhotoIds ?? [] };
  // the disc picture: the style's own CD image, else its first background photo (cdImage.ts)
  const op3Mode = activeProject?.style.animationStyle === 'ourplaylist-v3';
  const photoIdsKey =
    (discMode ? 'disc:' : '') +
    (discMode ? discPhotoIds(activeProject?.style) : op3Mode ? op3PhotoIds(activeProject?.style) : activeProject?.style.backgroundPhotoIds ?? []).join('|');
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
  durationSecRef.current = computeEffectiveDurationSec(activeProject?.durationSec, activeProject?.lyrics) || 42;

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
      // A line change re-renders the studio (inspector + timeline highlight). As an urgent update
      // that blocked the main thread for 100-400 ms on budget phones exactly when the new line's
      // entry animation plays, so the animation skipped ahead in one or two frames ("lyrics speed
      // up then go back to normal"). As a transition React renders it in small slices between frames.
      startTransition(() => setActiveLineId(nextActiveId));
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
  const userRef = useRef(user);
  const stylePresetsRef = useRef(stylePresets);
  const publicSongsRef = useRef(publicSongs);
  const pendingLocalPrefsRef = useRef(false);
  const pendingLocalProjectsRef = useRef(false);
  const pendingProjectSavesRef = useRef<Map<string, LyricProject>>(new Map());
  const projectSaveTimersRef = useRef<Map<string, number>>(new Map());
  const dirtyProjectIdsRef = useRef<Set<string>>(new Set());
  const inFlightProjectSavesRef = useRef<Set<string>>(new Set());
  const seenPublicSongIdsRef = useRef<Set<string> | null>(null);
  const isFirstMountPrefsRef = useRef(true);
  const isFirstMountProjectsRef = useRef(true);
  prefsRef.current = preferences;
  projectsRef.current = projects;
  activeProjectIdRef.current = activeProjectId;
  userRef.current = user;
  stylePresetsRef.current = stylePresets;
  publicSongsRef.current = publicSongs;

  const audioEpochOf = useCallback((projectId: string): number => audioEpochRef.current.get(projectId) || 0, []);
  const bumpAudioEpoch = useCallback((projectId: string): number => {
    const next = (audioEpochRef.current.get(projectId) || 0) + 1;
    audioEpochRef.current.set(projectId, next);
    // A cloud save still queued for this project carries the old song's media id: drop it.
    const timer = projectSaveTimersRef.current.get(projectId);
    if (timer) {
      window.clearTimeout(timer);
      projectSaveTimersRef.current.delete(projectId);
    }
    pendingProjectSavesRef.current.delete(projectId);
    return next;
  }, []);

  /**
   * Opens a saved video. When a current style is set ("Set as current style"), the video comes up
   * in it straight away — in the same render as the switch, so its old style never flashes.
   */
  const openProject = useCallback((nextId: string, source?: LyricProject[]) => {
    const list = source ?? projectsRef.current;
    const target = list.find((p) => p.id === nextId);
    if (!target) return;
    let next = target;
    if (prefsRef.current.currentStylePinned) {
      next = applyCurrentStyle(target, prefsRef.current.defaultStyle);
      if (next !== target) {
        const updated = { ...next, updatedAt: Date.now() };
        dirtyProjectIdsRef.current.add(nextId);
        setProjects((curr) => curr.map((p) => (p.id === nextId ? updated : p)));
      }
    }
    setActiveProjectId(nextId);
    setSelectedLineId(next.lyrics[0]?.id || null);
  }, []);

  const writeLocalProjectsSnapshot = useCallback((list: LyricProject[], targetActiveId: string, uid?: string) => {
    const resolvedUid = uid || userRef.current?.uid;
    if (!resolvedUid) return;
    try {
      const stripped = list.map((p) => ({
        ...p,
        style: {
          ...p.style,
          customBackdropDataUrl: undefined,
        },
        // the pre-current-style backup can hold one song's big backdrop image too
        ...(p.styleBeforeCurrent
          ? {
              styleBeforeCurrent: {
                ...p.styleBeforeCurrent,
                style: { ...p.styleBeforeCurrent.style, customBackdropDataUrl: undefined },
              },
            }
          : {}),
        styleSettings: Object.fromEntries(
          Object.entries(p.styleSettings || {}).map(([k, v]) => [k, { ...v, customBackdropDataUrl: undefined }])
        ),
      }));
      localStorage.setItem(lsProjectsKey(resolvedUid), JSON.stringify(stripped));
      if (targetActiveId) localStorage.setItem(lsActiveIdKey(resolvedUid), targetActiveId);
      pendingLocalProjectsRef.current = false;
    } catch {
      // ignore storage quota errors
    }
  }, []);

  // This account's presets as the database last returned them (GET /api/presets).
  const cloudPresetsRef = useRef<SavedStylePreset[]>([]);

  const writeLocalPresetsSnapshot = useCallback((list: SavedStylePreset[]) => {
    const uid = userRef.current?.uid;
    if (!uid) return;
    try {
      localStorage.setItem(lsPresetCacheKey(uid), JSON.stringify(list.map(({ source: _s, ...p }) => p)));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const publishMergedPresets = useCallback(() => {
    // saves still waiting to reach the database stay visible (marked 'local') until they land
    const merged = overlayPendingPresets(cloudPresetsRef.current, pendingOutboxPresets(userRef.current?.uid));
    setStylePresets(merged);
    writeLocalPresetsSnapshot(merged);
    return merged;
  }, [writeLocalPresetsSnapshot]);

  const flushPendingCloudProjects = useCallback(() => {
    const uid = userRef.current?.uid;
    if (!uid || pendingProjectSavesRef.current.size === 0) return;
    const entries = Array.from(pendingProjectSavesRef.current.entries());
    pendingProjectSavesRef.current.clear();
    for (const [id] of entries) {
      const timer = projectSaveTimersRef.current.get(id);
      if (timer) {
        window.clearTimeout(timer);
        projectSaveTimersRef.current.delete(id);
      }
    }
    setSyncState('saving');
    void Promise.all(
      entries.map(async ([id, proj]) => {
        try {
          // The live project's current song always wins over an older queued snapshot.
          const live = projectsRef.current.find((p) => p.id === id);
          const toSave = live ? withPreferredAudio({ ...proj, ownerId: uid }, live, proj) : { ...proj, ownerId: uid };
          await saveCloudProject(uid, { ...toSave, ownerId: uid });
          if (id === activeProjectIdRef.current) {
            lastSavedStampRef.current = `${id}:${proj.updatedAt}`;
          }
        } catch (err) {
          pendingProjectSavesRef.current.set(id, proj);
          queueProjectSave(uid, id, err);
          throw new Error('sync failed');
        }
      })
    )
      .then(() => {
        if (pendingProjectSavesRef.current.size === 0) setSyncState('saved');
      })
      .catch(() => {
        setSyncState(isCloudStorageMissing() ? 'local' : 'error');
      });
  }, []);

  const scheduleCloudProjectSave = useCallback((project: LyricProject) => {
    const uid = userRef.current?.uid;
    if (!uid) return;
    // A queued save must carry the project's current song identity: if the project in memory has
    // already moved to another song, its key / media id / mime type win over the older snapshot.
    const live = projectsRef.current.find((p) => p.id === project.id);
    const merged = live ? withPreferredAudio({ ...project, ownerId: uid }, live, project) : { ...project, ownerId: uid };
    const snapshot: LyricProject = { ...merged, ownerId: uid };
    pendingProjectSavesRef.current.set(snapshot.id, snapshot);
    const existingTimer = projectSaveTimersRef.current.get(snapshot.id);
    if (existingTimer) window.clearTimeout(existingTimer);
    setSyncState('saving');
    const timer = window.setTimeout(async () => {
      projectSaveTimersRef.current.delete(snapshot.id);
      const latest = pendingProjectSavesRef.current.get(snapshot.id);
      if (!latest) return;
      const activeUid = userRef.current?.uid;
      if (!activeUid) return;
      pendingProjectSavesRef.current.delete(snapshot.id);
      inFlightProjectSavesRef.current.add(snapshot.id);
      try {
        await saveCloudProject(activeUid, { ...latest, ownerId: activeUid });
        if (latest.id === activeProjectIdRef.current) {
          lastSavedStampRef.current = `${latest.id}:${latest.updatedAt}`;
        }
        // The owner replaced the song while this save was on its way: write the current song once
        // more so the old media id cannot stay in the cloud.
        const liveNow = projectsRef.current.find((p) => p.id === latest.id);
        if (liveNow && preferredAudioChanged(liveNow, latest)) {
          scheduleCloudProjectSaveRef.current?.(liveNow);
        }
        if (pendingProjectSavesRef.current.size === 0) {
          setSyncState('saved');
        }
      } catch (err) {
        pendingProjectSavesRef.current.set(snapshot.id, latest);
        queueProjectSave(activeUid, snapshot.id, err);
        setSyncState(isCloudStorageMissing() ? 'local' : 'error');
      } finally {
        inFlightProjectSavesRef.current.delete(snapshot.id);
      }
    }, 400);
    projectSaveTimersRef.current.set(snapshot.id, timer);
  }, []);
  // Lets the save timer above re-queue the live project after a song change (defined below).
  const scheduleCloudProjectSaveRef = useRef<((project: LyricProject) => void) | null>(null);
  useEffect(() => {
    scheduleCloudProjectSaveRef.current = scheduleCloudProjectSave;
  }, [scheduleCloudProjectSave]);

  /**
   * Applies a change to one project's audio identity (key, media id, mime type, local copy flag)
   * in memory and queues the cloud save. `undefined` in the patch removes that field.
   */
  const patchProjectAudio = useCallback(
    (projectId: string, patch: Partial<LyricProject>) => {
      const live = projectsRef.current.find((p) => p.id === projectId);
      if (!live) return;
      const next: LyricProject = { ...live, ...patch };
      for (const key of Object.keys(patch)) {
        if ((patch as Record<string, unknown>)[key] === undefined) delete (next as unknown as Record<string, unknown>)[key];
      }
      projectsRef.current = projectsRef.current.map((p) => (p.id === projectId ? next : p));
      setProjects((curr) =>
        curr.map((p) => {
          if (p.id !== projectId) return p;
          const updated = { ...p, ...patch } as LyricProject;
          for (const key of Object.keys(patch)) {
            if ((patch as Record<string, unknown>)[key] === undefined) delete (updated as unknown as Record<string, unknown>)[key];
          }
          return updated;
        })
      );
      scheduleCloudProjectSave(next);
    },
    [scheduleCloudProjectSave]
  );

  const flushLocalSnapshots = useCallback(() => {
    const uid = userRef.current?.uid;
    if (!uid) return;
    try {
      if (pendingLocalPrefsRef.current) {
        localStorage.setItem(lsPrefsKey(uid), JSON.stringify(prefsRef.current));
        pendingLocalPrefsRef.current = false;
      }
      if (pendingLocalProjectsRef.current) {
        writeLocalProjectsSnapshot(projectsRef.current, activeProjectIdRef.current, uid);
      }
    } catch {
      // ignore storage quota errors
    }
    flushPendingCloudProjects();
  }, [flushPendingCloudProjects, writeLocalProjectsSnapshot]);

  useEffect(() => {
    const onVisChange = () => {
      if (document.visibilityState === 'hidden') flushLocalSnapshots();
    };
    window.addEventListener('beforeunload', flushLocalSnapshots);
    window.addEventListener('pagehide', flushLocalSnapshots);
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      window.removeEventListener('beforeunload', flushLocalSnapshots);
      window.removeEventListener('pagehide', flushLocalSnapshots);
      document.removeEventListener('visibilitychange', onVisChange);
    };
  }, [flushLocalSnapshots]);

  // Apply theme attribute & .dark class ONLY when theme actually changes
  useEffect(() => {
    const meta = THEMES.find((t) => t.id === normalizeThemeId(preferences.theme)) || THEMES[0];
    // the new light cross-fades in (View Transitions where the browser has them, instant otherwise)
    const root = document.documentElement;
    const apply = () => applyThemeVars(root, meta.id);
    const vt = (document as Document & { startViewTransition?: (cb: () => void) => unknown }).startViewTransition;
    // canViewTransition: not on phones / tablets / embedded previews (calm motion), not with reduced motion
    if (vt && canViewTransition() && root.getAttribute('data-theme') && root.getAttribute('data-theme') !== meta.id) vt.call(document, apply);
    else if (root.getAttribute('data-theme') !== meta.id) apply();
    // Android Chrome paints its address bar in this colour: match the theme's canvas
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', meta.swatches[0]);
    document.documentElement.style.background = meta.swatches[0];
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
    const uid = userRef.current?.uid;
    if (!uid) return;
    pendingLocalPrefsRef.current = true;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(lsPrefsKey(uid), JSON.stringify(preferences));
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
    if (!user?.uid || projects.length === 0) return;
    pendingLocalProjectsRef.current = true;
    const timer = window.setTimeout(() => {
      writeLocalProjectsSnapshot(projects, activeProjectId, user.uid);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [projects, activeProjectId, user?.uid, writeLocalProjectsSnapshot]);

  // Refresh local IndexedDB audio/video availability when projects list changes
  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    void listLocalMediaIds().then((ids) => {
      if (!cancelled) setStoredMediaIds(new Set(ids));
    });
    return () => {
      cancelled = true;
    };
  }, [projects, user]);

  // Share a user-owned project's audio & lyrics publicly (NEVER its style settings)
  const shareProjectAsPublicSong = useCallback(
    async (
      proj: LyricProject,
      blob: Blob,
      uid: string,
      creatorName: string
    ): Promise<{ publicSongId: string; mediaId: string; mediaMimeType: string; audioKey: string }> => {
      const uploaded = await uploadPublicMediaFile(
        blob,
        proj.sourceFileName || `${proj.title || 'track'}.wav`,
        blob.type || proj.mediaMimeType,
        proj.mediaId
      );
      const key = await audioKey(blob).catch(() => '');
      const existingPub = proj.publicSongId
        ? publicSongsRef.current.find((s) => s.id === proj.publicSongId)
        : undefined;
      const canReuseSongId = Boolean(proj.publicSongId && (!existingPub || existingPub.createdBy === uid));
      const songId = canReuseSongId && proj.publicSongId ? proj.publicSongId : createSafeId('song');
      const safeLyrics =
        proj.lyrics.length > 0
          ? proj.lyrics
          : existingPub?.lyrics?.length
            ? existingPub.lyrics
            : proj.lyrics;
      const safePeaks =
        proj.waveformPeaks && proj.waveformPeaks.length > 0
          ? proj.waveformPeaks
          : existingPub?.waveformPeaks && existingPub.waveformPeaks.length > 0
            ? existingPub.waveformPeaks
            : [];
      const safeDuration = computeEffectiveDurationSec(
        proj.durationSec > 1 ? proj.durationSec : existingPub?.durationSec,
        safeLyrics
      );
      await publishPublicSong(uid, {
        id: songId,
        visibility: 'public',
        createdBy: uid,
        creatorName: creatorName || 'Creator',
        title: proj.title,
        artist: proj.artist,
        album: proj.album,
        genre: proj.genre,
        language: proj.language,
        mood: proj.mood,
        bpm: proj.bpm,
        durationSec: safeDuration,
        sourceFileName: proj.sourceFileName,
        sourceType: proj.sourceType === 'video' ? 'video' : 'audio',
        mediaId: uploaded.mediaId,
        mediaMimeType: uploaded.mimeType,
        mediaSizeBytes: uploaded.sizeBytes,
        ...(key ? { audioKey: key } : {}),
        lyrics: safeLyrics,
        waveformPeaks: safePeaks,
      });
      return { publicSongId: songId, mediaId: uploaded.mediaId, mediaMimeType: uploaded.mimeType, audioKey: key };
    },
    []
  );

  // the opening intro (index.html) leaves once it has played and the account check has drawn the
  // real first screen (sign-in or the app), so it never gives way to a half-loaded page
  useEffect(() => {
    if (authReady) signalIntroReady();
  }, [authReady]);

  // Firebase Auth listener & cloud hydration (mandatory login)
  useEffect(() => {
    const onAuth = async (nextUser: User | null) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        seenPublicSongIdsRef.current = null;
        for (const timer of projectSaveTimersRef.current.values()) {
          window.clearTimeout(timer);
        }
        projectSaveTimersRef.current.clear();
        pendingProjectSavesRef.current.clear();
        dirtyProjectIdsRef.current.clear();
        inFlightProjectSavesRef.current.clear();
        setSyncState('local');
        setProjects([]);
        setActiveProjectId('');
        setSelectedLineId(null);
        cloudPresetsRef.current = [];
        setStylePresets([]);
        setActivePresetId(null);
        // the community library stays: everybody can browse it, signed in or not
        setPublicSongs([]);
        setImportOpen(false);
        loadedMediaProjectRef.current = null;
        mediaAttemptedProjectRef.current = null;
        pendingAttachRef.current = null;
        activeMediaBlobRef.current = null;
        audioTranscodeAttemptedRef.current.clear();
        audioHealedIdsRef.current.clear();
        setMediaStatus('idle');
        setMediaErrorMsg(null);
        isPlayingRef.current = false;
        setIsPlaying(false);
        audioElRef.current?.pause();
        backdropVideoRef.current?.pause();
        return;
      }

      setAuthError(null);
      const localProjects = loadUserLocalProjects(nextUser.uid);
      const localPrefs = loadUserLocalPrefs(nextUser.uid);
      const localPresets = loadLocalPresetCache(nextUser.uid);
      setPreferences(localPrefs);
      if (localPresets.length > 0) setStylePresets(localPresets);
      if (localProjects.length > 0) {
        let savedActive: string | null = null;
        try {
          savedActive = localStorage.getItem(lsActiveIdKey(nextUser.uid));
        } catch {
          savedActive = null;
        }
        const activeId = localProjects.find((p) => p.id === savedActive)?.id || localProjects[0].id;
        setProjects(localProjects);
        setActiveProjectId(activeId);
        setSelectedLineId(localProjects.find((p) => p.id === activeId)?.lyrics[0]?.id || null);
      }

      setSyncState('saving');
      try {
        const [cloudPrefs, cloudProjects, dbPresets, fetchedPublicSongs] = await Promise.all([
          // 'unavailable': the database could not be reached; keep this device's copy and do not overwrite
          loadCloudPreferences(nextUser.uid).catch(() => 'unavailable' as const),
          listCloudProjects(nextUser.uid),
          // this account's presets from the database (null: not reachable right now)
          presetApi.listPresets().catch(() => null as SavedStylePreset[] | null),
          listPublicSongs(),
        ]);

        let activePrefs = localPrefs;
        if (cloudPrefs === 'unavailable') {
          // database not reachable: keep this device's preferences; the outbox saves them once it is
          starOutbox.enqueue('prefs', `prefs:${nextUser.uid}`, { uid: nextUser.uid }, Date.now(), { keep: true });
        } else if (cloudPrefs) {
          lastSavedPrefStampRef.current = String(cloudPrefs.updatedAt || '');
          activePrefs = {
            ...localPrefs,
            ...cloudPrefs,
            ownerId: nextUser.uid,
            defaultStyle: {
              ...localPrefs.defaultStyle,
              ...(cloudPrefs.defaultStyle || {}),
            },
          };
          // cloud copy saved while 30 fps was the default: follow this device's one-time move to 60
          if (exportFpsUpgradedThisSession(nextUser.uid)) activePrefs = upgradeExportFpsDefault(activePrefs, false);
          setPreferences(activePrefs);
          try {
            localStorage.setItem(lsPrefsKey(nextUser.uid), JSON.stringify(activePrefs));
          } catch {
            // ignore
          }
        } else {
          try {
            await saveCloudPreferences(nextUser.uid, { ...localPrefs, ownerId: nextUser.uid });
            lastSavedPrefStampRef.current = String(localPrefs.updatedAt || '');
          } catch {
            // kept on this device; the outbox keeps trying (projects and presets still sync)
            starOutbox.enqueue('prefs', `prefs:${nextUser.uid}`, { uid: nextUser.uid }, Date.now(), { keep: true });
          }
        }

        // Saved presets: this account's presets in the database. When the database cannot be reached
        // right now, the device's last copy is shown and every save waits in the outbox.
        const uidNow = nextUser.uid;
        cloudPresetsRef.current = dbPresets ?? localPresets.filter((p) => p.source !== 'local');
        publishMergedPresets();
        // Copy everything this account saved before the database existed (old on-device stores and
        // Firestore copies the browser can still read) into the database, once. The outbox holds each
        // one on the device and keeps trying until it lands, so nothing is lost on the way.
        void (async () => {
          const fromFirestore = await readFirestorePresetsForMigration(uidNow).catch(() => [] as SavedStylePreset[]);
          if (userRef.current?.uid !== uidNow) return;
          const already = readMigratedIds(uidNow);
          const candidates = mergeStylePresetLists(fromFirestore, [...loadOldDevicePresets(uidNow), ...localPresets]).filter(
            (p) => !already.has(p.id)
          );
          const inDb = dbPresets ?? [];
          const toUpload = localPresetsToUpload(candidates, inDb, uidNow);
          for (const p of toUpload) {
            const preset: SavedStylePreset = { ...p, ownerId: uidNow, updatedAt: p.updatedAt || Date.now() };
            starOutbox.enqueue('preset', `preset:${preset.id}`, { uid: uidNow, preset }, Date.now(), { keep: true });
          }
          addMigratedIds(uidNow, toUpload.map((p) => p.id));
          if (toUpload.length > 0) {
            try {
              localStorage.removeItem(`${LEGACY_LS_PRESETS_PREFIX}${uidNow}`);
            } catch {
              // ignore
            }
            publishMergedPresets();
          }
          // community uploads made before the database existed: re-upload them under the same id
          const oldCommunity = await readFirestoreCommunityForMigration(uidNow).catch(() => [] as CommunityPreset[]);
          if (userRef.current?.uid !== uidNow || oldCommunity.length === 0) return;
          const live = await listCommunityPresets().catch(() => null as CommunityPreset[] | null);
          const liveIds = new Set((live ?? []).map((c) => c.id));
          const doneIds = readMigratedIds(uidNow);
          const communityToCopy = oldCommunity.filter((c) => !liveIds.has(c.id) && !doneIds.has(`community:${c.id}`));
          for (const entry of communityToCopy) {
            starOutbox.enqueue('community', `community-copy:${entry.id}`, { uid: uidNow, entry }, Date.now(), { keep: true });
          }
          addMigratedIds(uidNow, communityToCopy.map((c) => `community:${c.id}`));
        })();

        // Public songs catalog
        setPublicSongs(fetchedPublicSongs);

        // User private projects (never allow empty lyrics to wipe populated lyrics)
        const cloudMap = new Map<string, LyricProject>();
        cloudProjects.forEach((p) => {
          cloudMap.set(p.id, normalizeLocalLoadedProject(p));
        });

        const toUpload: LyricProject[] = [];
        const merged = new Map<string, LyricProject>(cloudMap);
        localProjects.forEach((p) => {
          const existing = cloudMap.get(p.id);
          const normalized = normalizeLocalLoadedProject(p, nextUser.uid);
          const isRealUserWork = p.sourceType !== 'demo' || p.lyrics.length > 0;
          if (!existing && isRealUserWork) {
            merged.set(p.id, normalized);
            toUpload.push(normalized);
          } else if (existing) {
            const localNewer = p.updatedAt > existing.updatedAt + 1500;
            const localHasLostCloudLyrics = normalized.lyrics.length > 0 && existing.lyrics.length === 0;
            let chosen: LyricProject;
            if (localNewer || localHasLostCloudLyrics) {
              chosen = mergeProjectPreservingLyrics(
                localNewer ? normalized : existing,
                localNewer ? existing : normalized
              );
            } else {
              chosen = mergeProjectPreservingLyrics(existing, normalized);
            }
            // The song identity (key, media id, mime type) always moves as one side's whole set:
            // a newer local song is never paired with the cloud's old media id, and a cloud media
            // id can never overwrite the audio the owner chose here.
            chosen = withPreferredAudio(chosen, normalized, existing);
            merged.set(p.id, chosen);
            const audioChanged =
              (normalizeAudioKey(chosen.audioKey) || '') !== (normalizeAudioKey(existing.audioKey) || '') ||
              (chosen.mediaId || '') !== (existing.mediaId || '');
            if (localNewer || localHasLostCloudLyrics || audioChanged || chosen.lyrics.length > existing.lyrics.length) {
              toUpload.push(chosen);
            }
          }
        });

        // Auto-recover any project missing lyrics from its matching publicSong (preserving private style settings)
        for (const [id, proj] of Array.from(merged.entries())) {
          if (proj.lyrics.length === 0 && !clearedProjectIdsRef.current.has(id)) {
            const { project: recovered, restored } = restoreProjectLyricsIfMissing(proj, fetchedPublicSongs);
            if (restored) {
              merged.set(id, recovered);
              toUpload.push(recovered);
            }
          }
        }

        if (merged.size === 0) {
          const demo = createDemoProject(nextUser.uid);
          merged.set(demo.id, demo);
        }

        if (toUpload.length > 0) {
          const dedupUpload = new Map(toUpload.map((proj) => [proj.id, proj]));
          for (const proj of dedupUpload.values()) {
            if (rateGuard.pausedFor() > 0) {
              queueProjectSave(nextUser.uid, proj.id, new Error('rate limited'));
              continue;
            }
            await saveCloudProject(nextUser.uid, proj).catch((err) => queueProjectSave(nextUser.uid, proj.id, err));
          }
        }

        const nextList = Array.from(merged.values()).sort((a, b) => b.updatedAt - a.updatedAt);
        let savedActive: string | null = null;
        try {
          savedActive = localStorage.getItem(lsActiveIdKey(nextUser.uid));
        } catch {
          savedActive = null;
        }
        const resolvedActiveId =
          nextList.find((p) => p.id === (activeProjectIdRef.current || savedActive))?.id || nextList[0].id;
        // a current style is set: the video that opens starts in it (no flash of its old style)
        const activeIndex = nextList.findIndex((p) => p.id === resolvedActiveId);
        if (activeIndex >= 0 && activePrefs.currentStylePinned) {
          const applied = applyCurrentStyle(nextList[activeIndex], activePrefs.defaultStyle);
          if (applied !== nextList[activeIndex]) {
            nextList[activeIndex] = { ...applied, updatedAt: Date.now() };
            dirtyProjectIdsRef.current.add(nextList[activeIndex].id);
          }
        }
        nextList.forEach((p) => {
          if (p.id === resolvedActiveId) {
            lastSavedStampRef.current = `${p.id}:${p.updatedAt}`;
          }
        });
        setProjects(nextList);
        setActiveProjectId(resolvedActiveId);
        setSelectedLineId(nextList.find((p) => p.id === resolvedActiveId)?.lyrics[0]?.id || null);
        writeLocalProjectsSnapshot(nextList, resolvedActiveId, nextUser.uid);
        setSyncState('saved');

        // Auto-backup / auto-heal any unpublished projects with local audio (paced, max 3 per boot,
        // skipping projects that already have both publicSongId and mediaId so login never fires a
        // burst of HEAD /api/public-media/:id checks).
        const creatorLabel = nextUser.displayName || 'Creator';
        let healedChecks = 0;
        for (const proj of nextList) {
          if (proj.sourceType === 'demo') continue;
          if (proj.publicSongId && proj.mediaId) continue;
          if (rateGuard.pausedFor() > 0 || healedChecks >= 3) break;
          const stored = await loadLocalMediaBlob(proj.id, proj.mediaId);
          if (!stored?.blob) continue;
          // Only the project's own song may be uploaded / linked here. A shared cache copy (or a
          // project record whose bytes differ from the project's key) is another song: skip it.
          const storedKey = await audioKey(stored.blob).catch(() => '');
          const storedDecision = decideAudioBlob({
            projectKey: proj.audioKey,
            blobKey: storedKey,
            source: stored.fromMediaAlias ? 'alias' : 'project',
          });
          if (!storedDecision.accept || !storedKey) continue;

          if (healedChecks > 0) {
            await new Promise((r) => window.setTimeout(r, 600));
            if (rateGuard.pausedFor() > 0) break;
          }
          healedChecks += 1;
          const healEpoch = audioEpochOf(proj.id);
          const stillSameSong = () => audioEpochOf(proj.id) === healEpoch;
          const existingPub = proj.publicSongId
            ? fetchedPublicSongs.find((s) => s.id === proj.publicSongId)
            : undefined;
          const ownedOrUnpublished = !existingPub || existingPub.createdBy === nextUser.uid;
          // "In cloud" counts when the server copy really holds this project's audio, and also when
          // that cannot be checked ('unknown': offline, rate guard, older server). Only a definite
          // mismatch (the id holds different bytes, or 404) means the audio must be uploaded again;
          // re-uploading on every sign-in was a burst of uploads and publishes at login.
          const inCloud = proj.mediaId ? (await compareCloudMedia(proj.mediaId, stored.blob)) !== 'mismatch' : false;
          if (inCloud && proj.publicSongId) continue;

          try {
            if (ownedOrUnpublished) {
              const latestBefore = projectsRef.current.find((item) => item.id === proj.id) || proj;
              const linked = await shareProjectAsPublicSong(latestBefore, stored.blob, nextUser.uid, creatorLabel);
              // The owner replaced the song while this upload ran: the new song stands, this old
              // upload's media id is discarded.
              if (!stillSameSong()) continue;
              const live = projectsRef.current.find((item) => item.id === proj.id) || latestBefore;
              const patched: LyricProject = {
                ...live,
                publicSongId: linked.publicSongId,
                mediaId: linked.mediaId,
                mediaMimeType: linked.mediaMimeType,
                audioKey: storedKey,
                hasLocalAudio: true,
                updatedAt: Date.now(),
              };
              await saveLocalMediaBlob(patched.id, stored.blob, linked.mediaMimeType, linked.mediaId);
              if (!stillSameSong()) continue;
              await saveCloudProject(nextUser.uid, patched);
              if (!stillSameSong()) continue;
              setProjects((curr) =>
                curr.map((item) =>
                  item.id === patched.id
                    ? {
                        ...item,
                        publicSongId: linked.publicSongId,
                        mediaId: linked.mediaId,
                        mediaMimeType: linked.mediaMimeType,
                        audioKey: storedKey,
                        hasLocalAudio: true,
                      }
                    : item
                )
              );
              audioHealedIdsRef.current.add(patched.id);
            } else if (!inCloud) {
              const backed = await uploadCloudMediaBlob(
                stored.blob,
                proj.sourceFileName || `${proj.title || 'track'}.mp3`,
                stored.mimeType || proj.mediaMimeType,
                proj.mediaId
              );
              if (!stillSameSong()) continue;
              const live = projectsRef.current.find((item) => item.id === proj.id) || proj;
              const patched: LyricProject = {
                ...live,
                mediaId: backed.mediaId,
                mediaMimeType: backed.mimeType,
                audioKey: storedKey,
                hasLocalAudio: true,
                updatedAt: Date.now(),
              };
              await saveLocalMediaBlob(patched.id, stored.blob, backed.mimeType, backed.mediaId);
              if (!stillSameSong()) continue;
              await saveCloudProject(nextUser.uid, patched);
              if (!stillSameSong()) continue;
              setProjects((curr) =>
                curr.map((item) =>
                  item.id === patched.id
                    ? {
                        ...item,
                        mediaId: backed.mediaId,
                        mediaMimeType: backed.mimeType,
                        audioKey: storedKey,
                        hasLocalAudio: true,
                      }
                    : item
                )
              );
              audioHealedIdsRef.current.add(patched.id);
            }
          } catch (err) {
            // Non-fatal background sync: StarDB retries transient failures until the audio is safely in the cloud
            if (isTransientError(err)) {
              starOutbox.enqueue('audio', `audio:${proj.id}`, { projectId: proj.id });
            } else {
              audioHealedIdsRef.current.add(proj.id);
            }
          }
        }
      } catch {
        setSyncState(isCloudStorageMissing() ? 'local' : 'error');
      }
    };
    // DEV-ONLY (`vite --mode harness`, /?harness=app): the whole studio with a local demo project and
    // no account, for layout screenshots. `import.meta.env.MODE` is fixed at build time, so a normal
    // build drops this branch.
    if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'app') {
      void import('./harness/appHarness').then(({ harnessUser, installHarnessCloudUser }) => {
        const stub = harnessUser();
        installHarnessCloudUser(stub);
        void onAuth(stub);
      });
      return undefined;
    }
    const unsub = onAuthStateChanged(auth, onAuth);
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Real-time cloud project, preset, and public songs sync listeners while signed in
  useEffect(() => {
    if (!authReady || !user) return;

    const unsubPublic = listenPublicSongs(
      (songs) => {
        const prevSeen = seenPublicSongIdsRef.current;
        if (prevSeen === null) {
          seenPublicSongIdsRef.current = new Set(songs.map((s) => s.id));
        } else {
          const newestForeign = songs.find(
            (s) => !prevSeen.has(s.id) && s.createdBy !== user.uid
          );
          songs.forEach((s) => prevSeen.add(s.id));
          if (newestForeign) {
            showToast(`New upload: "${newestForeign.title}" by ${newestForeign.creatorName}`);
          }
        }
        setPublicSongs(songs);
        // Auto-restore missing lyrics on any user project linked to a public song that has lyrics
        setProjects((localList) => {
          const restoredToSave: LyricProject[] = [];
          let changed = false;
          const next = localList.map((proj) => {
            if (proj.lyrics.length > 0 || clearedProjectIdsRef.current.has(proj.id)) return proj;
            const { project: recovered, restored } = restoreProjectLyricsIfMissing(proj, songs);
            if (restored) {
              changed = true;
              restoredToSave.push(recovered);
              return recovered;
            }
            return proj;
          });
          if (!changed) return localList;
          restoredToSave.forEach((p) => {
            void saveCloudProject(user.uid, p).catch((err) => queueProjectSave(user.uid, p.id, err));
          });
          return next;
        });
      },
      () => undefined,
      { skipInitial: true }
    );

    // This account's presets from the database: read again every 3 min and when the tab comes
    // back (staggered with a 60s cooldown so quick app switches on mobile don't burst the proxy).
    let presetsStopped = false;
    let lastPresetFetchAt = Date.now();
    let presetFocusTimer: number | undefined;
    const refreshPresets = async (force = false) => {
      if (presetsStopped || rateGuard.pausedFor() > 0) return;
      if (!force && Date.now() - lastPresetFetchAt < 60_000) return;
      lastPresetFetchAt = Date.now();
      try {
        const list = await presetApi.listPresets();
        if (presetsStopped || userRef.current?.uid !== user.uid) return;
        cloudPresetsRef.current = list;
        publishMergedPresets();
      } catch {
        // not reachable right now: keep what is shown; saves wait in the outbox
      }
    };
    const presetTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshPresets(true);
    }, 180_000);
    const onPresetFocus = () => {
      if (presetFocusTimer !== undefined) {
        window.clearTimeout(presetFocusTimer);
        presetFocusTimer = undefined;
      }
      if (document.visibilityState !== 'visible') return;
      presetFocusTimer = window.setTimeout(() => {
        presetFocusTimer = undefined;
        void refreshPresets(false);
      }, 4000);
    };
    document.addEventListener('visibilitychange', onPresetFocus);
    const unsubPresets = () => {
      presetsStopped = true;
      window.clearInterval(presetTimer);
      if (presetFocusTimer !== undefined) window.clearTimeout(presetFocusTimer);
      document.removeEventListener('visibilitychange', onPresetFocus);
    };

    // Always keep project settings synced in real time across devices
    const unsubProjects = listenCloudProjects(
      user.uid,
      (remoteProjects) => {
        if (remoteProjects.length === 0) return;
        setProjects((localList) => {
          let changed = false;
          const byId = new Map(localList.map((p) => [p.id, p]));
          remoteProjects.forEach((remote) => {
            // Never let a stale remote snapshot overwrite a project with pending, dirty, or in-flight local edits
            if (
              pendingProjectSavesRef.current.has(remote.id) ||
              dirtyProjectIdsRef.current.has(remote.id) ||
              inFlightProjectSavesRef.current.has(remote.id)
            ) {
              return;
            }
            const existing = byId.get(remote.id);
            const normalizedRemote = normalizeLocalLoadedProject(remote);
            const allowEmpty = clearedProjectIdsRef.current.has(remote.id);
            if (!existing) {
              const recovered =
                normalizedRemote.lyrics.length === 0 && !allowEmpty
                  ? restoreProjectLyricsIfMissing(normalizedRemote, publicSongsRef.current).project
                  : normalizedRemote;
              byId.set(remote.id, recovered);
              changed = true;
            } else if (remote.updatedAt > existing.updatedAt + 1500) {
              const mergedProj = withPreferredAudio(
                mergeProjectPreservingLyrics(normalizedRemote, existing, {
                  allowEmptyIncoming: allowEmpty,
                }),
                existing,
                normalizedRemote
              );
              byId.set(remote.id, mergedProj);
              if (remote.id === activeProjectIdRef.current) {
                lastSavedStampRef.current = `${normalizedRemote.id}:${normalizedRemote.updatedAt}`;
              }
              changed = true;
            } else if (existing.lyrics.length === 0 && normalizedRemote.lyrics.length > 0 && !allowEmpty) {
              // Always hydrate missing local lyrics from remote even if remote updatedAt isn't newer
              // (the song identity stays this device's: lyrics arriving late never change the audio)
              byId.set(
                remote.id,
                withPreferredAudio(mergeProjectPreservingLyrics(existing, normalizedRemote), existing, normalizedRemote)
              );
              changed = true;
            }
          });
          if (!changed) return localList;
          return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
        });
      },
      () => {
        setSyncState(isCloudStorageMissing() ? 'local' : 'error');
      },
      { skipInitial: true }
    );

    return () => {
      unsubPublic();
      unsubPresets();
      unsubProjects();
    };
  }, [authReady, user, showToast, publishMergedPresets]);

  // Community preset library: only poll while signed in (the sign-in screen doesn't show it),
  // staggered after login and every 3 min with a 60s focus cooldown to avoid tripping proxy limits.
  useEffect(() => {
    if (!authReady || !user) return;
    let stopped = false;
    let failures = 0;
    let lastLoadAt = 0;
    let timer: number | undefined;
    let focusTimer: number | undefined;
    const schedule = (delayMs: number) => {
      if (stopped) return;
      if (timer !== undefined) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (document.visibilityState === 'visible') {
          void load(true);
        } else {
          schedule(180_000);
        }
      }, delayMs);
    };
    const load = async (force = false) => {
      if (stopped) return;
      if (rateGuard.pausedFor() > 0) {
        schedule(Math.max(30_000, rateGuard.pausedFor() + 2000));
        return;
      }
      if (!force && Date.now() - lastLoadAt < 60_000) return;
      lastLoadAt = Date.now();
      try {
        const list = await listCommunityPresets();
        if (stopped) return;
        failures = 0;
        setCommunityPresets(list);
        setCommunityError(null);
        schedule(180_000);
      } catch (err) {
        if (stopped) return;
        failures += 1;
        // one miss is normal (the free database wakes up on the first request); say so after two
        if (failures >= 2) {
          const msg = err instanceof Error ? err.message : '';
          setCommunityError(
            /DATABASE_URL|not set up/i.test(msg)
              ? 'The community library is not set up on this server yet.'
              : 'Could not load community presets right now. Retrying.'
          );
        }
        const backoff = Math.min(5 * 60_000, 60_000 * Math.pow(2, Math.min(failures - 1, 3)));
        schedule(backoff);
      }
    };
    // Stagger initial fetch past the post-signin burst
    schedule(2200);
    const onVisible = () => {
      if (focusTimer !== undefined) {
        window.clearTimeout(focusTimer);
        focusTimer = undefined;
      }
      if (document.visibilityState !== 'visible') return;
      focusTimer = window.setTimeout(() => {
        focusTimer = undefined;
        void load(false);
      }, 5600);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      if (timer !== undefined) window.clearTimeout(timer);
      if (focusTimer !== undefined) window.clearTimeout(focusTimer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [authReady, user]);

  // Ref stamp for last confirmed cloud save of active project
  const lastSavedStampRef = useRef<string>('');

  // Debounced cloud auto-save for preferences
  const prefSaveTimerRef = useRef<number | null>(null);
  const lastSavedPrefStampRef = useRef<string>('');
  /** The preferences sync failure is said once per session; the outbox keeps retrying quietly. */
  const prefsFailureShownRef = useRef(false);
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
        starOutbox.remove(`prefs:${user.uid}`);
        prefsFailureShownRef.current = false;
        setSyncState('saved');
      } catch (err) {
        setSyncState(isCloudStorageMissing() ? 'local' : 'error');
        // keep trying in the background (the outbox survives reloads) instead of giving up
        starOutbox.enqueue('prefs', `prefs:${user.uid}`, { uid: user.uid }, Date.now(), { keep: true });
        // No toast: the header dot reads "Sync paused" and the outbox keeps retrying quietly.
        prefsFailureShownRef.current = true;
        void err;
      }
    }, 900);
    return () => {
      if (prefSaveTimerRef.current) window.clearTimeout(prefSaveTimerRef.current);
    };
  }, [preferences, authReady, user, showToast]);

  // Attach media blob (demo ambient synth, IndexedDB stored audio/video, or downloaded public audio)
  const attachMediaBlob = useCallback(
    async (
      projectId: string,
      blob: Blob,
      isVideoBackdrop: boolean,
      mimeHint?: string,
      fileName?: string
    ): Promise<boolean> => {
      if (!blob || blob.size === 0) {
        setHasLocalMedia(false);
        setMediaStatus('missing');
        setMediaErrorMsg('Saved audio file is empty. Please re-attach the track.');
        return false;
      }

      const normalized = ensurePlayableBlob(blob, mimeHint || blob.type || undefined, fileName);
      activeMediaBlobRef.current = normalized.blob;
      // the song whose beats the 'Smart' auto invert follows (worked out only when a style asks)
      setActiveAudio(normalized.blob);
      // ...and whose vocal onsets 'Follow vocals' syllable timing snaps to (worked out only when needed)
      setActiveVocalAudio(normalized.blob);

      const audioEl = audioElRef.current;
      if (!audioEl) {
        // Defer attach until <audio> mounts right after auth state transitions
        pendingAttachRef.current = {
          projectId,
          blob: normalized.blob,
          isVideoBackdrop,
          mimeHint: normalized.mimeType,
          fileName,
        };
        return false;
      }

      pendingAttachRef.current = null;
      audioEl.pause();
      audioEl.muted = isMutedRef.current;
      audioEl.volume = isMutedRef.current ? 0 : volumeRef.current;
      audioEl.playbackRate = playbackRateRef.current;
      playbackModeRef.current = 'audio';
      audioStallStartMsRef.current = 0;

      if (activeMediaUrlRef.current) {
        URL.revokeObjectURL(activeMediaUrlRef.current);
        activeMediaUrlRef.current = null;
      }
      const url = URL.createObjectURL(normalized.blob);
      activeMediaUrlRef.current = url;
      audioEl.src = url;
      audioEl.load();
      loadedMediaProjectRef.current = projectId;
      setHasLocalMedia(true);
      setMediaStatus('ready');
      setMediaErrorMsg(null);

      if (isVideoBackdrop && backdropVideoRef.current) {
        if (activeVideoUrlRef.current) URL.revokeObjectURL(activeVideoUrlRef.current);
        const vUrl = URL.createObjectURL(normalized.blob);
        activeVideoUrlRef.current = vUrl;
        backdropVideoRef.current.src = vUrl;
        backdropVideoRef.current.muted = true;
        backdropVideoRef.current.load();
      }
      return true;
    },
    []
  );

  // Flush any deferred media attach as soon as <audio> mounts after sign-in
  useEffect(() => {
    if (!user || !audioElRef.current || !pendingAttachRef.current) return;
    const pending = pendingAttachRef.current;
    pendingAttachRef.current = null;
    void attachMediaBlob(
      pending.projectId,
      pending.blob,
      pending.isVideoBackdrop,
      pending.mimeHint,
      pending.fileName
    );
  }, [user, activeProject?.id, attachMediaBlob]);

  const healServerMediaIfMissing = useCallback(
    async (proj: LyricProject, blob: Blob, mimeType?: string, throwOnError = false) => {
      if (!user || proj.sourceType === 'demo' || audioHealedIdsRef.current.has(proj.id)) return;
      // Only the project's own song is ever uploaded under its id. A blob whose bytes are not the
      // project's audio key (another song) is never sent to the cloud or written back locally.
      const key = await audioKey(blob).catch(() => '');
      const projectKey = normalizeAudioKey(proj.audioKey);
      if (!key || (projectKey && key !== projectKey)) return;
      audioHealedIdsRef.current.add(proj.id);
      const epoch = audioEpochOf(proj.id);
      // The owner picked another song while this heal was running: write nothing.
      const stillSameSong = () => audioEpochOf(proj.id) === epoch;
      try {
        // A media id holding an older song (from a re-attach before uploads were content-checked) is
        // uploaded again and replaced. Only a definite mismatch counts: 'match' is fine, and
        // 'unknown' (offline, signed out, a server that does not report content keys, a timed-out
        // check) keeps the project's existing media id instead of re-uploading the whole song.
        if (proj.mediaId) {
          const match = await compareCloudMedia(proj.mediaId, blob);
          if (match !== 'mismatch') return;
        }
        if (!stillSameSong()) return;

        const existingPub = proj.publicSongId
          ? publicSongsRef.current.find((s) => s.id === proj.publicSongId)
          : undefined;

        if (!existingPub || existingPub.createdBy === user.uid) {
          const latestBefore = projectsRef.current.find((item) => item.id === proj.id) || proj;
          const linked = await shareProjectAsPublicSong(
            latestBefore,
            blob,
            user.uid,
            user.displayName || 'Creator'
          );
          if (!stillSameSong()) return;
          const live = projectsRef.current.find((item) => item.id === proj.id) || latestBefore;
          const patched: LyricProject = {
            ...live,
            publicSongId: linked.publicSongId,
            mediaId: linked.mediaId,
            mediaMimeType: linked.mediaMimeType,
            audioKey: key,
            hasLocalAudio: true,
            updatedAt: Date.now(),
          };
          await saveLocalMediaBlob(patched.id, blob, linked.mediaMimeType || mimeType, linked.mediaId);
          if (!stillSameSong()) return;
          await saveCloudProject(user.uid, patched);
          if (!stillSameSong()) return;
          setProjects((curr) =>
            curr.map((item) =>
              item.id === patched.id
                ? {
                    ...item,
                    publicSongId: linked.publicSongId,
                    mediaId: linked.mediaId,
                    mediaMimeType: linked.mediaMimeType,
                    audioKey: key,
                    hasLocalAudio: true,
                  }
                : item
            )
          );
        } else {
          const backed = await uploadCloudMediaBlob(
            blob,
            proj.sourceFileName || `${proj.title || 'track'}.mp3`,
            mimeType || proj.mediaMimeType,
            proj.mediaId
          );
          if (!stillSameSong()) return;
          const live = projectsRef.current.find((item) => item.id === proj.id) || proj;
          const patched: LyricProject = {
            ...live,
            mediaId: backed.mediaId,
            mediaMimeType: backed.mimeType,
            audioKey: key,
            hasLocalAudio: true,
            updatedAt: Date.now(),
          };
          await saveLocalMediaBlob(patched.id, blob, backed.mimeType, backed.mediaId);
          if (!stillSameSong()) return;
          await saveCloudProject(user.uid, patched);
          if (!stillSameSong()) return;
          setProjects((curr) =>
            curr.map((item) =>
              item.id === patched.id
                ? { ...item, mediaId: backed.mediaId, mediaMimeType: backed.mimeType, audioKey: key, hasLocalAudio: true }
                : item
            )
          );
        }
      } catch (err) {
        // Allow retry later if offline or transiently failing: StarDB keeps trying until it lands
        audioHealedIdsRef.current.delete(proj.id);
        if (throwOnError) throw err;
        if (isTransientError(err)) starOutbox.enqueue('audio', `audio:${proj.id}`, { projectId: proj.id });
      }
    },
    [audioEpochOf, shareProjectAsPublicSong, user]
  );

  /**
   * Checks a blob found only under the shared `media:<id>` cache against the server AFTER it is
   * already attached and playing. If the id really holds different bytes (a leftover from an older
   * re-attach), the correct song is downloaded and swapped in; if the check cannot tell ('unknown'),
   * the local copy keeps playing and the next open checks again.
   */
  const verifyAliasMediaInBackground = useCallback(
    async (proj: LyricProject, blob: Blob, seq: number, isVideoBackdrop: boolean, mimeType?: string) => {
      const mediaId = proj.mediaId;
      if (!mediaId) return;
      const epoch = audioEpochOf(proj.id);
      try {
        const match = await compareCloudMedia(mediaId, blob);
        if (match === 'match') {
          void healServerMediaIfMissing(proj, blob, mimeType);
          return;
        }
        if (
          match !== 'mismatch' ||
          seq !== mediaLoadSeqRef.current ||
          activeProjectIdRef.current !== proj.id ||
          audioEpochOf(proj.id) !== epoch
        ) {
          return;
        }
        const fetched = await fetchPublicMediaBlob(mediaId);
        const stillAliasCheck = () =>
          seq === mediaLoadSeqRef.current &&
          activeProjectIdRef.current === proj.id &&
          audioEpochOf(proj.id) === epoch;
        if (!stillAliasCheck()) return;
        // The server copy may replace the attached song only when it is this project's song: a
        // keyed project accepts only matching bytes; a legacy project with no key yet adopts the
        // copy under its own media id (the alias copy was the unverified one).
        const fetchedKey = await audioKey(fetched.blob).catch(() => '');
        const decision = decideAudioBlob({ projectKey: proj.audioKey, blobKey: fetchedKey, source: 'server' });
        if (!decision.accept || !fetchedKey) return;
        if (!stillAliasCheck()) return;
        if (decision.adoptKey) patchProjectAudio(proj.id, { audioKey: fetchedKey });
        // Attach below; keep the copy on this device in the background (never holds up the swap).
        const fetchedFor = proj.id;
        void saveLocalMediaBlob(fetchedFor, fetched.blob, fetched.mimeType, mediaId).then((ok) => {
          if (ok) setStoredMediaIds((prev) => new Set(prev).add(fetchedFor));
        });
        const wasPlaying = isPlayingRef.current;
        const at = currentTimeRef.current;
        const attached = await attachMediaBlob(proj.id, fetched.blob, isVideoBackdrop, fetched.mimeType, proj.sourceFileName);
        if (!attached) return;
        const audio = audioElRef.current;
        if (audio) {
          try {
            audio.currentTime = clamp(at, 0, Math.max(0, (audio.duration || durationSecRef.current || at) - 0.05));
          } catch {
            // metadata not ready yet: it starts from the top
          }
          if (wasPlaying) void audio.play().catch(() => undefined);
        }
      } catch {
        // keep the local copy playing; the next open checks again
      }
    },
    [attachMediaBlob, audioEpochOf, healServerMediaIfMissing, patchProjectAudio]
  );

  const loadProjectMedia = useCallback(
    async (proj: LyricProject, forceReload = false): Promise<boolean> => {
      if (!user) return false;
      if (!forceReload && loadedMediaProjectRef.current === proj.id && audioElRef.current?.src && !audioElRef.current.error) {
        return true;
      }
      // One load per project at a time: a second Play press or effect while the first is still
      // downloading joins it instead of starting another fetch that races it for the <audio> element.
      const inFlight = mediaLoadInFlightRef.current;
      if (inFlight && inFlight.projectId === proj.id) {
        // A forced reload (the project's song changed) must not join a load for the old song.
        if (!forceReload) return inFlight.promise;
        mediaLoadSeqRef.current += 1;
        mediaLoadInFlightRef.current = null;
      }
      const run = (async (): Promise<boolean> => {
        const seq = ++mediaLoadSeqRef.current;
        mediaAttemptedProjectRef.current = proj.id;
        isPlayingRef.current = false;
        setIsPlaying(false);
        // silence the previously open song at once: while this project's audio loads, the old
        // project's audio must never keep playing
        audioElRef.current?.pause();
        backdropVideoRef.current?.pause();
        setMediaStatus('loading');
        setMediaErrorMsg(null);
        if (forceReload) notifyTime(currentTimeRef.current);
        else notifyTime(0);

        if (proj.sourceType === 'demo') {
          const demoWav = await generateDemoAmbientWav(proj.durationSec || 42);
          if (seq !== mediaLoadSeqRef.current) return false;
          return attachMediaBlob(proj.id, demoWav, false, 'audio/wav', 'demo.wav');
        }

        const isVideoBackdrop = proj.sourceType === 'video' && styleUsesVideoBackdrop(proj.style);
        const projectKey = normalizeAudioKey(proj.audioKey);
        const epoch = audioEpochOf(proj.id);
        const stillWanted = () => seq === mediaLoadSeqRef.current && audioEpochOf(proj.id) === epoch;

        const markUnplayable = (message: string, status: 'missing' | 'error' = 'missing') => {
          setHasLocalMedia(false);
          setMediaStatus(status);
          setMediaErrorMsg(message);
          playbackModeRef.current = 'clock';
          loadedMediaProjectRef.current = null;
          activeMediaBlobRef.current = null;
          if (audioElRef.current) {
            audioElRef.current.pause();
            audioElRef.current.removeAttribute('src');
            audioElRef.current.load();
          }
          return false;
        };

        const stored = await loadLocalMediaBlob(proj.id, proj.mediaId);
        if (!stillWanted()) return false;
        // The audio a project may play is decided by its own audio key, never by what happens to be
        // stored under its id: a project record, the shared `media:<id>` cache, or the server copy
        // under an old media id can all belong to another song. Only bytes whose key equals the
        // project's key are attached; a project with no key yet (legacy) adopts the key of its own
        // project-keyed copy, a freshly picked file, or (when nothing local exists) the server copy.
        // A legacy project whose only local copy is the shared `media:<id>` cache is checked against
        // the server first (bounded wait, PR #324), never attached blind.
        let audioBlob: Blob | null = null;
        let audioMime = '';
        let audioSource: 'project' | 'alias' | 'server' = 'project';
        let adoptedKey: string | null = null;
        let aliasVerdict: 'match' | 'mismatch' | 'unknown' | 'timeout' | null = null;

        if (stored?.blob) {
          const storedKey = await audioKey(stored.blob).catch(() => '');
          if (!stillWanted()) return false;
          const source: 'project' | 'alias' = stored.fromMediaAlias ? 'alias' : 'project';
          let decision = decideAudioBlob({ projectKey, blobKey: storedKey, source });
          if (!decision.accept && source === 'alias' && !projectKey && storedKey && proj.mediaId) {
            // No key yet and only the shared cache copy: it belongs to whichever song was last saved
            // under that media id. Ask the server (one HEAD, capped at ALIAS_CHECK_TIMEOUT_MS): a
            // different file there means the right song is downloaded instead. If the check cannot
            // answer in time the copy plays and is re-checked in the background.
            const aliasBlob = stored.blob;
            const aliasMediaId = proj.mediaId;
            const checked = await decideAliasCopy(
              () => checkAliasCopyAgainstCloud(aliasMediaId, aliasBlob),
              ALIAS_CHECK_TIMEOUT_MS
            );
            if (!stillWanted()) return false;
            aliasVerdict = checked.verdict;
            if (checked.decision === 'attach') decision = { accept: true, adoptKey: true };
          }
          if (decision.accept && storedKey) {
            audioBlob = stored.blob;
            audioMime = stored.mimeType;
            audioSource = source;
            if (decision.adoptKey) adoptedKey = storedKey;
          } else if (source === 'project') {
            // This device's copy under the project's own id is a different song than the project
            // names (left by an old upload or an older build): forget it, never play it.
            await deleteLocalMediaBlob(proj.id);
            setStoredMediaIds((prev) => {
              if (!prev.has(proj.id)) return prev;
              const next = new Set(prev);
              next.delete(proj.id);
              return next;
            });
          }
        }

        let serverError: unknown = null;
        if (!audioBlob && proj.mediaId) {
          // Cross-device / public song fallback: fetch the project's media id and accept it only
          // when it really holds this project's song.
          try {
            const fetched = await fetchPublicMediaBlob(proj.mediaId);
            if (!stillWanted()) return false;
            const fetchedKey = await audioKey(fetched.blob).catch(() => '');
            if (!stillWanted()) return false;
            const decision = decideAudioBlob({ projectKey, blobKey: fetchedKey, source: 'server' });
            if (decision.accept && fetchedKey) {
              audioBlob = fetched.blob;
              audioMime = fetched.mimeType;
              audioSource = 'server';
              if (decision.adoptKey) adoptedKey = fetchedKey;
            } else if (projectKey) {
              // The server file under this project's media id is another song: the id is stale.
              patchProjectAudio(proj.id, { mediaId: undefined });
            }
          } catch (err) {
            serverError = err;
          }
        }

        if (audioBlob) {
          if (!stillWanted()) return false;
          if (adoptedKey && adoptedKey !== projectKey) {
            patchProjectAudio(proj.id, { audioKey: adoptedKey });
          }
          // Attach first (Play is waiting on it), then keep the copy on this device. Attaching after
          // the IndexedDB write let a song that finished downloading after the user had already
          // switched videos take over the <audio> element.
          const attached = await attachMediaBlob(
            proj.id,
            audioBlob,
            isVideoBackdrop,
            audioMime || proj.mediaMimeType,
            proj.sourceFileName
          );
          if (!stillWanted()) return false;
          if (audioSource === 'server') {
            const saveFor = proj.id;
            const blobToSave = audioBlob;
            const saveMediaId = proj.mediaId;
            void saveLocalMediaBlob(saveFor, blobToSave, audioMime, saveMediaId).then((ok) => {
              if (ok) setStoredMediaIds((prev) => new Set(prev).add(saveFor));
            });
          } else if (audioSource === 'alias') {
            // The shared cache copy is this project's song: keep a project-owned copy (background).
            const saveFor = proj.id;
            const blobToSave = audioBlob;
            void saveLocalMediaBlob(saveFor, blobToSave, audioMime).then((ok) => {
              if (ok) setStoredMediaIds((prev) => new Set(prev).add(saveFor));
            });
          }
          if (audioSource === 'alias' && proj.mediaId && !projectKey && aliasVerdict !== 'match') {
            // Only the shared copy so far and the server check timed out or could not tell: re-check
            // in the background and swap in the right song if this id holds different bytes.
            void verifyAliasMediaInBackground(proj, audioBlob, seq, isVideoBackdrop, audioMime);
          } else {
            void healServerMediaIfMissing(proj, audioBlob, audioMime);
          }
          return attached;
        }

        if (serverError) {
          const err = serverError;
          const isMissing =
            (err && typeof err === 'object' && 'status' in err && Number((err as { status?: number }).status) === 404) ||
            /not found|404/i.test(err instanceof Error ? err.message : '');
          return markUnplayable(
            isMissing
              ? projectKey
                ? 'The audio saved for this project is no longer on the server. Choose the audio file again to play it.'
                : 'This older audio file is no longer on the server. Re-attach the file once to play and save it safely.'
              : err instanceof Error
                ? err.message
                : 'Unable to load audio for this song.',
            isMissing ? 'missing' : 'error'
          );
        }

        if (!stillWanted()) return false;
        return markUnplayable(
          projectKey
            ? 'The audio saved for this project is not on this device any more. Choose the audio file again to play and save it.'
            : "Choose this project's audio file to play it."
        );
      })();
      mediaLoadInFlightRef.current = { projectId: proj.id, promise: run };
      try {
        return await run;
      } finally {
        if (mediaLoadInFlightRef.current?.promise === run) mediaLoadInFlightRef.current = null;
      }
    },
    [attachMediaBlob, audioEpochOf, healServerMediaIfMissing, notifyTime, patchProjectAudio, user, verifyAliasMediaInBackground]
  );

  useEffect(() => {
    if (!user || !activeProject) return;
    if (mediaAttemptedProjectRef.current === activeProject.id) {
      // Same project, but its song may have changed under it (cloud merge, library pick): the
      // attached audio must be the project's own key, otherwise load the right one again.
      const key = normalizeAudioKey(activeProject.audioKey);
      const attached = activeMediaBlobRef.current;
      if (key && loadedMediaProjectRef.current === activeProject.id && attached) {
        void blobMatchesAudioKey(attached, key).then((ok) => {
          if (ok) return;
          const live = projectsRef.current.find((p) => p.id === activeProject.id);
          if (!live || activeProjectIdRef.current !== activeProject.id) return;
          if (normalizeAudioKey(live.audioKey) !== key) return;
          mediaAttemptedProjectRef.current = null;
          void loadProjectMedia(live, true);
        });
      }
      return;
    }
    void loadProjectMedia(activeProject, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProject?.id, activeProject?.audioKey, activeProject?.mediaId, user, loadProjectMedia]);

  // Switching an already-loaded video project to a style that draws the video (e.g. ilham v1)
  // attaches the stored video to the hidden backdrop element without reloading the audio.
  useEffect(() => {
    if (!activeProject || !usesVideoBackdrop || activeProject.sourceType !== 'video') return;
    if (loadedMediaProjectRef.current !== activeProject.id) return;
    const vid = backdropVideoRef.current;
    if (!vid || vid.getAttribute('src')) return;
    let cancelled = false;
    void loadLocalMediaBlob(activeProject.id, activeProject.mediaId).then(async (stored) => {
      if (cancelled || !stored?.blob || !backdropVideoRef.current) return;
      // The hidden backdrop video must be the same song file the project names (never a stale copy).
      const storedKey = await audioKey(stored.blob).catch(() => '');
      const decision = decideAudioBlob({
        projectKey: activeProject.audioKey,
        blobKey: storedKey,
        source: stored.fromMediaAlias ? 'alias' : 'project',
      });
      if (cancelled || !decision.accept || !backdropVideoRef.current) return;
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
  }, [activeProject?.id, activeProject?.sourceType, activeProject?.audioKey, activeProject?.mediaId, usesVideoBackdrop, hasLocalMedia]);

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
            const sampleChanged = Math.abs(t - lastAudioSampleRef.current) > 0.001;
            // smooth playhead: audio.currentTime advances in coarse, uneven steps on phones, which
            // made gliding words stutter; predict between samples and fold the audio in gently
            // stalled: buffering / seeking audio holds the playhead instead of being predicted past
            const stalled = audio.seeking || audio.readyState < 3;
            const sm = smoothAudioTime(smoothClockRef.current, t, sampleChanged, now, playbackRateRef.current, {
              stalled,
              seedT: currentTimeRef.current,
            });
            smoothClockRef.current = sm.clock;
            currentTimeRef.current = sm.t;
            if (sampleChanged) {
              lastAudioSampleRef.current = t;
              audioStallStartMsRef.current = 0;
              if (now - lastNotifyMs > 32) {
                notifyTime(sm.t);
                lastNotifyMs = now;
              }
            } else if (audio.readyState >= 4 && !audio.seeking) {
              // Only fall back to clock if fully buffered audio genuinely refuses to advance
              if (audioStallStartMsRef.current === 0) audioStallStartMsRef.current = now;
              else if (now - audioStallStartMsRef.current > 2500) {
                playbackModeRef.current = 'clock';
                lastClockMsRef.current = now;
              }
            }
            const vid = backdropVideoRef.current;
            if (vid && usesVideoBackdrop && vid.readyState >= 1) {
              const plan = backdropResyncAction(vid.currentTime, t, vid.seeking, now - lastBackdropSeekMsRef.current);
              if (plan === 'seek') {
                lastBackdropSeekMsRef.current = now;
                vid.currentTime = t;
              }
            }
          } else if (
            audio.readyState >= 3 &&
            audio.networkState !== HTMLMediaElement.NETWORK_LOADING &&
            lastClockMsRef.current > 0 &&
            now - lastClockMsRef.current > 2200
          ) {
            playbackModeRef.current = 'clock';
            lastClockMsRef.current = now;
          }
        } else {
          const prevMs = lastClockMsRef.current || now;
          const deltaSec = Math.max(0, (now - prevMs) / 1000);
          lastClockMsRef.current = now;
          const step = advanceClockTime(currentTimeRef.current, deltaSec, dur, playbackRateRef.current);
          currentTimeRef.current = step.nextTimeSec;
          // the audio clock follower restarts from the shown time when the audio comes back
          smoothClockRef.current = null;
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
        smoothClockRef.current = null;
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

  const handleAudioDecodeError = useCallback(async () => {
    const proj = activeProject;
    const rawBlob = activeMediaBlobRef.current;
    if (proj && rawBlob && !audioTranscodeAttemptedRef.current.has(proj.id)) {
      audioTranscodeAttemptedRef.current.add(proj.id);
      try {
        setMediaStatus('loading');
        setMediaErrorMsg('Optimizing audio format for playback…');
        const wavBlob = await decodeBlobToPlayableWav(rawBlob);
        const wavKey = await audioKey(wavBlob).catch(() => '');
        // The playable WAV becomes this project's audio: its key replaces the old one, and the old
        // media id (which names the file that could not be decoded) is dropped so it is uploaded
        // again as the WAV. Background work for the old song is cancelled.
        bumpAudioEpoch(proj.id);
        // Saved for this project only: the shared `media:<id>` cache must keep the original
        // uploaded file, which is what other projects with that media id expect to read.
        await saveLocalMediaBlob(proj.id, wavBlob, 'audio/wav');
        patchProjectAudio(proj.id, {
          ...(wavKey ? { audioKey: wavKey } : {}),
          mediaId: undefined,
          mediaMimeType: 'audio/wav',
          hasLocalAudio: true,
          updatedAt: Date.now(),
        });
        const ok = await attachMediaBlob(
          proj.id,
          wavBlob,
          false,
          'audio/wav',
          proj.sourceFileName ? proj.sourceFileName.replace(/\.[^.]+$/, '.wav') : 'track.wav'
        );
        if (ok) {
          showToast('Converted audio for smooth playback');
          return;
        }
      } catch {
        // fall through to visible error state
      }
    }
    playbackModeRef.current = 'clock';
    lastClockMsRef.current = performance.now();
    setMediaStatus('error');
    setMediaErrorMsg('Could not decode this audio format in your browser. Please re-attach an MP3, WAV, or M4A file.');
    showToast('Audio could not be decoded — try re-attaching the file', 'error');
  }, [activeProject, attachMediaBlob, bumpAudioEpoch, patchProjectAudio, showToast]);

  const handleReattachAudioFile = useCallback(
    async (file: File) => {
      if (!user || !activeProject) return;
      const check = classifyMediaFile(file);
      if (!check.ok) {
        showToast(check.error || 'That file cannot be used.', 'error');
        return;
      }
      setReattachingAudio(true);
      try {
        const { blob: playableBlob, mimeType } = ensurePlayableBlob(file, file.type, file.name);
        let finalBlob = playableBlob;
        let finalMime = mimeType;

        if (check.kind === 'video' || /\.(amr|3gpp?|caf|wma|mka)$/i.test(file.name)) {
          // Videos, and formats phones rarely play back directly, are decoded once and stored as
          // WAV; a decode failure says why.
          const decoded = await extractAudioAndWaveform(file);
          finalBlob = decoded.playbackWavBlob;
          finalMime = 'audio/wav';
        }

        const targetId = activeProject.id;
        const targetTitle = activeProject.title;
        const newKey = await audioKey(finalBlob).catch(() => '');
        // A new song is now this project's audio: every background job still working for the
        // previous song (heal, upload, alias check, queued cloud save) is invalidated here.
        const epoch = bumpAudioEpoch(targetId);
        // This project only: the old media id belongs to the previous song and its shared cache
        // entry must keep pointing at that song.
        const savedLocal = await saveLocalMediaBlob(targetId, finalBlob, finalMime);
        if (!savedLocal) {
          showToast('Warning: browser storage is full; audio may not persist offline.', 'error');
        }
        setStoredMediaIds((prev) => new Set(prev).add(targetId));

        const baseProject = projectsRef.current.find((p) => p.id === targetId) || activeProject;
        let nextProject: LyricProject = {
          ...baseProject,
          sourceFileName: file.name,
          hasLocalAudio: true,
          mediaMimeType: finalMime,
          ...(newKey ? { audioKey: newKey } : {}),
          updatedAt: Date.now(),
        };
        // The project's old media id points at the previous song, so it is dropped here; the
        // background upload stores these bytes as a fresh media file and sets the new id. If the
        // upload fails the project stays local-only (no stale id) and the heal pass retries later.
        delete nextProject.mediaId;
        // The old public song keeps its old audio; this project's new song is published fresh.
        delete nextProject.publicSongId;

        audioTranscodeAttemptedRef.current.delete(targetId);
        projectsRef.current = projectsRef.current.map((p) => (p.id === targetId ? nextProject : p));
        setProjects((curr) => curr.map((p) => (p.id === targetId ? nextProject : p)));
        scheduleCloudProjectSave(nextProject);

        // The newly picked song is attached straight away — the user hears it now, not after the
        // upload. A load still running for the old song must not overwrite it afterwards.
        if (activeProjectIdRef.current === targetId) {
          mediaLoadSeqRef.current += 1;
          mediaLoadInFlightRef.current = null;
          mediaAttemptedProjectRef.current = targetId;
          const wasPlaying = isPlayingRef.current;
          await attachMediaBlob(
            targetId,
            finalBlob,
            nextProject.sourceType === 'video' && styleUsesVideoBackdrop(nextProject.style),
            finalMime,
            file.name
          );
          if (wasPlaying && audioElRef.current?.src) {
            // the user was listening when they picked the new file: start it right away
            void audioElRef.current.play().catch(() => undefined);
          }
        } else {
          // the user moved to another video while the file was being read: opening this one again reloads it
          if (mediaAttemptedProjectRef.current === targetId) mediaAttemptedProjectRef.current = null;
          if (loadedMediaProjectRef.current === targetId) loadedMediaProjectRef.current = null;
        }
        setReattachingAudio(false);
        showToast(`Audio re-attached and saved for "${targetTitle}"`);

        // Server side, in the background: save the local-only project first (so other devices never
        // keep pointing at the old song), then upload these bytes and link the new media id. If the
        // owner picks yet another song meanwhile, this upload's result is dropped.
        void (async () => {
          const stillSameSong = () => audioEpochOf(targetId) === epoch;
          try {
            await saveCloudProject(user.uid, nextProject).catch((err) => queueProjectSave(user.uid, targetId, err));
            if (!stillSameSong()) return;
            const linked = await shareProjectAsPublicSong(
              nextProject,
              finalBlob,
              user.uid,
              user.displayName || 'Creator'
            );
            if (!stillSameSong()) return;
            await saveLocalMediaBlob(targetId, finalBlob, linked.mediaMimeType, linked.mediaId);
            if (!stillSameSong()) return;
            const live = projectsRef.current.find((p) => p.id === targetId) || nextProject;
            const merged: LyricProject = {
              ...live,
              publicSongId: linked.publicSongId,
              mediaId: linked.mediaId,
              mediaMimeType: linked.mediaMimeType,
              ...(newKey ? { audioKey: newKey } : {}),
              hasLocalAudio: true,
              sourceFileName: file.name,
              updatedAt: Date.now(),
            };
            projectsRef.current = projectsRef.current.map((p) => (p.id === targetId ? merged : p));
            setProjects((curr) =>
              curr.map((p) =>
                p.id === targetId
                  ? {
                      ...p,
                      publicSongId: linked.publicSongId,
                      mediaId: linked.mediaId,
                      mediaMimeType: linked.mediaMimeType,
                      ...(newKey ? { audioKey: newKey } : {}),
                      hasLocalAudio: true,
                    }
                  : p
              )
            );
            if (!stillSameSong()) return;
            await saveCloudProject(user.uid, merged).catch((err) => queueProjectSave(user.uid, targetId, err));
          } catch (uploadErr) {
            console.warn('Re-attach server upload failed:', uploadErr);
            showToast('Audio restored on this device (server upload will retry automatically).', 'error');
          }
        })();
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not read that audio file.', 'error');
      } finally {
        setReattachingAudio(false);
      }
    },
    [
      activeProject,
      attachMediaBlob,
      audioEpochOf,
      bumpAudioEpoch,
      scheduleCloudProjectSave,
      shareProjectAsPublicSong,
      showToast,
      user,
    ]
  );

  const handleTogglePlay = useCallback(async () => {
    if (isPlayingRef.current || playPendingRef.current) {
      // a second tap while the song is still loading cancels that Play
      playPendingRef.current = 0;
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

    // Attempt recovery reload if active project has no usable audio element src yet, or if the
    // element still holds the previously opened project's song (switch still loading): the song
    // that plays must always be the open project's own.
    const audioBelongsToOtherProject = Boolean(activeProject && loadedMediaProjectRef.current !== activeProject.id);
    const hasUsableSrc = Boolean(audioElRef.current?.src && !audioElRef.current.error);
    const hasPossibleAudio = Boolean(
      activeProject && (activeProject.sourceType === 'demo' || hasLocalMedia || activeProject.mediaId)
    );
    if (activeProject && hasPossibleAudio && (audioBelongsToOtherProject || !hasUsableSrc)) {
      // Local audio attaches almost instantly; if a download is slow or stuck, Play must not hang on
      // it: after a short wait the timeline starts on the clock and the song joins when it lands.
      // Unlock the <audio> element for playback while this tap is still a user gesture: Android
      // WebViews (and strict autoplay settings) refuse a play() that comes after an await otherwise.
      primeMediaInGesture(audioElRef.current);
      const load = loadProjectMedia(activeProject, true).catch(() => false);
      // the button answers the tap at once (the timeline holds still until the song is ready, so the
      // lyrics stay in step with it); a second tap meanwhile cancels
      const pendingToken = ++playTokenRef.current;
      const pendingProjectId = activeProject.id;
      playPendingRef.current = pendingToken;
      setIsPlaying(true);
      let finished = false;
      await Promise.race([
        load.then((ok) => {
          finished = true;
          return ok;
        }),
        new Promise<boolean>((resolve) => window.setTimeout(() => resolve(false), 4000)),
      ]);
      if (playPendingRef.current !== pendingToken || activeProjectIdRef.current !== pendingProjectId) {
        // paused, or another video was opened, while this one loaded
        if (playPendingRef.current === pendingToken) playPendingRef.current = 0;
        if (!isPlayingRef.current) setIsPlaying(false);
        return;
      }
      playPendingRef.current = 0;
      if (!finished) {
        const targetId = activeProject.id;
        void load.then((ok) => {
          if (!ok || !isPlayingRef.current || playbackModeRef.current !== 'clock') return;
          if (activeProjectIdRef.current !== targetId || loadedMediaProjectRef.current !== targetId) return;
          const el = audioElRef.current;
          if (!el || !el.src || el.error) return;
          try {
            el.currentTime = clamp(currentTimeRef.current, 0, Math.max(0, (el.duration || durationSecRef.current || 0) - 0.05));
          } catch {
            // metadata not ready yet: it starts from the top
          }
          playbackModeRef.current = 'audio';
          el.muted = isMutedRef.current;
          el.volume = isMutedRef.current ? 0 : Math.max(0.01, volumeRef.current || 0.85);
          el.playbackRate = playbackRateRef.current;
          lastAudioSampleRef.current = el.currentTime;
          smoothClockRef.current = null;
          lastClockMsRef.current = performance.now();
          void el.play().catch(() => {
            playbackModeRef.current = 'clock';
            lastClockMsRef.current = performance.now();
          });
        });
      }
    }

    const audio = audioElRef.current;
    // Only the open project's own song may play: if the element still holds the previous project's
    // audio (its load has not finished), fall back to the silent clock rather than replay it.
    const audioBelongsToActiveProject = !activeProject || loadedMediaProjectRef.current === activeProject.id;
    const canTryAudio = Boolean(audio && audio.src && !audio.error && audioBelongsToActiveProject);

    if (canTryAudio && audio) {
      audio.muted = isMutedRef.current;
      audio.volume = isMutedRef.current ? 0 : Math.max(0.01, volumeRef.current || 0.85);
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
      smoothClockRef.current = null;
      lastClockMsRef.current = performance.now();
      isPlayingRef.current = true;
      setIsPlaying(true);

      const attemptPlay = async (retried = false): Promise<void> => {
        try {
          await audio.play();
          if (usesVideoBackdrop && backdropVideoRef.current?.src) {
            backdropVideoRef.current.currentTime = audio.currentTime;
            void backdropVideoRef.current.play().catch(() => undefined);
          }
        } catch (playErr) {
          const errName = (playErr as Error)?.name || '';
          if (errName === 'AbortError' && !retried) {
            await new Promise((r) => setTimeout(r, 80));
            return attemptPlay(true);
          }
          if (errName === 'NotAllowedError') {
            isPlayingRef.current = false;
            setIsPlaying(false);
            showToast('Click Play again to allow audio playback.', 'error');
            return;
          }
          if (errName === 'NotSupportedError') {
            await handleAudioDecodeError();
            return;
          }
          playbackModeRef.current = 'clock';
          lastClockMsRef.current = performance.now();
          showToast('Audio playback paused unexpectedly. Try pressing Play again or re-attach audio.', 'error');
        }
      };

      await attemptPlay(false);
      return;
    }

    if (activeProject && activeProject.sourceType !== 'demo' && !hasLocalMedia) {
      showToast('No audio attached to this track — use Re-attach audio to hear sound.', 'error');
    }

    playbackModeRef.current = 'clock';
    lastClockMsRef.current = performance.now();
    isPlayingRef.current = true;
    setIsPlaying(true);
  }, [activeProject, handleAudioDecodeError, hasLocalMedia, loadProjectMedia, notifyTime, showToast, usesVideoBackdrop]);

  const handleSeek = useCallback((timeSec: number, commitAudio = true) => {
    const safe = clamp(timeSec, 0, Math.max(0.5, durationSecRef.current || 1));
    lastClockMsRef.current = performance.now();
    audioStallStartMsRef.current = 0;
    notifyTime(safe);

    if (commitAudio && audioElRef.current && audioElRef.current.src && !audioElRef.current.error) {
      try {
        audioElRef.current.currentTime = safe;
        lastAudioSampleRef.current = safe;
        smoothClockRef.current = null;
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

  // Mutators with timestamp updates + automatic per-project cloud save (never cancelled on project switch)
  const updateActiveProject = useCallback(
    (updater: (prev: LyricProject) => LyricProject) => {
      const targetId = activeProjectIdRef.current;
      if (!targetId) return;
      dirtyProjectIdsRef.current.add(targetId);
      setProjects((list) =>
        list.map((p) => {
          if (p.id !== targetId) return p;
          const next = updater(p);
          return { ...next, updatedAt: Date.now() };
        })
      );
    },
    []
  );

  // Flush dirty project ids into per-project debounced cloud saves after React commits state
  useEffect(() => {
    if (!authReady || !user || dirtyProjectIdsRef.current.size === 0) return;
    const ids = Array.from(dirtyProjectIdsRef.current);
    dirtyProjectIdsRef.current.clear();
    for (const id of ids) {
      const proj = projects.find((p) => p.id === id);
      if (proj) scheduleCloudProjectSave(proj);
    }
  }, [projects, authReady, user, scheduleCloudProjectSave]);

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
    clearedProjectIdsRef.current.add(activeProject.id);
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

  const handleStretchAll = useCallback(
    (factor: number) => {
      if (!activeProject) return;
      pushHistory();
      updateActiveProject((p) => ({
        ...p,
        lyrics: stretchAllLines(p.lyrics, factor, p.durationSec),
      }));
    },
    [activeProject, pushHistory, updateActiveProject]
  );

  const prefSyncTimerRef = useRef<number | null>(null);
  // Separate timer for the aspect-ratio / timing-offset preferences: sharing prefSyncTimerRef meant
  // changing the ratio cancelled a pending "current style" default sync (and vice versa).
  const metaPrefTimerRef = useRef<number | null>(null);
  const pendingStylePatchRef = useRef<Partial<LyricStyleConfig>>({});

  /** Remembers the current style's own settings as the default for new projects (no photos / big images). */
  const queueDefaultStyleSync = useCallback(() => {
    if (prefSyncTimerRef.current) window.clearTimeout(prefSyncTimerRef.current);
    prefSyncTimerRef.current = window.setTimeout(() => {
      const current = projectsRef.current.find((p) => p.id === activeProjectIdRef.current);
      if (!current) return;
      // the look only: no photos, CD image, cover, clips or big images from this one song
      const snapshot: LyricStyleConfig = currentStyleSnapshot(current.style);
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

  // "Translate lyrics" (2026-12-27): the setting lives in the style map (follows style switches) and
  // the translations on the lines; the official lyrics themselves are never replaced
  const handleTranslateLyrics = useCallback(
    async (cfg: LyricsTranslateSettings): Promise<string> => {
      updateActiveProject((p) => ({ ...p, style: { ...p.style, lyricsTranslate: { ...cfg } } }));
      if (!cfg.on) return 'Showing the original lyrics.';
      const proj = projectsRef.current.find((p) => p.id === activeProjectIdRef.current);
      if (!proj || !proj.lyrics.length) return '';
      const r = await translateLines(proj.lyrics, cfg.to, (u, i) => guardedFetch(u, i));
      if (r.translated) updateActiveProject((p) => ({ ...p, lyrics: mergeTranslations(p.lyrics, r.lines) }));
      return r.translated ? `${r.translated} line${r.translated === 1 ? '' : 's'} translated (${r.provider}). The original lyrics are kept.` : 'Already translated.';
    },
    [updateActiveProject]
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

  /** "Set as current style": pins this video's look as the current style every video opens in. */
  const handleSetCurrentStyle = useCallback(() => {
    const current = projectsRef.current.find((p) => p.id === activeProjectIdRef.current);
    if (!current) return;
    const snapshot = currentStyleSnapshot(current.style);
    setPreferences((prev) => ({ ...prev, currentStylePinned: true, defaultStyle: snapshot, updatedAt: Date.now() }));
    updateActiveProject((p) => markUsingCurrentStyle(p));
    showToast('Current style set — every video will use it');
  }, [showToast, updateActiveProject]);

  /** "Stop using current style": every video gets its own per-song style back. */
  const handleStopCurrentStyle = useCallback(() => {
    const affected = projectsRef.current.filter((p) => p.usingCurrentStyle || p.styleBeforeCurrent);
    if (affected.length) {
      const now = Date.now();
      for (const p of affected) dirtyProjectIdsRef.current.add(p.id);
      setProjects((list) =>
        list.map((p) => (p.usingCurrentStyle || p.styleBeforeCurrent ? { ...releaseCurrentStyle(p), updatedAt: now } : p))
      );
    }
    setPreferences((prev) => ({ ...prev, currentStylePinned: false, updatedAt: Date.now() }));
    showToast('Each video keeps its own style again');
  }, [showToast]);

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

  // ---- CD image (CD styles: printed on the spinning disc; stored on this device like the photos) ----
  const handleSetCdImage = useCallback(
    async (file: File) => {
      if (!(/^image\//.test(file.type) || /\.(jpe?g|png|webp|heic|heif|avif|gif)$/i.test(file.name))) {
        showToast('Choose an image file (JPG, PNG, WebP)', 'error');
        return;
      }
      const id = createAssetId('photo');
      const ok = await saveAsset({ id, kind: 'photo', blob: file, name: file.name, mimeType: file.type || 'image/jpeg', savedAt: Date.now() });
      if (!ok) {
        showToast('Could not store the picture on this device', 'error');
        return;
      }
      let replaced = '';
      updateActiveProject((p) => {
        if (!isCdImageStyle(p.style.animationStyle)) return p;
        replaced = cdImageIdOf(p.style);
        return patchActiveStyle(p, cdImagePatch(p.style, id));
      });
      window.setTimeout(() => {
        if (replaced && !projectsRef.current.some((proj) => referencedPhotoIds(proj).has(replaced))) void deleteAsset(replaced);
      }, 600);
      showToast('CD image updated');
    },
    [showToast, updateActiveProject]
  );

  const handleClearCdImage = useCallback(() => {
    let old = '';
    updateActiveProject((p) => {
      old = cdImageIdOf(p.style);
      return old ? patchActiveStyle(p, cdImagePatch(p.style, '')) : p;
    });
    window.setTimeout(() => {
      if (old && !projectsRef.current.some((proj) => referencedPhotoIds(proj).has(old))) void deleteAsset(old);
    }, 600);
  }, [updateActiveProject]);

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
      if (patch.aspectRatio !== undefined) queueDefaultStyleSync();
      if (preferences.autoSaveEnabled && (patch.aspectRatio !== undefined || patch.timingOffsetMs !== undefined)) {
        if (metaPrefTimerRef.current) window.clearTimeout(metaPrefTimerRef.current);
        metaPrefTimerRef.current = window.setTimeout(() => {
          setPreferences((prev) => ({
            ...prev,
            ...(patch.aspectRatio !== undefined ? { defaultAspectRatio: patch.aspectRatio } : {}),
            ...(patch.timingOffsetMs !== undefined ? { defaultTimingOffsetMs: patch.timingOffsetMs } : {}),
            updatedAt: Date.now(),
          }));
        }, 420);
      }
    },
    [preferences.autoSaveEnabled, queueDefaultStyleSync, updateActiveProject]
  );

  const handleUpdatePreferences = useCallback((patch: Partial<UserPreferences>) => {
    setPreferences((prev) => ({
      ...prev,
      ...patch,
      updatedAt: Date.now(),
    }));
  }, []);

  const handleCycleTheme = useCallback(() => {
    const idx = THEMES.findIndex((t) => t.id === normalizeThemeId(preferences.theme));
    const next = THEMES[(idx + 1) % THEMES.length];
    handleUpdatePreferences({ theme: next.id });
    showToast(`Theme: ${next.label}`);
  }, [handleUpdatePreferences, preferences.theme, showToast]);

  const handleProjectCreated = useCallback(
    async (newProject: LyricProject, mediaBlob: Blob, rawVideoFile?: File) => {
      if (!user) {
        throw new Error('Sign in with Google first to save and publish songs.');
      }
      clearedProjectIdsRef.current.delete(newProject.id);
      const normalizedProject = normalizeLocalLoadedProject(
        {
          ...newProject,
          ownerId: user.uid,
          styleSettings: newProject.styleSettings ?? {},
        },
        user.uid
      );
      const rawBlob = rawVideoFile || mediaBlob;
      const normalizedMedia = ensurePlayableBlob(
        rawBlob,
        rawBlob.type || normalizedProject.mediaMimeType,
        normalizedProject.sourceFileName
      );
      const storedBlob = normalizedMedia.blob;
      // The imported file is this project's audio identity: its key is stored with the project and
      // published with its public song, so no device ever pairs it with another song's bytes.
      const storedKey = await audioKey(storedBlob).catch(() => '');
      if (storedKey) {
        rememberAudioUpload(user.uid, {
          key: storedKey,
          name: normalizedProject.sourceFileName || normalizedProject.title,
          title: normalizedProject.title,
          projectId: normalizedProject.id,
        });
      }
      const createEpoch = bumpAudioEpoch(normalizedProject.id);
      const savedLocally = await saveLocalMediaBlob(
        normalizedProject.id,
        storedBlob,
        normalizedMedia.mimeType
      ).catch(() => false);
      if (!savedLocally) {
        showToast('Browser storage is full — keeping audio in memory for this session.', 'error');
      } else {
        setStoredMediaIds((prev) => new Set(prev).add(normalizedProject.id));
      }

      const initialProject: LyricProject = {
        ...normalizedProject,
        hasLocalAudio: savedLocally,
        mediaMimeType: normalizedMedia.mimeType,
        ...(storedKey ? { audioKey: storedKey } : {}),
        // the import already starts from the current style: mark it so it keeps it
        ...(prefsRef.current.currentStylePinned ? { usingCurrentStyle: true } : {}),
      };

      // Open the Studio IMMEDIATELY so the user sees the video & synced lyrics right away
      isPlayingRef.current = false;
      setIsPlaying(false);
      const firstLine = initialProject.lyrics[0];
      const initialPreviewTime = firstLine
        ? firstLine.start > 0.4 && firstLine.start < Math.max(1, initialProject.durationSec - 0.5)
          ? Math.min(firstLine.end, firstLine.start + 0.08)
          : firstLine.start
        : 0;
      const nextList = [
        initialProject,
        ...projectsRef.current.filter(
          (p) => !(p.id === 'project_untitled' && p.sourceType === 'demo' && p.lyrics.length === 0)
        ),
      ];
      projectsRef.current = nextList;
      setProjects(nextList);
      setActiveProjectId(initialProject.id);
      setSelectedLineId(firstLine?.id || null);
      activeLyricsRef.current = initialProject.lyrics;
      activeOffsetMsRef.current = initialProject.timingOffsetMs;
      durationSecRef.current = computeEffectiveDurationSec(initialProject.durationSec, initialProject.lyrics) || 42;
      setHistory([]);
      setRedoStack([]);
      setSection('studio');
      setInspectorTab('lyrics');
      celebrate();
      notifyTime(initialPreviewTime);
      writeLocalProjectsSnapshot(nextList, initialProject.id, user.uid);

      mediaAttemptedProjectRef.current = initialProject.id;
      await attachMediaBlob(
        initialProject.id,
        storedBlob,
        Boolean(rawVideoFile),
        initialProject.mediaMimeType,
        initialProject.sourceFileName
      );

      showToast(
        initialProject.lyrics.length > 0
          ? `"${initialProject.title}" ready — ${initialProject.lyrics.length} synced lines`
          : `"${initialProject.title}" opened in Studio`
      );

      // Persist project & permanent cloud audio in the background (never blocks Studio view)
      setSyncState('saving');
      void (async () => {
        // If this project's audio was replaced while the upload ran, the upload's result is dropped.
        const stillSameSong = () => audioEpochOf(initialProject.id) === createEpoch;
        let projectForCloud = initialProject;
        try {
          const linked = await shareProjectAsPublicSong(
            projectForCloud,
            storedBlob,
            user.uid,
            user.displayName || 'Creator'
          );
          if (!stillSameSong()) return;
          const live = projectsRef.current.find((p) => p.id === initialProject.id) || projectForCloud;
          projectForCloud = {
            ...live,
            publicSongId: linked.publicSongId,
            mediaId: linked.mediaId,
            mediaMimeType: linked.mediaMimeType,
            ...(storedKey ? { audioKey: storedKey } : {}),
            hasLocalAudio: true,
          };
          await saveLocalMediaBlob(projectForCloud.id, storedBlob, linked.mediaMimeType, linked.mediaId).catch(() => undefined);
          if (!stillSameSong()) return;
          projectsRef.current = projectsRef.current.map((item) => (item.id === projectForCloud.id ? projectForCloud : item));
          setProjects((curr) =>
            curr.map((item) =>
              item.id === projectForCloud.id
                ? {
                    ...item,
                    publicSongId: linked.publicSongId,
                    mediaId: linked.mediaId,
                    mediaMimeType: linked.mediaMimeType,
                    ...(storedKey ? { audioKey: storedKey } : {}),
                    hasLocalAudio: true,
                  }
                : item
            )
          );
        } catch (err) {
          console.warn('Background public song upload skipped:', err);
        }
        if (!stillSameSong()) return;
        try {
          const live = projectsRef.current.find((p) => p.id === initialProject.id) || projectForCloud;
          await saveCloudProject(user.uid, live);
          lastSavedStampRef.current = `${live.id}:${live.updatedAt}`;
          setSyncState('saved');
          if (live.publicSongId) {
            showToast(`"${live.title}" saved permanently to cloud`);
          }
        } catch {
          setSyncState(isCloudStorageMissing() ? 'local' : 'error');
        }
      })();
    },
    [attachMediaBlob, audioEpochOf, bumpAudioEpoch, notifyTime, shareProjectAsPublicSong, showToast, user, writeLocalProjectsSnapshot]
  );

  const handleSaveProjectNow = useCallback(async () => {
    if (!activeProject || !user) return;
    const now = Date.now();
    // The song identity always comes from the live project (never an older rendered copy).
    const baseProject = projectsRef.current.find((p) => p.id === activeProject.id) || activeProject;
    const updatedProj: LyricProject = {
      ...baseProject,
      ownerId: user.uid,
      updatedAt: now,
    };
    const saveEpoch = audioEpochOf(updatedProj.id);
    const pendingTimer = projectSaveTimersRef.current.get(updatedProj.id);
    if (pendingTimer) {
      window.clearTimeout(pendingTimer);
      projectSaveTimersRef.current.delete(updatedProj.id);
    }
    pendingProjectSavesRef.current.delete(updatedProj.id);
    const nextList = projectsRef.current.map((p) => (p.id === updatedProj.id ? updatedProj : p));
    setProjects(nextList);
    writeLocalProjectsSnapshot(nextList, updatedProj.id, user.uid);

    setSyncState('saving');
    try {
      let projectToSave = updatedProj;
      // Ensure non-demo project audio is permanently backed up in Firestore Cloud Media when saving
      if (projectToSave.sourceType !== 'demo') {
        const localStored = await loadLocalMediaBlob(projectToSave.id, projectToSave.mediaId);
        // Only the project's own song is uploaded or kept: a blob whose key differs from the
        // project's audio key (another song left under this id) is ignored here.
        const storedKey = localStored?.blob ? await audioKey(localStored.blob).catch(() => '') : '';
        const storedDecision = localStored?.blob
          ? decideAudioBlob({
              projectKey: projectToSave.audioKey,
              blobKey: storedKey,
              source: localStored.fromMediaAlias ? 'alias' : 'project',
            })
          : null;
        const usableStored = localStored?.blob && storedDecision?.accept ? { blob: localStored.blob, mimeType: localStored.mimeType } : null;
        // The cloud copy counts when it holds this exact audio, and also when that cannot be told
        // ('unknown': offline, older server, timed-out check). Only a definite mismatch (the id
        // holds other bytes, or 404) uploads again — a media id from an older song is never kept,
        // but a Save never re-uploads the whole song just because the check failed.
        const alreadyInCloud =
          usableStored && projectToSave.mediaId
            ? (await compareCloudMedia(projectToSave.mediaId, usableStored.blob)) !== 'mismatch'
            : false;
        if (usableStored && !alreadyInCloud) {
          const backed = await uploadCloudMediaBlob(
            usableStored.blob,
            projectToSave.sourceFileName || `${projectToSave.title || 'track'}.mp3`,
            usableStored.mimeType || projectToSave.mediaMimeType,
            projectToSave.mediaId
          );
          // The owner may have picked another song while the upload ran: its media id must not be
          // written over the new song.
          if (audioEpochOf(projectToSave.id) !== saveEpoch) {
            projectToSave = projectsRef.current.find((p) => p.id === projectToSave.id) || projectToSave;
          } else {
            await saveLocalMediaBlob(projectToSave.id, usableStored.blob, backed.mimeType, backed.mediaId);
            patchProjectAudio(projectToSave.id, {
              mediaId: backed.mediaId,
              mediaMimeType: backed.mimeType,
              ...(storedKey ? { audioKey: storedKey } : {}),
              hasLocalAudio: true,
            });
            projectToSave = projectsRef.current.find((p) => p.id === projectToSave.id) || {
              ...projectToSave,
              mediaId: backed.mediaId,
              mediaMimeType: backed.mimeType,
              ...(storedKey ? { audioKey: storedKey } : {}),
              hasLocalAudio: true,
            };
          }
        }
      }

      // Always save the live project as it is now (its current song), never an older snapshot.
      projectToSave = projectsRef.current.find((p) => p.id === projectToSave.id) || projectToSave;
      await saveCloudProject(user.uid, projectToSave);
      // If current user owns the linked PublicSong, sync lyrics/metadata edits without touching visual settings
      if (projectToSave.publicSongId && projectToSave.mediaId && projectToSave.sourceType !== 'demo') {
        const ownedPublic = publicSongsRef.current.find(
          (s) => s.id === projectToSave.publicSongId && s.createdBy === user.uid
        );
        if (ownedPublic) {
          const safePublicLyrics =
            projectToSave.lyrics.length > 0
              ? projectToSave.lyrics
              : ownedPublic.lyrics;
          await publishPublicSong(user.uid, {
            ...ownedPublic,
            title: projectToSave.title,
            artist: projectToSave.artist,
            album: projectToSave.album,
            genre: projectToSave.genre,
            language: projectToSave.language,
            mood: projectToSave.mood,
            bpm: projectToSave.bpm,
            mediaId: projectToSave.mediaId,
            mediaMimeType: projectToSave.mediaMimeType || ownedPublic.mediaMimeType,
            ...(normalizeAudioKey(projectToSave.audioKey) ? { audioKey: normalizeAudioKey(projectToSave.audioKey) as string } : {}),
            lyrics: safePublicLyrics,
            waveformPeaks: projectToSave.waveformPeaks?.length ? projectToSave.waveformPeaks : ownedPublic.waveformPeaks,
          }).catch(() => undefined);
        }
      }
      lastSavedStampRef.current = `${projectToSave.id}:${projectToSave.updatedAt}`;
      setSyncState('saved');
      setJustSavedFlash(true);
      window.setTimeout(() => setJustSavedFlash(false), 1800);
      showToast('Project & audio saved permanently to cloud');
    } catch (err) {
      setSyncState(isCloudStorageMissing() ? 'local' : 'error');
      const msg = err instanceof Error ? err.message : '';
      showToast(
        msg && !/permission|insufficient/i.test(msg)
          ? `Saved locally — ${msg.slice(0, 80)}`
          : 'Saved locally — cloud sync paused',
        'error'
      );
    }
  }, [activeProject, audioEpochOf, patchProjectAudio, showToast, user, writeLocalProjectsSnapshot]);

  // Saved Style Presets CRUD (all styles). Saved to the shared collection, so every signed-in
  // account sees them; only the account that saved a preset can update, rename or delete it.
  /** A preset the database just confirmed: show it as saved (the database's copy wins). */
  const applyLocalPresetChange = useCallback(
    (preset: SavedStylePreset, saved?: SavedStylePreset | null) => {
      const tagged: SavedStylePreset = { ...preset, ...(saved || {}), source: 'cloud' };
      cloudPresetsRef.current = [tagged, ...cloudPresetsRef.current.filter((p) => p.id !== preset.id)].sort(
        (a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)
      );
      publishMergedPresets();
    },
    [publishMergedPresets]
  );

  /**
   * A preset save that did not reach the cloud: keep it on this device (StarDB outbox, survives
   * reloads), show it in the list as waiting, and keep uploading it until the cloud takes it. Only
   * an ownership refusal ("Only the account...") is a real failure. Returns false for that.
   */
  const keepPresetForUpload = useCallback(
    (uid: string, preset: SavedStylePreset, err: unknown, what: string): boolean => {
      if (err instanceof Error && /Only the account/.test(err.message)) {
        showToast(err.message, 'error');
        return false;
      }
      starOutbox.enqueue('preset', `preset:${preset.id}`, { uid, preset }, Date.now(), { keep: true });
      publishMergedPresets();
      // Quiet: the preset is saved and usable; the outbox uploads it in the background.
      void err;
      showToast(`${what}`);
      return true;
    },
    [publishMergedPresets, showToast]
  );

  const handleSaveNewStylePreset = useCallback(
    async (name: string): Promise<boolean> => {
      if (!user || !activeProject) return false;
      const trimmed = name.trim().slice(0, 80);
      if (!trimmed) return false;
      const now = Date.now();
      const styleId = activeProject.style.animationStyle || 'kinetic-flip';
      const newPreset: SavedStylePreset = {
        id: createSafeId('preset'),
        ownerId: user.uid,
        ownerName: (user.displayName || '').slice(0, 80),
        name: trimmed,
        styleId,
        aspectRatio: activeProject.aspectRatio,
        style: cleanStyleForCloudMap({
          ...presetDefaults(styleId),
          ...activeProject.style,
          animationStyle: styleId,
        }),
        createdAt: now,
        updatedAt: now,
      };
      setPresetBusyId('new');
      try {
        const saved = await saveCloudStylePreset(user.uid, newPreset);
        applyLocalPresetChange(newPreset, saved);
        setActivePresetId(newPreset.id);
        showToast(`Saved preset "${newPreset.name}" to your account`);
        return true;
      } catch (err) {
        const kept = keepPresetForUpload(user.uid, newPreset, err, `Saved "${newPreset.name}"`);
        if (kept) setActivePresetId(newPreset.id);
        return kept;
      } finally {
        setPresetBusyId(null);
      }
    },
    [activeProject, applyLocalPresetChange, keepPresetForUpload, showToast, user]
  );

  /**
   * Overwrite a saved preset with the current style settings (or only rename it when newName is
   * given). Keeps the preset's id, name (unless renamed) and owner. Owner only.
   */
  const handleUpdateStylePreset = useCallback(
    async (presetId: string, newName?: string): Promise<boolean> => {
      if (!user || !activeProject) return false;
      const existing = stylePresetsRef.current.find((p) => p.id === presetId);
      if (!existing) return false;
      if (!canEditStylePreset(existing, user.uid)) {
        showToast('Only the account that saved this preset can update it. Save it as a new preset instead.', 'error');
        return false;
      }
      const isRenameOnly = typeof newName === 'string';
      const styleId = isRenameOnly ? existing.styleId : activeProject.style.animationStyle || 'kinetic-flip';
      const updatedPreset: SavedStylePreset = {
        ...existing,
        ownerName: existing.ownerName || (user.displayName || '').slice(0, 80),
        name: (isRenameOnly ? newName : existing.name).trim().slice(0, 80) || existing.name,
        styleId,
        aspectRatio: isRenameOnly ? existing.aspectRatio : activeProject.aspectRatio,
        style: isRenameOnly
          ? existing.style
          : cleanStyleForCloudMap({
              ...presetDefaults(styleId),
              ...activeProject.style,
              animationStyle: styleId,
            }),
        updatedAt: Date.now(),
      };
      setPresetBusyId(presetId);
      try {
        const saved = await saveCloudStylePreset(user.uid, updatedPreset);
        applyLocalPresetChange(updatedPreset, saved);
        setActivePresetId(presetId);
        showToast(
          isRenameOnly
            ? `Renamed preset to "${updatedPreset.name}"`
            : `Updated preset "${updatedPreset.name}"`
        );
        return true;
      } catch (err) {
        const kept = keepPresetForUpload(user.uid, updatedPreset, err, `Updated "${updatedPreset.name}"`);
        if (kept) setActivePresetId(presetId);
        return kept;
      } finally {
        setPresetBusyId(null);
      }
    },
    [activeProject, applyLocalPresetChange, keepPresetForUpload, showToast, user]
  );

  const handleLoadStylePreset = useCallback(
    (preset: SavedStylePreset) => {
      if (!activeProject) return;
      if (!knownStyleId(preset.styleId)) {
        // a preset saved on a style that was removed from the app (it would load a broken look)
        showToast(`"${preset.name}" uses a style that is no longer available`, 'error');
        return;
      }
      const loadedStyle: LyricStyleConfig = {
        ...presetDefaults(preset.styleId),
        ...preset.style,
        animationStyle: preset.styleId,
        aspectRatio: preset.aspectRatio,
      };
      updateActiveProject((p) => {
        const switched = switchProjectStyle(p, preset.styleId);
        return {
          ...switched,
          aspectRatio: preset.aspectRatio || switched.aspectRatio,
          style: loadedStyle,
        };
      });
      queueDefaultStyleSync();
      setActivePresetId(preset.id);
      showToast(`Loaded preset "${preset.name}"`);
    },
    [activeProject, queueDefaultStyleSync, showToast, updateActiveProject]
  );

  const handleDeleteStylePreset = useCallback(
    async (presetId: string) => {
      if (!user) return;
      const existing = stylePresetsRef.current.find((p) => p.id === presetId);
      if (existing && !canEditStylePreset(existing, user.uid)) {
        showToast('Only the account that saved this preset can delete it.', 'error');
        return;
      }
      setPresetBusyId(presetId);
      try {
        // a save still waiting to upload must not bring the preset back later
        starOutbox.remove(`preset:${presetId}`);
        // a preset that may already be in the database is marked deleted there (the database keeps
        // it). One that never left this device just stops uploading.
        const onlyOnDevice = existing?.source === 'local' && !cloudPresetsRef.current.some((p) => p.id === presetId);
        if (!onlyOnDevice) await deleteCloudStylePreset(user.uid, presetId);
        cloudPresetsRef.current = cloudPresetsRef.current.filter((p) => p.id !== presetId);
        publishMergedPresets();
        if (activePresetId === presetId) setActivePresetId(null);
        showToast('Preset deleted');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not delete preset.', 'error');
      } finally {
        setPresetBusyId(null);
      }
    },
    [activePresetId, publishMergedPresets, showToast, user]
  );

  // Community presets: upload one of your saved presets, use / copy anyone's, remove your own upload.
  const handleUploadCommunityPreset = useCallback(
    async (preset: SavedStylePreset, note: string): Promise<boolean> => {
      if (!user) return false;
      setCommunityBusyId('upload');
      try {
        const saved = await publishCommunityPreset(user.uid, preset, { ownerName: user.displayName || '', description: note });
        setCommunityPresets((list) => [saved, ...list.filter((p) => p.id !== saved.id)]);
        showToast(`Uploaded "${saved.name}" to community presets`);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (isTransientError(err)) {
          // kept on this device and uploaded as soon as the server takes it (survives reloads)
          starOutbox.enqueue('community', `community:${preset.id}`, { uid: user.uid, preset, note }, Date.now(), { keep: true });
          showToast(`"${preset.name}" will upload to community presets automatically (${msg.slice(0, 120)})`);
          return true;
        }
        showToast(msg || 'Could not upload preset.', 'error');
        return false;
      } finally {
        setCommunityBusyId(null);
      }
    },
    [showToast, user]
  );

  const handleRemoveCommunityPreset = useCallback(
    async (communityId: string) => {
      if (!user) return;
      setCommunityBusyId(communityId);
      try {
        await deleteCommunityPreset(user.uid, communityId);
        setCommunityPresets((list) => list.filter((p) => p.id !== communityId));
        showToast('Removed from community presets');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not remove preset.', 'error');
      } finally {
        setCommunityBusyId(null);
      }
    },
    [showToast, user]
  );

  const handleUseCommunityPreset = useCallback(
    (preset: CommunityPreset) => {
      // a blank watermark on this style draws the uploader's handle (watermarkCreator.ts)
      handleLoadStylePreset({ ...preset, style: communityStyleWithCreator(preset), ownerId: preset.ownerId, source: 'shared' } as SavedStylePreset);
    },
    [handleLoadStylePreset]
  );

  const handleCopyCommunityPreset = useCallback(
    async (preset: CommunityPreset): Promise<boolean> => {
      if (!user) {
        showToast('Sign in with Google to save a copy to your presets.');
        return false;
      }
      const copy = communityToSavedPreset(preset, user.uid, user.displayName || '', Date.now());
      setCommunityBusyId(preset.id);
      try {
        const saved = await saveCloudStylePreset(user.uid, copy);
        applyLocalPresetChange(copy, saved);
        showToast(`Saved a copy of "${copy.name}" to your presets`);
        return true;
      } catch (err) {
        return keepPresetForUpload(user.uid, copy, err, `Saved a copy of "${copy.name}"`);
      } finally {
        setCommunityBusyId(null);
      }
    },
    [applyLocalPresetChange, keepPresetForUpload, showToast, user]
  );

  // StarDB: keep trying every save that has not reached the cloud yet (survives reloads), and ask
  // the browser to keep this app's on-device copies instead of clearing them for space.
  useEffect(() => {
    void requestPersistentStorage();
    return starOutbox.onChange((n) => {
      setPendingSaves(n);
      // a preset that just reached the cloud (or was queued) updates its "waiting" mark
      publishMergedPresets();
    });
  }, [publishMergedPresets]);

  useEffect(() => {
    const signedIn = () => {
      const u = userRef.current;
      if (!u) throw new Error('Sign in with Google first.');
      return u;
    };
    starOutbox.setHandler('preset', async (job) => {
      const { uid, preset } = job.payload as { uid: string; preset: SavedStylePreset };
      const u = signedIn();
      if (u.uid !== uid) throw new Error('Sign in with Google first.');
      const saved = await saveCloudStylePreset(uid, preset);
      applyLocalPresetChange(preset, saved);
    });
    starOutbox.setHandler('prefs', async (job) => {
      const { uid } = job.payload as { uid: string };
      const u = signedIn();
      if (u.uid !== uid) throw new Error('Sign in with Google first.');
      const latest = prefsRef.current;
      await saveCloudPreferences(uid, { ...latest, ownerId: uid });
      lastSavedPrefStampRef.current = String(latest.updatedAt || '');
      setSyncState('saved');
    });
    starOutbox.setHandler('community', async (job) => {
      const { uid, preset, note, entry } = job.payload as { uid: string; preset?: SavedStylePreset; note?: string; entry?: CommunityPreset };
      const u = signedIn();
      if (u.uid !== uid) throw new Error('Sign in with Google first.');
      const saved = entry
        ? await republishCommunityPreset(entry) // an upload from before the database: same id
        : await publishCommunityPreset(uid, preset as SavedStylePreset, { ownerName: u.displayName || '', description: note || '' });
      setCommunityPresets((list) => [saved, ...list.filter((p) => p.id !== saved.id)]);
    });
    starOutbox.setHandler('project', async (job) => {
      const { uid, projectId } = job.payload as { uid: string; projectId: string };
      const u = signedIn();
      if (u.uid !== uid) throw new Error('Sign in with Google first.');
      const proj = projectsRef.current.find((p) => p.id === projectId);
      if (!proj) return; // deleted since
      await saveCloudProject(uid, { ...proj, ownerId: uid });
    });
    starOutbox.setHandler('audio', async (job) => {
      signedIn();
      const { projectId } = job.payload as { projectId: string };
      const proj = projectsRef.current.find((p) => p.id === projectId);
      if (!proj) return; // project deleted: nothing left to back up
      const stored = await loadLocalMediaBlob(proj.id, proj.mediaId);
      if (!stored?.blob) return; // no copy on this device; another device holding it backs it up
      audioHealedIdsRef.current.delete(proj.id);
      await healServerMediaIfMissing(proj, stored.blob, stored.mimeType, true);
    });
  }, [applyLocalPresetChange, healServerMediaIfMissing]);

  useEffect(() => {
    if (!user) return;
    let stop = false;
    const run = async () => {
      if (stop || starOutbox.count() === 0) return;
      const r = await starOutbox.flush();
      if (stop) return;
      if (r.done.length) showToast(r.done.length === 1 ? 'Saved to the cloud' : `${r.done.length} saves reached the cloud`);
      for (const d of r.dropped) {
        showToast(`Could not save to the cloud: ${d.error instanceof Error ? d.error.message.slice(0, 120) : 'not allowed'}`, 'error');
      }
      // kept saves the cloud refused: said once (more would nag), they stay here and keep retrying
      const firstRefusal = r.blocked.find((b) => b.job.refusals === 1);
      if (firstRefusal) {
        showToast(
          `${r.blocked.length === 1 ? 'A save is' : `${r.blocked.length} saves are`} kept on this device: the cloud refused ${
            r.blocked.length === 1 ? 'it' : 'them'
          } (${refusalReason(firstRefusal.error).slice(0, 110)}). Retrying automatically.`,
          'error'
        );
      }
    };
    void run();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void run();
    }, 45_000);
    const onOnline = () => void run();
    window.addEventListener('online', onOnline);
    return () => {
      stop = true;
      clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [user, showToast]);

  // Open any Public Song with the logged-in user's own private settings
  const handleOpenPublicSong = useCallback(
    async (song: PublicSong) => {
      if (!user) return;
      setLoadingPublicSongId(song.id);
      try {
        const existingUserProject = projectsRef.current.find((p) => p.publicSongId === song.id);
        let targetProject = existingUserProject
          ? normalizeLocalLoadedProject(existingUserProject)
          : createProjectFromPublicSong(song, user.uid, prefsRef.current);

        let restoredLyrics = false;
        if (existingUserProject && !clearedProjectIdsRef.current.has(targetProject.id)) {
          const { project: recovered, restored } = restoreProjectLyricsIfMissing(targetProject, [song]);
          if (restored) {
            targetProject = recovered;
            restoredLyrics = true;
          }
        }
        // a current style is set: this video opens in it too
        let appliedCurrentStyle = false;
        if (prefsRef.current.currentStylePinned) {
          const withCurrent = applyCurrentStyle(targetProject, prefsRef.current.defaultStyle);
          if (withCurrent !== targetProject) {
            targetProject = withCurrent;
            appliedCurrentStyle = true;
          }
        }

        // Choosing this song replaces the audio of the project it opens: cancel background work
        // (heal, uploads, alias checks, queued saves) still running for the previous song.
        bumpAudioEpoch(targetProject.id);

        // Ensure this song's audio is on this device, and only attach bytes that really are this
        // song: a project record or shared cache entry under its id can belong to another song.
        const songKey = normalizeAudioKey(song.audioKey);
        let effectiveKey = songKey;
        const existingMedia = await loadLocalMediaBlob(targetProject.id, song.mediaId);
        let mediaBlob: Blob | null = null;
        let mediaMime = song.mediaMimeType;
        if (existingMedia?.blob) {
          const localKey = await audioKey(existingMedia.blob).catch(() => '');
          const source: 'project' | 'alias' = existingMedia.fromMediaAlias ? 'alias' : 'project';
          if (songKey) {
            if (localKey && localKey === songKey) {
              mediaBlob = existingMedia.blob;
              mediaMime = existingMedia.mimeType;
            }
          } else if (source === 'project') {
            // Older public song without a key: its own project record is the song's audio, unless
            // the server copy under the song's media id holds different bytes.
            const cloudMatch = song.mediaId ? await compareCloudMedia(song.mediaId, existingMedia.blob) : 'unknown';
            if (cloudMatch !== 'mismatch') {
              mediaBlob = existingMedia.blob;
              mediaMime = existingMedia.mimeType;
              effectiveKey = localKey || null;
            }
          } else if (song.mediaId) {
            // A shared cache entry is only this song when the server says so.
            if ((await compareCloudMedia(song.mediaId, existingMedia.blob)) === 'match') {
              mediaBlob = existingMedia.blob;
              mediaMime = existingMedia.mimeType;
              effectiveKey = localKey || null;
            }
          }
        }
        if (!mediaBlob && song.mediaId) {
          const downloaded = await fetchPublicMediaBlob(song.mediaId);
          const downloadedKey = await audioKey(downloaded.blob).catch(() => '');
          if (songKey && downloadedKey !== songKey) {
            throw new Error("This song's audio on the server is a different file. Please try again later.");
          }
          if (!songKey && !downloadedKey) {
            throw new Error("This song's audio could not be verified. Please try again later.");
          }
          mediaBlob = downloaded.blob;
          mediaMime = downloaded.mimeType;
          effectiveKey = effectiveKey || downloadedKey || null;
          await saveLocalMediaBlob(targetProject.id, mediaBlob, mediaMime, song.mediaId);
          setStoredMediaIds((prev) => new Set(prev).add(targetProject.id));
        }
        if (!mediaBlob) {
          throw new Error("This song's audio file could not be found. Please try again later.");
        }

        // The opened project now names exactly this song (key, media id, mime type).
        const identityChanged =
          !existingUserProject ||
          (normalizeAudioKey(targetProject.audioKey) || '') !== (effectiveKey || '') ||
          (targetProject.mediaId || '') !== (song.mediaId || '');
        targetProject = {
          ...targetProject,
          mediaId: song.mediaId,
          mediaMimeType: mediaMime,
          ...(effectiveKey ? { audioKey: effectiveKey } : {}),
          hasLocalAudio: true,
          ...(identityChanged ? { updatedAt: Date.now() } : {}),
        };

        if (!existingUserProject) {
          const nextList = [targetProject, ...projectsRef.current];
          projectsRef.current = nextList;
          setProjects(nextList);
          writeLocalProjectsSnapshot(nextList, targetProject.id, user.uid);
          await saveCloudProject(user.uid, targetProject).catch((err) => queueProjectSave(user.uid, targetProject.id, err));
        } else if (restoredLyrics || appliedCurrentStyle || identityChanged) {
          const nextList = projectsRef.current.map((p) => (p.id === targetProject.id ? targetProject : p));
          projectsRef.current = nextList;
          setProjects(nextList);
          writeLocalProjectsSnapshot(nextList, targetProject.id, user.uid);
          void saveCloudProject(user.uid, targetProject).catch((err) => queueProjectSave(user.uid, targetProject.id, err));
        }

        loadedMediaProjectRef.current = null;
        mediaAttemptedProjectRef.current = targetProject.id;
        setActiveProjectId(targetProject.id);
        setSelectedLineId(targetProject.lyrics[0]?.id || null);
        setHistory([]);
        setRedoStack([]);
        setSection('studio');

        await attachMediaBlob(
          targetProject.id,
          mediaBlob,
          targetProject.sourceType === 'video' && styleUsesVideoBackdrop(targetProject.style),
          mediaMime,
          song.sourceFileName
        );

        showToast(
          existingUserProject
            ? `Opened your edit for "${song.title}"`
            : `Opened "${song.title}" with your own settings`
        );
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to open public song audio.', 'error');
      } finally {
        setLoadingPublicSongId(null);
      }
    },
    [attachMediaBlob, bumpAudioEpoch, showToast, user, writeLocalProjectsSnapshot]
  );

  const handlePublishProjectToPublic = useCallback(
    async (projectId: string) => {
      if (!user) return;
      const target = projectsRef.current.find((p) => p.id === projectId);
      if (!target || target.sourceType === 'demo') return;
      setPublishingProjectId(projectId);
      try {
        const stored = await loadLocalMediaBlob(target.id, target.mediaId);
        if (!stored?.blob) {
          throw new Error('Local audio is not on this device yet.');
        }
        // Only this project's own song is ever published: a blob whose bytes differ from the
        // project's audio key (or a shared cache entry the server says is another song) is refused.
        const storedKey = await audioKey(stored.blob).catch(() => '');
        const decision = decideAudioBlob({
          projectKey: target.audioKey,
          blobKey: storedKey,
          source: stored.fromMediaAlias ? 'alias' : 'project',
        });
        if (!decision.accept || !storedKey) {
          throw new Error('This device holds a different audio file for that song. Re-attach the audio and try again.');
        }
        if (stored.fromMediaAlias && target.mediaId) {
          if ((await compareCloudMedia(target.mediaId, stored.blob)) === 'mismatch') {
            throw new Error('This device holds a different audio file for that song. Re-attach the audio and try again.');
          }
        }
        const epoch = audioEpochOf(target.id);
        const linked = await shareProjectAsPublicSong(target, stored.blob, user.uid, user.displayName || 'Creator');
        if (audioEpochOf(target.id) !== epoch) {
          throw new Error('The audio changed while publishing. Please try again.');
        }
        const updated: LyricProject = {
          ...(projectsRef.current.find((p) => p.id === target.id) || target),
          publicSongId: linked.publicSongId,
          mediaId: linked.mediaId,
          mediaMimeType: linked.mediaMimeType,
          audioKey: linked.audioKey || storedKey,
          hasLocalAudio: true,
          updatedAt: Date.now(),
        };
        await saveLocalMediaBlob(updated.id, stored.blob, linked.mediaMimeType, linked.mediaId);
        await saveCloudProject(user.uid, updated);
        projectsRef.current = projectsRef.current.map((p) => (p.id === updated.id ? updated : p));
        setProjects((curr) => curr.map((p) => (p.id === updated.id ? updated : p)));
        showToast(`Published "${target.title}" to Public Songs`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Unable to share song publicly.', 'error');
      } finally {
        setPublishingProjectId(null);
      }
    },
    [audioEpochOf, shareProjectAsPublicSong, showToast, user]
  );

  const handleDeletePublicSong = useCallback(
    async (songId: string) => {
      if (!user) return;
      try {
        await deletePublicSong(songId);
        setPublicSongs((prev) => prev.filter((s) => s.id !== songId));
        showToast('Removed from Public Songs');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not remove public song.', 'error');
      }
    },
    [showToast, user]
  );

  const handleRefineWithAi = useCallback(async () => {
    if (!activeProject || activeProject.lyrics.length === 0) return;
    setIsRefining(true);
    try {
      const stored = await loadLocalMediaBlob(activeProject.id, activeProject.mediaId);
      let audioBlob: Blob | null = null;
      if (stored?.blob) {
        const storedKey = await audioKey(stored.blob).catch(() => '');
        const decision = decideAudioBlob({
          projectKey: activeProject.audioKey,
          blobKey: storedKey,
          source: stored.fromMediaAlias ? 'alias' : 'project',
        });
        if (decision.accept) audioBlob = stored.blob;
      }
      if (!audioBlob && activeProject.sourceType === 'demo') {
        audioBlob = await generateDemoAmbientWav(activeProject.durationSec);
      }
      if (!audioBlob && activeProject.mediaId) {
        const downloaded = await fetchPublicMediaBlob(activeProject.mediaId);
        const downloadedKey = await audioKey(downloaded.blob).catch(() => '');
        const decision = decideAudioBlob({ projectKey: activeProject.audioKey, blobKey: downloadedKey, source: 'server' });
        if (decision.accept) {
          audioBlob = downloaded.blob;
          await saveLocalMediaBlob(activeProject.id, audioBlob, downloaded.mimeType);
        }
      }
      if (!audioBlob) {
        throw new Error("Original audio is not stored locally in this browser, or it does not match this project's song.");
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

      const buildRefineForm = () => {
        const form = new FormData();
        const blobMime = uploadBlob.type || 'audio/wav';
        const ext = blobMime.includes('mp3') || blobMime.includes('mpeg')
          ? 'mp3'
          : blobMime.includes('mp4') || blobMime.includes('m4a')
            ? 'm4a'
            : blobMime.includes('ogg')
              ? 'ogg'
              : blobMime.includes('webm')
                ? 'webm'
                : 'wav';
        form.append('audio', uploadBlob, `track.${ext}`);
        form.append('mimeType', blobMime);
        form.append('durationSec', String(activeProject.durationSec));
        form.append('lyricsText', lyricsTextForSync(activeProject.lyrics));
        form.append('quality', loadSyncSettings().quality);
        const known = loadSongMatch(activeProject.id);
        const knownTitle = known?.confirmed ? known.title : activeProject.title;
        const knownArtist = known?.confirmed ? known.artist : activeProject.artist;
        if (knownTitle && !/^untitled track$/i.test(knownTitle)) form.append('titleHint', knownTitle);
        if (knownArtist && !/^unknown artist$/i.test(knownArtist)) form.append('artistHint', knownArtist);
        if (known?.confirmed && known.lrclibId) form.append('lrclibId', String(known.lrclibId));
        if (energyHintsPayload) form.append('energyHints', energyHintsPayload);
        return form;
      };

      let payload: {
        error?: string;
        result?: { lines?: Array<{ text?: string; section?: string; start?: number; end?: number; words?: Array<{ text?: string; start?: number; end?: number }> }> };
        lrclib?: LrclibPayload | null;
      } = {};
      let lastErr: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const resp = await guardedFetch('/api/refine-timing', {
            method: 'POST',
            headers: { Accept: 'application/json' },
            body: buildRefineForm(),
          });
          const respCt = (resp.headers.get('content-type') || '').toLowerCase();
          if (respCt.includes('text/html')) {
            throw new Error('Your session returned a web page instead of the sync API. Please refresh and try again.');
          }
          payload = (await resp.json().catch(() => ({}))) as typeof payload;
          if (!resp.ok || !payload.result?.lines) {
            const err = new Error(payload.error || 'Failed to re-sync lyrics.');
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
        throw new Error('Failed to re-sync lyrics.');
      }

      const effectiveDur = computeEffectiveDurationSec(activeProject.durationSec, activeProject.lyrics);
      // Repair + LRCLIB human line anchors (tempo-scaled for sped-up edits) + reveal lead.
      const syncPrefs = loadSyncSettings();
      // v3 engine: candidates (AI fit / heard speed / speed grid / no LRC) judged by the audio,
      // the project's own words restore anything the AI skipped, then polish.
      const finalized = finalizeSyncV3({
        rawLines: payload.result.lines,
        durationSec: effectiveDur,
        lrclib: payload.lrclib || null,
        referenceText: lyricsTextForSync(activeProject.lyrics),
        speedHint: (payload.result as { playbackSpeed?: number }).playbackSpeed ?? loadSongMatch(activeProject.id)?.speed ?? null,
        analysis: await analyzeBlobForSync(uploadBlob),
        revealLeadMs: syncPrefs.revealLeadMs,
        previousLines: activeProject.lyrics,
      });
      // clean lyrics: no [ ] ( ) { } or tags in what is saved / shown (lyricClean.ts)
      const candidate = cleanLyricLinesBrackets(finalized.lines.length > 0 ? finalized.lines : normalizeLyricLines(payload.result.lines, effectiveDur));
      // Re-sync only moves words in time: the user's lines and words stay exactly (2026-12-26: an
      // empty or low-confidence AI answer used to replace or wipe the lyrics). Where the new timing
      // does not match, the old timing stays; one undo step puts everything back.
      const before = activeProject.lyrics;
      const guarded = retimeKeepingText(before, candidate, { durationSec: effectiveDur });
      if (!guarded.report.applied) {
        showToast(`Re-sync: ${describeRetime(guarded.report)}. Your lyrics were not changed.`, guarded.report.reason === 'unchanged' ? 'info' : 'error');
        return;
      }
      const aligned = guarded.lines;
      pushHistory(before);
      if (finalized.lines.length > 0) setAppliedRevealLead(activeProject.id, syncPrefs.revealLeadMs);
      clearedProjectIdsRef.current.delete(activeProject.id);
      updateActiveProject((p) => (p.id === activeProject.id ? { ...p, lyrics: aligned } : p));
      const v3 = finalized.report.v3;
      showToast(
        [
          finalized.report.lrcAnchoredLines > 0 ? `Re-synced lyrics · ${finalized.report.lrcAnchoredLines} lines anchored to LRCLIB timing` : 'Re-synced lyrics with AI precision',
          finalized.report.speed && Math.abs(finalized.report.speed - 1) > 0.02 ? `${finalized.report.speed.toFixed(2)}x speed` : '',
          describeRetime(guarded.report),
          v3.confidence < 0.6 && v3.warnings[0] ? v3.warnings[0] : '',
        ]
          .filter(Boolean)
          .join(' · ')
      );
    } catch (err) {
      showToast(formatFetchErrorMessage(err, 'timing sync service'), 'error');
    } finally {
      setIsRefining(false);
    }
  }, [activeProject, pushHistory, showToast, updateActiveProject]);


  // ---------------------------------------------------------------------------------------------
  // "AI: find song + sync" — one agent flow:
  //   1. identify the song (what the user typed / project name, Gemini listening, file name, web)
  //   2. find its real lyrics on LRCLIB and confirm them against a Gemini transcript of the audio
  //   3. transcribe + align every line and word to the audio (server stream, word-level pass)
  //   4. anchor lines on LRCLIB timestamps, detecting and scaling the tempo of sped-up edits
  //   5. show which song it found, so the user can correct it and run again
  // ---------------------------------------------------------------------------------------------
  const [songAgentBusy, setSongAgentBusy] = useState(false);
  const [songAgentStage, setSongAgentStage] = useState('');
  const [songMatch, setSongMatch] = useState<SongMatchInfo | null>(null);
  // Multi-song audio (2026-12-31): the last scan of the whole file — which songs are inside it, where each
  // one starts, and how the free engines voted on each part (utils/multiSongClient.ts).
  const [multiSongBusy, setMultiSongBusy] = useState(false);
  const [multiSongStage, setMultiSongStage] = useState('');
  const [multiSongError, setMultiSongError] = useState<string | null>(null);
  const [multiSongReport, setMultiSongReport] = useState<SectionReport[] | null>(null);
  const [multiSongSingleSong, setMultiSongSingleSong] = useState(false);
  const autoMultiSongScannedRef = useRef<Set<string>>(new Set());
  const multiSongBusyRef = useRef(false);
  // Song / lyrics providers + transcription model (in preferences: Postgres when signed in, this device otherwise)
  const songProviderPrefs = useMemo(() => resolveProviderPrefs(preferences.songProviders), [preferences.songProviders]);
  const handleSongProviderPrefsChange = useCallback(
    (next: SongProviderPrefs) => {
      saveLocalProviderPrefs(next);
      handleUpdatePreferences({ songProviders: next });
    },
    [handleUpdatePreferences]
  );
  // keep this device's copy in step with the synced picks (deep sync / add-missing-words and the
  // on-device model size read it)
  useEffect(() => {
    saveLocalProviderPrefs(songProviderPrefs);
  }, [songProviderPrefs]);
  const [apiKeyStatus, setApiKeyStatus] = useState<KeyStatus | null>(null);
  useEffect(() => {
    if (!user?.uid) {
      setApiKeyStatus(null);
      return undefined;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      if (!alive || rateGuard.pausedFor() > 0) return;
      void fetchKeyStatus().then((k) => {
        if (alive) setApiKeyStatus(k);
      });
    }, 1200);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [user?.uid]);
  const apiKeyAvailable = useMemo(
    // every key the server knows about (2026-12-25: was groq / replicate / genius only, so a picked
    // Deepgram / ElevenLabs / Cohere / HF / GPU-server model silently fell back)
    () => (apiKeyStatus ? (Object.fromEntries(Object.entries(apiKeyStatus).map(([k, v]) => [k, Boolean(v?.available)])) as Partial<Record<ApiKeyProvider, boolean>>) : null),
    [apiKeyStatus]
  );
  const apiKeyAvailableRef = useRef(apiKeyAvailable);
  apiKeyAvailableRef.current = apiKeyAvailable;

  useEffect(() => {
    setSongMatch(activeProjectId ? loadSongMatch(activeProjectId) : null);
    setMultiSongReport(null);
    setMultiSongError(null);
    setMultiSongSingleSong(false);
  }, [activeProjectId]);

  const loadActiveAudioForAgent = useCallback(async (): Promise<{ blob: Blob; energyHints?: string; durationSec: number; audioBuffer?: AudioBuffer }> => {
    if (!activeProject) throw new Error('Open a project first.');
    const stored = await loadLocalMediaBlob(activeProject.id, activeProject.mediaId);
    let audioBlob: Blob | null = null;
    if (stored?.blob) {
      const storedKey = await audioKey(stored.blob).catch(() => '');
      const decision = decideAudioBlob({
        projectKey: activeProject.audioKey,
        blobKey: storedKey,
        source: stored.fromMediaAlias ? 'alias' : 'project',
      });
      if (decision.accept) audioBlob = stored.blob;
    }
    if (!audioBlob && activeProject.mediaId) {
      const downloaded = await fetchPublicMediaBlob(activeProject.mediaId);
      const downloadedKey = await audioKey(downloaded.blob).catch(() => '');
      const decision = decideAudioBlob({ projectKey: activeProject.audioKey, blobKey: downloadedKey, source: 'server' });
      if (decision.accept) {
        audioBlob = downloaded.blob;
        await saveLocalMediaBlob(activeProject.id, audioBlob, downloaded.mimeType);
      }
    }
    if (!audioBlob) throw new Error("This project has no audio in this browser, or it does not match this project's song. Import the song first.");
    const file = new File([audioBlob], activeProject.sourceFileName || 'track.mp3', { type: audioBlob.type });
    const extracted = await extractAudioAndWaveform(file);
    let blob: Blob = extracted.extractedWavBlob;
    if (blob.size > MAX_TRANSCRIBE_CHUNK_BYTES) {
      const safeRate = Math.max(
        8000,
        Math.min(16000, Math.floor((MAX_TRANSCRIBE_CHUNK_BYTES * 0.88) / Math.max(1, extracted.durationSec * 2)))
      );
      blob = await encodeAudioSliceToWav(extracted.audioBuffer, 0, extracted.durationSec, safeRate);
    }
    return { blob, energyHints: JSON.stringify(extracted.energyHints), durationSec: extracted.durationSec, audioBuffer: extracted.audioBuffer };
  }, [activeProject]);

  // ---------------------------------------------------------------------------------------------
  // Multi-song audio (2026-12-31): one file can hold several songs (e.g. Macarena → Heart Attack).
  // Listens across the whole file with the free recognition ensemble, finds where each song starts,
  // fetches each song's lyrics and times them only inside its own part. Single-song audio is left
  // exactly as it is (only the detected song list is saved).
  // ---------------------------------------------------------------------------------------------
  const handleDetectSongsInAudio = useCallback(async () => {
    // Guarded by a ref, not the busy state: a button press, a re-run and the automatic scan can
    // land in the same tick, and a stale closure must never make the button look dead.
    if (multiSongBusyRef.current) return;
    const project = activeProject;
    if (!project) {
      showToast('Open a project with audio first.', 'error');
      return;
    }
    const projectId = project.id;
    multiSongBusyRef.current = true;
    setMultiSongBusy(true);
    setMultiSongError(null);
    setMultiSongStage('Preparing audio…');
    try {
      const audio = await loadActiveAudioForAgent();
      if (!audio.audioBuffer) throw new Error('The audio could not be decoded for song detection.');
      const heardLines = project.lyrics
        .filter((l) => l.text && l.text.trim())
        .map((l) => ({ start: Number(l.start) || 0, text: l.text.trim() }));
      const result = await scanMultiSong({
        audioBuffer: audio.audioBuffer,
        fileName: project.sourceFileName || undefined,
        heardLines,
        onStage: (label) => setMultiSongStage(label),
      });
      // The user switched to another project while the scan ran: keep the report, touch nothing.
      if (activeProjectIdRef.current !== projectId) return;
      // Nothing recognised at all: say so plainly and leave the project exactly as it was. (Before,
      // this came back as "One song in this audio" and wiped the saved song parts.)
      if (result.sections.length === 0) {
        setMultiSongReport(null);
        setMultiSongSingleSong(false);
        const msg = 'No song could be recognised in this audio. Nothing was changed — try “Re-run recognition”.';
        setMultiSongError(msg);
        showToast(msg, 'error');
        return;
      }
      setMultiSongReport(result.sections);
      setMultiSongSingleSong(result.singleSong);
      const savedSections = sectionsForProject(result.sections);
      if (!result.singleSong && result.lyrics.length > 0) {
        pushHistory();
        const lines: LyricLine[] = result.lyrics.map((l) => ({
          id: l.id,
          text: l.text,
          start: l.start,
          end: l.end,
          words: l.words.map((w) => ({ text: w.text, start: w.start, end: w.end })),
          ...(l.songTitle ? { songTitle: l.songTitle } : {}),
          ...(l.songArtist ? { songArtist: l.songArtist } : {}),
          ...(l.songSectionId ? { songSectionId: l.songSectionId } : {}),
        }));
        updateActiveProject((p) => ({ ...p, lyrics: lines, songSections: savedSections }));
      } else {
        updateActiveProject((p) => ({ ...p, songSections: savedSections }));
      }
      const names = result.sections
        .filter((s) => s.title)
        .map((s) => s.title)
        .join(' → ');
      showToast(
        result.singleSong
          ? `One song in this audio${names ? ` (${names})` : ''}: your lyrics and timing are unchanged.`
          : `${result.sections.length} songs in this audio${names ? `: ${names}` : ''} · each part now has its own timed lyrics`
      );
    } catch (err) {
      const msg = formatFetchErrorMessage(err, 'song detection');
      setMultiSongError(msg);
      showToast(msg, 'error');
      // let a later song run try the automatic scan again
      autoMultiSongScannedRef.current.delete(projectId);
    } finally {
      multiSongBusyRef.current = false;
      setMultiSongBusy(false);
      setMultiSongStage('');
    }
  }, [activeProject, loadActiveAudioForAgent, multiSongBusy, pushHistory, showToast, updateActiveProject]);
  const handleDetectSongsInAudioRef = useRef(handleDetectSongsInAudio);
  handleDetectSongsInAudioRef.current = handleDetectSongsInAudio;

  const handleAiFindAndSync = useCallback(
    async (override?: SongRunOverride) => {
      if (!activeProject || songAgentBusy) return;
      const projectId = activeProject.id;
      setSongAgentBusy(true);
      try {
        setSongAgentStage('Preparing audio…');
        const audio = await loadActiveAudioForAgent();

        // 1 + 2: identify the song and find its confirmed lyrics
        const typedTitle = (override?.title ?? activeProject.title ?? '').trim();
        const typedArtist = (override?.artist ?? activeProject.artist ?? '').trim();
        const titleHint = /^untitled track$/i.test(typedTitle) ? '' : typedTitle;
        const artistHint = /^unknown artist$/i.test(typedArtist) ? '' : typedArtist;
        setSongAgentStage('Listening to the song…');
        const projectLyricsText = lyricsTextForSync(activeProject.lyrics.filter((l) => l.text && l.text.trim()));
        // Stage 1 starts with Shazam: fingerprints of the decoded audio (tiny; the audio itself is not sent to Shazam)
        const shazamSamples =
          audio.audioBuffer && (identifyOrder(songProviderPrefs).includes('shazam') || lyricsOrder(songProviderPrefs).includes('shazam')) && !override?.title ? await shazamSamplesFromAudioBuffer(audio.audioBuffer) : [];
        const found = await identifySong({
          shazamSamples,
          providerPrefs: songProviderPrefs,
          lyricsUrl: override?.lyricsUrl,
          audio: audio.blob,
          durationSec: audio.durationSec,
          fileName: activeProject.sourceFileName || undefined,
          titleHint,
          artistHint,
          languageHint: activeProject.language || undefined,
          // the lyrics already there are searched with too
          existingLyrics: projectLyricsText || undefined,
          onStage: (_stage, label) => {
            if (label) setSongAgentStage(label);
          },
        });
        let lrclib = found.lrclib;
        let confirmed = found.confirmed;
        let confidence: IdConfidence = found.identity?.confidence || (found.confirmed ? 'verified' : 'low');
        let lyricScore = found.lyricScore;
        let verifiedText = found.verifiedLyrics?.plainLyrics || '';
        let verifiedSource = found.verification.source || (found.verifiedLyrics ? found.verifiedLyrics.source : undefined);
        if (override?.lrclibId) {
          // The user picked a specific match: use exactly that track.
          const picked = await fetchLrclibTrack(override.lrclibId);
          if (picked) {
            lrclib = picked;
            const summary = found.candidates.find((c) => c.id === override.lrclibId);
            lyricScore = summary?.lyricScore ?? null;
            confirmed = true;
            confidence = 'verified';
            verifiedText = picked.plainLyrics || '';
            verifiedSource = 'LRCLIB';
          }
        }
        // Never blank: the agent always names the song (verified, likely, or a low-confidence best guess).
        const songTitle = (override?.lrclibId ? lrclib?.trackName : '') || found.identity?.title || lrclib?.trackName || found.song?.title || titleHint || activeProject.title;
        const songArtist = (override?.lrclibId ? lrclib?.artistName : '') || (found.identity ? found.identity.artist : '') || lrclib?.artistName || found.song?.artist || artistHint || activeProject.artist;
        // Official words for correcting what was heard: the verified song's lyrics, or (likely) the published form of the heard lines.
        const officialText = confidence !== 'low' ? verifiedText || found.officialLyrics?.text || '' : '';
        const verificationLine = describeIdentity({ title: songTitle, artist: songArtist, confidence });
        // Lyric quality gate (2026-12-24): a listen that came back as "[Music]", "♪", a caption or one
        // repeated word is not a transcript. It no longer replaces the real lyrics, cuts the official
        // lyrics down to nothing, or counts as the result.
        const heardUsable = (() => {
          const clean = cleanLyricsText(found.transcript || '');
          return assessLyricsText(clean).ok ? clean : '';
        })();
        const effortNow = loadSyncSettings().syncEffort;
        const effortTitle = EFFORT_TITLE[effortNow];
        const syncPrefs = loadSyncSettings();
        const effectiveDur = Math.max(activeProject.durationSec, audio.durationSec);
        const analysis = await analyzeBlobForSync(audio.blob);

        // Verified lyrics first (2026-12-24, the user: "when found verified lyrics it uses that instead
        // of generating its own lyrics and guessing"): the official words of the part this audio sings
        // are timed to the audio word by word (/api/refine-timing keeps every given word); the AI only
        // decides WHEN each word is sung. The transcript path below runs only when this cannot apply.
        const verifiedChoice =
          confirmed && verifiedText
            ? chooseVerifiedLines({
                official: verifiedText,
                heard: heardUsable,
                durationSec: audio.durationSec,
                officialDurationSec: lrclib?.duration ?? null,
                syncedLyrics: lrclib?.syncedLyrics ?? null,
                songSecAtClipStart: found.providers?.shazam?.songSecAtClipStart ?? null,
                speedHint: found.providers?.shazam?.speed ?? null,
              })
            : null;
        let verifiedTimed: Array<{ text?: string; section?: string; start?: number; end?: number; words?: Array<{ text?: string; start?: number; end?: number }> }> | null = null;
        let verifiedLrclib: LrclibPayload | null = null;
        if (verifiedChoice) {
          setSongAgentStage(`${verificationLine}: timing its ${verifiedChoice.lines.length} official lines to your audio…`);
          try {
            const form = new FormData();
            form.append('audio', audio.blob, 'track.wav');
            form.append('mimeType', audio.blob.type || 'audio/wav');
            form.append('lyricsText', verifiedChoice.lines.join('\n'));
            form.append('durationSec', String(audio.durationSec));
            form.append('fileName', activeProject.sourceFileName || 'track.wav');
            form.append('quality', 'precise');
            if (songTitle) form.append('titleHint', songTitle);
            if (songArtist) form.append('artistHint', songArtist);
            if (lrclib?.id) form.append('lrclibId', String(lrclib.id));
            const resp = await guardedFetch('/api/refine-timing', { method: 'POST', headers: { Accept: 'application/json', ...(await providerAuthHeaders().catch(() => ({}))) }, body: form });
            const data = (await resp.json().catch(() => null)) as { code?: string; result?: { lines?: Array<{ text?: string; start?: number; end?: number; words?: Array<{ text: string; start: number; end: number }> }> }; lrclib?: LrclibPayload | null } | null;
            if (resp.status === 402 || data?.code === 'billing') {
              console.info('Verified lyrics AI timing unavailable (credits depleted); continuing.');
            } else {
              const got = (data?.result?.lines || []).map((l) => ({ ...l, words: (l.words || []).map((w) => ({ text: String(w.text || ''), start: Number(w.start), end: Number(w.end) })) }));
              const enforced = resp.ok && got.length ? enforceOfficialWords(got, verifiedChoice.lines, effectiveDur) : null;
              if (enforced && assessTimedLyrics(enforced.lines, { durationSec: effectiveDur }).ok) {
                verifiedTimed = enforced.lines;
                verifiedLrclib = data?.lrclib || null;
              } else console.warn('Verified lyrics timing did not check out; listening to the audio instead.');
            }
          } catch (err) {
            console.warn('Verified lyrics timing skipped:', err instanceof Error ? err.message : String(err));
          }
        }
        if (!verifiedTimed) setSongAgentStage(`${verificationLine}. Syncing every line…`);

        // 3: transcribe + align lines and words to the audio (stream with automatic retry + unary fallback)
        const buildAgentForm = () => {
          const form = new FormData();
          form.append('audio', audio.blob, 'track.wav');
          form.append('mimeType', audio.blob.type || 'audio/wav');
          form.append('durationSec', String(audio.durationSec));
          form.append('fileName', activeProject.sourceFileName || 'track.wav');
          if (confirmed && songTitle) form.append('titleHint', songTitle);
          if (confirmed && songArtist) form.append('artistHint', songArtist);
          if (confirmed && lrclib?.id) form.append('lrclibId', String(lrclib.id));
          if (activeProject.language) form.append('languageHint', activeProject.language);
          // Words: the verified song's real lyrics when found; otherwise the agent's own transcript.
          // Only what is sung (2026-12-23). A placeholder listen ("[Music]") is never sent as the draft:
          // then the verified lyrics go as they are and the server cuts them with its own listen.
          const sungVerified = confirmed && verifiedText ? (heardUsable ? sungPartOfLyrics(verifiedText, heardUsable) || (verifiedChoice ? verifiedChoice.lines.join('\n') : null) : verifiedChoice ? verifiedChoice.lines.join('\n') : cleanLyricsText(verifiedText)) : null;
          const wording = sungVerified || heardUsable;
          if (wording) {
            form.append('existingLyrics', wording.slice(0, 15000));
            form.append('lyricsSource', sungVerified ? 'verified' : 'draft');
          }
          // Never let the sync step adopt a song name nobody verified.
          form.append('verifiedOnly', 'true');
          if (audio.energyHints) form.append('energyHints', audio.energyHints);
          form.append('quality', loadSyncSettings().quality);
          // the transcription model the user picked ("Free models first" when its key is missing)
          form.append('transcriptionModel', effectiveTranscriptionModel(songProviderPrefs, apiKeyAvailable || {}));
          form.append('allowGemini', geminiTranscriptionAllowed(songProviderPrefs) ? '1' : '0');
          return form;
        };

        type AgentEnv = { result?: { lines?: Array<{ text?: string; section?: string; start?: number; end?: number; words?: Array<{ text?: string; start?: number; end?: number }> }>; playbackSpeed?: number }; lrclib?: LrclibPayload | null };
        const runAgentUnary = async (): Promise<AgentEnv> => {
          setSongAgentStage('Switching to direct sync pass…');
          let lastUnaryErr: unknown;
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              const fb = await guardedFetch('/api/transcribe', {
                method: 'POST',
                headers: { Accept: 'application/json' },
                body: buildAgentForm(),
              });
              const fbCt = (fb.headers.get('content-type') || '').toLowerCase();
              if (fbCt.includes('text/html')) {
                throw new Error('Your session returned a web page instead of the sync API. Please refresh and try again.');
              }
              const payload = (await fb.json().catch(() => null)) as (AgentEnv & { error?: string }) | null;
              if (!fb.ok || !payload?.result) {
                const err = new Error(payload?.error || `AI sync failed (HTTP ${fb.status}).`);
                if (isRetryableHttpStatus(fb.status) && attempt < 2) {
                  lastUnaryErr = err;
                  await new Promise((r) => window.setTimeout(r, 900 * (attempt + 1)));
                  continue;
                }
                throw err;
              }
              return payload;
            } catch (err) {
              lastUnaryErr = err;
              if (isNetworkFetchError(err) && attempt < 2) {
                setSongAgentStage(`Reconnecting to sync service (${attempt + 2}/3)…`);
                await new Promise((r) => window.setTimeout(r, 900 * (attempt + 1)));
                continue;
              }
              throw err;
            }
          }
          throw lastUnaryErr;
        };
        // the free listeners (Groq / ElevenLabs / Deepgram / AssemblyAI / Whisper...) hear the whole song
        const freeListen = async (why: unknown): Promise<AgentEnv> => {
          if (!audio.audioBuffer) throw why;
          setSongAgentStage('The free models are listening to the whole song…');
          const free = await runAddMissingWords({
            lines: [],
            audioBuffer: audio.audioBuffer,
            durationSec: effectiveDur,
            vocalPhrases: undefined,
            fileName: activeProject.sourceFileName || 'track.wav',
            title: confirmed ? songTitle : '',
            artist: confirmed ? songArtist : '',
            officialLyrics: officialText || undefined,
            language: activeProject.language,
            mode: 'full',
            retries: 1,
            onStage: (l) => setSongAgentStage(`Free models: ${l.charAt(0).toLowerCase()}${l.slice(1)}`),
          });
          if (!free.wordsAdded) throw why;
          return { result: { lines: free.lines.map((l) => ({ text: l.text, start: l.start, end: l.end, words: l.words })) } };
        };
        const runAgentStream = async (): Promise<AgentEnv> => {
          const authHeaders = await providerAuthHeaders();
          const resp = await guardedFetch('/api/transcribe-stream', {
            method: 'POST',
            headers: { Accept: 'text/event-stream, application/json', ...authHeaders },
            body: buildAgentForm(),
          });
          if (!resp.ok) {
            const errCt = (resp.headers.get('content-type') || '').toLowerCase();
            if (isRetryableHttpStatus(resp.status) || errCt.includes('text/html') || resp.status === 404 || resp.status === 405) {
              const e = new Error(`stream HTTP ${resp.status}`);
              e.name = 'NonSseFallbackError';
              throw e;
            }
            const errPayload = (await resp.json().catch(() => ({}))) as { error?: string };
            throw new Error(errPayload.error || `AI sync failed (HTTP ${resp.status}).`);
          }
          return consumeTranscriptionStreamResponse(resp, (eventName, data) => {
            if (eventName === 'stage' && typeof data.label === 'string' && data.label) setSongAgentStage(data.label);
          });
        };

        let env: AgentEnv = {};
        let rawLines: NonNullable<NonNullable<AgentEnv['result']>['lines']> = [];
        if (verifiedTimed) {
          rawLines = verifiedTimed;
          env = { result: { lines: verifiedTimed }, lrclib: verifiedLrclib };
        } else {
          // Every listener in turn until one gives REAL lyrics (2026-12-24): the stream, the one-shot
          // request, then the free models. "[Music]" / one line of junk / far too few words for the
          // audio is a failed answer, not a result.
          const sungGuess = confirmed && verifiedText ? (heardUsable ? sungPartOfLyrics(verifiedText, heardUsable) : verifiedChoice?.lines.join('\n') || null) : null;
          const expectedWords = sungGuess ? sungGuess.split(/\s+/).filter(Boolean).length : undefined;
          const tries: Array<{ name: string; run: () => Promise<AgentEnv> }> = [
            { name: 'stream', run: runAgentStream },
            { name: 'direct', run: runAgentUnary },
            { name: 'free models', run: () => freeListen(new Error('no model heard the lyrics')) },
          ];
          let lastWhy = '';
          let lastErr: unknown = null;
          for (const t of tries) {
            try {
              const got = await t.run();
              const cleaned = cleanTimedLines(got.result?.lines || []);
              const verdict = assessTimedLyrics(cleaned, { durationSec: effectiveDur, expectedWords });
              if (verdict.ok) {
                env = got;
                rawLines = cleaned;
                break;
              }
              lastWhy = verdict.reason;
              console.warn(`Find & sync: the ${t.name} answer was not real lyrics (${verdict.reason}); trying the next listener.`);
              setSongAgentStage(`That listen gave ${verdict.reason}: asking another model…`);
              // keep the best partial answer in case nothing better comes
              if (cleaned.length && countLyricWords(cleaned) > countLyricWords(rawLines)) {
                env = got;
                rawLines = cleaned;
              }
            } catch (err) {
              lastErr = err;
              lastWhy = err instanceof Error ? err.message : String(err);
            }
          }
          if (!assessTimedLyrics(rawLines, { durationSec: effectiveDur, expectedWords }).ok) {
            // the song's own synced lyrics (verified song) are better than a failed listen
            const lrc = confirmed ? lrclib?.syncedLyrics || '' : '';
            const fromLrc = lrc
              ? parseSyncedLrc(lrc)
                  .filter((e, i, all) => e.text && cleanLyricsText(e.text) && e.time < effectiveDur && all.indexOf(e) === i)
                  .map((e, i, all) => ({ text: cleanLyricsText(e.text), start: e.time, end: Math.max(e.time + 0.3, Math.min(effectiveDur, all[i + 1] ? all[i + 1].time : e.time + 4, e.time + 8)) }))
              : [];
            if (fromLrc.length && assessTimedLyrics(fromLrc as typeof rawLines, { durationSec: effectiveDur }).ok && (!verifiedChoice || verifiedChoice.how === 'whole-song')) {
              rawLines = fromLrc as typeof rawLines;
              env = { result: { lines: rawLines }, lrclib: lrclib || null };
              setSongAgentStage('Using the song’s published line timing…');
            } else if (!rawLines.length || !assessTimedLyrics(rawLines).ok) {
              if (lastErr && !lastWhy) throw lastErr;
              throw new Error(`${songTitle ? `Found "${songTitle}", but n` : 'N'}o model could hear its lyrics (${lastWhy || 'no sung words'}). Your lyrics were not changed.`);
            }
          }
        }
        if (rawLines.length === 0) throw new Error('The AI could not hear any sung lyrics in this audio.');
        // only the sung part of the official lyrics corrects / anchors these lines (2026-12-23)
        const heardText = heardUsable || rawLines.map((l) => String(l.text || '')).join('\n');
        const sungReference = verifiedChoice ? verifiedChoice.lines.join('\n') : confirmed && verifiedText ? sungPartOfLyrics(verifiedText, heardText) : null;
        const sungOfficial = verifiedChoice ? sungReference : officialText ? sungPartOfLyrics(officialText, heardText) : null;

        // 4: repair + LRCLIB anchors with tempo detection for sped-up / slowed edits
        setSongAgentStage('Anchoring lines to the real song timing…');
        const withOfficial = finalizeWithOfficialLyrics(
          {
            rawLines,
            durationSec: effectiveDur,
            lrclib: (confirmed ? lrclib : null) || env.lrclib || null,
            referenceText: sungReference,
            officialText: sungOfficial,
            speedHint: env.result?.playbackSpeed ?? null,
            analysis,
            // the reveal lead is applied once, after the timing passes below
            revealLeadMs: 0,
          },
          (ls, text) => mergeOfficialIntoTimedLines(ls as Parameters<typeof mergeOfficialIntoTimedLines>[0], text)
        );
        const finalized = withOfficial.result;
        // far more words than were heard: the song's other lines got crammed in - keep what was heard
        if (!verifiedTimed && grewPastHeard(rawLines, finalized.lines)) {
          finalized.lines = normalizeLyricLines(sungOfficial ? mergeOfficialIntoTimedLines(rawLines as Parameters<typeof mergeOfficialIntoTimedLines>[0], sungOfficial).lines : rawLines, effectiveDur);
        }
        let correctedLines = withOfficial.correctedLines || finalized.report.reconcile?.wordsRespelled || 0;
        if (finalized.lines.length === 0) throw new Error('The AI returned no usable lyric timing.');
        // Verified song: the words are exactly the official ones, whatever the listen heard.
        const officialSung = sungReference ? officialLines(sungReference) : [];
        const useOfficialWords = (ls: LyricLine[]): LyricLine[] => {
          if (officialSung.length < 2 || readsAsOfficial(ls, officialSung)) return ls;
          const e = enforceOfficialWords(ls, officialSung, effectiveDur);
          if (!e) return ls;
          correctedLines = Math.max(correctedLines, e.respelled);
          return normalizeLyricLines(e.lines, effectiveDur);
        };
        if (verifiedTimed || (officialSung.length >= 2 && confirmed)) finalized.lines = useOfficialWords(finalized.lines as LyricLine[]);
        // official words only when they really are on the lines now (a mapping that did not match keeps the heard words)
        const wordsAreOfficial = officialSung.length >= 2 && readsAsOfficial(finalized.lines, officialSung);

        // 5: accuracy + timing on by default (2026-12-24): the same deep sync + precision pass as
        // Improve sync, at the effort picked in Sync settings (Normal / Powerful / Ultra Max).
        // Verified words: timing only. Heard words: the models' vote also corrects misheard words.
        {
          const polished = await polishLyrics({
            lines: finalized.lines as LyricLine[],
            audio: audio.blob,
            audioBuffer: audio.audioBuffer,
            durationSec: effectiveDur,
            fileName: activeProject.sourceFileName || 'track.wav',
            title: confirmed ? songTitle : '',
            artist: confirmed ? songArtist : '',
            lrclibId: confirmed ? lrclib?.id : undefined,
            referenceText: sungOfficial || null,
            keepWords: wordsAreOfficial,
            effort: effortNow,
            onStage: (l) => setSongAgentStage(`${effortTitle}: ${l.charAt(0).toLowerCase()}${l.slice(1)}`),
          });
          let next = normalizeLyricLines(polished.lines, effectiveDur);
          if (wordsAreOfficial) next = useOfficialWords(next);
          // never trade real lyrics for a worse answer
          if (assessTimedLyrics(next, { durationSec: effectiveDur }).ok && countLyricWords(next) >= countLyricWords(finalized.lines) * 0.7) finalized.lines = next;
        }
        // finish to the end: lyrics that stop part-way get the rest from every model (2026-12-23).
        // Not for verified words (they are the official lyrics of the sung part already).
        if (!wordsAreOfficial) {
          const done = await completeLyricsToEnd(projectId, finalized.lines as LyricLine[], audio, effectiveDur, { title: songTitle, artist: songArtist, fileName: activeProject.sourceFileName, language: activeProject.language }, (l) => setSongAgentStage(l));
          if (done.wordsAdded) finalized.lines = done.lines;
        }
        finalized.lines = cleanLyricLinesBrackets(cleanTimedLines(finalized.lines as LyricLine[]));
        if (syncPrefs.revealLeadMs) finalized.lines = applyRevealLead(finalized.lines as LyricLine[], syncPrefs.revealLeadMs, effectiveDur);
        if (!assessTimedLyrics(finalized.lines, { durationSec: effectiveDur }).ok && !assessTimedLyrics(finalized.lines).ok) {
          throw new Error(`${songTitle ? `Found "${songTitle}", but t` : 'T'}he lyrics could not be heard clearly enough. Your lyrics were not changed.`);
        }

        // the same last stage as every import (2026-12-27: this editor path never pinned): find the song
        // for sure, pin its official lyrics on the timing above, auto-review; the reason shows when it can't
        let pinStatusNote = '';
        try {
          setSongAgentStage('Checking the song and pinning its official lyrics…');
          const before = finalized.lines as LyricLine[];
          const pin = await runPinStage({
            fetchFn: (url, init) => guardedFetch(url, init),
            lines: before,
            heardLines: before,
            heardText: found.transcript || '',
            durationSec: effectiveDur,
            fileName: activeProject.sourceFileName || '',
            titleHint: override?.title || undefined,
            artistHint: override?.artist || undefined,
            shazamSamples,
            pipelineSong: songTitle ? { title: songTitle, artist: songArtist, confidence: confidence === 'verified' ? 0.9 : confidence === 'likely' ? 0.65 : 0.3 } : null,
            wordsAreOfficial,
            officialText: sungOfficial || null,
            analysis,
            parseFileName: parseSongHintFromFileName,
            newId: () => createSafeId('line'),
            onStage: (l) => setSongAgentStage(l),
          });
          if (pin.lines.length && assessTimedLyrics(pin.lines, { durationSec: effectiveDur }).ok) finalized.lines = pin.lines;
          saveAutoReview(projectId, { note: pin.review.note, count: pin.review.count, song: pin.song, before, savedAt: Date.now(), status: pin.status });
          pinStatusNote = pin.status;
          console.info(`Song pin (Find & sync): ${pin.status}`);
        } catch (err) {
          console.warn('Song pin (Find & sync) skipped:', err instanceof Error ? err.message : String(err));
        }

        pushHistory();
        clearedProjectIdsRef.current.delete(projectId);
        updateActiveProject((p) => ({
          ...p,
          lyrics: finalized.lines,
          // Fill the song name: always when verified / likely; a low-confidence guess only fills a blank / default name.
          ...(songTitle && (confidence !== 'low' || isDefaultTitle(p.title)) ? { title: songTitle.slice(0, 160) } : {}),
          ...(songArtist && (confidence !== 'low' || isDefaultArtist(p.artist)) ? { artist: songArtist.slice(0, 160) } : {}),
          ...(confirmed && lrclib?.albumName && !p.album ? { album: String(lrclib.albumName).slice(0, 160) } : {}),
        }));
        setAppliedRevealLead(projectId, syncPrefs.revealLeadMs);

        // 5: remember and show what it found
        const info: SongMatchInfo = {
          title: songTitle || '',
          artist: songArtist || '',
          source: override?.lrclibId ? 'your pick' : found.song?.source || 'audio',
          confirmed,
          lyricScore,
          lrclibId: lrclib?.id,
          hasSynced: Boolean(lrclib?.syncedLyrics),
          verifiedSource: confirmed ? verifiedSource : undefined,
          confidence,
          note: found.identity?.note,
          matchedLines: found.identity?.matchedLines?.slice(0, 6),
          sources: found.sources.slice(0, 8),
          correctedLines,
          officialSource: officialText ? verifiedSource || found.officialLyrics?.source : undefined,
          speed: finalized.report.speed ?? null,
          anchoredLines: finalized.report.lrcAnchoredLines,
          candidates: found.candidates,
          ...providerMatchFields(found),
          updatedAt: Date.now(),
        };
        saveSongMatch(projectId, info);
        setSongMatch(info);
        // Long audio: listen across the whole file in the background to see whether it holds more
        // than one song (never blocks the result above). Runs again for a file that only has one
        // saved part (or none): a single song saved earlier must not stop the check.
        if (audio.durationSec >= 30 && (activeProject.songSections?.length ?? 0) <= 1 && !autoMultiSongScannedRef.current.has(projectId)) {
          autoMultiSongScannedRef.current.add(projectId);
          window.setTimeout(() => {
            void handleDetectSongsInAudioRef.current();
          }, 1500);
        }
        showToast(
          `${verificationLine}${verifiedTimed ? ' · official lyrics, timed to your audio' : correctedLines ? ` · ${correctedLines} words corrected from the official lyrics` : ''} · ${finalized.lines.length} lines${
            confirmed && finalized.report.lrcAnchoredLines ? ` · ${finalized.report.lrcAnchoredLines} on LRCLIB timing` : ''
          }${pinStatusNote ? `\n${pinStatusNote}` : ''}`
        );
      } catch (err) {
        showToast(formatFetchErrorMessage(err, 'song agent'), 'error');
      } finally {
        setSongAgentBusy(false);
        setSongAgentStage('');
      }
    },
    [activeProject, apiKeyAvailable, handleDetectSongsInAudio, loadActiveAudioForAgent, pushHistory, showToast, songAgentBusy, songProviderPrefs, updateActiveProject]
  );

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
      const existingMedia = await loadLocalMediaBlob(target.id, target.mediaId);
      if (existingMedia?.blob) {
        const existingKey = await audioKey(existingMedia.blob).catch(() => '');
        const decision = decideAudioBlob({
          projectKey: target.audioKey,
          blobKey: existingKey,
          source: existingMedia.fromMediaAlias ? 'alias' : 'project',
        });
        // The copy gets the song only when the local bytes really are the original's song.
        if (decision.accept && existingKey) {
          await saveLocalMediaBlob(copy.id, existingMedia.blob, existingMedia.mimeType);
          copy.audioKey = existingKey;
          setStoredMediaIds((prev) => new Set(prev).add(copy.id));
        }
      }
      setProjects((list) => [copy, ...list]);
      if (user) {
        void saveCloudProject(user.uid, copy).catch((err) => queueProjectSave(user.uid, copy.id, err));
      }
      showToast(`Duplicated "${target.title}"`);
    },
    [projects, showToast, user]
  );

  const handleDeleteProject = useCallback(
    async (id: string) => {
      if (!user) return;
      const deleting = projects.find((p) => p.id === id);
      // Deleting a project forgets its audio, so the same file can be uploaded again.
      forgetAudioUploadsForProject(user.uid, id, deleting?.audioKey);
      const remaining = projects.filter((p) => p.id !== id);
      if (remaining.length === 0) {
        const fresh = createDemoProject(user.uid);
        setProjects([fresh]);
        setActiveProjectId(fresh.id);
        writeLocalProjectsSnapshot([fresh], fresh.id, user.uid);
      } else {
        let nextList = remaining;
        if (activeProjectId === id && prefsRef.current.currentStylePinned) {
          const fallback = remaining[0];
          const applied = applyCurrentStyle(fallback, prefsRef.current.defaultStyle);
          if (applied !== fallback) {
            nextList = remaining.map((p) => (p.id === fallback.id ? { ...applied, updatedAt: Date.now() } : p));
            dirtyProjectIdsRef.current.add(fallback.id);
          }
        }
        setProjects(nextList);
        const nextActive = activeProjectId === id ? remaining[0].id : activeProjectId;
        if (activeProjectId === id) {
          openProject(remaining[0].id, nextList);
        }
        writeLocalProjectsSnapshot(nextList, nextActive, user.uid);
      }
      await deleteLocalMediaBlob(id);
      await deleteCloudProject(user.uid, id).catch(() => undefined);
      showToast('Project deleted');
    },
    [activeProjectId, openProject, projects, showToast, user, writeLocalProjectsSnapshot]
  );

  // ---- Batch uploads, settings for many videos, audio + timing files (Dec 2026) -------------

  /**
   * Saves a project made outside the Import window (a batch upload finishing, an imported audio +
   * timing file) WITHOUT opening it: audio on this device, the project in the list, then the same
   * background cloud save + shared audio as a normal import.
   */
  const saveProjectQuietly = useCallback(
    async (newProject: LyricProject, mediaBlob: Blob | null) => {
      const uid = userRef.current?.uid;
      if (!uid) throw new Error('Sign in with Google first to save songs.');
      clearedProjectIdsRef.current.delete(newProject.id);
      let project = normalizeLocalLoadedProject({ ...newProject, ownerId: uid, styleSettings: newProject.styleSettings ?? {} }, uid);
      let storedBlob: Blob | null = null;
      let storedKey = '';
      if (mediaBlob) {
        const media = ensurePlayableBlob(mediaBlob, mediaBlob.type || project.mediaMimeType, project.sourceFileName);
        storedBlob = media.blob;
        storedKey = await audioKey(storedBlob).catch(() => '');
        if (storedKey) {
          rememberAudioUpload(uid, {
            key: storedKey,
            name: project.sourceFileName || project.title,
            title: project.title,
            projectId: project.id,
          });
        }
        const epoch = bumpAudioEpoch(project.id);
        const savedLocally = await saveLocalMediaBlob(project.id, storedBlob, media.mimeType).catch(() => false);
        if (savedLocally) setStoredMediaIds((prev) => new Set(prev).add(project.id));
        project = {
          ...project,
          hasLocalAudio: savedLocally,
          mediaMimeType: media.mimeType,
          ...(storedKey ? { audioKey: storedKey } : {}),
        };
        // functional update: several batch songs can finish at the same moment
        setProjects((curr) => [project, ...curr.filter((p) => p.id !== project.id)]);
        setSyncState('saving');
        void (async () => {
          const stillSameSong = () => audioEpochOf(project.id) === epoch;
          let forCloud = project;
          if (storedBlob) {
            try {
              const linked = await shareProjectAsPublicSong(forCloud, storedBlob, uid, userRef.current?.displayName || 'Creator');
              if (!stillSameSong()) return;
              const live = projectsRef.current.find((p) => p.id === project.id) || forCloud;
              forCloud = {
                ...live,
                publicSongId: linked.publicSongId,
                mediaId: linked.mediaId,
                mediaMimeType: linked.mediaMimeType,
                ...(storedKey ? { audioKey: storedKey } : {}),
                hasLocalAudio: true,
              };
              await saveLocalMediaBlob(forCloud.id, storedBlob, linked.mediaMimeType, linked.mediaId).catch(() => undefined);
              if (!stillSameSong()) return;
              projectsRef.current = projectsRef.current.map((item) => (item.id === forCloud.id ? forCloud : item));
              setProjects((curr) =>
                curr.map((item) =>
                  item.id === forCloud.id
                    ? {
                        ...item,
                        publicSongId: linked.publicSongId,
                        mediaId: linked.mediaId,
                        mediaMimeType: linked.mediaMimeType,
                        ...(storedKey ? { audioKey: storedKey } : {}),
                        hasLocalAudio: true,
                      }
                    : item
                )
              );
            } catch (err) {
              console.warn('Background public song upload skipped:', err);
            }
          }
          if (!stillSameSong()) return;
          try {
            const live = projectsRef.current.find((p) => p.id === project.id) || forCloud;
            await saveCloudProject(uid, live);
            setSyncState('saved');
          } catch (err) {
            queueProjectSave(uid, project.id, err);
            setSyncState(isCloudStorageMissing() ? 'local' : 'error');
          }
        })();
        return;
      }
      // functional update: several batch songs can finish at the same moment
      setProjects((curr) => [project, ...curr.filter((p) => p.id !== project.id)]);
      setSyncState('saving');
      void (async () => {
        try {
          const live = projectsRef.current.find((p) => p.id === project.id) || project;
          await saveCloudProject(uid, live);
          setSyncState('saved');
        } catch (err) {
          queueProjectSave(uid, project.id, err);
          setSyncState(isCloudStorageMissing() ? 'local' : 'error');
        }
      })();
    },
    [audioEpochOf, bumpAudioEpoch, queueProjectSave, shareProjectAsPublicSong]
  );

  // The batch queue runs with this account (and waits while signed out).
  useEffect(() => {
    if (!user || !authReady) {
      attachBatchApp(null);
      return;
    }
    attachBatchApp({
      ownerId: user.uid,
      defaults: () => ({
        style: prefsRef.current.defaultStyle,
        aspectRatio: prefsRef.current.defaultAspectRatio,
        timingOffsetMs: prefsRef.current.defaultTimingOffsetMs,
      }),
      providerPrefs: () => resolveProviderPrefs(prefsRef.current.songProviders),
      apiKeyStatus: () => apiKeyAvailableRef.current,
      findProject: (id) => projectsRef.current.find((p) => p.id === id),
      saveProject: (project, blob) => saveProjectQuietly(project, blob),
    });
  }, [user, authReady, saveProjectQuietly]);

  /** Changes several (not necessarily open) projects and saves each of them. */
  const updateProjectsById = useCallback((ids: Iterable<string>, fn: (p: LyricProject) => LyricProject) => {
    const set = new Set(ids);
    const now = Date.now();
    for (const id of set) dirtyProjectIdsRef.current.add(id);
    setProjects((list) =>
      list.map((p) => {
        if (!set.has(p.id)) return p;
        const next = fn(p);
        return next === p ? p : { ...next, updatedAt: now };
      })
    );
  }, []);

  // Batch cards (2026-12-27): Undo the automatic pin + review, or pin the right song's lyrics.
  const handleUndoReview = useCallback(
    (projectId: string, itemId: string) => {
      const saved = loadAutoReview(projectId);
      if (!saved?.before?.length) {
        showToast('Nothing to undo for this song on this device');
        return;
      }
      updateProjectsById([projectId], (p) => ({ ...p, lyrics: saved.before }));
      const it = batchQueue().get(itemId);
      batchQueue().patchResult(itemId, { review: { count: it?.review?.count ?? saved.count, note: it?.review?.note ?? saved.note, undone: true }, lineCount: saved.before.length });
      showToast('Auto-review undone');
    },
    [showToast, updateProjectsById]
  );

  const handleCorrectSong = useCallback(
    async (projectId: string, itemId: string, title: string, artist: string) => {
      const proj = projectsRef.current.find((p) => p.id === projectId);
      if (!proj) throw new Error('Open the project once, then try again.');
      const res = await repinWithSong({ fetchFn: (u, i) => guardedFetch(u, i), projectId, current: proj.lyrics, durationSec: proj.durationSec, title, artist, newId: () => createSafeId('ln') });
      if (!res.song?.pinned) throw new Error(res.reference ? 'Found the lyrics, but they do not match what is sung here.' : 'No lyrics found for that song on the free lyric sites.');
      updateProjectsById([projectId], (p) => ({ ...p, title: title.slice(0, 160), artist: (artist || p.artist).slice(0, 160), lyrics: res.lines }));
      saveAutoReview(projectId, { note: res.review.note, count: res.review.count, song: res.song, before: res.before, savedAt: Date.now() });
      batchQueue().patchResult(itemId, {
        title,
        artist: artist || proj.artist,
        lineCount: res.lines.length,
        song: { title: res.song.title, artist: res.song.artist, confidence: res.song.confidence, signals: res.song.signals, lyricsSource: res.song.lyricsSource, pinned: res.song.pinned, section: res.song.section, sectionChoices: res.song.sectionChoices },
        review: { count: res.review.count, note: res.review.note },
      });
      showToast(`Pinned the lyrics of “${title}”`);
    },
    [showToast, updateProjectsById]
  );

  const handleTranslateProjects = useCallback(
    async (projectIds: string[], cfg: LyricsTranslateSettings): Promise<string> => {
      let n = 0;
      let failed = 0;
      for (const id of projectIds) {
        const proj = projectsRef.current.find((p) => p.id === id);
        if (!proj) continue;
        try {
          const r = await applyTranslation(proj, cfg, (u, i) => guardedFetch(u, i));
          updateProjectsById([id], (p) => ({ ...p, style: { ...p.style, lyricsTranslate: { ...cfg } }, lyrics: mergeTranslations(p.lyrics, r.project.lyrics) }));
          n++;
        } catch {
          updateProjectsById([id], (p) => ({ ...p, style: { ...p.style, lyricsTranslate: { ...cfg } } }));
          failed++;
        }
      }
      return cfg.on ? `Translation on for ${n} ${n === 1 ? 'video' : 'videos'}${failed ? ` (${failed} could not be translated right now)` : ''}.` : `Translation off for ${projectIds.length} ${projectIds.length === 1 ? 'video' : 'videos'}.`;
    },
    [updateProjectsById]
  );

  // "Wrong section?" on a batch card: the lyrics of the picked place in the song, on the heard timing
  const handlePickSection = useCallback(
    async (projectId: string, itemId: string, choice: { songSecAtClipStart: number; speed: number }) => {
      const proj = projectsRef.current.find((p) => p.id === projectId);
      if (!proj) throw new Error('Open the project once, then try again.');
      const saved = loadAutoReview(projectId);
      const title = saved?.song?.title || proj.title;
      const artist = saved?.song?.artist || proj.artist;
      const res = await repinAtSection({ fetchFn: (u: string, i?: RequestInit) => guardedFetch(u, i), projectId, current: proj.lyrics, durationSec: proj.durationSec, title, artist, section: choice, newId: () => createSafeId('ln') });
      if (!res.song?.pinned) throw new Error('Those lyrics could not be placed here.');
      updateProjectsById([projectId], (p) => ({ ...p, lyrics: res.lines }));
      saveAutoReview(projectId, { note: res.review.note, count: res.review.count, song: res.song, before: res.before, savedAt: Date.now(), status: res.status });
      batchQueue().patchResult(itemId, {
        lineCount: res.lines.length,
        song: { title: res.song.title, artist: res.song.artist, confidence: res.song.confidence, signals: res.song.signals, lyricsSource: res.song.lyricsSource, pinned: res.song.pinned, section: res.song.section, sectionChoices: res.song.sectionChoices },
        review: { count: res.review.count, note: res.review.note },
      });
      showToast(`Lyrics from ${res.song.section ? `${Math.floor(res.song.section.fromSec / 60)}:${String(Math.round(res.song.section.fromSec % 60)).padStart(2, '0')}` : 'the picked part'} of the song`);
    },
    [showToast, updateProjectsById]
  );

  const handleApplyStylesToProjects = useCallback(
    (choice: Map<string, LyricAnimationStyle>) => {
      updateProjectsById(choice.keys(), (p) => applyStyle(p, choice.get(p.id)!));
      showToast(`Style set on ${choice.size} ${choice.size === 1 ? 'video' : 'videos'}`);
    },
    [showToast, updateProjectsById]
  );

  const handleCopySettingsToProjects = useCallback(
    (fromProjectId: string, toProjectIds: string[], groups: SettingsGroupId[]) => {
      const from = projectsRef.current.find((p) => p.id === fromProjectId);
      if (!from) return;
      updateProjectsById(
        toProjectIds.filter((id) => id !== fromProjectId),
        (p) => copySettings(from, p, groups)
      );
    },
    [updateProjectsById]
  );

  /** Adds finished videos to the background export queue (each in its own style, the default size). */
  const handleExportProjects = useCallback(
    async (ids: string[]) => {
      const q = exportQueue();
      q.primeNotifications();
      const res = prefsRef.current.defaultExportResolution;
      const fps = prefsRef.current.defaultExportFps;
      const items: EnqueueItem[] = [];
      let silent = 0;
      for (const id of ids) {
        const project = projectsRef.current.find((p) => p.id === id);
        if (!project) continue;
        const snap = variantSnapshot(project, { style: null, aspectRatio: project.aspectRatio });
        const media = await captureMedia(project, null, null, false);
        if (!media.song) silent++;
        items.push({
          snapshot: snap,
          settings: { aspectRatio: project.aspectRatio, resolution: res, fps, qualityPct: DEFAULT_EXPORT_QUALITY_PCT, videoBitrateBps: videoBitrate(res, fps) },
          styleLabel: styleLabelOf(snap.style.animationStyle),
          nameWithStyle: false,
          thumbnail: makeThumbnail(snap, null),
          blobs: await blobsForSnapshot(snap, media, new Map()),
        });
      }
      if (!items.length) return;
      try {
        await q.add(items, { front: false });
        showToast(`${items.length} ${items.length === 1 ? 'video' : 'videos'} added to the export queue${silent ? ` (${silent} without a song file)` : ''}`);
      } catch (err) {
        showToast(err instanceof Error ? `Could not add to the export queue: ${err.message}` : 'Could not add to the export queue', 'error');
      }
    },
    [showToast]
  );

  /** "Publish audio + timing": one file with the song and its synced lyrics (and its look). */
  const handlePublishBundle = useCallback(
    async (id: string) => {
      const project = projectsRef.current.find((p) => p.id === id);
      if (!project) return;
      try {
        const { blob } = await resolveSongBlob(project, null);
        const bundle = await buildBundle(project, blob ? { blob, fileName: project.sourceFileName } : null);
        const name = bundleFileName(project.title);
        const file = new File([serializeBundle(bundle)], name, { type: 'application/json' });
        await saveOrShareFile(file);
        showToast(bundle.audio ? `"${project.title}" saved as audio + timing (${name})` : `"${project.title}" saved as timing only (no audio on this device)`);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        showToast(err instanceof Error ? err.message : 'Could not make the audio + timing file', 'error');
      }
    },
    [showToast]
  );

  const handleImportBundle = useCallback(
    async (file: File) => {
      const parsed = parseBundle(await file.text());
      if (!parsed.ok) {
        showToast(parsed.error, 'error');
        return;
      }
      const uid = userRef.current?.uid;
      if (!uid) return;
      const project = bundleToProject(parsed.bundle, { id: createSafeId('proj'), ownerId: uid, now: Date.now(), fallbackStyle: prefsRef.current.defaultStyle });
      const bundleAudio = bundleAudioBlob(parsed.bundle);
      if (bundleAudio) {
        const key = await audioKey(bundleAudio).catch(() => '');
        if (key) {
          const screened = findAudioDuplicates(
            [{ name: file.name || project.title, key }],
            loadAudioHistory(uid)
          );
          if (screened.duplicates.length) {
            showToast(describeDuplicateAudio(screened.duplicates) || 'That audio is already in your audio history.', 'error');
            return;
          }
        }
      }
      try {
        await saveProjectQuietly(project, bundleAudio);
        showToast(`Imported "${project.title}" with its timing${parsed.bundle.audio ? ' and audio' : ' (add its audio file when you open it)'}`);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Could not import that file', 'error');
      }
    },
    [saveProjectQuietly, showToast]
  );

  /** Files picked together in the Import window go to the batch queue. */
  const handleBatchFiles = useCallback(async (files: File[], opts: { syncEffort: SyncEffort; languageHint: string }) => {
    const r = await addFilesToBatch(
      files,
      { syncEffort: opts.syncEffort, languageHint: opts.languageHint },
      userRef.current?.uid
    );
    const note = describeSkippedFiles(r);
    if (note) showToast(note, r.added.length ? 'info' : 'error');
    setSection('batch');
  }, [showToast]);

  const handleClearAudioHistory = useCallback(() => {
    const uid = userRef.current?.uid;
    if (uid) clearAudioHistory(uid);
    showToast('Audio history cleared — you can upload those audio files again');
  }, [showToast]);

  const batchState = useBatchState();
  const batchLine = useMemo(() => {
    const s = summarizeBatch(batchState.items);
    if (s.running + s.waiting === 0) return null;
    return `Batch upload: ${s.done} of ${s.total} done · ${s.running} working${s.failed ? ` · ${s.failed} failed` : ''}`;
  }, [batchState.items]);

  const handleSignIn = useCallback(async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
      showToast('Signed in with Google — studio unlocked');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sign-in cancelled.';
      if (!/popup-closed-by-user/i.test(msg)) {
        setAuthError(msg);
        showToast(msg, 'error');
      }
    } finally {
      setSigningIn(false);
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

  // ---------------------------------------------------------------------------------------------
  // AI Resync: the AI listens to the whole song and edits the lyric sheet like a human would (fixes
  // missing / misheard words, re-times every word and line), then the sync pipeline reconciles it
  // with the real lyrics and LRCLIB timing. Locked lines (and, for a one-line run, every other
  // line) stay exactly as they are. Applied as ONE undo step.
  // ---------------------------------------------------------------------------------------------
  const [aiResyncBusy, setAiResyncBusy] = useState(false);
  const [aiResyncStage, setAiResyncStage] = useState('');
  const [aiResyncProgress, setAiResyncProgress] = useState(0);

  const handleToggleLineLock = useCallback(
    (id: string) => {
      pushHistory();
      updateActiveProject((p) => ({
        ...p,
        lyrics: p.lyrics.map((ln) => {
          if (ln.id !== id) return ln;
          const { locked, ...rest } = ln;
          return locked ? rest : { ...rest, locked: true };
        }),
      }));
    },
    [pushHistory, updateActiveProject]
  );

  const handleAiResync = useCallback(
    async (scopeLineId?: string) => {
      if (!activeProject || aiResyncBusy || songAgentBusy || isRefining) return;
      const projectId = activeProject.id;
      const before = activeProject.lyrics;
      if (before.length === 0) return;
      setAiResyncBusy(true);
      setAiResyncProgress(0.05);
      setAiResyncStage('Preparing the audio…');
      // The server pass has no progress events: creep the bar towards 85 % while the AI works.
      let creep: number | undefined;
      try {
        const audio = await loadActiveAudioForAgent();
        const known = loadSongMatch(projectId);
        const form = new FormData();
        form.append('audio', audio.blob, 'track.wav');
        form.append('mimeType', audio.blob.type || 'audio/wav');
        form.append('durationSec', String(audio.durationSec));
        form.append('fileName', activeProject.sourceFileName || 'track.wav');
        const title = known?.confirmed ? known.title : activeProject.title;
        const artist = known?.confirmed ? known.artist : activeProject.artist;
        if (title && !/^untitled track$/i.test(title)) form.append('titleHint', title);
        if (artist && !/^unknown artist$/i.test(artist)) form.append('artistHint', artist);
        if (known?.confirmed && known.lrclibId) form.append('lrclibId', String(known.lrclibId));
        form.append(
          'linesJson',
          JSON.stringify(
            before.map((l) => ({
              text: l.text,
              start: l.start,
              end: l.end,
              locked: Boolean(l.locked) || Boolean(scopeLineId && l.id !== scopeLineId),
              focus: scopeLineId ? l.id === scopeLineId : false,
            }))
          )
        );
        setAiResyncProgress(0.12);
        setAiResyncStage(scopeLineId ? 'Listening to this line and its neighbours…' : 'Listening to every word of the song…');
        const stages = ['Fixing missing and misheard words…', 'Timing every word against the vocals…', 'Checking every line by ear…'];
        let tick = 0;
        creep = window.setInterval(() => {
          tick++;
          setAiResyncProgress((p) => Math.min(0.85, p + (0.85 - p) * 0.06));
          if (tick % 6 === 0) setAiResyncStage(stages[Math.min(stages.length - 1, Math.floor(tick / 6) - 1)]);
        }, 1000);
        const analysisPromise = analyzeBlobForSync(audio.blob);

        let payload: { error?: string; result?: { lines?: unknown[]; playbackSpeed?: number }; lrclib?: LrclibPayload | null } = {};
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const resp = await guardedFetch('/api/ai-resync', { method: 'POST', headers: { Accept: 'application/json' }, body: form });
            const ct = (resp.headers.get('content-type') || '').toLowerCase();
            if (ct.includes('text/html')) throw new Error('Your session returned a web page instead of the sync API. Please refresh and try again.');
            payload = (await resp.json().catch(() => ({}))) as typeof payload;
            if (!resp.ok || !payload.result?.lines) {
              const err = new Error(payload.error || `AI Resync failed (HTTP ${resp.status}).`);
              if (isRetryableHttpStatus(resp.status) && attempt < 2) {
                await new Promise((r) => window.setTimeout(r, 900 * (attempt + 1)));
                continue;
              }
              throw err;
            }
            break;
          } catch (err) {
            if (isNetworkFetchError(err) && attempt < 2) {
              setAiResyncStage(`Reconnecting (${attempt + 2}/3)…`);
              await new Promise((r) => window.setTimeout(r, 900 * (attempt + 1)));
              continue;
            }
            throw err;
          }
        }
        if (!payload.result?.lines?.length) throw new Error('The AI could not hear any sung lyrics in this audio.');
        window.clearInterval(creep);
        creep = undefined;
        setAiResyncProgress(0.9);
        setAiResyncStage('Checking against the real lyrics and timing…');

        const syncPrefs = loadSyncSettings();
        const effectiveDur = Math.max(activeProject.durationSec, audio.durationSec);
        const finalized = finalizeSyncV3({
          rawLines: payload.result.lines,
          durationSec: effectiveDur,
          lrclib: payload.lrclib || null,
          // whole song: the project's own words restore anything the AI skipped
          referenceText: scopeLineId ? null : lyricsTextForSync(before),
          speedHint: payload.result.playbackSpeed ?? known?.speed ?? null,
          analysis: await analysisPromise,
          revealLeadMs: syncPrefs.revealLeadMs,
          previousLines: before,
        });
        if (finalized.lines.length === 0) throw new Error('The AI returned no usable lyric timing.');
        const merged = mergeWithLockedLines(before, finalized.lines, {
          durationSec: effectiveDur,
          scopeIds: scopeLineId ? [scopeLineId] : null,
        });
        let nextLyrics = normalizeLyricLines(merged.lines, effectiveDur);
        // pinned official lyrics: the AI only re-times them (it never brings back non-official words)
        const pinnedOfficial = hasPinnedOfficialLyrics(loadAutoReview(projectId), before);
        if (pinnedOfficial) {
          const guarded = retimeKeepingText(before, nextLyrics, { durationSec: effectiveDur });
          if (!guarded.report.applied) {
            showToast(`AI Resync: ${describeRetime(guarded.report)}. The pinned official lyrics were not changed.`, guarded.report.reason === 'unchanged' ? 'info' : 'error');
            return;
          }
          nextLyrics = guarded.lines;
        }
        // finish to the end: lyrics that stop part-way get the rest from every model
        if (!scopeLineId && !pinnedOfficial) {
          const done = await completeLyricsToEnd(projectId, nextLyrics, audio, effectiveDur, { title: known?.title || activeProject.title, artist: known?.artist || activeProject.artist, fileName: activeProject.sourceFileName, language: activeProject.language }, (l) => setAiResyncStage(l));
          nextLyrics = done.lines;
        }
        nextLyrics = cleanLyricLinesBrackets(nextLyrics);
        if (wipesLyrics(before, nextLyrics)) throw new Error('The AI result would have removed most of your lyrics, so nothing was changed.');
        pushHistory(before);
        clearedProjectIdsRef.current.delete(projectId);
        updateActiveProject((p) => (p.id === projectId ? { ...p, lyrics: nextLyrics } : p));
        setAppliedRevealLead(projectId, syncPrefs.revealLeadMs);
        setAiResyncProgress(1);
        const rec = finalized.report.reconcile;
        const bits = [
          scopeLineId ? 'Line re-synced' : `${nextLyrics.length} lines re-synced`,
          rec?.applied && rec.wordsAdded ? `${rec.wordsAdded} missing ${rec.wordsAdded === 1 ? 'word' : 'words'} restored` : '',
          rec?.applied && rec.linesAdded ? `${rec.linesAdded} ${rec.linesAdded === 1 ? 'line' : 'lines'} added` : '',
          merged.report.fixedLines && !scopeLineId ? `${merged.report.fixedLines} locked kept` : '',
        ].filter(Boolean);
        showToast(`AI Resync: ${bits.join(' · ')} (Undo to go back)`);
        celebrate();
      } catch (err) {
        showToast(formatFetchErrorMessage(err, 'AI Resync'), 'error');
      } finally {
        if (creep !== undefined) window.clearInterval(creep);
        setAiResyncBusy(false);
        setAiResyncStage('');
        setAiResyncProgress(0);
      }
    },
    [activeProject, aiResyncBusy, isRefining, loadActiveAudioForAgent, pushHistory, showToast, songAgentBusy, updateActiveProject]
  );

  // ---------------------------------------------------------------------------------------------
  // Improve sync (2026-12-22): ~3x the work of a normal sync. Every timing source the server has a
  // key for times the whole song (Whisper models, Gemini Transcribe, two Gemini word passes on
  // different windows), the client votes per word and removes sections that run early / late, a
  // close-up pass re-times each line where the sources agree it is sung, then a final vote and
  // polish. Locked lines stay exactly. ONE undo step.
  // Dec 2026 (deep sync): also the vocal-focus audio, Groq without the lyrics prompt, the official
  // lyrics (lyric check: the words become exactly what is sung, in official spelling, when the
  // models clearly support it; skipped while any line is locked) and a weak-word onset snap.
  // ---------------------------------------------------------------------------------------------
  const [improveBusy, setImproveBusy] = useState(false);
  const [improveStage, setImproveStage] = useState('');
  const [improveProgress, setImproveProgress] = useState(0);
  const [improveSummary, setImproveSummary] = useState<{ projectId: string; text: string } | null>(null);

  const improveAbortRef = useRef<AbortController | null>(null);
  const handleCancelImprove = useCallback(() => improveAbortRef.current?.abort(), []);

  // Powerful / Ultra Max (reworked 2026-12-24): (1) deep sync - the AI models vote (more Gemini
  // passes on more audio windows for Ultra Max, see server /api/improve-sync `effort`); a run where
  // no AI source answers no longer stops here: (2) precision sync re-times every word against the
  // audio itself in the browser (src/utils/precisionSync.ts: Powerful 3 onset curves, Ultra Max 10+
  // curves x 3 prior widths). The result is always applied (one undo step) and the before / after is
  // shown ("moved 143 of 160 words, avg 82 ms"). Cancel stops it and keeps the lyrics as they were.
  const handleImproveSync = useCallback(async (effort: SyncEffort = 'powerful', target: ImproveTarget = 'all') => {
    if (!activeProject || improveBusy || aiResyncBusy || songAgentBusy || isRefining) return;
    const projectId = activeProject.id;
    const before = activeProject.lyrics;
    if (before.length === 0) return;
    const ctrl = new AbortController();
    improveAbortRef.current = ctrl;
    const title = `${EFFORT_TITLE[effort]} · ${IMPROVE_TARGET_LABELS[target].title}`;
    setImproveBusy(true);
    setImproveProgress(0.04);
    setImproveStage(`${title}: preparing the audio…`);
    const aborted = () => {
      if (ctrl.signal.aborted) throw new DOMException('Sync cancelled', 'AbortError');
    };
    try {
      const audio = await loadActiveAudioForAgent();
      aborted();
      const known = loadSongMatch(projectId);
      const effectiveDur = Math.max(activeProject.durationSec, audio.durationSec);
      const syncPrefs = loadSyncSettings();
      const songTitle = known?.confirmed ? known.title : activeProject.title;
      const songArtist = known?.confirmed ? known.artist : activeProject.artist;
      const hasLocked = before.some((l) => l.locked);
      // the AI vote and the audio work on sung times: take the lead already baked into the words out
      const appliedLead = getAppliedRevealLead(projectId);
      let lines: LyricLine[] = appliedLead ? applyRevealLead(before, -appliedLead, effectiveDur) : before;
      const notes: string[] = [];
      let aiSources: string[] = [];
      // verified song: its official lyrics are the words (only the part these lyrics / this audio sing)
      const official = known?.confirmed ? await fetchKnownOfficial(projectId) : '';
      const choice = official ? chooseVerifiedLines({ official, heard: before.map((l) => l.text).join('\n'), durationSec: effectiveDur }) : null;
      const officialSung = choice ? choice.lines : [];
      // 'All' and 'Timing' only move words in time: the user's lyrics text is never deleted or
      // replaced (2026-12-26: "it either removes all of the lyrics or just doesn't work at all").
      // Accuracy / Missing lines are the explicit word-editing targets (guarded against wiping).
      // pinned official lyrics (pin stage): every target only re-times them (no word edits / added lines)
      const pinnedOfficial = hasPinnedOfficialLyrics(loadAutoReview(projectId), before);
      const timingOnly = target === 'all' || target === 'timing' || pinnedOfficial;
      const doWords = target === 'words' && !pinnedOfficial;
      const doMissing = target === 'missing' && !pinnedOfficial;
      if (pinnedOfficial && (target === 'words' || target === 'missing')) notes.push('official lyrics pinned: words kept, timing only');
      const doTiming = timingOnly;
      const steps = [doWords, doMissing, doTiming].filter(Boolean).length;
      let step = 0;
      const progress = (p: number) => setImproveProgress((cur) => Math.max(cur, Math.min(0.95, 0.05 + ((step + p) / steps) * 0.9)));
      const stage = (l: string, p: number) => {
        setImproveStage(`${title}: ${l.charAt(0).toLowerCase()}${l.slice(1)}`);
        progress(p);
      };
      let wordsOfficial = officialSung.length >= 2 && readsAsOfficial(lines, officialSung);

      // 1. Accuracy: the official words (verified song), else the models' vote on what is sung
      if (doWords) {
        if (officialSung.length >= 2 && !wordsOfficial) {
          stage('Putting in the official lyrics…', 0.1);
          const e = enforceOfficialWords(lines, officialSung, effectiveDur);
          if (e) {
            lines = normalizeLyricLines(e.lines, effectiveDur);
            wordsOfficial = true;
            notes.push(e.respelled ? `${e.respelled} words set to the official lyrics` : 'words checked against the official lyrics');
          }
        }
        if (!wordsOfficial) {
          // no verified lyrics: every model listens and the vote fixes misheard words (lyric check +
          // text repair), with the song's likely published lyrics as a hint when there are any
          const out = await polishLyrics({
            lines,
            audio: audio.blob,
            audioBuffer: audio.audioBuffer,
            durationSec: effectiveDur,
            fileName: activeProject.sourceFileName || 'track.wav',
            title: songTitle,
            artist: songArtist,
            lrclibId: known?.lrclibId,
            referenceText: official ? sungPartOfLyrics(official, before.map((l) => l.text).join('\n')) : null,
            keepWords: false,
            skipPrecision: doTiming,
            effort,
            signal: ctrl.signal,
            onStage: stage,
          });
          lines = normalizeLyricLines(out.lines, effectiveDur);
          aiSources = out.aiSources;
          notes.push(out.aiSummary);
          // the vote just re-timed everything too: the timing step below only needs the audio pass
        } else if (wordsOfficial && !notes.length) notes.push('the words already match the official lyrics');
        step++;
      }
      aborted();
      // 2. Missing lines: sung stretches with no words (never for verified words: they are complete)
      if (doMissing) {
        if (wordsOfficial && choice?.how === 'whole-song') notes.push('no missing lines: the official lyrics are complete');
        else if (audio.audioBuffer) {
          const hints = (() => {
            try {
              return JSON.parse(audio.energyHints || '{}') as { vocalPhrases?: Array<{ start: number; end: number }> };
            } catch {
              return {};
            }
          })();
          const fill = await runAddMissingWords({
            lines,
            audioBuffer: audio.audioBuffer,
            durationSec: effectiveDur,
            vocalPhrases: hints.vocalPhrases,
            fileName: activeProject.sourceFileName || 'track.wav',
            title: songTitle,
            artist: songArtist,
            officialLyrics: official ? sungPartOfLyrics(official, lines.map((l) => l.text).join('\n')) || undefined : undefined,
            mode: 'full',
            maxSpans: effort === 'max' ? 24 : effort === 'powerful' ? 16 : 8,
            signal: ctrl.signal,
            onStage: (l, p) => stage(l, p),
          });
          let added = fill.wordsAdded;
          lines = normalizeLyricLines(fill.lines as LyricLine[], effectiveDur);
          const done = await completeLyricsToEnd(projectId, lines, audio, effectiveDur, { title: songTitle, artist: songArtist, fileName: activeProject.sourceFileName, language: activeProject.language }, (l) => stage(l, 0.9));
          if (done.wordsAdded) {
            lines = done.lines;
            added += done.wordsAdded;
          }
          notes.push(added ? `${added} missing ${added === 1 ? 'word' : 'words'} added` : 'no sung words were missing');
        }
        step++;
      }
      aborted();
      // 3. Timing: every model votes on WHEN each word is sung (the words stay), then the audio pass
      if (doTiming) {
        const out = await polishLyrics({
          lines,
          audio: audio.blob,
          audioBuffer: audio.audioBuffer,
          durationSec: effectiveDur,
          fileName: activeProject.sourceFileName || 'track.wav',
          title: songTitle,
          artist: songArtist,
          lrclibId: known?.lrclibId,
          keepWords: true,
          effort,
          signal: ctrl.signal,
          onStage: stage,
        });
        lines = normalizeLyricLines(out.lines, effectiveDur);
        aiSources = Array.from(new Set([...aiSources, ...out.aiSources]));
        notes.push(out.aiSummary, out.audioSummary);
        step++;
      }
      aborted();
      if (wordsOfficial && officialSung.length >= 2 && !readsAsOfficial(lines, officialSung)) {
        const e = enforceOfficialWords(lines, officialSung, effectiveDur);
        if (e) lines = normalizeLyricLines(e.lines, effectiveDur);
      }
      lines = cleanTimedLines(lines);
      setImproveProgress(0.96);
      const led = syncPrefs.revealLeadMs ? applyRevealLead(lines, syncPrefs.revealLeadMs, effectiveDur) : lines;
      // locked lines stay exactly as they were (words, timing and id)
      const candidate = cleanLyricLinesBrackets(hasLocked ? normalizeLyricLines(mergeWithLockedLines(before, led, { durationSec: effectiveDur }).lines as LyricLine[], effectiveDur) : normalizeLyricLines(led, effectiveDur));
      let nextLyrics: LyricLine[];
      let guardNote = '';
      if (timingOnly) {
        // the new timing goes onto the user's own lines, only where it matched (else old timing kept)
        const guarded = retimeKeepingText(before, candidate, { durationSec: effectiveDur });
        if (!guarded.report.applied) {
          const why = describeRetime(guarded.report);
          setImproveProgress(1);
          setImproveSummary({ projectId, text: `${title}: ${why}` });
          showToast(`${title}: ${why}. Your lyrics were not changed.`, guarded.report.reason === 'unchanged' ? 'info' : 'error');
          return;
        }
        nextLyrics = guarded.lines;
        guardNote = describeRetime(guarded.report);
      } else {
        if (wipesLyrics(before, candidate) || (!assessTimedLyrics(candidate).ok && assessTimedLyrics(before).ok)) {
          setImproveProgress(1);
          showToast(`${title}: the models' result would have removed most of your lyrics, so nothing was changed.`, 'error');
          return;
        }
        nextLyrics = candidate;
      }
      const change = timingChange(before, nextLyrics);
      pushHistory(before);
      clearedProjectIdsRef.current.delete(projectId);
      updateActiveProject((p) => (p.id === projectId ? { ...p, lyrics: nextLyrics } : p));
      setAppliedRevealLead(projectId, syncPrefs.revealLeadMs);
      setImproveProgress(1);
      const headline = `${title}: ${describeTimingChange(change)}${change.wordsChanged ? ' · words changed' : ''}`;
      setImproveSummary({ projectId, text: [headline, guardNote, ...notes.filter(Boolean)].filter(Boolean).join(' · ') + (aiSources.length ? ` (${aiSources.join(', ')})` : '') });
      showToast(`${headline} (Undo to go back)`);
      if (change.moved || change.wordsChanged) celebrate();
    } catch (err) {
      if (ctrl.signal.aborted || (err instanceof Error && err.name === 'AbortError')) showToast(`${title} cancelled: your lyrics were not changed.`);
      else showToast(formatFetchErrorMessage(err, 'Improve sync'), 'error');
    } finally {
      if (improveAbortRef.current === ctrl) improveAbortRef.current = null;
      setImproveBusy(false);
      setImproveStage('');
      setImproveProgress(0);
    }
  }, [activeProject, aiResyncBusy, improveBusy, isRefining, loadActiveAudioForAgent, pushHistory, showToast, songAgentBusy, updateActiveProject]);

  // Add missing words (2026-12-23): singing with no words gets them from every model at once.
  const [missingBusy, setMissingBusy] = useState(false);
  const [missingStage, setMissingStage] = useState('');
  const [missingProgress, setMissingProgress] = useState(0);
  const handleAddMissingWords = useCallback(async () => {
    if (!activeProject || missingBusy || improveBusy || aiResyncBusy || songAgentBusy || isRefining) return;
    const projectId = activeProject.id;
    const before = activeProject.lyrics;
    setMissingBusy(true);
    setMissingProgress(0.03);
    setMissingStage('Finding where words are missing…');
    try {
      const audio = await loadActiveAudioForAgent();
      if (!audio.audioBuffer) throw new Error('This project has no audio in this browser. Import the song first.');
      const known = loadSongMatch(projectId);
      let officialLyrics = '';
      if (known?.lrclibId && (known.confirmed || known.confidence === 'likely')) {
        try {
          const ctrl = new AbortController();
          const t = window.setTimeout(() => ctrl.abort(), 5000);
          const r = await fetch(`https://lrclib.net/api/get/${known.lrclibId}`, { signal: ctrl.signal });
          window.clearTimeout(t);
          const j = (await r.json().catch(() => null)) as { plainLyrics?: string | null } | null;
          // only the part these lyrics sing (never the whole song for a clip)
          officialLyrics = sungPartOfLyrics(String(j?.plainLyrics || ''), before.map((l) => l.text).join('\n')) || '';
        } catch {
          officialLyrics = '';
        }
      }
      const hints = (() => {
        try {
          return JSON.parse(audio.energyHints || '{}') as { vocalPhrases?: Array<{ start: number; end: number }> };
        } catch {
          return {};
        }
      })();
      const effectiveDur = Math.max(activeProject.durationSec, audio.durationSec);
      const outcome = await runAddMissingWords({
        lines: before,
        audioBuffer: audio.audioBuffer,
        durationSec: effectiveDur,
        vocalPhrases: hints.vocalPhrases,
        fileName: activeProject.sourceFileName || 'track.wav',
        title: known?.confirmed ? known.title : activeProject.title,
        artist: known?.confirmed ? known.artist : activeProject.artist,
        officialLyrics,
        mode: 'full',
        onStage: (label, p) => {
          setMissingStage(label);
          setMissingProgress((cur) => Math.max(cur, p));
        },
      });
      // then the parts where the lyrics still stop before the audio does are heard again (asked twice)
      {
        const done = await completeLyricsToEnd(projectId, normalizeLyricLines(outcome.lines as LyricLine[], effectiveDur), audio, effectiveDur, { title: known?.confirmed ? known.title : activeProject.title, artist: known?.confirmed ? known.artist : activeProject.artist, fileName: activeProject.sourceFileName, language: activeProject.language }, (l) => setMissingStage(l));
        if (done.wordsAdded) {
          outcome.lines = done.lines;
          outcome.wordsAdded += done.wordsAdded;
        }
      }
      if (!outcome.models.length && !outcome.wordsAdded) {
        throw new Error(`No model could listen right now${outcome.skipped.length ? ` (${outcome.skipped.slice(0, 3).join('; ')})` : ''}. Your lyrics were not changed.`);
      }
      if (!outcome.wordsAdded) {
        showToast(`Every model listened to the whole song (${outcome.models.join(', ')}): no sung words are missing from your lyrics.`);
        return;
      }
      const nextLyrics = cleanLyricLinesBrackets(normalizeLyricLines(outcome.lines as LyricLine[], effectiveDur));
      pushHistory(before);
      clearedProjectIdsRef.current.delete(projectId);
      updateActiveProject((p) => (p.id === projectId ? { ...p, lyrics: nextLyrics } : p));
      setMissingProgress(1);
      showToast(`Added ${outcome.wordsAdded} missing ${outcome.wordsAdded === 1 ? 'word' : 'words'}${outcome.linesAdded ? ` (${outcome.linesAdded} new ${outcome.linesAdded === 1 ? 'line' : 'lines'})` : ''} with ${outcome.models.join(', ') || 'the AI'} (Undo to go back)`);
    } catch (err) {
      showToast(formatFetchErrorMessage(err, 'Add missing words'), 'error');
    } finally {
      setMissingBusy(false);
      setMissingStage('');
      setMissingProgress(0);
    }
  }, [activeProject, aiResyncBusy, improveBusy, isRefining, loadActiveAudioForAgent, missingBusy, pushHistory, showToast, songAgentBusy, updateActiveProject]);

  // AI Review & Fix (Dec 2026, the user: "an AI that reviews the whole entire edit then automatically
  // decides what to add ... make sure I can see it work in action fixing everything"): the Lyrics
  // Review agent (/api/lyrics-review) streams every step; each fix is applied to the lyrics as it
  // happens and the preview jumps to it. One undo step for the whole review, plus Undo all / per fix.
  const [review, setReview] = useState<ReviewPanelState | null>(null);
  const [manualLyricsOpen, setManualLyricsOpen] = useState(false);
  const reviewAbortRef = useRef<AbortController | null>(null);
  const reviewLiveTimerRef = useRef<number | null>(null);
  const reviewBusy = review?.status === 'running';
  const handleLyricsReview = useCallback(async () => {
    if (!activeProject || reviewBusy || missingBusy || improveBusy || aiResyncBusy || songAgentBusy || isRefining) return;
    if (!activeProject.lyrics.length) {
      showToast('There are no lyrics to review yet. Generate or paste the lyrics first.', 'error');
      return;
    }
    const projectId = activeProject.id;
    const before = activeProject.lyrics;
    const ctrl = new AbortController();
    reviewAbortRef.current = ctrl;
    setReview(initialReviewState(before));
    let latest: LyricLine[] | null = null;
    const applyLive = (lines: LyricLine[]) => {
      latest = lines;
      if (reviewLiveTimerRef.current !== null) return;
      // at most ~3 updates a second: the preview shows each fix without re-saving on every word
      reviewLiveTimerRef.current = window.setTimeout(() => {
        reviewLiveTimerRef.current = null;
        const next = latest;
        if (next && !ctrl.signal.aborted) updateActiveProject((p) => (p.id === projectId ? { ...p, lyrics: next } : p));
      }, 320);
    };
    try {
      const audio = await loadActiveAudioForAgent();
      if (!audio.audioBuffer) throw new Error('This project has no audio in this browser. Import the song first.');
      const hints = (() => {
        try {
          return JSON.parse(audio.energyHints || '{}') as { vocalPhrases?: Array<{ start: number; end: number }> };
        } catch {
          return {};
        }
      })();
      const known = loadSongMatch(projectId);
      const trusted = Boolean(known && (known.confirmed || known.confidence === 'likely'));
      const effectiveDur = Math.max(activeProject.durationSec, audio.durationSec);
      const onEvent = (e: ReviewEvent) => {
        setReview((st) => (st ? reduceReviewEvent(st, e) : st));
        if (e.type === 'lines') applyLive(normalizeLyricLines(cleanLyricLinesBrackets(e.lines as LyricLine[]), effectiveDur));
        // the preview jumps to each change as it is made (a little before it, so it is heard)
        if (e.type === 'fix' && e.fix.kind !== 'retime') {
          handleSeek(Math.max(0, e.fix.at - 0.6));
          setSelectedLineId(e.fix.lineId);
        }
      };
      const out = await runLyricsReviewClient({
        lines: before,
        audioBuffer: audio.audioBuffer,
        durationSec: effectiveDur,
        vocalPhrases: hints.vocalPhrases,
        title: trusted ? known!.title : activeProject.title,
        artist: trusted ? known!.artist : activeProject.artist,
        lrclibId: trusted ? known!.lrclibId : undefined,
        signal: ctrl.signal,
        onEvent,
      });
      if (reviewLiveTimerRef.current !== null) {
        window.clearTimeout(reviewLiveTimerRef.current);
        reviewLiveTimerRef.current = null;
      }
      const finalLines = normalizeLyricLines(cleanLyricLinesBrackets(out.lines as LyricLine[]), effectiveDur);
      if (out.fixes.length) {
        pushHistory(before);
        clearedProjectIdsRef.current.delete(projectId);
        updateActiveProject((p) => (p.id === projectId ? { ...p, lyrics: finalLines } : p));
      } else updateActiveProject((p) => (p.id === projectId ? { ...p, lyrics: before } : p));
      setReview((st) => (st ? { ...st, lines: out.lines, report: out.report, status: 'done' } : st));
    } catch (err) {
      if (reviewLiveTimerRef.current !== null) {
        window.clearTimeout(reviewLiveTimerRef.current);
        reviewLiveTimerRef.current = null;
      }
      // nothing half-done stays: the lyrics go back to what they were
      updateActiveProject((p) => (p.id === projectId ? { ...p, lyrics: before } : p));
      if (ctrl.signal.aborted) {
        setReview((st) => (st ? { ...st, status: 'cancelled', listening: null, lines: before } : st));
      } else {
        const msg = err instanceof LyricsReviewError ? err.message : formatFetchErrorMessage(err, 'AI Review');
        setReview((st) => (st ? { ...st, status: 'error', listening: null, lines: before, error: st.error || { message: msg, code: err instanceof LyricsReviewError ? err.code : 'unknown', ...(err instanceof LyricsReviewError && err.retryAfterSec ? { retryAfterSec: err.retryAfterSec } : {}) } } : st));
      }
    } finally {
      if (reviewAbortRef.current === ctrl) reviewAbortRef.current = null;
    }
  }, [activeProject, aiResyncBusy, handleSeek, improveBusy, isRefining, loadActiveAudioForAgent, missingBusy, pushHistory, reviewBusy, showToast, songAgentBusy, updateActiveProject]);

  // Manual lyrics (Jan 2026): the user pastes the song's full lyrics in Studio; the agent times
  // every word to the vocals (AI word timing + on-device precision), verifies the edit against
  // the singing (the Lyrics Review agent) and completes it. The
  // pasted words and line breaks are kept exactly; the review panel shows every step and fix.
  // One undo step (and Undo all in the panel) puts the project's previous lyrics back.
  const handleManualLyrics = useCallback(async (text: string) => {
    if (!activeProject) {
      showToast('Open a project with its song first, then paste the lyrics.', 'error');
      return;
    }
    // never a silent no-op: say what is still running (the sheet stays open with the text)
    const busyWith = reviewBusy ? 'the AI Review' : missingBusy ? 'Add missing words' : improveBusy ? 'Improve sync' : aiResyncBusy ? 'AI Resync' : songAgentBusy ? 'Find song + sync' : isRefining ? 'Re-sync' : '';
    if (busyWith) {
      showToast(`Wait for ${busyWith} to finish (or cancel it), then tap Verify & sync again.`, 'error');
      return;
    }
    const projectId = activeProject.id;
    const before = activeProject.lyrics;
    const ctrl = new AbortController();
    reviewAbortRef.current = ctrl;
    setManualLyricsOpen(false);
    setReview(initialReviewState(before, 'manual'));
    let latest: LyricLine[] | null = null;
    const applyLive = (lines: LyricLine[]) => {
      latest = lines;
      if (reviewLiveTimerRef.current !== null) return;
      reviewLiveTimerRef.current = window.setTimeout(() => {
        reviewLiveTimerRef.current = null;
        const next = latest;
        if (next && !ctrl.signal.aborted) updateActiveProject((p) => (p.id === projectId ? { ...p, lyrics: next } : p));
      }, 320);
    };
    const sig = (ls: ReadonlyArray<LyricLine>) =>
      ls.map((l) => `${l.text}|${Math.round(l.start * 1000)}|${Math.round(l.end * 1000)}|${l.words.map((w) => `${w.text}@${Math.round(w.start * 1000)}-${Math.round(w.end * 1000)}`).join(',')}`).join('\n');
    try {
      const audio = await loadActiveAudioForAgent();
      if (!audio.audioBuffer) throw new Error('This project has no audio in this browser. Import the song first.');
      const hints = (() => {
        try {
          return JSON.parse(audio.energyHints || '{}') as { vocalPhrases?: Array<{ start: number; end: number }> };
        } catch {
          return {};
        }
      })();
      const known = loadSongMatch(projectId);
      const trusted = Boolean(known && (known.confirmed || known.confidence === 'likely'));
      const effectiveDur = Math.max(activeProject.durationSec, audio.durationSec);
      const onEvent = (e: ReviewEvent) => {
        setReview((st) => (st ? reduceReviewEvent(st, e) : st));
        // the pasted words stay exactly as pasted: only normalized, never bracket-cleaned
        if (e.type === 'lines') applyLive(normalizeLyricLines(e.lines as LyricLine[], effectiveDur));
        if (e.type === 'fix' && e.fix.kind !== 'retime') {
          handleSeek(Math.max(0, e.fix.at - 0.6));
          setSelectedLineId(e.fix.lineId);
        }
      };
      const out = await runManualLyricsSync({
        text,
        audioBuffer: audio.audioBuffer,
        durationSec: effectiveDur,
        vocalPhrases: hints.vocalPhrases,
        energyHints: audio.energyHints,
        fileName: 'track.wav',
        title: trusted ? known!.title : activeProject.title,
        artist: trusted ? known!.artist : activeProject.artist,
        lrclibId: trusted ? known!.lrclibId : undefined,
        beforeLines: before,
        signal: ctrl.signal,
        onEvent,
        heard: (signal) => heardWordsForPaste({ audioBuffer: audio.audioBuffer!, durationSec: effectiveDur, prefs: songProviderPrefs, title: trusted ? known!.title : activeProject.title, artist: trusted ? known!.artist : activeProject.artist, signal }),
      });
      if (reviewLiveTimerRef.current !== null) {
        window.clearTimeout(reviewLiveTimerRef.current);
        reviewLiveTimerRef.current = null;
      }
      // normalizeLyricLines must never cost a pasted line: fall back to the raw timed lines
      let finalLines = normalizeLyricLines(out.lines as LyricLine[], effectiveDur);
      if (finalLines.length < out.lines.length) finalLines = (out.lines as LyricLine[]).map((l) => ({ ...l, words: l.words.map((w) => ({ ...w })) }));
      if (finalLines.length && sig(finalLines) !== sig(before)) {
        pushHistory(before);
        clearedProjectIdsRef.current.delete(projectId);
        updateActiveProject((p) => (p.id === projectId ? { ...p, lyrics: finalLines } : p));
      } else {
        updateActiveProject((p) => (p.id === projectId ? { ...p, lyrics: before } : p));
      }
      setReview((st) => (st ? { ...st, lines: out.lines, report: out.report, status: 'done', progress: 100, listening: null } : st));
      showToast(`Pasted lyrics: ${finalLines.length} ${finalLines.length === 1 ? 'line' : 'lines'} on the timeline · timed with ${out.methodLabel} (Undo to go back)`);
    } catch (err) {
      if (reviewLiveTimerRef.current !== null) {
        window.clearTimeout(reviewLiveTimerRef.current);
        reviewLiveTimerRef.current = null;
      }
      // nothing half-done stays: the lyrics go back to what they were
      updateActiveProject((p) => (p.id === projectId ? { ...p, lyrics: before } : p));
      if (ctrl.signal.aborted) {
        setReview((st) => (st ? { ...st, status: 'cancelled', listening: null, lines: before } : st));
      } else {
        const msg = err instanceof LyricsReviewError ? err.message : formatFetchErrorMessage(err, 'Paste lyrics');
        setReview((st) => (st ? { ...st, status: 'error', listening: null, lines: before, error: st.error || { message: msg, code: err instanceof LyricsReviewError ? err.code : 'unknown', ...(err instanceof LyricsReviewError && err.retryAfterSec ? { retryAfterSec: err.retryAfterSec } : {}) } } : st));
        showToast(`Paste lyrics: ${msg}`, 'error');
      }
    } finally {
      if (reviewAbortRef.current === ctrl) reviewAbortRef.current = null;
    }
  }, [activeProject, aiResyncBusy, handleSeek, improveBusy, isRefining, loadActiveAudioForAgent, missingBusy, pushHistory, reviewBusy, showToast, songAgentBusy, songProviderPrefs, updateActiveProject]);

  const handleReviewUndoFix = useCallback((fix: ReviewFix) => {
    if (!activeProject || !review) return;
    pushHistory();
    const next = normalizeLyricLines(undoReviewFix(activeProject.lyrics, fix) as LyricLine[], activeProject.durationSec);
    updateActiveProject((p) => (p.id === activeProject.id ? { ...p, lyrics: next } : p));
    setReview((st) => (st ? { ...st, undone: [...st.undone, fix.id], lines: next } : st));
  }, [activeProject, pushHistory, review, updateActiveProject]);

  const handleReviewUndoAll = useCallback(() => {
    if (!activeProject || !review) return;
    // Manual lyrics: the whole run (pasted words, timing, fixes) is one step; Undo all puts the
    // project's lyrics from before the paste back exactly as they were.
    if (review.engine === 'manual' || review.report?.engine === 'manual') {
      if (review.status === 'running') return;
      pushHistory();
      const next = normalizeLyricLines(review.before.map((l) => ({ ...l, words: l.words.map((w) => ({ ...w })) })) as LyricLine[], activeProject.durationSec);
      updateActiveProject((p) => (p.id === activeProject.id ? { ...p, lyrics: next } : p));
      setReview((st) => (st ? { ...st, undone: st.fixes.map((f) => f.id), lines: st.before } : st));
      showToast('Manual lyrics: every change was taken back.');
      return;
    }
    const live = review.fixes.filter((f) => !review.undone.includes(f.id));
    if (!live.length) return;
    pushHistory();
    const next = normalizeLyricLines(undoReviewFixes(activeProject.lyrics, live) as LyricLine[], activeProject.durationSec);
    updateActiveProject((p) => (p.id === activeProject.id ? { ...p, lyrics: next } : p));
    setReview((st) => (st ? { ...st, undone: st.fixes.map((f) => f.id), lines: next } : st));
    showToast('AI Review: every change was taken back.');
  }, [activeProject, pushHistory, review, showToast, updateActiveProject]);

  const handleTriggerRefine = useCallback(() => {
    void handleRefineWithAi();
  }, [handleRefineWithAi]);

  const handleCommitHistory = useCallback(() => {
    pushHistory();
  }, [pushHistory]);

  // Global keyboard shortcuts
  useEffect(() => {
    if (!user) return;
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
    user,
  ]);

  const syncLabel = !user
    ? 'Local save'
    : syncState === 'local' && isCloudStorageMissing()
      ? 'Saved on this device'
      : syncState === 'saving'
      ? 'Auto-saving…'
      : syncState === 'error'
        ? 'Sync paused'
        : 'Auto-saved';

  const isDesktopLayout = useIsDesktopLayout();
  // Phones: the inspector's tab bar sticks just under the pinned preview, so it needs the stage's height.
  const phoneScrollRef = useRef<HTMLDivElement | null>(null);
  // the app shell never scrolls (utils/shellScrollGuard.ts): a focused hidden file input used to
  // scroll the whole studio out of sight after an upload, leaving a black screen on phones
  const appShellRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => installShellScrollGuard(appShellRef.current, { win: window, doc: document }), []);
  const mobileStageRef = useRef<HTMLDivElement | null>(null);
  const phoneStudioOpen = !isDesktopLayout && section === 'studio' && !!activeProject;
  // Show preview: the live video floats over the settings (phones), so effect changes show as you make them
  const [livePreview, setLivePreview] = useState(false);
  const [pipCorner, setPipCorner] = useState<PipCorner>(() => {
    try {
      const v = localStorage.getItem('cadence.ui.pipCorner');
      return v === 'tl' || v === 'tr' || v === 'bl' || v === 'br' ? v : 'br';
    } catch {
      return 'br';
    }
  });
  const pipOn = livePreview && phoneStudioOpen;
  // phone preview size (docked height / floating width), remembered on this device, and full screen
  const [dockH, setDockH] = useState(loadDockH);
  const [pipW, setPipW] = useState(loadPipW);
  const [stageFull, setStageFull] = useState(false);
  const handleDockH = useCallback((h: number) => {
    const v = clampDock(h);
    setDockH(v);
    saveDockH(v);
  }, []);
  const handlePipW = useCallback((w: number) => {
    const v = clampPip(w);
    setPipW(v);
    savePipW(v);
  }, []);
  // Full screen: the stage covers the page (CSS, always works, also inside the AI Studio frame) and,
  // where the browser allows it, real full screen turned sideways for a wide video. Leaving the
  // browser's full screen (back button / swipe) closes ours too.
  const nativeFullRef = useRef(false);
  const openStageFull = useCallback(() => {
    setStageFull(true);
    const el = mobileStageRef.current as (HTMLDivElement & { requestFullscreen?: (o?: FullscreenOptions) => Promise<void> }) | null;
    const wide = activeProject?.aspectRatio === '16:9' || activeProject?.aspectRatio === '4:3';
    try {
      const req = el?.requestFullscreen?.({ navigationUI: 'hide' });
      if (req && typeof req.then === 'function') {
        req
          .then(() => {
            nativeFullRef.current = true;
            const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
            if (wide && o?.lock) o.lock('landscape').catch(() => undefined);
          })
          .catch(() => undefined);
      }
    } catch {
      /* not allowed here: the CSS full screen still shows */
    }
  }, [activeProject?.aspectRatio]);
  const closeStageFull = useCallback(() => {
    setStageFull(false);
    if (nativeFullRef.current) {
      nativeFullRef.current = false;
      try {
        (screen.orientation as ScreenOrientation & { unlock?: () => void })?.unlock?.();
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
      } catch {
        /* already out */
      }
    }
  }, []);
  useEffect(() => {
    const onChange = () => {
      if (!document.fullscreenElement && nativeFullRef.current) {
        nativeFullRef.current = false;
        setStageFull(false);
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  useEffect(() => {
    if (!phoneStudioOpen) closeStageFull();
  }, [phoneStudioOpen, closeStageFull]);
  const handlePipCorner = useCallback((c: PipCorner) => {
    setPipCorner(c);
    try {
      localStorage.setItem('cadence.ui.pipCorner', c);
    } catch {
      /* private mode */
    }
  }, []);
  // Turning the floating preview on / off takes the stage out of (or back into) the page above the
  // settings. Keep what is under the finger where it is: remember where the tab bar sat, and after
  // the change scroll by however far it moved (as far as the page can scroll), instead of letting
  // the whole settings column jump up or down by the stage's height.
  const pipAnchorRef = useRef<number | null>(null);
  const togglePreview = useCallback(() => {
    const tabs = phoneScrollRef.current?.querySelector('.inspector-tabs');
    pipAnchorRef.current = tabs ? tabs.getBoundingClientRect().top : null;
    setLivePreview((v) => !v);
  }, []);
  useLayoutEffect(() => {
    const before = pipAnchorRef.current;
    pipAnchorRef.current = null;
    const scroller = phoneScrollRef.current;
    const tabs = scroller?.querySelector('.inspector-tabs');
    if (before === null || !scroller || !tabs) return;
    const moved = tabs.getBoundingClientRect().top - before;
    if (Math.abs(moved) < 1) return;
    const prevBehavior = scroller.style.scrollBehavior;
    scroller.style.scrollBehavior = 'auto';
    scroller.scrollTop += moved;
    scroller.style.scrollBehavior = prevBehavior;
  }, [pipOn]);
  const previewToggle = useMemo(
    () => (isDesktopLayout ? undefined : { on: livePreview, onToggle: togglePreview }),
    [isDesktopLayout, livePreview, togglePreview]
  );
  useEffect(() => {
    const stage = mobileStageRef.current;
    const scroller = phoneScrollRef.current;
    if (!phoneStudioOpen || !stage || !scroller || typeof ResizeObserver === 'undefined') return;
    const sync = () => scroller.style.setProperty('--stage-h', `${Math.round(stage.getBoundingClientRect().height)}px`);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(stage);
    return () => ro.disconnect();
  }, [phoneStudioOpen]);
  // Phones: tapping Lyrics / Style / Track brings that panel into view. On a short screen (an embedded
  // preview, a small phone) the preview, transport and timeline can fill the whole screen, which left
  // the settings below the fold with only the tab bar showing.
  const handleInspectorTabChange = useCallback(
    (tab: LeftInspectorTab) => {
      setInspectorTab(tab);
      if (isDesktopLayout) return;
      window.requestAnimationFrame(() => {
        const scroller = phoneScrollRef.current;
        const tabs = scroller?.querySelector('.inspector-tabs');
        if (!scroller || !tabs) return;
        const box = scroller.getBoundingClientRect();
        const bar = tabs.getBoundingClientRect();
        const stage = mobileStageRef.current;
        const pinned = !!stage && window.getComputedStyle(stage).position === 'sticky';
        const offset = pinned && stage ? stage.getBoundingClientRect().height : 0;
        const delta = bar.top - box.top - offset;
        if (delta > 1 && bar.bottom > box.top + box.height * 0.6) {
          scroller.scrollTo({ top: scroller.scrollTop + delta, behavior: 'smooth' });
        }
      });
    },
    [isDesktopLayout]
  );
  const currentThemeMeta = THEMES.find((t) => t.id === normalizeThemeId(preferences.theme)) || THEMES[0];

  // Studio pieces shared by the desktop (side-by-side) and phone (stacked) layouts.
  const renderInspector = (className = '') =>
    activeProject ? (
      <LyricsInspector
        activeTab={inspectorTab}
        onTabChange={handleInspectorTabChange}
        previewToggle={previewToggle}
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
        onStretchAll={handleStretchAll}
        onUpdateStyle={handleUpdateStyle}
        onTranslateLyrics={handleTranslateLyrics}
        onSwitchStyle={handleSwitchStyle}
        onResetStyle={handleResetStyle}
        currentStylePinned={Boolean(preferences.currentStylePinned)}
        onSetCurrentStyle={handleSetCurrentStyle}
        onStopCurrentStyle={handleStopCurrentStyle}
        backgroundPhotos={backdropPhotosRef.current}
        backgroundPhotosVersion={backdropPhotosVersion}
        photosPreparing={photosPreparing}
        onAddPhotos={(files) => void handleAddPhotos(files)}
        onRemovePhoto={handleRemovePhoto}
        onSetCdImage={(file) => void handleSetCdImage(file)}
        onClearCdImage={handleClearCdImage}
        onMovePhoto={handleMovePhoto}
        userFonts={userFonts}
        onUploadFont={(file) => void handleUploadFont(file)}
        onUpdateMeta={handleUpdateMeta}
        onOpenImport={handleOpenImport}
        onRefineWithAi={handleTriggerRefine}
        onAiResync={(scopeLineId) => void handleAiResync(scopeLineId)}
        aiResyncBusy={aiResyncBusy}
        aiResyncStage={aiResyncStage}
        aiResyncProgress={aiResyncProgress}
        onImproveSync={(effort, target) => void handleImproveSync(effort, target)}
        onCancelImprove={handleCancelImprove}
        improveBusy={improveBusy}
        improveStage={improveStage}
        improveProgress={improveProgress}
        improveSummary={improveSummary && improveSummary.projectId === activeProject?.id ? improveSummary.text : ''}
        onToggleLineLock={handleToggleLineLock}
        songMatch={songMatch}
        songAgentBusy={songAgentBusy}
        songAgentStage={songAgentStage}
        onAiFindAndSync={(override) => void handleAiFindAndSync(override)}
        songSections={activeProject.songSections ?? null}
        multiSongReport={multiSongReport}
        multiSongBusy={multiSongBusy}
        multiSongStage={multiSongStage}
        multiSongError={multiSongError}
        multiSongSingleSong={multiSongSingleSong}
        onDetectSongsInAudio={() => void handleDetectSongsInAudio()}
        onJumpToSection={(sec) => handleSeek(sec)}
        onAddMissingWords={() => void handleAddMissingWords()}
        onLyricsReview={() => void handleLyricsReview()}
        onManualLyrics={() => setManualLyricsOpen(true)}
        reviewBusy={reviewBusy}
        missingBusy={missingBusy}
        missingStage={missingStage}
        missingProgress={missingProgress}
        songProviderPrefs={songProviderPrefs}
        onSongProviderPrefsChange={handleSongProviderPrefsChange}
        apiKeyStatus={apiKeyAvailable}
        onCommitHistory={handleCommitHistory}
        stylePresets={stylePresets}
        currentUid={user?.uid || null}
        activePresetId={activePresetId}
        presetBusyId={presetBusyId}
        onSaveNewStylePreset={handleSaveNewStylePreset}
        onUpdateStylePreset={handleUpdateStylePreset}
        onLoadStylePreset={handleLoadStylePreset}
        onDeleteStylePreset={handleDeleteStylePreset}
        communityPresets={communityPresets}
        communityError={communityError}
        communityBusyId={communityBusyId}
        onUploadCommunityPreset={handleUploadCommunityPreset}
        onUseCommunityPreset={handleUseCommunityPreset}
        onCopyCommunityPreset={handleCopyCommunityPreset}
        onRemoveCommunityPreset={handleRemoveCommunityPreset}
        className={className}
      />
    ) : null;

  const renderTransport = () =>
    activeProject ? (
      <div className="shrink-0">
        {(mediaStatus === 'missing' || mediaStatus === 'error') && (
          <div
            role="alert"
            className="px-3 lg:px-5 py-2 border-t border-[var(--danger)]/40 bg-[var(--bg-surface-raised)] flex items-center justify-between gap-3 text-xs"
          >
            <div className="flex items-center gap-2 min-w-0 text-[var(--text-primary)]">
              <AlertTriangle className="w-3.5 h-3.5 text-[var(--danger)] shrink-0" />
              <span className="truncate">
                {mediaErrorMsg || 'Audio file is missing for this project.'}
              </span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={reattachingAudio}
                onClick={() => reattachInputRef.current?.click()}
                className="ui-btn ui-btn-primary"
              >
                {reattachingAudio ? 'Saving…' : 'Re-attach audio'}
              </button>
              <button
                type="button"
                disabled={reattachingAudio}
                onClick={() => filesInputRef.current?.click()}
                className="ui-btn"
                title="Pick the audio file from Files instead of the gallery"
              >
                From Files
              </button>
            </div>
          </div>
        )}
        <div className="transport h-14 lg:h-16 px-2 lg:px-5 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 lg:gap-4 shrink-0">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            aria-label="Jump to start"
            onClick={() => handleSeek(0, true)}
            className="ui-icon-btn"
          >
            <SkipBack className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label={isPlaying ? 'Pause playback' : 'Play playback'}
            onClick={() => void handleTogglePlay()}
            data-playing={isPlaying}
            className="play-btn w-11 h-11 mx-0.5"
          >
            {isPlaying ? <Pause className="w-[18px] h-[18px]" /> : <Play className="w-[18px] h-[18px] ml-0.5" />}
          </button>
          <TransportTimecode
            currentTimeRef={currentTimeRef}
            durationSec={activeProject.durationSec}
            subscribeTime={subscribeTime}
          />
        </div>

        <div className="hidden md:flex items-center gap-3.5 text-[11px] text-[var(--text-muted)]">
          <span className="inline-flex items-center gap-1.5"><kbd className="kbd">Space</kbd>play</span>
          <span className="inline-flex items-center gap-1.5"><kbd className="kbd">M</kbd>stamp line</span>
          <span className="inline-flex items-center gap-1.5"><kbd className="kbd">S</kbd>split</span>
        </div>

        <div className="flex items-center gap-2 lg:gap-3 shrink-0">
          <button
            type="button"
            disabled={reattachingAudio}
            onClick={() => reattachInputRef.current?.click()}
            className="ui-btn shrink-0"
            aria-label="Replace audio"
            title="Choose a different song for this video"
          >
            <Upload className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{reattachingAudio ? 'Saving…' : 'Replace audio'}</span>
          </button>
          <select
            aria-label="Playback speed"
            value={playbackRate}
            onChange={(e) => setPlaybackRate(Number(e.target.value))}
            className="tb-select ui-field !w-auto !rounded-full font-mono-time text-[var(--text-secondary)]"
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
              className="ui-icon-btn"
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
        beats={timelineBeats}
        selectedLineId={selectedLineId}
        activeLineId={activeLineId}
        onSeek={handleSeek}
        onSelectLine={setSelectedLineId}
      />
    ) : null;

  return (
    <div ref={appShellRef} className="app-shell w-full flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* immersive 3D background (interface only). It holds still in the Studio (the preview owns the
          frame budget there) and while anything plays or exports; it moves on the other screens. */}
      <AmbientField paused={isPlaying || (!!user && section === 'studio')} dim={!!user && section === 'studio'} tunnel={!(user && section === 'studio')} />
      {!authReady ? (
        <main className="relative flex-1 flex flex-col items-center justify-center px-6 py-12 overflow-hidden">
          <div className="relative ui-fade flex flex-col items-center gap-4 text-center">
            {/* 3D crystal star constellation + instant-paint wordmark */}
            <div className="w-44 h-44 relative">
              <Crystal variant="badge" className="w-full h-full" />
            </div>
            <p className="app-wordmark font-display text-[36px] leading-none tracking-[-0.025em]">
              ourstarplaylist
            </p>
            <p className="text-sm font-medium text-[var(--text-secondary)] inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[color-mix(in_srgb,var(--bg-surface)_76%,transparent)] border border-[var(--border-subtle)] backdrop-blur-md">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" aria-hidden="true" />
              Checking your account…
            </p>
          </div>
        </main>
      ) : !user ? (
        <main className="relative flex-1 overflow-y-auto overflow-x-hidden studio-scroll">
          <div className="relative min-h-full w-full max-w-[1140px] mx-auto px-5 sm:px-8 py-8 sm:py-14 grid lg:grid-cols-[1.15fr_1fr] gap-8 lg:gap-16 items-center">
            {/* Hero: interactive 3D crystal star constellation + blueprint display + 3D layered lyric stage */}
            <div className="relative ui-fade">
              {/* Interactive 3D star constellation: drag or tap to spin; follows pointer & device tilt */}
              <div className="auth-crystal-wrap" aria-hidden="true">
                <div className="auth-crystal">
                  <Crystal variant="hero" />
                </div>
              </div>
              {/* Blueprint wordmark: hover letters to illuminate guides */}
              <IceTechText text="ourstarplaylist" fontSize={36} align="left" className="ice-tech-hero relative" />
              <span className="ui-eyebrow relative inline-flex items-center gap-2 mt-1">
                Lyric video studio
              </span>
              <p className="ui-display relative mt-4 text-[var(--text-primary)]" aria-hidden="true">
                Lyrics,
                <br />
                <em className="ice-text pr-2">in motion.</em>
              </p>
              <p className="ui-page-lead relative mt-5 max-w-[38ch]">
                Drop a song, get every word timed by AI, and shape it into a lyric video that moves exactly with the music.
              </p>
              <div aria-hidden="true" className="auth-preview-stage hidden lg:block">
                <div className="auth-preview-back" />
                <div className="auth-preview-card" data-tilt="">
                  <div className="flex items-center justify-between mb-3.5">
                    <span className="font-mono-time text-[11px] text-[var(--text-secondary)]">00:42.6 · 60 fps</span>
                    <span className="text-[11px] font-medium tracking-[0.06em] uppercase text-[var(--accent-hover)]">Word-synced</span>
                  </div>
                  <p className="text-[15px] font-medium text-[var(--text-muted)] leading-snug">and the night was</p>
                  <p className="text-[21px] font-semibold leading-snug tracking-[-0.02em] text-[var(--text-primary)] mt-0.5">
                    singing <span className="text-[var(--accent)]">our</span>{' '}
                    <span className="text-[var(--accent-hover)] drop-shadow-[0_0_12px_color-mix(in_srgb,var(--accent)_75%,transparent)]">song</span>
                  </p>
                  <div className="mt-4 h-1.5 rounded-full bg-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] overflow-hidden">
                    <div className="auth-preview-progress h-full w-[64%] rounded-full bg-[linear-gradient(90deg,var(--accent-strong),var(--accent),var(--accent-hover))]" />
                  </div>
                </div>
              </div>
            </div>
          <section aria-label="Sign in required" className="ui-dialog auth-card w-full max-w-[448px] mx-auto lg:mx-0 lg:justify-self-end p-6 sm:p-8 space-y-7">
            <div className="flex flex-col items-start gap-4">
              <IceElectricStar className="w-[72px] h-[72px] -m-2" fill={0.18} />
              <div className="space-y-2">
                <span className="inline-flex items-center gap-1.5 ui-eyebrow">
                  <Lock className="w-3 h-3 text-[var(--accent)]" />
                  Account required
                </span>
                <h1 className="font-display text-[34px] sm:text-[38px] leading-[1.02] tracking-[-0.02em] text-[var(--text-primary)]">
                  Sign in to open the <em className="italic text-[var(--accent-hover)]">studio</em>
                </h1>
                <p className="text-sm text-[var(--text-secondary)] leading-relaxed max-w-[36ch]">
                  Your projects, custom style presets, and audio edits sync permanently to your Google account across every device.
                </p>
              </div>
            </div>

            <ul className="space-y-2.5 ui-stagger">
              <li className="auth-feature-row flex items-start gap-3" data-tilt="">
                <span className="auth-feature-icon">
                  <Sparkles className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-[var(--text-primary)]">Saved style presets for all 5 styles</p>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)] mt-0.5">
                    Create, update, rename, load, and delete your own presets permanently on your account.
                  </p>
                </div>
              </li>
              <li className="auth-feature-row flex items-start gap-3" data-tilt="">
                <span className="auth-feature-icon">
                  <Globe className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-[var(--text-primary)]">Public song library, your own settings</p>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)] mt-0.5">
                    Browse uploaded songs from any device and edit each track with your own private styling.
                  </p>
                </div>
              </li>
            </ul>

            {authError && (
              <div
                role="alert"
                className="ui-fade flex items-start gap-2 rounded-xl border border-[color-mix(in_srgb,var(--danger)_45%,transparent)] bg-[color-mix(in_srgb,var(--danger)_9%,transparent)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--danger)]"
              >
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                <span>{authError}</span>
              </div>
            )}

            <IceStarButton
              disabled={signingIn}
              onClick={() => void handleSignIn()}
              ariaLabel="Continue with Google"
              className="w-full !h-12 !text-[15px] !font-semibold"
            >
              {signingIn ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Signing in…
                </>
              ) : (
                <>
                  <LogIn className="w-4 h-4" />
                  Continue with Google
                </>
              )}
            </IceStarButton>
          </section>
          </div>
        </main>
      ) : (
        <>
          {/* Hidden native media elements (zero AudioContext hijacking for rock-solid sound) */}
          <audio
            ref={audioElRef}
            preload="auto"
            onLoadedMetadata={(e) => {
              const realDur = e.currentTarget.duration;
              const projId = loadedMediaProjectRef.current;
              if (!projId || !Number.isFinite(realDur) || realDur <= 1) return;
              const current = projectsRef.current.find((p) => p.id === projId);
              if (!current) return;
              if (current.durationSec <= 1 || (realDur > current.durationSec + 2 && current.durationSec < 10)) {
                setProjects((list) =>
                  list.map((item) => (item.id === projId ? { ...item, durationSec: realDur } : item))
                );
              }
            }}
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
            onError={(e) => {
              // Clearing src on purpose (no audio yet / missing file) fires 'error' too; only a
              // real source that fails to decode is a decode error.
              const el = e.currentTarget;
              if (!el.getAttribute('src')) return;
              void handleAudioDecodeError();
            }}
            className="hidden"
          />
          <input
            ref={reattachInputRef}
            type="file"
            accept={GALLERY_AUDIO_VIDEO_ACCEPT}
            aria-label="Re-attach audio file"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleReattachAudioFile(file);
            }}
          />
          <input
            ref={filesInputRef}
            type="file"
            accept={MEDIA_FILE_ACCEPT}
            aria-label="Replace audio file from Files"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void handleReattachAudioFile(file);
            }}
          />
          <video ref={backdropVideoRef} muted playsInline loop className="hidden" />

          {/* Top bar: brand · primary navigation · export queue + account */}
          <header className="app-topbar relative z-30 h-14 lg:h-16 px-2.5 sm:px-5 max-lg:pt-[env(safe-area-inset-top)] max-lg:box-content flex items-center justify-between gap-2 sm:gap-6 shrink-0">
            <a
              href="#studio"
              onClick={(e) => {
                e.preventDefault();
                goToSection('studio');
              }}
              className="inline-flex items-center gap-2.5 text-[17px] font-bold tracking-[-0.02em] text-[var(--text-primary)] whitespace-nowrap shrink-0 rounded-lg"
              aria-label="ourstarplaylist"
            >
              <BrandMark />
              <span className="app-wordmark hidden min-[400px]:inline lg:text-[1.5rem]">ourstarplaylist</span>
            </a>

            <PillNav
              label="Primary navigation"
              value={section}
              onChange={goToSection}
              items={NAV_ITEMS.map((item) => ({ id: item.id, label: item.label, icon: <item.Icon className="w-[18px] h-[18px] sm:w-4 sm:h-4 sm:opacity-80" aria-hidden="true" /> }))}
              className="min-w-0 overflow-x-auto no-scrollbar"
            />

            {/* Zone 3: Signed-in account trigger */}
            <div className="flex items-center shrink-0">
              {/* Batch uploads and the background export queue (reachable from every screen) */}
              <BatchQueueButton onOpen={() => goToSection('batch')} active={section === 'batch'} />
              <ExportQueueButton />
              <button
                type="button"
                onClick={() => goToSection('settings')}
                className="flex items-center justify-center gap-2 min-h-[44px] min-w-[44px] sm:pl-1.5 sm:pr-3 rounded-full hover:bg-[color-mix(in_srgb,var(--text-primary)_7%,transparent)] transition-colors whitespace-nowrap shrink-0"
                aria-label="Open account and theme settings"
              >
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName || 'Account'}
                    referrerPolicy="no-referrer"
                    className="w-8 h-8 rounded-full object-cover ring-1 ring-[var(--border-strong)]"
                  />
                ) : (
                  <span className="w-8 h-8 rounded-full bg-[linear-gradient(135deg,var(--accent-soft),color-mix(in_srgb,var(--accent)_30%,transparent))] ring-1 ring-[color-mix(in_srgb,var(--accent)_35%,transparent)] text-[var(--accent)] text-[13px] font-bold flex items-center justify-center">
                    {(user.displayName || user.email || 'U')[0].toUpperCase()}
                  </span>
                )}
                <span className="text-[13px] font-medium text-[var(--text-primary)] hidden md:inline">
                  {user.displayName?.split(' ')[0] || 'Account'}
                </span>
              </button>
            </div>
          </header>

      {/* Studio while the account's projects are still loading (a new device has none on it yet):
          a steady placeholder instead of an empty screen that the studio then pops into */}
      {section === 'studio' && !activeProject && syncState === 'saving' && (
        <div className="flex-1 flex items-center justify-center min-h-0" data-testid="studio-loading">
          <p className="text-sm font-medium text-[var(--text-secondary)] inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[color-mix(in_srgb,var(--bg-surface)_76%,transparent)] border border-[var(--border-subtle)]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent)]" aria-hidden="true" />
            Opening your projects…
          </p>
        </div>
      )}

      {/* Main content area */}
      {section === 'studio' && activeProject && (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Studio workspace sub-toolbar */}
          <div className="studio-toolbar h-14 px-2 sm:px-4 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 sm:gap-4 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                aria-hidden="true"
                className="hidden sm:inline-flex w-9 h-9 shrink-0 items-center justify-center rounded-[10px] bg-[linear-gradient(140deg,color-mix(in_srgb,var(--accent)_32%,var(--bg-surface-raised)),var(--bg-surface-raised)_70%)] ring-1 ring-[var(--border-subtle)] text-[var(--accent)]"
              >
                <Music2 className="w-4 h-4" />
              </span>
              <div className="min-w-0 flex flex-col justify-center">
                <div className="flex items-center gap-1.5 min-w-0">
                  {projects.length > 1 ? (
                    <select
                      aria-label="Switch saved project"
                      value={activeProject.id}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        openProject(nextId);
                      }}
                      className="ui-field !w-auto min-w-0 max-w-[170px] sm:max-w-[260px] !bg-transparent !border-transparent hover:!border-[var(--border-subtle)] !shadow-none !pl-1.5 text-sm font-semibold truncate"
                    >
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.title}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-sm font-semibold text-[var(--text-primary)] truncate max-w-[165px] sm:max-w-[280px]">
                      {activeProject.title}
                    </span>
                  )}
                  {preferences.currentStylePinned && (
                    <span
                      data-testid="current-style-badge"
                      title="Every video uses your current style when you switch between songs"
                      className="inline-flex items-center gap-1 shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)] bg-[var(--accent-soft)] border border-[color-mix(in_srgb,var(--accent)_35%,transparent)]"
                    >
                      <Pin className="w-2.5 h-2.5" aria-hidden="true" /> Current style
                    </span>
                  )}
                </div>
                <span className="hidden sm:flex items-center gap-1.5 min-w-0 text-[11px] leading-tight text-[var(--text-muted)] pl-0.5">
                  {activeProject.artist && <span className="truncate max-w-[160px]">{activeProject.artist}</span>}
                  {activeProject.artist && <span aria-hidden="true" className="opacity-60">·</span>}
                  <span className="inline-flex items-center gap-1 whitespace-nowrap" title={pendingSaves > 0 ? `${pendingSaves} ${pendingSaves === 1 ? 'save' : 'saves'} waiting to upload (kept on this device)` : undefined}>
                    <span aria-hidden="true" className={`w-1.5 h-1.5 rounded-full ${pendingSaves > 0 && syncState !== 'saving' ? 'bg-[var(--warning)]' : syncState === 'error' ? 'bg-[var(--warning)]' : syncState === 'saving' ? 'bg-[var(--accent)] animate-pulse' : user ? 'bg-[var(--success)]' : 'bg-[var(--text-muted)]'}`} />
                    {syncLabel}
                  </span>
                </span>
              </div>
            </div>

            <div className="flex items-center gap-0.5 sm:gap-2 shrink-0 min-w-0 overflow-x-auto no-scrollbar">
              {/* Save project CTA */}
              <button
                type="button"
                aria-label="Save project"
                onClick={() => void handleSaveProjectNow()}
                title="Save project"
                className="tb-btn ui-btn ui-btn-ghost"
              >
                {justSavedFlash ? (
                  <Check className="w-4 h-4 text-[var(--success)] ui-pop" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">{justSavedFlash ? 'Saved' : 'Save project'}</span>
              </button>

              {/* Aspect Ratio switcher (compact select on phones) */}
              <select
                aria-label="Aspect ratio"
                value={activeProject.aspectRatio}
                onChange={(e) => handleUpdateMeta({ aspectRatio: e.target.value as AspectRatio })}
                className="sm:hidden tb-select ui-field !w-auto font-mono-time text-[var(--text-secondary)] shrink-0"
              >
                {(['16:9', '4:3', '9:16', '1:1'] as AspectRatio[]).map((ratio) => (
                  <option key={ratio} value={ratio}>
                    {ratio}
                  </option>
                ))}
              </select>
              <Segmented
                label="Aspect ratio"
                value={activeProject.aspectRatio}
                onChange={(ratio) => handleUpdateMeta({ aspectRatio: ratio })}
                options={(['16:9', '4:3', '9:16', '1:1'] as AspectRatio[]).map((ratio) => ({ id: ratio, label: ratio, ariaLabel: `Set aspect ratio ${ratio}` }))}
                className="hidden sm:inline-flex shrink-0 h-9"
                itemClassName="!px-2.5 text-xs font-mono-time whitespace-nowrap"
              />
              <span className="tb-sep hidden sm:block" aria-hidden="true" />

              {/* Undo / Redo */}
              <div className="flex items-center shrink-0">
                <button
                  type="button"
                  aria-label="Undo edit"
                  disabled={history.length === 0}
                  onClick={handleUndo}
                  className="tb-icon ui-icon-btn"
                >
                  <Undo2 className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  aria-label="Redo edit"
                  disabled={redoStack.length === 0}
                  onClick={handleRedo}
                  className="tb-icon ui-icon-btn"
                >
                  <Redo2 className="w-4 h-4" />
                </button>
              </div>

              <span className="tb-sep hidden sm:block" aria-hidden="true" />
              {/* Quick theme switcher */}
              <button
                type="button"
                onClick={handleCycleTheme}
                aria-label={`Switch theme (current: ${currentThemeMeta.label})`}
                title={`Switch theme (${currentThemeMeta.label})`}
                className="tb-btn ui-btn ui-btn-ghost max-sm:!hidden"
              >
                <Palette className="w-4 h-4" />
                <span className="hidden md:inline">{currentThemeMeta.label}</span>
              </button>

              {/* Upload audio / video primary studio CTA */}
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                aria-label="Import media"
                title="Import media"
                className="tb-btn ui-btn ui-btn-primary ml-0.5 sm:ml-1"
              >
                <Upload className="w-4 h-4" />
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
                <main className="stage-bg flex-1 flex flex-col min-w-0 min-h-0">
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
            <div ref={phoneScrollRef} className={`phone-scroll flex-1 min-h-0 overflow-y-auto overscroll-contain studio-scroll ${pipOn ? 'has-pip' : ''}`}>
              <div
                ref={mobileStageRef}
                data-corner={pipOn && !stageFull ? pipCorner : undefined}
                data-testid="mobile-stage"
                data-size={stageFull ? 'full' : pipOn ? `pip-${pipW}` : `dock-${dockH}`}
                style={{ '--dock-h': dockVars(dockH).h, '--dock-h-tall': dockVars(dockH).tall, '--dock-w': dockVars(dockH).w, '--pip-w': `${pipW}vw` } as React.CSSProperties}
                className={`mobile-stage stage-bg z-20 border-b border-[var(--border-subtle)] shadow-[0_12px_24px_-20px_rgba(0,0,0,0.9)] ${stageFull ? 'is-full' : pipOn ? 'is-pip' : ''}`}
              >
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
                {!pipOn && !stageFull && <StageSizeBar stageRef={mobileStageRef} dockH={dockH} onDockH={handleDockH} onFullscreen={openStageFull} />}
                {stageFull && <StageFullscreenExit onExit={closeStageFull} />}
                {pipOn && !stageFull && (
                  <LivePreviewPip
                    pipW={pipW}
                    onPipW={handlePipW}
                    onFullscreen={openStageFull}
                    stageRef={mobileStageRef}
                    isPlaying={isPlaying}
                    onTogglePlay={() => void handleTogglePlay()}
                    onClose={togglePreview}
                    corner={pipCorner}
                    onCorner={handlePipCorner}
                    getProgress={() => {
                      const d = activeProject.durationSec || audioElRef.current?.duration || 0;
                      return d > 0 ? currentTimeRef.current / d : 0;
                    }}
                  />
                )}
              </div>
              {renderInspector('border-r-0 min-h-[60dvh]')}
            </div>
          )}
        </div>
      )}

      {section === 'projects' && user && (
        <ProjectsView
          projects={projects}
          publicSongs={publicSongs}
          activeProjectId={activeProjectId}
          storedMediaIds={storedMediaIds}
          currentUserId={user.uid}
          loadingPublicSongId={loadingPublicSongId}
          publishingProjectId={publishingProjectId}
          onOpenProject={(id) => {
            openProject(id);
            setSection('studio');
          }}
          onDuplicateProject={handleDuplicateProject}
          onDeleteProject={(id) => void handleDeleteProject(id)}
          onOpenPublicSong={(song) => void handleOpenPublicSong(song)}
          onPublishProjectToPublic={(id) => void handlePublishProjectToPublic(id)}
          onDeletePublicSong={(songId) => void handleDeletePublicSong(songId)}
          onNewImport={() => setImportOpen(true)}
          onOpenBatch={() => goToSection('batch')}
          onPublishBundle={(id) => void handlePublishBundle(id)}
          onImportBundle={(file) => void handleImportBundle(file)}
          batchLine={batchLine}
          onClearAudioHistory={handleClearAudioHistory}
        />
      )}

      {section === 'batch' && user && (
        <BatchUploadView
          projects={projects}
          defaultSyncEffort={loadSyncSettings().syncEffort}
          onSyncEffortChange={(v) => saveSyncEffort(v)}
          onOpenProject={(id) => {
            openProject(id);
            setSection('studio');
          }}
          onApplyStyles={handleApplyStylesToProjects}
          onCopySettings={handleCopySettingsToProjects}
          onExportProjects={handleExportProjects}
          onPublishBundle={handlePublishBundle}
          onGoToProjects={() => goToSection('projects')}
          onUndoReview={handleUndoReview}
          onCorrectSong={handleCorrectSong}
          onTranslateProjects={handleTranslateProjects}
          onPickSection={handlePickSection}
          onClearAudioHistory={handleClearAudioHistory}
        />
      )}

      {section === 'settings' && activeProject && (
        <SettingsView
          preferences={preferences}
          currentProjectStyle={activeProject.style}
          user={user}
          onUpdatePreferences={handleUpdatePreferences}
          onApiKeysChanged={setApiKeyStatus}
          onSaveCurrentStyleAsDefault={() => {
            const cleanStyle = currentStyleSnapshot(activeProject.style);
            handleUpdatePreferences({
              defaultStyle: cleanStyle,
              defaultAspectRatio: activeProject.aspectRatio,
              defaultTimingOffsetMs: activeProject.timingOffsetMs,
            });
            setDefaultSavedFlash(true);
            setTimeout(() => setDefaultSavedFlash(false), 2000);
            showToast('Saved current lyric styling as default');
          }}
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

      {review && (
        <LyricsReviewPanel
          state={review}
          onCancel={() => reviewAbortRef.current?.abort()}
          onClose={() => setReview(null)}
          onUndoAll={handleReviewUndoAll}
          onUndoFix={handleReviewUndoFix}
          onJump={(t, lineId) => {
            handleSeek(Math.max(0, t - 0.4));
            if (lineId) setSelectedLineId(lineId);
          }}
        />
      )}
      {manualLyricsOpen && (
        <ManualLyricsModal
          open={manualLyricsOpen}
          onClose={() => setManualLyricsOpen(false)}
          onSubmit={(text) => void handleManualLyrics(text)}
          hasMedia={hasLocalMedia || Boolean(activeProject?.mediaId)}
          projectTitle={activeProject?.title}
          existingLines={activeProject?.lyrics.length ?? 0}
        />
      )}

      {/* Upload Audio / Video-to-Audio AI Modal */}
      <ImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        defaultStyle={preferences.defaultStyle}
        defaultAspectRatio={preferences.defaultAspectRatio}
        defaultTimingOffsetMs={preferences.defaultTimingOffsetMs}
        ownerId={user.uid}
        onProjectCreated={handleProjectCreated}
        onBatchFiles={handleBatchFiles}
        songProviderPrefs={songProviderPrefs}
        onSongProviderPrefsChange={handleSongProviderPrefsChange}
        apiKeyStatus={apiKeyAvailable}
        onClearAudioHistory={handleClearAudioHistory}
      />
        </>
      )}

      {/* Background export queue: drawer, "video ready" toasts, resume on open */}
      <ExportQueueHost />
      {/* a small ice burst when an export or a whole batch finishes (signed in only) */}
      {user && <CelebrationHost />}

      {/* Quiet status toast */}
      {toast && (
        <div className="fixed inset-x-0 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-3 pointer-events-none">
          <div
            key={toast.text}
            role="status"
            aria-live="polite"
            className={`ui-toast pointer-events-auto ${toast.tone === 'error' ? '!border-[color-mix(in_srgb,var(--danger)_45%,transparent)]' : ''}`}
          >
            <span className={`ui-toast-icon ${toast.tone === 'error' ? 'is-error' : ''}`} aria-hidden="true">
              {toast.tone === 'error' ? <AlertTriangle className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
            </span>
            <span className="min-w-0 break-words">{toast.text}</span>
          </div>
        </div>
      )}
    </div>
  );
}
