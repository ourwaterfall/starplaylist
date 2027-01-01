import { isFontFamilyAvailable } from '../utils/fonts';
import { SyllableTimingControls } from './SyllableTimingControls';
import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  BookmarkPlus,
  Check,
  ClipboardPaste,
  Lock,
  LockOpen,
  Merge,
  Minus,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Scissors,
  Shuffle,
  Sparkles,
  Crown,
  Trash2,
  Upload,
  Wand2,
  X,
  Loader2,
} from 'lucide-react';
import type { PreparedPhoto } from '../utils/photoBackdrop';
import type { UserFont } from '../utils/fontStore';
import { isLegacySpawnPosition } from '../utils/watermark';
import { WORD_FINISHER_SYMBOLS, finisherText, wordFinisherSettings } from '../utils/wordFinisher';
import { RIRI_PLAYERS, ririSettings } from '../utils/ririStyle';
import { primoSettings } from '../utils/primoStyle';
import { evxSettings } from '../utils/evxStyle';
import { RIDGE_WIDTH_MAX, RIDGE_WIDTH_MIN, type FractalRidgesSettings } from '../utils/fractalRidges';
import { movingBackdropKind } from '../utils/movingBackdrop';
import { GALLERY_BACKDROP_ACCEPT, GALLERY_IMAGE_ACCEPT } from '../utils/uploadMedia';
import { createAssetId, saveAsset } from '../utils/assetStore';
import { FX_FADE_OUT_MAX, FX_MAX_TEXT_COLORS, ILHAM_FX_ACCENT_SWATCHES, RIRI_V2_BIG_SWATCHES, clampFadeOut, ridgeDefaultsFor, fxColorComboPatch, ilhamFxSettings, isIlhamFxStyle, type IlhamFxSettings } from '../utils/ilhamFx';
import { ILHAM_V2_PALETTE } from '../utils/ilhamV2';
import { GroupedStylePicker } from './styleLibrary/GroupedStylePicker';
import type {
  BottomSymbolId,
  LyricAnimationStyle,
  ColorPaletteCategory,
  LeftInspectorTab,
  LyricFontFamily,
  LyricLine,
  LyricProject,
  LyricStyleConfig,
  LyricsTranslateSettings,
  RiriSettings,
  SavedStylePreset,
  CommunityPreset,
  WatermarkMode,
  WatermarkPosition,
} from '../types/studio';
import { ANIMATION_STYLES, COLOR_COMBINATIONS, FONT_OPTIONS, SYMBOL_OPTIONS } from '../data/presets';
import { PRIMO_BIG_FONT_CUSTOM, PRIMO_BIG_FONT_SAME, primoBigFontChoice } from '../utils/primoFonts';
import { clamp, distributeWordsProportionally, formatTimecode } from '../utils/lyrics';
import {
  QUICK_FRACTAL_WARP_PRESETS,
  findMatchingFractalWarpPresetId,
} from '../utils/fractalWarpPresets';
import {
  DEEP_GLOW_DEFAULTS,
  DEEP_GLOW_MAX_EXPOSURE,
  DEEP_GLOW_MAX_RADIUS,
  DEEP_GLOW_MAX_SMOOTH,
  DEEP_GLOW_MAX_THRESHOLD,
  DEEP_GLOW_SWATCHES,
  getDeepGlowFromStyle,
  normalizeDeepGlow,
} from '../utils/deepGlow';
import { FRACTAL_WARP_MAX_OCTAVES, FRACTAL_WARP_MIN_OCTAVES } from '../utils/fractalWarp';
import {
  FRACTAL_WARP_V2_DEFAULTS,
  FRACTAL_WARP_V2_MAX_OCTAVES,
  FRACTAL_WARP_V2_MIN_OCTAVES,
  FRACTAL_WARP_V2_PRESETS,
  findMatchingFractalWarpV2PresetId,
  fractalWarpV2Settings,
  type FractalWarpV2Settings,
} from '../utils/fractalWarpV2';
import { canEditStylePreset, isStylePresetDirty } from '../utils/presetMerge';
import type { SongMatchInfo } from '../utils/songAgentClient';
import { SongAgentPanel, type SongRunOverride } from './SongAgentPanel';
import { SongsInAudioPanel } from './SongsInAudioPanel';
import type { SectionReport } from '../utils/multiSongClient';
import type { SongSectionInfo } from '../types/studio';
import type { ApiKeyProvider, SongProviderPrefs } from '../utils/songProviders';
import { OurplaylistPanel } from './OurplaylistPanel';
import { KennPanel } from './KennPanel';
import { CdImagePicker } from './CdImagePicker';
import { cdImageIdOf } from '../utils/cdImage';
import { PrimoPanel } from './PrimoPanel';
import { NatlusPanel } from './NatlusPanel';
import { Thunder2Panel } from './Thunder2Panel';
import { EvxPanel } from './EvxPanel';
import { Evx2Panel } from './Evx2Panel';

import { Ourplaylist2Panel } from './Ourplaylist2Panel';
import { Riri3Panel } from './Riri3Panel';
import { VibeyV1Panel } from './VibeyV1Panel';
import { RincvzV1Panel } from './RincvzV1Panel';
import { EzretV1Panel } from './EzretV1Panel';
import { SirErokV1Panel } from './SirErokV1Panel';
import { SirErokV2Panel } from './SirErokV2Panel';
import { RainLyricsV1Panel, RainWarpOptions } from './RainLyricsV1Panel';
import { IlhamV3Panel } from './IlhamV3Panel';
import { IlhamV5Panel, IlhamV5WarpOptions } from './IlhamV5Panel';
import { Ourplaylist3Panel } from './Ourplaylist3Panel';
import { Ourplaylist4Panel } from './Ourplaylist4Panel';
import { TypographyEditV1Panel } from './TypographyEditV1Panel';
import { TypographyEditV2Panel } from './TypographyEditV2Panel';
import { TypographyEditV3Panel } from './TypographyEditV3Panel';
import { TypographyEditV4Panel } from './TypographyEditV4Panel';
import { TypographyEditV5Panel } from './TypographyEditV5Panel';
import { readPath, resetStyleLookPatch } from '../utils/styleEffects';
import { sameSettingValue, withStyleUpdateCapture } from '../utils/settingReset';
import { StyleResetProvider } from './styleReset';
import { reloadForFreshCode, resolveDefaultModule } from '../utils/moduleLoad';
// thunderclouds v1: loaded with the style (its renderer is lazy too)
const Thunder1ReloadFallback: React.ComponentType<React.ComponentProps<typeof import('./Thunder1Panel').default>> = () => (
  <div className="p-3 rounded-lg bg-white/[0.04] border border-white/10 text-xs text-white/75 space-y-2">
    <p>This panel needs the latest app update to load.</p>
    <button type="button" onClick={() => window.location.reload()} className="ui-btn ui-btn-secondary ui-btn-sm">
      Reload Studio
    </button>
  </div>
);
const Thunder1Panel = React.lazy(() =>
  resolveDefaultModule(() => import('./Thunder1Panel'), Thunder1ReloadFallback, () => { reloadForFreshCode(); })
);
import { CommunityPresetsSection } from './CommunityPresetsSection';
import { InspectorTabBar, normalizeInspectorTab } from './InspectorTabBar';
import { PanelErrorBoundary } from './PanelErrorBoundary';
import { presetDefaults } from '../utils/styleSettings';
import { estimateSyncSeconds, formatApproxDuration, IMPROVE_TARGET_LABELS, IMPROVE_TARGETS, loadImproveTarget, loadSyncSettings, REVEAL_LEAD_MAX_MS, saveImproveTarget, saveSyncSettings, syncEffortPatch, SYNC_EFFORT_LABELS, SYNC_SETTINGS_EVENT, type ImproveTarget, type SyncEffort, type SyncSettings } from '../utils/syncSettings';
import { SyncEffortPicker } from './SyncEffortPicker';
import { PSection, Reveal, SettingsHost, ToggleSection, WatermarkTextField } from './styleControls';
import { RaindropsSection } from './RaindropsSection';
import { GalaxySection } from './GalaxySection';
import { BeatInvertSection } from './BeatInvertSection';
import { MotionBlurSection } from './MotionBlurSection';
import { TikTokWarpToggle, TikTokWatermarkControls } from './TikTokWatermarkSection';
import { creatorHandle } from '../utils/watermarkCreator';
import { QualityBadge, SttTriedList } from './QualityBadge';
import { LEGACY_FX, LegacyStyleFxPanel } from './LegacyStyleFxPanel';
import { vibeySymbol, vibeySymbolPathData, VIBEY_SYMBOL_IDS } from '../utils/vibeySymbols';
import { resolveBottomSymbolId } from '../utils/canvasSymbols';
import { FxAdvanced } from './StyleFxSection';
import { loadAutoReview, pinStatusLine } from '../utils/pinStage';
import { TRANSLATE_LANGUAGES, translateSettingsOf } from '../utils/lyricTranslate';

const PALETTE_CATEGORIES: ColorPaletteCategory[] = ['All', 'Editorial', 'Cinema', 'Pop & Y2K', 'Pastel', 'Earth', 'Mono', 'Jewel', 'Sunset', 'Ocean', 'Neon', 'Candy', 'Luxury', 'Vintage', 'Botanical', 'Dreamy'];

/** Black or white, whichever reads on a #RRGGBB background. */
const contrastHex = (hex: string) => {
  const h = /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : '#FFFFFF';
  const y = 0.299 * parseInt(h.slice(1, 3), 16) + 0.587 * parseInt(h.slice(3, 5), 16) + 0.114 * parseInt(h.slice(5, 7), 16);
  return y > 150 ? '#000000' : '#FFFFFF';
};

const MiniSymbolGlyph: React.FC<{ id: BottomSymbolId }> = ({ id }) => {
  switch (id) {
    case 'star':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <path d="M12 2.4l2.7 6.1 6.6.6-5 4.4 1.5 6.5L12 16.6 6.2 20l1.5-6.5-5-4.4 6.6-.6z" />
        </svg>
      );
    case 'sparkle':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <path d="M12 2c1.1 5.6 4.4 8.9 10 10-5.6 1.1-8.9 4.4-10 10-1.1-5.6-4.4-8.9-10-10 5.6-1.1 8.9-4.4 10-10z" />
        </svg>
      );
    case 'heart':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <path d="M12 20.5S3.5 15 3.5 8.8A4.8 4.8 0 0 1 12 6a4.8 4.8 0 0 1 8.5 2.8c0 6.2-8.5 11.7-8.5 11.7z" />
        </svg>
      );
    case 'diamond':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <path d="M12 2l8 10-8 10-8-10z" />
        </svg>
      );
    case 'music-note':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <path d="M12 3v10.6A3.5 3.5 0 1 0 14 17V8h5V4h-7z" />
        </svg>
      );
    case 'flower':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <circle cx="12" cy="7" r="3.4" />
          <circle cx="16.3" cy="9.5" r="3.4" />
          <circle cx="16.3" cy="14.5" r="3.4" />
          <circle cx="12" cy="17" r="3.4" />
          <circle cx="7.7" cy="14.5" r="3.4" />
          <circle cx="7.7" cy="9.5" r="3.4" />
        </svg>
      );
    case 'bolt':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <path d="M13.5 2L5.5 13h5.5L9.5 22l9-11.5H13z" />
        </svg>
      );
    case 'moon':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <path d="M15.5 3.5A8.8 8.8 0 1 0 20.5 16a7 7 0 1 1-5-12.5z" />
        </svg>
      );
    case 'vinyl':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 13a3 3 0 1 1 0-6 3 3 0 0 1 0 6z" />
        </svg>
      );
    case 'cross':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <rect x="9.5" y="2.5" width="5" height="19" rx="2" />
          <rect x="2.5" y="9.5" width="19" height="5" rx="2" />
        </svg>
      );
    case 'crown':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <path d="M3 17V7l5.2 4.5L12 4.5l3.8 7L21 7v10H3zm0 2h18v2H3z" />
        </svg>
      );
    case 'sun':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <circle cx="12" cy="12" r="5" />
          <path d="M12 1v3m0 16v3M1 12h3m16 0h3m-3.2-7.8l-2.1 2.1M6.3 17.7l-2.1 2.1m15.6 0l-2.1-2.1M6.3 6.3L4.2 4.2" stroke="currentColor" strokeWidth="2" strokeLinecap="round" fill="none" />
        </svg>
      );
    case 'butterfly':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <ellipse cx="7.5" cy="9" rx="4.5" ry="3.6" transform="rotate(-22 7.5 9)" />
          <ellipse cx="16.5" cy="9" rx="4.5" ry="3.6" transform="rotate(22 16.5 9)" />
          <ellipse cx="8.2" cy="15.2" rx="3.2" ry="2.5" transform="rotate(18 8.2 15.2)" />
          <ellipse cx="15.8" cy="15.2" rx="3.2" ry="2.5" transform="rotate(-18 15.8 15.2)" />
          <rect x="10.9" y="6" width="2.2" height="12" rx="1.1" />
        </svg>
      );
    case 'flame':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-current">
          <path d="M12 2c3.5 4.2 7 7.8 7 12a7 7 0 1 1-14 0c0-2.5 1.4-4.7 3.2-6.5.2 1.8 1.3 2.5 1.3 2.5S10 5.5 12 2z" />
        </svg>
      );
    case 'infinity':
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2.4">
          <path d="M12 12c2.2-3.5 6.8-3.8 7.6 0 .8 3.8-4.4 4.2-7.6 0-3.2-4.2-8.4-3.8-7.6 0 .8 3.8 5.4 3.5 7.6 0z" />
        </svg>
      );
    default: {
      // 2026-12-29: every shared / new symbol draws its real vector path (the old circle-and-slash
      // "no entry" glyph is gone: it was shown for every id that had no hand-drawn case here).
      const sid = resolveBottomSymbolId(id);
      if (sid !== 'none' && VIBEY_SYMBOL_IDS.includes(sid)) {
        const def = vibeySymbol(sid);
        return (
          <svg viewBox="-1.12 -1.12 2.24 2.24" className="w-4 h-4 fill-current" aria-hidden="true">
            <path d={vibeySymbolPathData(def)} fillRule={def.rule === 'evenodd' ? 'evenodd' : 'nonzero'} />
          </svg>
        );
      }
      // 'none': a quiet dashed ring with a dash — "no symbol"
      return (
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="1.6">
          <circle cx="12" cy="12" r="7" strokeDasharray="2.4 2.6" />
          <path d="M8.5 12h7" strokeLinecap="round" />
        </svg>
      );
    }
  }
};

/** Small preview of a prepared background photo (drawn once from its pre-scaled canvas). */
const PhotoThumb: React.FC<{ photo?: PreparedPhoto }> = ({ photo }) => {
  const ref = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    const c = ref.current;
    if (!c || !photo) return;
    const size = 120;
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const k = Math.max(size / photo.width, size / photo.height);
    const w = photo.width * k;
    const h = photo.height * k;
    try {
      ctx.drawImage(photo.sharp, (size - w) / 2, (size - h) / 2, w, h);
    } catch {
      // photo was released (removed) while this thumb was mounting
    }
  }, [photo]);
  return photo ? (
    <canvas ref={ref} className="w-full h-full block" aria-hidden="true" />
  ) : (
    <div className="w-full h-full flex items-center justify-center text-[11px] text-white/50">loading…</div>
  );
};

interface LyricsInspectorProps {
  activeTab: LeftInspectorTab;
  onTabChange: (tab: LeftInspectorTab) => void;
  /** phones: the Show preview toggle in the tab bar */
  previewToggle?: { on: boolean; onToggle: () => void };
  project: LyricProject;
  activeLineId: string | null;
  getCurrentTime: () => number;
  selectedLineId: string | null;
  hasLocalMedia: boolean;
  isRefining: boolean;
  onSelectLine: (id: string, seek?: boolean) => void;
  onUpdateLine: (id: string, patch: Partial<LyricLine>) => void;
  onAddLine: (atTimeSec: number) => void;
  onClearAllLines: () => void;
  onDeleteLine: (id: string) => void;
  onSplitLine: (id: string) => void;
  onMergeWithNext: (id: string) => void;
  onShiftAll: (deltaSec: number) => void;
  /** Stretch (factor > 1) or squeeze every time around the first line: fixes drift across the song. */
  onStretchAll?: (factor: number) => void;
  onUpdateStyle: (patch: Partial<LyricStyleConfig>) => void;
  /** "Translate lyrics": saves the setting and fetches missing translations; resolves to a short note. */
  onTranslateLyrics?: (cfg: LyricsTranslateSettings) => Promise<string>;
  /** Switch video style: saves this style's settings, loads the target style's own settings. */
  onSwitchStyle: (id: LyricAnimationStyle) => void;
  /** Reset the active style to its own defaults (other styles untouched). */
  onResetStyle: () => void;
  /** "Set as current style": every video opens in this style when switching between songs. */
  currentStylePinned?: boolean;
  onSetCurrentStyle?: () => void;
  onStopCurrentStyle?: () => void;
  backgroundPhotos: PreparedPhoto[];
  backgroundPhotosVersion: number;
  /** Photos still being decoded / scaled (shows a small loading line). */
  photosPreparing?: number;
  onAddPhotos: (files: File[]) => void;
  /** CD styles: their own CD image (printed on the spinning disc). */
  onSetCdImage?: (file: File) => void;
  onClearCdImage?: () => void;
  onRemovePhoto: (id: string) => void;
  onMovePhoto: (id: string, delta: -1 | 1) => void;
  userFonts: UserFont[];
  onUploadFont: (file: File) => void;
  onUpdateMeta: (patch: Partial<LyricProject>) => void;
  onOpenImport: () => void;
  onRefineWithAi: () => void;
  /** AI Resync: expert pass over every word and line (or only `scopeLineId`), one undo step. */
  onAiResync?: (scopeLineId?: string) => void;
  aiResyncBusy?: boolean;
  aiResyncStage?: string;
  /** 0..1 while AI Resync runs. */
  aiResyncProgress?: number;
  /** Improve sync: every model times the whole song, votes, close-up pass, polish (~3x a normal sync). One undo step. */
  /** Improve sync with the picked effort (Normal / Powerful / Ultra Max) and what to improve. */
  onImproveSync?: (effort: SyncEffort, target: ImproveTarget) => void;
  /** Stops a running Powerful / Ultra Max (the lyrics stay as they were). */
  onCancelImprove?: () => void;
  improveBusy?: boolean;
  improveStage?: string;
  /** 0..1 while Improve sync runs. */
  improveProgress?: number;
  /** Result of the last Improve sync of this project (confidence before → after, ...). */
  improveSummary?: string;
  /** Lock / unlock a line so AI Resync keeps it exactly. */
  onToggleLineLock?: (id: string) => void;
  /** "AI: find song + sync" agent: what it found for this project, and whether it is running. */
  songMatch?: SongMatchInfo | null;
  songAgentBusy?: boolean;
  songAgentStage?: string;
  onAiFindAndSync?: (override?: SongRunOverride) => void;
  /** Multi-song: songs saved on the project, the last scan report, and its live state. */
  songSections?: SongSectionInfo[] | null;
  multiSongReport?: SectionReport[] | null;
  multiSongBusy?: boolean;
  multiSongStage?: string;
  multiSongError?: string | null;
  multiSongSingleSong?: boolean;
  /** Open one song's engine votes straight away (deep link / harness). */
  multiSongOpenSectionId?: string;
  /** Playhead time (seconds) so the panel can highlight the song playing now. */
  activeTimeSec?: number;
  onDetectSongsInAudio?: () => void;
  onJumpToSection?: (sec: number) => void;
  /** Add missing words: singing with no words gets them from every model (2026-12-23). */
  onAddMissingWords?: () => void;
  /** AI Review & Fix: the Lyrics Review agent reviews the whole edit and fixes it live (Dec 2026). */
  onLyricsReview?: () => void;
  /** Manual lyrics: paste the full lyrics; the agent times every word to the vocals and verifies them. */
  onManualLyrics?: () => void;
  reviewBusy?: boolean;
  missingBusy?: boolean;
  missingStage?: string;
  missingProgress?: number;
  /** Song / lyrics provider and transcription-model choice. */
  songProviderPrefs?: SongProviderPrefs;
  onSongProviderPrefsChange?: (next: SongProviderPrefs) => void;
  apiKeyStatus?: Partial<Record<ApiKeyProvider, boolean>> | null;
  /** Sync preferences changed (quality, reveal lead, audio snap). */
  onSyncSettingsChange?: (next: SyncSettings, prev: SyncSettings) => void;
  onCommitHistory: () => void;
  stylePresets: SavedStylePreset[];
  /** Signed-in account; only its own presets can be updated, renamed or deleted. */
  currentUid?: string | null;
  activePresetId: string | null;
  presetBusyId: string | null;
  onSaveNewStylePreset: (name: string) => Promise<boolean> | boolean;
  onUpdateStylePreset: (presetId: string, newName?: string) => Promise<boolean> | boolean;
  onLoadStylePreset: (preset: SavedStylePreset) => void;
  onDeleteStylePreset: (presetId: string) => Promise<void> | void;
  /** Community preset library (everyone's uploads). */
  communityPresets?: CommunityPreset[];
  communityError?: string | null;
  communityBusyId?: string | null;
  onUploadCommunityPreset?: (preset: SavedStylePreset, note: string) => Promise<boolean> | boolean;
  onUseCommunityPreset?: (preset: CommunityPreset) => void;
  onCopyCommunityPreset?: (preset: CommunityPreset) => Promise<boolean> | boolean;
  onRemoveCommunityPreset?: (communityId: string) => Promise<void> | void;
  /** Extra classes for the panel root (phone layout lets the page scroll instead of the panel). */
  className?: string;
}


/**
 * What the last import did with the official lyrics, always visible (2026-12-27: the user could not
 * tell whether the song finder / pin ran): "Song: X – Artist (94%) · Lyrics: LRCLIB synced · Pinned ✓ ·
 * Auto-review: N fixes", or why it did not pin.
 */
/**
 * "Translate lyrics" (2026-12-27): the official lyrics stay in their own language; this shows them
 * translated (or both) on the same timing. Off by default; the user picks the language.
 */
const TranslateLyricsRow: React.FC<{ style: LyricStyleConfig | undefined; onTranslate: (cfg: LyricsTranslateSettings) => Promise<string> }> = ({ style, onTranslate }) => {
  const cfg = translateSettingsOf(style);
  const [busy, setBusy] = React.useState(false);
  const [note, setNote] = React.useState('');
  const run = async (next: LyricsTranslateSettings) => {
    setBusy(true);
    setNote('');
    try {
      setNote(await onTranslate(next));
    } catch (e) {
      setNote(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const sel = 'h-8 px-1.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]';
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-[11px]" data-testid="translate-lyrics">
      <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
        <input type="checkbox" checked={cfg.on} disabled={busy} onChange={(e) => void run({ ...cfg, on: e.target.checked })} data-testid="translate-toggle" />
        Translate lyrics
      </label>
      <select aria-label="Translate to" className={sel} value={cfg.to} disabled={busy} onChange={(e) => void run({ ...cfg, to: e.target.value })} data-testid="translate-to">
        {TRANSLATE_LANGUAGES.map((l) => (
          <option key={l.code} value={l.code}>
            {l.name}
          </option>
        ))}
      </select>
      {cfg.on && (
        <select aria-label="Show" className={sel} value={cfg.show} disabled={busy} onChange={(e) => void run({ ...cfg, show: e.target.value as LyricsTranslateSettings['show'] })} data-testid="translate-show">
          <option value="translated">Show translation</option>
          <option value="original">Show original</option>
          <option value="both">Show both</option>
        </select>
      )}
      {busy && <Loader2 className="w-3 h-3 animate-spin" />}
      {note && <span className="w-full text-[var(--text-muted)]">{note}</span>}
    </div>
  );
};

const PinStatusLine: React.FC<{ projectId: string }> = ({ projectId }) => {
  const saved = React.useMemo(() => loadAutoReview(projectId), [projectId]);
  if (!saved) return null;
  const text = saved.status || pinStatusLine(saved.song, { count: saved.count });
  const ok = Boolean(saved.song?.pinned);
  return (
    <div className={`text-[11px] leading-snug break-words ${ok ? 'text-[var(--success,#3fb950)]' : 'text-[var(--warning,#d29922)]'}`} data-testid="pin-status-line" title={saved.note}>
      {text}
    </div>
  );
};

/** Every setting the Fractal warp feature owns (its on / off switch included). */
const FRACTAL_WARP_KEYS = [
  'fractalWarpEnabled',
  'fractalWarpPosXEnabled',
  'fractalWarpPosYEnabled',
  'fractalWarpParallaxXEnabled',
  'fractalWarpParallaxYEnabled',
  'fractalWarpPosX',
  'fractalWarpPosY',
  'fractalWarpPosXSpeed',
  'fractalWarpPosYSpeed',
  'fractalWarpParallaxX',
  'fractalWarpParallaxY',
  'fractalWarpParallaxXSpeed',
  'fractalWarpParallaxYSpeed',
  'fractalWarpMagnitude',
  'fractalWarpDetail',
  'fractalWarpLacunarity',
  'fractalWarpOctaves',
  'fractalWarpScreenSpace',
] as const;

/** Fractal warp defaults used when a style's own preset leaves a key unset. */
const FRACTAL_WARP_FALLBACK: Record<(typeof FRACTAL_WARP_KEYS)[number], unknown> = {
  fractalWarpEnabled: false,
  fractalWarpPosXEnabled: false,
  fractalWarpPosYEnabled: false,
  fractalWarpParallaxXEnabled: false,
  fractalWarpParallaxYEnabled: true,
  fractalWarpPosX: 0,
  fractalWarpPosY: 0,
  fractalWarpPosXSpeed: 0,
  fractalWarpPosYSpeed: 0,
  fractalWarpParallaxX: 0,
  fractalWarpParallaxY: 22,
  fractalWarpParallaxXSpeed: 100,
  fractalWarpParallaxYSpeed: 100,
  fractalWarpMagnitude: 24,
  fractalWarpDetail: 100,
  fractalWarpLacunarity: 200,
  fractalWarpOctaves: 3,
  fractalWarpScreenSpace: false,
};

/** Whole-feature Reset shown in a section header (only while the feature differs from its default). */
const FeatureReset: React.FC<{ label: string; testId: string; onClick: () => void }> = ({ label, testId, onClick }) => (
  <button
    type="button"
    aria-label={`Reset ${label} to default`}
    title={`Reset ${label} to default`}
    data-testid={testId}
    onClick={onClick}
    className="shrink-0 h-7 px-2 inline-flex items-center gap-1 text-[11px] rounded-md border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]"
  >
    <RotateCcw className="w-3 h-3" aria-hidden="true" /> Reset
  </button>
);

export const LyricsInspector: React.FC<LyricsInspectorProps> = React.memo(({
  activeTab: rawActiveTab,
  onTabChange,
  previewToggle,
  project,
  activeLineId,
  getCurrentTime,
  selectedLineId,
  hasLocalMedia,
  isRefining,
  onSelectLine,
  onUpdateLine,
  onAddLine,
  onClearAllLines,
  onDeleteLine,
  onSplitLine,
  onMergeWithNext,
  onShiftAll,
  onStretchAll,
  onUpdateStyle: onUpdateStyleRaw,
  onTranslateLyrics,
  onSwitchStyle,
  onResetStyle,
  currentStylePinned = false,
  onSetCurrentStyle,
  onStopCurrentStyle,
  backgroundPhotos,
  backgroundPhotosVersion,
  photosPreparing = 0,
  onAddPhotos,
  onSetCdImage = () => undefined,
  onClearCdImage = () => undefined,
  onRemovePhoto,
  onMovePhoto,
  userFonts,
  onUploadFont,
  onUpdateMeta,
  onOpenImport,
  onRefineWithAi,
  onAiResync,
  aiResyncBusy = false,
  aiResyncStage = '',
  aiResyncProgress = 0,
  onImproveSync,
  onCancelImprove,
  improveBusy = false,
  improveStage = '',
  improveProgress = 0,
  improveSummary = '',
  onToggleLineLock,
  songMatch = null,
  songAgentBusy = false,
  songAgentStage = '',
  onAiFindAndSync,
  songSections = null,
  multiSongReport = null,
  multiSongBusy = false,
  multiSongStage = '',
  multiSongError = null,
  multiSongSingleSong = false,
  multiSongOpenSectionId,
  activeTimeSec,
  onDetectSongsInAudio,
  onJumpToSection,
  onAddMissingWords,
  onLyricsReview,
  onManualLyrics,
  reviewBusy,
  missingBusy = false,
  missingStage = '',
  missingProgress = 0,
  songProviderPrefs,
  onSongProviderPrefsChange,
  apiKeyStatus = null,
  onSyncSettingsChange,
  onCommitHistory,
  stylePresets: rawStylePresets,
  currentUid = null,
  activePresetId,
  presetBusyId,
  onSaveNewStylePreset,
  onUpdateStylePreset,
  onLoadStylePreset,
  onDeleteStylePreset,
  communityPresets: rawCommunityPresets,
  communityError = null,
  communityBusyId = null,
  onUploadCommunityPreset,
  onUseCommunityPreset,
  onCopyCommunityPreset,
  onRemoveCommunityPreset,
  className = '',
}) => {
  // an unknown tab value (old saved state) opens Lyrics instead of an empty panel
  const activeTab = normalizeInspectorTab(rawActiveTab);
  // whatever the preset database answered (null, odd entries), the panels get clean lists
  const stylePresets = useMemo(() => cleanPresetList(rawStylePresets), [rawStylePresets]);
  const communityPresets = useMemo(() => cleanPresetList(rawCommunityPresets), [rawCommunityPresets]);
  const [paletteCategory, setPaletteCategory] = useState<ColorPaletteCategory>('All');
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetFilter, setPresetFilter] = useState<'all' | 'current'>('all');
  const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
  const [editingPresetName, setEditingPresetName] = useState('');
  const [confirmDeletePresetId, setConfirmDeletePresetId] = useState<string | null>(null);
  const [confirmResetStyle, setConfirmResetStyle] = useState(false);
  const [confirmResetLook, setConfirmResetLook] = useState(false);
  const [syncSettings, setSyncSettings] = useState<SyncSettings>(() => loadSyncSettings());
  const [improveTarget, setImproveTarget] = useState<ImproveTarget>(() => loadImproveTarget());
  const updateSyncSettings = (patch: Partial<SyncSettings>) => {
    const next = { ...syncSettings, ...patch };
    saveSyncSettings(next);
    setSyncSettings(next);
    onSyncSettingsChange?.(next, syncSettings);
  };
  // the sync effort can also be picked in the import window: keep this panel in step
  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onChange = (e: Event) => {
      const d = (e as CustomEvent<SyncSettings>).detail;
      if (d?.syncEffort) setSyncSettings((cur) => (cur.syncEffort === d.syncEffort ? cur : { ...cur, ...syncEffortPatch(d.syncEffort) }));
    };
    window.addEventListener(SYNC_SETTINGS_EVENT, onChange);
    return () => window.removeEventListener(SYNC_SETTINGS_EVENT, onChange);
  }, []);
  const [paletteQuery, setPaletteQuery] = useState('');
  const { style } = project;
  // Every style edit goes through this wrapper so a control's one-time probe (see styleReset.tsx)
  // is captured instead of changing the style.
  const onUpdateStyle = useMemo(() => withStyleUpdateCapture(onUpdateStyleRaw), [onUpdateStyleRaw]);
  const activePreset = activePresetId ? stylePresets.find((p) => p.id === activePresetId) : undefined;
  const canUpdateActivePreset = canEditStylePreset(activePreset, currentUid);
  const activePresetDirty = useMemo(
    () =>
      activePreset
        ? isStylePresetDirty(
            activePreset,
            style,
            project.aspectRatio,
            presetDefaults(activePreset.styleId)
          )
        : false,
    [activePreset, style, project.aspectRatio]
  );

  const filteredPalettes = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    return COLOR_COMBINATIONS.filter((p) => {
      if (paletteCategory !== 'All' && p.category !== paletteCategory) return false;
      if (q && !p.label.toLowerCase().includes(q) && !p.category.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [paletteCategory, paletteQuery]);

  const applyColorPair = (bg: string, fg: string) => {
    if (isIlhamFxStyle(style.animationStyle)) {
      // fx styles keep their colours in ilhamFx: text colour + background colour (+ a matching big-copy colour)
      const cur = ilhamFxSettings(style);
      onUpdateStyle({ ilhamFx: { ...cur, ...fxColorComboPatch(style.animationStyle, bg, fg) } });
      return;
    }
    onUpdateStyle({
      solidColor: bg,
      gradientFrom: bg,
      gradientTo: bg,
      activeColor: fg,
      accentColor: fg,
      backdropMode: 'solid',
    });
  };

  const normalSize = style.normalTextSize ?? style.fontSize ?? 110;
  const bigWordSize = style.bigWordSize ?? 74;
  const wmMode: WatermarkMode = style.watermarkMode ?? 'always';
  const wmPosition: WatermarkPosition = style.watermarkPosition ?? 'near-auto';
  const wmTyping = Boolean(style.watermarkTyping);
  const isIlham = style.animationStyle === 'ilham-v1';
  const isRiri = style.animationStyle === 'riri-v1';
  const isFx = isIlhamFxStyle(style.animationStyle);
  const isRiriV2 = style.animationStyle === 'riri-v2';
  const isIlhamV2 = style.animationStyle === 'ilham-v2';
  const isStacked = isRiriV2 || isIlhamV2;
  // the classic styles drawn by canvasRenderer (kinetic flip, boxed narrow, ...): they alone use
  // auto-invert, big-word size, text sheen, the bottom symbol and colour pairs as text colours
  const isOurplaylist = style.animationStyle === 'ourplaylist-v1';
  // kenn v1 / natlusmd v1: self-contained two-colour styles with their own panels (colours, type, watermark)
  const isKenn = style.animationStyle === 'kenn-v1';
  const isNatlus = style.animationStyle === 'natlusmd-v1';
  const isEvx = style.animationStyle === 'evxlyrics-v1';
  const isEvx2 = style.animationStyle === 'evxlyrics-v2';
  // primo v1 (CD case): own panel (CD picture, lyrics, case, camera, watermark)
  const isPrimoCd = style.animationStyle === 'primo-v1';
  const isOurplaylist2 = style.animationStyle === 'ourplaylist-v2';
  const isThunder2 = style.animationStyle === 'thunderclouds-v2';
  const isRiri3 = style.animationStyle === 'riri-v3';
  // thunderclouds v1: own panel (look, CD picture, lyrics, case, motion, background, watermark)
  const isThunder1 = style.animationStyle === 'thunderclouds-v1';
  // vibey v1: own panel (colour combos, effect mix, motion, fonts, sizes, watermark)
  const isVibeyV1 = style.animationStyle === 'vibey-v1';
  // rincvz v1: own panel (colours, effect mix, fonts, sizes, texture, watermark)
  const isRincvzV1 = style.animationStyle === 'rincvz-v1';
  // ezret v1: own panel (colour pairs, effect mix, fonts, sizes, landing / glow / flicker, watermark)
  const isEzretV1 = style.animationStyle === 'ezret-v1';
  // sir.erok v1 / rain lyrics v1: own panels (palettes, fonts, effect mix with settings under each switch, watermark)
  const isSirErokV1 = style.animationStyle === 'sir-erok-v1';
  // sir.erok v2: own panel (CD + case + handle + audio bars, text block, effect mix, watermark)
  const isSirErokV2 = style.animationStyle === 'sir-erok-v2';
  const isRainLyricsV1 = style.animationStyle === 'rain-lyrics-v1';
  // ilham v3: own panel (night-drive grade, word-by-word cyan typing, float, glow, handle)
  const isIlhamV3 = style.animationStyle === 'ilham-v3';
  // ilham v5: own panel (colour combos, type-in smear, small / big, first-word stretch, background, watermark)
  const isIlhamV5 = style.animationStyle === 'ilham-v5';
  // ourplaylist v3: own panel (music-player screen: Effects switches per part, colour palettes)
  const isOurplaylist3 = style.animationStyle === 'ourplaylist-v3';
  // typography edit v1-v5: own panels (palettes, fonts + upload, motion, effects, watermark)
  const isTypoEdit = typeof style.animationStyle === 'string' && style.animationStyle.startsWith('typography-edit-v');
  // ourplaylist v4: own panel (lyrics text, effects, layout, background)
  const isOurplaylist4 = style.animationStyle === 'ourplaylist-v4';
  const isOwnPanel = isOurplaylist || isKenn || isNatlus || isEvx || isEvx2 || isPrimoCd || isOurplaylist2 || isThunder2 || isRiri3 || isThunder1 || isVibeyV1 || isRincvzV1 || isEzretV1 || isSirErokV1 || isSirErokV2 || isRainLyricsV1 || isIlhamV3 || isIlhamV5 || isOurplaylist3 || isOurplaylist4 || isTypoEdit;
  const isStandard = !isIlham && !isRiri && !isFx && !isOwnPanel;
  const fx = ilhamFxSettings(style);
  const setFx = (patch: Partial<IlhamFxSettings>) => onUpdateStyle({ ilhamFx: { ...fx, ...patch } });
  const setFractal = (patch: Partial<FractalRidgesSettings>) => setFx({ fractal: { ...fx.fractal, ...patch } });
  // Colour combos work on every style: classic styles keep them in solidColor / activeColor, the fx
  // styles (ilham v1 glow, riri v2, ilham v2) in their own ilhamFx text / background colours.
  const FX_BG_FALLBACK = isRiriV2 ? '#010307' : isIlhamV2 ? '#010101' : '#141922';
  const comboBg = isFx ? fx.bgColor || FX_BG_FALLBACK : style.solidColor.startsWith('#') ? style.solidColor : '#330704';
  const comboFg = isFx ? fx.textColor : style.activeColor.startsWith('#') ? style.activeColor : '#F8DB9B';
  const setComboBg = (c: string) => (isFx ? setFx({ bgColor: c.toUpperCase() }) : onUpdateStyle({ solidColor: c, gradientFrom: c }));
  const setComboFg = (c: string) => (isFx ? setFx({ textColor: c.toUpperCase() }) : onUpdateStyle({ activeColor: c, accentColor: c }));
  const textColors = fx.textColors;
  const setTextColors = (list: string[]) => setFx({ textColors: list.slice(0, FX_MAX_TEXT_COLORS) });
  // ilham v1, ilham v1 glow and ilham v2 share one set of ridges; riri v2 has its own.
  const ridgeDefaults: FractalRidgesSettings = ridgeDefaultsFor(style.animationStyle);
  // "Flow speed" drives drift and evolution together, as a multiple of the style's default motion.
  const ridgeFlowBase = Math.hypot(ridgeDefaults.driftX, ridgeDefaults.driftY) || 1;
  const ridgeFlow = Math.round((Math.hypot(fx.fractal.driftX, fx.fractal.driftY) / ridgeFlowBase) * 100);
  const setRidgeFlow = (pct: number) => {
    const k = Math.max(0, pct) / 100;
    // keep the chosen flow direction while changing the speed
    const dir = Math.atan2(fx.fractal.driftY, fx.fractal.driftX);
    const hasDir = Math.hypot(fx.fractal.driftX, fx.fractal.driftY) > 1e-6;
    const mag = ridgeFlowBase * k;
    setFractal({
      driftX: hasDir ? Math.cos(dir) * mag : ridgeDefaults.driftX * k,
      driftY: hasDir ? Math.sin(dir) * mag : ridgeDefaults.driftY * k,
      evolutionSpeed: ridgeDefaults.evolutionSpeed * k,
    });
  };
  // "Flow direction": which way the ridges drift through the letters (degrees, 0 = to the right,
  // 90 = down), keeping the flow speed.
  const ridgeDirDefault = Math.round((Math.atan2(ridgeDefaults.driftY, ridgeDefaults.driftX) * 180) / Math.PI);
  const ridgeDir = Math.hypot(fx.fractal.driftX, fx.fractal.driftY) > 1e-6 ? Math.round((Math.atan2(fx.fractal.driftY, fx.fractal.driftX) * 180) / Math.PI) : ridgeDirDefault;
  const setRidgeDir = (deg: number) => {
    const mag = Math.hypot(fx.fractal.driftX, fx.fractal.driftY) || ridgeFlowBase;
    const r = (deg * Math.PI) / 180;
    setFractal({ driftX: Math.cos(r) * mag, driftY: Math.sin(r) * mag });
  };
  const [bgPickError, setBgPickError] = useState<string | null>(null);
  const pickMovingBackground = async (file: File) => {
    const kind = movingBackdropKind(file);
    if (!kind) {
      setBgPickError('Choose a video (MP4, MOV, WebM) or a GIF.');
      return;
    }
    if (file.size > 400 * 1024 * 1024) {
      setBgPickError('That file is over 400 MB.');
      return;
    }
    const id = createAssetId('bgmedia');
    const ok = await saveAsset({ id, kind: 'bgmedia', blob: file, name: file.name, mimeType: file.type || (kind === 'gif' ? 'image/gif' : 'video/mp4'), savedAt: Date.now() });
    if (!ok) {
      setBgPickError('Could not store the file on this device.');
      return;
    }
    setBgPickError(null);
    setFx({ bgMediaId: id, bgMediaKind: kind, bgMediaName: file.name.slice(0, 120) });
  };
  // ilham v1, ilham v1 glow and ilham v2 draw the ridges as coloured lines with a Ridge colour control;
  // riri v2 keeps its colour 1 → colour 2 field.
  const ridgeLinesUi = !isRiriV2 && (isIlham || isFx);
  const ridgeTextColour = (isFx ? fx.textColor : style.activeColor && style.activeColor.startsWith('#') ? style.activeColor : '#F4F4F2').toUpperCase();
  const ridgeLine = fx.fractal.lineColor === 'auto' || !fx.fractal.lineColor ? 'auto' : fx.fractal.lineColor.toUpperCase();
  const setRidgeLine = (c: string) => setFractal(c === 'auto' ? { lineColor: 'auto' } : { lineColor: c.toUpperCase(), ...(fx.fractal.blend === 'contrast' ? { blend: 'normal' as const } : {}) });
  const renderRidgeColour = () => {
    const sw: Array<{ id: string; label: string; c: string }> = [
      { id: 'white', label: 'White', c: '#FFFFFF' },
      { id: 'black', label: 'Black', c: '#000000' },
      { id: 'text', label: 'Text colour', c: ridgeTextColour },
    ];
    const isSw = (c: string) => ridgeLine === c;
    const custom = ridgeLine !== 'auto' && !sw.some((x) => isSw(x.c));
    const ring = (on: boolean) => (on ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-panel,#111)]' : '');
    return (
      <div className="space-y-1" data-testid="ridge-colour">
        <div className="flex justify-between text-[11px]">
          <span className="text-[var(--text-muted)]">Ridge colour</span>
          <span className="font-mono-time text-[var(--text-secondary)]">{ridgeLine === 'auto' ? 'Auto' : ridgeLine}</span>
        </div>
        <div className="flex items-center gap-2 flex-wrap" role="radiogroup" aria-label="Ridge colour">
          <button
            type="button"
            role="radio"
            aria-checked={ridgeLine === 'auto'}
            aria-label="Ridge colour auto contrast"
            title="Auto: dark lines on light letters, light lines on dark letters"
            onClick={() => setRidgeLine('auto')}
            className={`h-7 px-2 text-[11px] rounded border ${ridgeLine === 'auto' ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border-[var(--accent)]/60' : 'text-[var(--text-muted)] border-[var(--border-subtle)]'}`}
          >
            Auto
          </button>
          {sw.map((x) => (
            <button
              key={x.id}
              type="button"
              role="radio"
              aria-checked={isSw(x.c)}
              aria-label={`Ridge colour ${x.label}`}
              title={x.label}
              onClick={() => setRidgeLine(x.c)}
              className={`w-7 h-7 rounded-full border border-[var(--border-subtle)] ${ring(isSw(x.c))} ${x.id === 'text' ? 'text-[11px] font-semibold' : ''}`}
              style={{ background: x.c, color: x.id === 'text' ? (contrastHex(x.c)) : undefined }}
            >
              {x.id === 'text' ? 'Aa' : ''}
            </button>
          ))}
          <label className={`relative w-7 h-7 rounded-full overflow-hidden border border-[var(--border-subtle)] ${ring(custom)}`} title="Custom colour" style={{ background: custom ? ridgeLine : 'conic-gradient(#f33,#ff3,#3f3,#3ff,#33f,#f3f,#f33)' }}>
            <input
              type="color"
              aria-label="Ridge colour custom"
              value={ridgeLine === 'auto' ? '#FF3B30' : ridgeLine}
              onChange={(e) => setRidgeLine(e.target.value)}
              className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
            />
          </label>
        </div>
        {ridgeLine !== 'auto' && (
          <p className="text-[11px] leading-snug text-[var(--text-muted)]">Lines close to the letter colour (white on white) get a thin dark or light edge so they still show.</p>
        )}
      </div>
    );
  };
  const renderRidgesBody = () => (
                  <div className="space-y-2" data-testid="fractal-ridges-section">
                        {frSlider('Visibility', 'opacity', 0, 100, 1)}
                        {frSlider('Highlight', 'intensity', 0.1, 1.5, 0.01)}
                        {frSlider('Sharpness (thinner crests)', 'contrast', 0, 100, 1)}
                        <div className="space-y-1" key="fr-width">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-[var(--text-muted)]">Line width</span>
                            <span className="font-mono-time text-[var(--text-secondary)]">{(fx.fractal.width ?? 1).toFixed(2)}×</span>
                          </div>
                          <input
                            type="range"
                            aria-label="Fractal ridges line width"
                            min={RIDGE_WIDTH_MIN}
                            max={RIDGE_WIDTH_MAX}
                            step={0.05}
                            value={fx.fractal.width ?? 1}
                            onChange={(e) => setFractal({ width: Number(e.target.value) })}
                            className="w-full studio-slider"
                          />
                        </div>
                        {ridgeLinesUi ? (
                          renderRidgeColour()
                        ) : (
                          <label className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                            <span>Auto contrast (lines stay visible on any text colour)</span>
                            <input
                              type="checkbox"
                              aria-label="Fractal ridges auto contrast"
                              checked={fx.fractal.blend === 'contrast'}
                              onChange={(e) => setFractal({ blend: e.target.checked ? 'contrast' : ridgeDefaults.blend === 'contrast' ? 'difference' : ridgeDefaults.blend })}
                              className="accent-[var(--accent)] w-4 h-4 rounded"
                            />
                          </label>
                        )}
                        {frSlider('Size (higher = smaller ridges)', 'scale', 0.1, 4, 0.05)}
                        <div className="space-y-1" key="fr-flow">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-[var(--text-muted)]">Flow speed</span>
                            <span className="font-mono-time text-[var(--text-secondary)]">{ridgeFlow}%</span>
                          </div>
                          <input
                            type="range"
                            aria-label="Fractal ridges flow speed"
                            min={0}
                            max={300}
                            step={5}
                            value={Math.min(300, ridgeFlow)}
                            onChange={(e) => setRidgeFlow(Number(e.target.value))}
                            className="w-full studio-slider"
                          />
                        </div>
                        <div className="space-y-1" key="fr-dir">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-[var(--text-muted)]">Flow direction</span>
                            <span className="font-mono-time text-[var(--text-secondary)]">{ridgeDir}°</span>
                          </div>
                          <input
                            type="range"
                            aria-label="Fractal ridges flow direction"
                            min={-180}
                            max={180}
                            step={5}
                            value={ridgeDir}
                            onChange={(e) => setRidgeDir(Number(e.target.value))}
                            className="w-full studio-slider"
                          />
                        </div>
                        <FxAdvanced label="Advanced ridge settings" testId="fractal-ridges-more">
                        <div data-testid="fractal-ridges-advanced">
                          <div className="space-y-2">
                        <div className="grid grid-cols-3 gap-1 p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-input))] border border-[var(--border-subtle)]" role="radiogroup" aria-label="Ridges blend">
                          {(ridgeLinesUi ? (['normal', 'difference', 'screen', 'add', 'overlay', 'soft-light'] as const) : (['contrast', 'overlay', 'screen', 'add', 'soft-light', 'normal', 'difference'] as const)).map((b) => {
                            // the ilham line styles: 'normal' also stands for the saved 'contrast' blend (lines painted as they are)
                            const on = fx.fractal.blend === b || (ridgeLinesUi && b === 'normal' && fx.fractal.blend === 'contrast');
                            return (
                              <button
                                key={b}
                                type="button"
                                role="radio"
                                aria-checked={on}
                                onClick={() => setFractal({ blend: b })}
                                className={`h-7 text-[11px] rounded capitalize ${on ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-[var(--hl)]' : 'text-[var(--text-muted)] border border-transparent'}`}
                              >
                                {b === 'contrast' ? 'auto' : b}
                              </button>
                            );
                          })}
                        </div>
                        {ridgeLinesUi && (
                          <p className="text-[11px] leading-snug text-[var(--text-muted)]">Normal paints the ridge colour as it is. Add / Screen only brighten and Overlay / Soft light keep white letters white, so on white text pick Normal or Difference.</p>
                        )}
                        {frSlider('Evolution', 'evolution', -50, 50, 0.1)}
                        {frSlider('Evolution speed', 'evolutionSpeed', -5, 5, 0.05)}
                        {frSlider('Scale (fine)', 'scale', 0.01, 50, 0.01)}
                        {frSlider('Stretch X', 'stretchX', 0.01, 10, 0.01)}
                        {frSlider('Stretch Y', 'stretchY', 0.01, 10, 0.01)}
                        {frSlider('Seed', 'seed', 0, 5, 0.01)}
                        {frSlider('Octaves', 'octaves', 1, 9, 1)}
                        {frSlider('Angle', 'angle', -180, 180, 1)}
                        {frSlider('Offset drift X (per s)', 'driftX', -50, 50, 0.5)}
                        {frSlider('Offset drift Y (per s)', 'driftY', -50, 50, 0.5)}
                        {frSlider('Offset X', 'offsetX', -100, 100, 0.5)}
                        {frSlider('Offset Y', 'offsetY', -100, 100, 0.5)}
                        {frSlider('Parallax X', 'parallaxX', -10, 10, 0.05)}
                        {frSlider('Parallax Y', 'parallaxY', -10, 10, 0.05)}
                          </div>
                        </div>
                        </FxAdvanced>
                        <div className="flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
                          {!ridgeLinesUi && (
                          <>
                          <label className="flex items-center gap-1.5">
                            Colour 1
                            <input type="color" aria-label="Ridges colour 1 (valleys)" value={fx.fractal.color1} onChange={(e) => setFractal({ color1: e.target.value.toUpperCase() })} className="w-7 h-7 rounded border border-[var(--border-subtle)] bg-transparent" />
                          </label>
                          <label className="flex items-center gap-1.5">
                            Colour 2
                            <input type="color" aria-label="Ridges colour 2 (ridges)" value={fx.fractal.color2} onChange={(e) => setFractal({ color2: e.target.value.toUpperCase() })} className="w-7 h-7 rounded border border-[var(--border-subtle)] bg-transparent" />
                          </label>
                          </>
                          )}
                          <button type="button" className="ml-auto underline" onClick={() => setFx({ fractal: ridgeDefaults })}>
                            Reset
                          </button>
                        </div>
                  </div>
  );
  const frSlider = (label: string, key: keyof FractalRidgesSettings, min: number, max: number, step: number) => {
    const v = Number(fx.fractal[key]);
    return (
      <div className="space-y-1" key={`fr-${key}`}>
        <div className="flex justify-between text-[11px]">
          <span className="text-[var(--text-muted)]">{label}</span>
          <span className="font-mono-time text-[var(--text-secondary)]">{step >= 1 ? Math.round(v) : v.toFixed(2)}</span>
        </div>
        <input
          type="range"
          aria-label={`Fractal ridges ${label}`}
          min={min}
          max={max}
          step={step}
          value={v}
          onChange={(e) => setFractal({ [key]: Number(e.target.value) } as Partial<FractalRidgesSettings>)}
          className="w-full accent-[var(--accent)]"
        />
      </div>
    );
  };
  const fxSlider = (label: string, key: keyof IlhamFxSettings, min: number, max: number, unit = '') => (
    <div className="space-y-1" key={key}>
      <div className="flex justify-between text-[11px]">
        <span className="text-[var(--text-muted)]">{label}</span>
        <span className="font-mono-time text-[var(--text-secondary)]">
          {Math.round(Number(fx[key]))}
          {unit}
        </span>
      </div>
      <input
        type="range"
        aria-label={label}
        min={min}
        max={max}
        step={1}
        value={Number(fx[key])}
        onChange={(e) => setFx({ [key]: Number(e.target.value) } as Partial<IlhamFxSettings>)}
        className="w-full studio-slider"
      />
    </div>
  );
  // classic styles: the bottom symbol picker (shown in the Bottom symbol effect's settings)
  const renderSymbolGrid = () => (
              <div className="grid grid-cols-4 gap-1.5">
                {SYMBOL_OPTIONS.map((sym) => {
                  const isActive = (style.bottomSymbol ?? 'star') === sym.id;
                  return (
                    <button
                      key={sym.id}
                      type="button"
                      aria-label={`Symbol ${sym.label}`}
                      aria-pressed={isActive}
                      onClick={() => onUpdateStyle({ bottomSymbol: sym.id })}
                      className={`py-1.5 px-1 rounded-md border flex flex-col items-center gap-0.5 transition-colors ${
                        isActive
                          ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]'
                          : 'bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                      }`}
                    >
                      <MiniSymbolGlyph id={sym.id} />
                      <span className="text-[11px] leading-tight">{sym.label}</span>
                    </button>
                  );
                })}
              </div>
  );
  // ilham v2: the cycling text colours (shown in the Colour palette effect's settings)
  const renderPaletteEditor = () => (

                      <div className="space-y-1.5" data-testid="text-colors-editor">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-[var(--text-muted)]">Text colours (cycle through)</span>
                          <div className="grid grid-cols-2 gap-0.5 p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-input))] border border-[var(--border-subtle)]" role="radiogroup" aria-label="Colour order">
                            {(['order', 'random'] as const).map((m) => (
                              <button
                                key={m}
                                type="button"
                                role="radio"
                                aria-checked={fx.colorOrder === m}
                                onClick={() => setFx({ colorOrder: m })}
                                className={`h-6 px-2 text-xs rounded ${fx.colorOrder === m ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-[var(--hl)]' : 'text-[var(--text-muted)] border border-transparent'}`}
                              >
                                {m === 'order' ? 'In order' : 'Random'}
                              </button>
                            ))}
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {textColors.map((c, i) => (
                            <div key={`${i}-${c}`} className="flex flex-col items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] p-1">
                              <input
                                type="color"
                                aria-label={`Text colour ${i + 1}`}
                                value={c}
                                onChange={(e) => setTextColors(textColors.map((x, j) => (j === i ? e.target.value.toUpperCase() : x)))}
                                className="w-7 h-7 rounded border border-[var(--border-subtle)] bg-transparent"
                              />
                              <div className="flex items-center gap-0.5 text-[11px] text-[var(--text-muted)]">
                                <button
                                  type="button"
                                  aria-label={`Move colour ${i + 1} earlier`}
                                  disabled={i === 0}
                                  onClick={() => {
                                    const next = [...textColors];
                                    [next[i - 1], next[i]] = [next[i], next[i - 1]];
                                    setTextColors(next);
                                  }}
                                  className="px-0.5 disabled:opacity-30"
                                >
                                  ‹
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Remove colour ${i + 1}`}
                                  disabled={textColors.length <= 1}
                                  onClick={() => setTextColors(textColors.filter((_, j) => j !== i))}
                                  className="px-0.5 disabled:opacity-30"
                                >
                                  ×
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Move colour ${i + 1} later`}
                                  disabled={i === textColors.length - 1}
                                  onClick={() => {
                                    const next = [...textColors];
                                    [next[i + 1], next[i]] = [next[i], next[i + 1]];
                                    setTextColors(next);
                                  }}
                                  className="px-0.5 disabled:opacity-30"
                                >
                                  ›
                                </button>
                              </div>
                            </div>
                          ))}
                          {textColors.length < FX_MAX_TEXT_COLORS && (
                            <button
                              type="button"
                              aria-label="Add a text colour"
                              onClick={() => setTextColors([...textColors, ILHAM_V2_PALETTE[textColors.length % ILHAM_V2_PALETTE.length]])}
                              className="h-8 px-2 rounded-md border border-dashed border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)]"
                            >
                              + Add
                            </button>
                          )}
                        </div>
                        <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                          <span>Each colour holds for two phrases{fx.colorOrder === 'random' ? ', shuffled, never the same twice in a row' : ''}.</span>
                          <button type="button" className="underline" onClick={() => setFx({ textColors: [...ILHAM_V2_PALETTE], colorOrder: 'order' })}>
                            Reset
                          </button>
                        </div>
                      </div>
                    
  );
  const riri = ririSettings(style);
  const setRiri = (patch: Partial<RiriSettings>) => onUpdateStyle({ riri: { ...riri, ...patch } });
  const finisher = wordFinisherSettings(style);
  const photoIds = style.backgroundPhotoIds ?? [];
  const photoById = new Map(backgroundPhotos.map((p) => [p.id, p]));
  // CD styles: the photo the disc shows (own CD image, else the first background photo)
  const cdImageId = cdImageIdOf(style);
  const discThumb = <PhotoThumb photo={photoById.get(cdImageId || photoIds[0])} />;
  void backgroundPhotosVersion;
  const wmMotion = style.watermarkMotion !== false;
  const wmMotionIntensity = style.watermarkMotionIntensity ?? 100;
  const wmEveryLines = style.watermarkEveryLines ?? 3;
  const wmOpacity = style.watermarkOpacity ?? 55;
  const wmSize = style.watermarkSize ?? 18;
  const textSheen = Boolean(style.textSheen);
  const warpEnabled = Boolean(style.fractalWarpEnabled);
  const warpPosXEnabled = Boolean(style.fractalWarpPosXEnabled);
  const warpPosYEnabled = Boolean(style.fractalWarpPosYEnabled);
  const warpParallaxXEnabled = Boolean(style.fractalWarpParallaxXEnabled);
  const warpParallaxYEnabled = style.fractalWarpParallaxYEnabled !== false;
  const warpPosX = style.fractalWarpPosX ?? 0;
  const warpPosY = style.fractalWarpPosY ?? 0;
  const warpPosXSpeed = style.fractalWarpPosXSpeed ?? 0;
  const warpPosYSpeed = style.fractalWarpPosYSpeed ?? 0;
  const warpParallaxX = style.fractalWarpParallaxX ?? 0;
  const warpParallaxY = style.fractalWarpParallaxY ?? 22;
  const warpParallaxXSpeed = style.fractalWarpParallaxXSpeed ?? 100;
  const warpParallaxYSpeed = style.fractalWarpParallaxYSpeed ?? 100;
  const warpMagnitude = style.fractalWarpMagnitude ?? 24;
  const warpDetail = style.fractalWarpDetail ?? 100;
  const warpLacunarity = style.fractalWarpLacunarity ?? 200;
  const warpOctaves = Math.round(
    clamp(style.fractalWarpOctaves ?? 3, FRACTAL_WARP_MIN_OCTAVES, FRACTAL_WARP_MAX_OCTAVES)
  );
  const warpScreenSpace = Boolean(style.fractalWarpScreenSpace);
  // whole-feature reset: every Fractal warp setting AND its on / off switch, back to the style's default
  const warpDefaults = presetDefaults(style.animationStyle);
  const warpDefault = (k: (typeof FRACTAL_WARP_KEYS)[number]): unknown =>
    (warpDefaults as unknown as Record<string, unknown>)[k] ?? FRACTAL_WARP_FALLBACK[k];
  const warpDirty = FRACTAL_WARP_KEYS.some((k) => !sameSettingValue(readPath(style, k) ?? FRACTAL_WARP_FALLBACK[k], warpDefault(k)));
  const resetWarpToDefault = () => {
    const patch: Record<string, unknown> = {};
    for (const k of FRACTAL_WARP_KEYS) patch[k] = warpDefault(k);
    onUpdateStyle(patch as Partial<LyricStyleConfig>);
  };
  // Fractal warp v2 (nested settings object; see fractalWarpV2.ts)
  const fw2 = fractalWarpV2Settings(style);
  const setFw2 = (patch: Partial<FractalWarpV2Settings>) => onUpdateStyle({ fractalWarpV2: { ...fw2, ...patch } });
  const fw2Defaults = fractalWarpV2Settings(presetDefaults(style.animationStyle));
  const fw2Dirty = !sameSettingValue(fw2, fw2Defaults);
  const resetFw2ToDefault = () => onUpdateStyle({ fractalWarpV2: { ...fw2Defaults } });
  const fw2PresetId = findMatchingFractalWarpV2PresetId(fw2);
  const deepGlow = getDeepGlowFromStyle(style);
  const updateDeepGlow = (patch: Partial<typeof deepGlow>) => {
    onUpdateStyle({ deepGlow: normalizeDeepGlow({ ...deepGlow, ...patch }) });
  };
  const deepGlowDefault = normalizeDeepGlow(DEEP_GLOW_DEFAULTS);
  const deepGlowDirty = !sameSettingValue(deepGlow, deepGlowDefault);

  // Word finisher picker (shared: typography section, and the own-panel styles that hide that section:
  // ourplaylist v1, kenn v1, evxlyrics v1, primo v1 CD, riri v3)
  const finisherControls = (
              <div className="space-y-1" data-testid="word-finisher">
                <span className="text-[11px] text-[var(--text-muted)] block">Word finisher</span>
                <div className="grid grid-cols-3 gap-1 p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-input))] border border-[var(--border-subtle)]" role="radiogroup" aria-label="Word finisher">
                  {([
                    { id: 'none' as const, label: 'None' },
                    { id: 'typing' as const, label: 'By syllable' },
                    { id: 'line-end' as const, label: 'End of line' },
                  ]).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      role="radio"
                      aria-checked={finisher.mode === o.id}
                      onClick={() => onUpdateStyle({ finisher: { ...finisher, mode: o.id } })}
                      className={`h-9 text-[11px] font-medium rounded-[7px] transition-[background-color,color,border-color] duration-200 ${finisher.mode === o.id ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-[var(--hl)]' : 'text-[var(--text-muted)] border border-transparent'}`}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
                {finisher.mode !== 'none' && (
                  <div className="flex flex-wrap items-center gap-1 pt-1" role="radiogroup" aria-label="Finisher symbol">
                    {WORD_FINISHER_SYMBOLS.map((sym) => (
                      <button
                        key={sym}
                        type="button"
                        role="radio"
                        aria-label={sym === 'custom' ? 'Custom finisher' : `Finisher ${sym}`}
                        aria-checked={finisher.symbol === sym}
                        onClick={() => onUpdateStyle({ finisher: { ...finisher, symbol: sym } })}
                        className={`h-8 min-w-9 px-2 rounded-md border text-xs ${finisher.symbol === sym ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]' : 'bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-secondary)]'}`}
                      >
                        {sym === 'custom' ? 'Custom' : sym}
                      </button>
                    ))}
                    {finisher.symbol === 'custom' && (
                      <input
                        type="text"
                        aria-label="Custom finisher text"
                        maxLength={4}
                        value={finisher.custom}
                        placeholder="e.g. ..."
                        onChange={(e) => onUpdateStyle({ finisher: { ...finisher, custom: e.target.value.slice(0, 4) } })}
                        className="w-20 h-8 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                      />
                    )}
                  </div>
                )}
                {finisher.mode === 'typing' && (
                  <label className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] cursor-pointer pt-1">
                    <span>Keep mark on finished word</span>
                    <input
                      type="checkbox"
                      aria-label="Keep mark on finished word"
                      checked={finisher.keepMark === true}
                      onChange={(e) => onUpdateStyle({ finisher: { ...finisher, keepMark: e.target.checked } })}
                      className="accent-[var(--accent)] w-4 h-4 rounded"
                    />
                  </label>
                )}
                <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                  {finisher.mode === 'typing'
                    ? `Long words finish in 1-5 steps by syllable as they are sung (more steps for longer words), e.g. "ex${finisherText(finisher) || '-'}" → "extra${finisherText(finisher) || '-'}" → "extraordi${finisherText(finisher) || '-'}" → "extraordinary${finisher.keepMark ? finisherText(finisher) || '-' : ''}". Short and one-syllable words appear whole.`
                    : finisher.mode === 'line-end'
                      ? `The mark follows the last word of every line, e.g. "nothing${finisherText(finisher) || '~'}".`
                      : 'Add a mark to words as they appear (off keeps the style as it is).'}
                </p>
                <SyllableTimingControls />
              </div>
  );

  return (
    <aside
      aria-label="Lyrics and video styling inspector"
      className={`w-full lg:w-[368px] xl:w-[396px] shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] flex flex-col min-h-0 ${className}`}
    >
      {/* Tab bar (lays itself out even without the design-system CSS) */}
      <InspectorTabBar activeTab={activeTab} onTabChange={onTabChange} preview={previewToggle} />

      {/* Scrollable panel body */}
      <div className="flex-1 overflow-y-auto studio-scroll min-h-0">
        <PanelErrorBoundary
          label={activeTab === 'style' ? 'Style settings' : activeTab === 'track' ? 'Track settings' : 'Lyrics editor'}
          resetKey={`${activeTab}:${project.id}:${style?.animationStyle ?? ''}`}
        >
        {activeTab === 'lyrics' && (
          <div className="p-3 space-y-3">
            <PinStatusLine projectId={project.id} />
            {onTranslateLyrics && <TranslateLyricsRow style={project.style} onTranslate={onTranslateLyrics} />}
            {/* Quick toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-[var(--border-subtle)]">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onAddLine(getCurrentTime())}
                  className="lyr-tool inline-flex items-center gap-1.5 pl-2 pr-3 py-1 text-xs font-semibold rounded-full bg-[var(--bg-surface-raised)] border border-[var(--border-strong)] shadow-[var(--hl)] text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add line
                </button>
                <button
                  type="button"
                  onClick={() => onShiftAll(-0.2)}
                  title="Shift all lines 0.2s earlier"
                  className="lyr-tool px-2.5 py-1 text-[11px] font-mono-time rounded-full border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap shrink-0"
                >
                  -0.2s
                </button>
                <button
                  type="button"
                  onClick={() => onShiftAll(0.2)}
                  title="Shift all lines 0.2s later"
                  className="lyr-tool px-2.5 py-1 text-[11px] font-mono-time rounded-full border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] whitespace-nowrap shrink-0"
                >
                  +0.2s
                </button>
              </div>
              <div className="flex items-center gap-1">
                {onManualLyrics && (
                  <button
                    type="button"
                    data-testid="manual-lyrics"
                    disabled={reviewBusy || missingBusy || improveBusy || aiResyncBusy || isRefining || songAgentBusy || !hasLocalMedia}
                    onClick={() => onManualLyrics()}
                    title="Paste the song's full lyrics: the AI times every word to the vocals, verifies and completes them. Your words stay exactly as pasted. One undo step."
                    className="lyr-tool inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--accent)_22%,transparent)] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    Paste lyrics
                  </button>
                )}
                {project.lyrics.length > 0 && (
                  <button
                    type="button"
                    onClick={onClearAllLines}
                    title="Remove all lyrics"
                    className="lyr-tool px-2.5 py-1 text-xs font-medium rounded-full text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_10%,transparent)] whitespace-nowrap shrink-0"
                  >
                    Clear
                  </button>
                )}
                <button
                  type="button"
                  disabled={isRefining || !hasLocalMedia || project.lyrics.length === 0}
                  onClick={onRefineWithAi}
                  title="Re-time every word with AI against the uploaded audio (maximum quality)"
                  className="lyr-tool inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full text-[var(--accent)] hover:bg-[var(--accent-soft)] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isRefining ? 'animate-spin' : ''}`} />
                  {isRefining ? 'Syncing…' : 'Re-sync'}
                </button>
                {onAiResync && (
                  <button
                    type="button"
                    disabled={aiResyncBusy || isRefining || songAgentBusy || !hasLocalMedia || project.lyrics.length === 0}
                    onClick={() => onAiResync()}
                    title="AI Resync: the AI listens to the whole song, fixes missing or wrong words and re-times every word and line like a human editor. Locked lines stay as they are. One undo step."
                    className="lyr-tool inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-full bg-[var(--accent-soft)] text-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--accent)_22%,transparent)] disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                  >
                    <Wand2 className={`w-3.5 h-3.5 ${aiResyncBusy ? 'animate-pulse' : ''}`} />
                    {aiResyncBusy ? 'Resyncing…' : 'AI Resync'}
                  </button>
                )}
              </div>
            </div>

            {onImproveSync && (
              <div className="mb-3">
                <div className="text-[11px] font-medium text-[var(--text-secondary)] mb-1.5" id="improve-target-label">Improve: what to fix</div>
                <div className="grid grid-cols-4 gap-1.5 mb-2" role="radiogroup" aria-labelledby="improve-target-label">
                  {IMPROVE_TARGETS.map((t) => {
                    const on = improveTarget === t;
                    return (
                      <button
                        key={t}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        data-improve-target={t}
                        disabled={improveBusy}
                        title={IMPROVE_TARGET_LABELS[t].hint}
                        onClick={() => {
                          setImproveTarget(t);
                          saveImproveTarget(t);
                        }}
                        className={`min-h-[36px] rounded-lg border px-1.5 text-[11.5px] font-semibold leading-tight transition-colors disabled:opacity-50 ${
                          on
                            ? 'border-[color-mix(in_srgb,var(--accent)_70%,transparent)] bg-[var(--accent-soft)] text-[var(--text-primary)]'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-input)] text-[var(--text-secondary)] hover:border-[color-mix(in_srgb,var(--accent)_45%,transparent)]'
                        }`}
                      >
                        {IMPROVE_TARGET_LABELS[t].title}
                      </button>
                    );
                  })}
                </div>
                <p className="-mt-1 mb-2 text-[11px] text-[var(--text-muted)]" data-testid="improve-target-hint">{IMPROVE_TARGET_LABELS[improveTarget].hint}</p>
                <div className="text-[11px] font-medium text-[var(--text-secondary)] mb-1.5">Effort: tap to start</div>
                <div className="grid grid-cols-3 gap-2" role="group" aria-label="Improve sync effort">
                  {(['fastest', 'powerful', 'max'] as const).map((e) => (
                    <button
                      key={e}
                      type="button"
                      data-improve={e}
                      disabled={improveBusy || aiResyncBusy || isRefining || songAgentBusy || !hasLocalMedia || project.lyrics.length === 0}
                      onClick={() => onImproveSync(e, improveTarget)}
                      title={`${SYNC_EFFORT_LABELS[e].title} (${SYNC_EFFORT_LABELS[e].sub}): ${IMPROVE_TARGET_LABELS[improveTarget].hint}. Every model with a key votes on every word (also on the isolated vocals), then every word is re-timed on the vocals in the audio itself. Locked lines stay exactly. One undo step.`}
                      className="ui-btn ui-btn-primary w-full !rounded-xl !text-[13px] flex-col !h-auto py-2 !px-1"
                    >
                      <span className="inline-flex items-center gap-1">
                        {e === 'max' ? <Crown className="w-4 h-4" /> : <Sparkles className={`w-4 h-4 ${improveBusy ? 'animate-pulse' : ''}`} />} {SYNC_EFFORT_LABELS[e].title}
                      </span>
                      <span className="text-[10px] font-medium opacity-80 leading-tight text-center">{SYNC_EFFORT_LABELS[e].sub}</span>
                    </button>
                  ))}
                </div>
                {improveBusy ? (
                  <div role="status" aria-live="polite" className="ui-fade mt-2 rounded-xl border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] bg-[var(--accent-soft)] px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2 text-[12px] font-medium text-[var(--text-primary)]">
                      <span className="truncate">{improveStage || 'Improve sync…'}</span>
                      <span className="font-mono-time text-[11px] text-[var(--text-muted)] shrink-0">{Math.round(improveProgress * 100)}%</span>
                    </div>
                    <div className="mt-2 h-1 rounded-full bg-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] overflow-hidden" aria-hidden="true">
                      <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500 ease-out" style={{ width: `${Math.max(4, Math.round(improveProgress * 100))}%` }} />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <p className="text-[11px] text-[var(--text-muted)]">Locked lines stay as they are. Undo puts everything back in one step.</p>
                      {onCancelImprove ? (
                        <button type="button" data-improve="cancel" onClick={() => onCancelImprove()} className="ui-btn ui-btn-secondary !h-7 !min-h-7 !px-2.5 !text-[11px] shrink-0">
                          Cancel
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}
                {!improveBusy && (
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]" data-testid="improve-effort">
                    {project.durationSec > 0
                      ? `Normal ${formatApproxDuration(estimateSyncSeconds(project.durationSec, 'fastest'))} · Powerful ${formatApproxDuration(estimateSyncSeconds(project.durationSec, 'powerful'))} · Ultra Max ${formatApproxDuration(estimateSyncSeconds(project.durationSec, 'max'))} for this song`
                      : 'Powerful takes about 2x as long as Normal, Ultra Max about 5x'}
                  </p>
                )}
                {improveBusy ? null : improveSummary ? (
                  <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">Last Improve sync: {improveSummary}</p>
                ) : (
                  <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">Pick what to fix, then an effort. When the song is verified, its official lyrics are used for the words; otherwise every model votes on what is sung.</p>
                )}
              </div>
            )}

            {aiResyncBusy && (
              <div role="status" aria-live="polite" className="ui-fade mb-3 rounded-xl border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] bg-[var(--accent-soft)] px-3 py-2.5">
                <div className="flex items-center justify-between gap-2 text-[12px] font-medium text-[var(--text-primary)]">
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <Wand2 className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" aria-hidden="true" />
                    <span className="truncate">{aiResyncStage || 'AI Resync…'}</span>
                  </span>
                  <span className="font-mono-time text-[11px] text-[var(--text-muted)] shrink-0">{Math.round(aiResyncProgress * 100)}%</span>
                </div>
                <div className="mt-2 h-1 rounded-full bg-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] overflow-hidden" aria-hidden="true">
                  <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500 ease-out" style={{ width: `${Math.max(4, Math.round(aiResyncProgress * 100))}%` }} />
                </div>
                <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">Locked lines stay as they are. Undo puts everything back in one step.</p>
              </div>
            )}

            {project.transcriptQuality && (
              <div className="mb-3 p-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] flex items-start gap-2" data-testid="lyrics-quality-notice">
                <QualityBadge level={project.transcriptQuality.level} />
                <div className="flex-1 min-w-0">
                  <p className="text-[11px] leading-snug text-[var(--text-secondary)]">{project.transcriptQuality.note}</p>
                  <SttTriedList tried={project.transcriptQuality.tried} className="mt-1" />
                </div>
                <button
                  type="button"
                  onClick={() => onUpdateMeta({ transcriptQuality: undefined })}
                  className="shrink-0 h-8 px-2 rounded-md text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  aria-label="Dismiss the lyrics quality note"
                >
                  OK
                </button>
              </div>
            )}

            {onAiFindAndSync && (
              <div className="mb-3">
                <SongAgentPanel
                  match={songMatch}
                  busy={songAgentBusy}
                  stage={songAgentStage}
                  hasMedia={hasLocalMedia}
                  projectTitle={project.title}
                  projectArtist={project.artist}
                  onRun={onAiFindAndSync}
                  providerPrefs={songProviderPrefs}
                  onProviderPrefsChange={onSongProviderPrefsChange}
                  keyStatus={apiKeyStatus}
                />
                {onDetectSongsInAudio && (
                  <div className="mt-2">
                    <SongsInAudioPanel
                      sections={songSections ?? project.songSections ?? null}
                      report={multiSongReport}
                      busy={multiSongBusy}
                      stage={multiSongStage}
                      hasAudio={hasLocalMedia || Boolean(project.mediaId)}
                      error={multiSongError}
                      singleSong={multiSongSingleSong}
                      defaultOpenSectionId={multiSongOpenSectionId}
                      activeTimeSec={activeTimeSec}
                      getActiveTimeSec={getCurrentTime}
                      onDetect={onDetectSongsInAudio}
                      onJump={onJumpToSection}
                    />
                  </div>
                )}
                {onLyricsReview && (
                  <div className="mt-2">
                    <button
                      type="button"
                      data-testid="ai-review-fix"
                      disabled={reviewBusy || missingBusy || improveBusy || aiResyncBusy || isRefining || songAgentBusy || !hasLocalMedia || project.lyrics.length === 0}
                      onClick={() => onLyricsReview()}
                      title="The AI reviews the whole edit: compares every word with the official lyrics, finds missing words, collapsed repeats and singing with no words, re-listens to just those parts, adds and fixes words, re-times them and verifies the lyrics are complete. You watch every fix as it happens. One undo step, plus Undo all / per fix."
                      className="ui-btn ui-btn-primary w-full !rounded-xl !text-[13px]"
                    >
                      <Sparkles className={`w-4 h-4 ${reviewBusy ? 'animate-pulse' : ''}`} />
                      {reviewBusy ? 'Reviewing & fixing…' : 'AI Review & Fix'}
                    </button>
                  </div>
                )}
                {onAddMissingWords && (
                  <div className="mt-2">
                    <button
                      type="button"
                      data-testid="add-missing-words"
                      disabled={missingBusy || improveBusy || aiResyncBusy || isRefining || songAgentBusy || !hasLocalMedia}
                      onClick={() => onAddMissingWords()}
                      title="Finds every stretch where singing has no words (whole missing lines and missing halves of lines). Every AI model with a key listens to each one at once and the answer they agree on is added; on-device Whisper is the backup. Existing words never move. One undo step."
                      className="ui-btn ui-btn-secondary w-full !rounded-xl !text-[13px]"
                    >
                      <Wand2 className={`w-4 h-4 ${missingBusy ? 'animate-pulse' : ''}`} />
                      {missingBusy ? 'Adding missing words…' : 'Add missing words'}
                    </button>
                    {missingBusy ? (
                      <div role="status" aria-live="polite" className="ui-fade mt-2 rounded-xl border border-[color-mix(in_srgb,var(--accent)_30%,transparent)] bg-[var(--accent-soft)] px-3 py-2.5">
                        <div className="flex items-center justify-between gap-2 text-[12px] font-medium text-[var(--text-primary)]">
                          <span className="truncate">{missingStage || 'Listening…'}</span>
                          <span className="font-mono-time text-[11px] text-[var(--text-muted)] shrink-0">{Math.round(missingProgress * 100)}%</span>
                        </div>
                        <div className="mt-2 h-1 rounded-full bg-[color-mix(in_srgb,var(--text-primary)_10%,transparent)] overflow-hidden" aria-hidden="true">
                          <div className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-500 ease-out" style={{ width: `${Math.max(4, Math.round(missingProgress * 100))}%` }} />
                        </div>
                      </div>
                    ) : (
                      <p className="mt-1 text-[11px] text-[var(--text-muted)]">Auto: every available model fills in words the sync left out. Existing words stay put.</p>
                    )}
                  </div>
                )}
              </div>
            )}

            {project.lyrics.length === 0 ? (
              <div className="ui-empty ui-fade">
                <span className="ui-empty-icon" aria-hidden="true"><Upload className="w-5 h-5" /></span>
                <p className="text-[15px] font-semibold text-[var(--text-primary)]">No lyrics yet</p>
                <p className="text-xs text-[var(--text-muted)] leading-relaxed max-w-[30ch] mb-2">
                  Upload audio or video to generate word-synced lyrics, or add lines manually.
                </p>
                <button
                  type="button"
                  onClick={onOpenImport}
                  className="ui-btn ui-btn-primary ui-btn-lg"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Import audio or video
                </button>
                {onManualLyrics && (
                  <button
                    type="button"
                    data-testid="manual-lyrics-empty"
                    disabled={reviewBusy || missingBusy || improveBusy || aiResyncBusy || isRefining || songAgentBusy || !hasLocalMedia}
                    onClick={() => onManualLyrics()}
                    title={hasLocalMedia ? "Paste the song's full lyrics: the AI times every word to the vocals, verifies and completes them." : 'Import the song first, then paste its lyrics'}
                    className="ui-btn ui-btn-secondary ui-btn-lg mt-2"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    Paste lyrics
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2 ui-stagger">
                {project.lyrics.map((line, idx) => {
                  const isSelected = line.id === selectedLineId;
                  const isBig = idx % 2 === 1;
                  const isNow = line.id === activeLineId;

                  return (
                    <div
                      key={line.id}
                      onClick={() => onSelectLine(line.id, true)}
                      className={`lyric-card relative pl-3.5 pr-2 py-2.5 rounded-xl border overflow-hidden ${
                        isSelected
                          ? 'bg-[var(--bg-surface-raised)] border-[color-mix(in_srgb,var(--accent)_55%,transparent)] shadow-[0_0_0_3px_var(--accent-soft),var(--shadow-sm)]'
                          : isNow
                            ? 'bg-[var(--accent-soft)] border-[color-mix(in_srgb,var(--accent)_25%,transparent)]'
                            : 'bg-[color-mix(in_srgb,var(--text-primary)_2.5%,var(--bg-surface))] border-[var(--border-subtle)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)]'
                      }`}
                    >
                      {(isSelected || isNow) && (
                        <span aria-hidden="true" className={`absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full ${isSelected ? 'bg-[var(--accent)]' : 'bg-[color-mix(in_srgb,var(--accent)_60%,transparent)]'}`} />
                      )}
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-1.5 text-[11px] text-[var(--text-muted)] min-w-0">
                          <span className="font-mono-time text-[var(--text-secondary)] shrink-0">
                            {formatTimecode(line.start, true)}
                          </span>
                          <span aria-hidden="true">→</span>
                          <span className="font-mono-time shrink-0">{formatTimecode(line.end, true)}</span>
                          <span aria-hidden="true">·</span>
                          <span className={`truncate text-[11px] font-semibold uppercase tracking-[0.08em] px-1.5 rounded-full ${isBig ? 'text-[var(--accent)] bg-[var(--accent-soft)]' : 'text-[var(--text-muted)] bg-[color-mix(in_srgb,var(--text-primary)_6%,transparent)]'}`}>
                            {isBig ? 'Big' : 'Verse'}
                          </span>
                          {line.heard && (
                            <span className="shrink-0 text-[10px] lowercase px-1.5 rounded-full text-[var(--text-muted)] border border-[var(--border-subtle)]" title="Heard in the audio but not in the official lyrics (spoken words, an ad-lib). Delete the line if you don't want it." data-testid="line-heard-tag">
                              heard
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0" onClick={(e) => e.stopPropagation()}>
                          {onToggleLineLock && (
                            <button
                              type="button"
                              aria-label={line.locked ? `Unlock line ${idx + 1}` : `Lock line ${idx + 1}`}
                              aria-pressed={Boolean(line.locked)}
                              title={line.locked ? 'Locked: AI Resync keeps this line exactly. Click to unlock.' : 'Lock this line so AI Resync keeps its words and timing'}
                              onClick={() => onToggleLineLock(line.id)}
                              className={`line-act w-8 h-8 inline-flex items-center justify-center rounded-lg transition-colors ${line.locked ? 'text-[var(--accent)] bg-[var(--accent-soft)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)]'}`}
                            >
                              {line.locked ? <Lock className="w-3.5 h-3.5" /> : <LockOpen className="w-3.5 h-3.5" />}
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Split line ${idx + 1}`}
                            title="Split line"
                            onClick={() => onSplitLine(line.id)}
                            className="line-act w-8 h-8 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] transition-colors"
                          >
                            <Scissors className="w-3.5 h-3.5" />
                          </button>
                          {idx < project.lyrics.length - 1 && (
                            <button
                              type="button"
                              aria-label={`Merge line ${idx + 1} with next`}
                              title="Merge with next"
                              onClick={() => onMergeWithNext(line.id)}
                              className="line-act w-8 h-8 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[color-mix(in_srgb,var(--text-primary)_8%,transparent)] transition-colors"
                            >
                              <Merge className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            aria-label={`Delete line ${idx + 1}`}
                            title="Delete line"
                            onClick={() => onDeleteLine(line.id)}
                            className="line-act w-8 h-8 inline-flex items-center justify-center rounded-lg text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[color-mix(in_srgb,var(--danger)_12%,transparent)] transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <textarea
                        rows={1}
                        aria-label={`Lyric text for line ${idx + 1}`}
                        value={line.text}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const nextText = e.target.value;
                          onUpdateLine(line.id, {
                            text: nextText,
                            words: distributeWordsProportionally(nextText, line.start, line.end),
                            // an edited line's old translation no longer fits it (re-toggle Translate to refresh)
                            ...(line.translation ? { translation: '', translationLang: '' } : {}),
                          });
                        }}
                        onBlur={onCommitHistory}
                        className="w-full resize-none bg-transparent text-[13px] leading-snug text-[var(--text-primary)] focus:outline-none placeholder:text-[var(--text-muted)]"
                        placeholder="Type lyric line…"
                      />
                      {line.translation && project.style?.lyricsTranslate?.on && line.translationLang === project.style.lyricsTranslate.to && line.translation !== line.text && (
                        <div className="text-[11px] leading-snug text-[var(--text-muted)] italic" data-testid="line-translation">
                          {line.translation}
                        </div>
                      )}

                      {isSelected && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="ui-fade mt-2 pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2 text-[12px]"
                        >
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                const start = Number(clamp(getCurrentTime(), 0, Math.max(0, line.end - 0.25)).toFixed(2));
                                onUpdateLine(line.id, {
                                  start,
                                  words: distributeWordsProportionally(line.text, start, line.end),
                                });
                                onCommitHistory();
                              }}
                              className="line-act h-8 px-3 rounded-full bg-[var(--bg-input)] border border-[var(--border-subtle)] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
                            >
                              Set In
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const end = Number(clamp(getCurrentTime(), line.start + 0.25, project.durationSec).toFixed(2));
                                onUpdateLine(line.id, {
                                  end,
                                  words: distributeWordsProportionally(line.text, line.start, end),
                                });
                                onCommitHistory();
                              }}
                              className="line-act h-8 px-3 rounded-full bg-[var(--bg-input)] border border-[var(--border-subtle)] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
                            >
                              Set Out
                            </button>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label="Nudge line earlier"
                              onClick={() => {
                                const s = Number(clamp(line.start - 0.1, 0, project.durationSec - 0.3).toFixed(2));
                                const e = Number(clamp(line.end - 0.1, s + 0.25, project.durationSec).toFixed(2));
                                onUpdateLine(line.id, {
                                  start: s,
                                  end: e,
                                  words: distributeWordsProportionally(line.text, s, e),
                                });
                                onCommitHistory();
                              }}
                              className="line-act w-8 h-8 inline-flex items-center justify-center rounded-full bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="font-mono-time text-[var(--text-muted)] px-1">0.1s</span>
                            <button
                              type="button"
                              aria-label="Nudge line later"
                              onClick={() => {
                                const s = Number(clamp(line.start + 0.1, 0, project.durationSec - 0.3).toFixed(2));
                                const e = Number(clamp(line.end + 0.1, s + 0.25, project.durationSec).toFixed(2));
                                onUpdateLine(line.id, {
                                  start: s,
                                  end: e,
                                  words: distributeWordsProportionally(line.text, s, e),
                                });
                                onCommitHistory();
                              }}
                              className="line-act w-8 h-8 inline-flex items-center justify-center rounded-full bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      )}
                      {isSelected && onAiResync && (
                        <div onClick={(e) => e.stopPropagation()} className="ui-fade mt-2 flex items-center justify-end">
                          <button
                            type="button"
                            disabled={aiResyncBusy || isRefining || songAgentBusy || !hasLocalMedia || Boolean(line.locked)}
                            onClick={() => onAiResync(line.id)}
                            title={line.locked ? 'Unlock this line to let AI Resync change it' : 'AI Resync only this line: fix its words and timing, keep every other line'}
                            className="line-act h-8 px-3 inline-flex items-center gap-1.5 rounded-full text-[12px] font-semibold text-[var(--accent)] bg-[var(--accent-soft)] hover:bg-[color-mix(in_srgb,var(--accent)_22%,transparent)] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                          >
                            <Wand2 className="w-3.5 h-3.5" />
                            AI Resync this line
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {activeTab === 'style' && (
          <div className="p-4">
          <SettingsHost scope={style.animationStyle || 'kinetic-flip'}>
            <StyleResetProvider style={style} onUpdateStyle={onUpdateStyle}>
            {/* 0. Video Style Presets (each switches all style settings) */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="ui-eyebrow">Video style</h3>
                {currentStylePinned ? (
                  <span data-testid="current-style-status" className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)]">
                    <Pin className="w-3 h-3" aria-hidden="true" /> Current style is on
                  </span>
                ) : (
                  <span className="text-[11px] text-[var(--text-muted)]">Each style keeps its own settings</span>
                )}
              </div>
              <GroupedStylePicker activeId={style.animationStyle || 'kinetic-flip'} onSwitchStyle={onSwitchStyle} />
              {confirmResetStyle ? (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmResetStyle(false);
                      onResetStyle();
                    }}
                    className="ui-fade flex-1 h-9 rounded-full bg-[var(--danger)]/15 border border-[var(--danger)]/50 text-[12px] font-semibold text-[var(--danger)] hover:bg-[var(--danger)]/22 transition-colors"
                  >
                    Confirm reset
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetStyle(false)}
                    className="ui-fade h-9 px-4 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-raised)] text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmResetStyle(true)}
                  className="w-full h-9 rounded-full border border-dashed border-[var(--border-strong)] text-[12px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:border-solid hover:bg-[color-mix(in_srgb,var(--text-primary)_4%,transparent)] transition-colors flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="w-3 h-3" /> Reset this style
                </button>
              )}
              {currentStylePinned ? (
                <div
                  data-testid="current-style-on"
                  className="rounded-lg border border-[color-mix(in_srgb,var(--accent)_45%,transparent)] bg-[var(--accent-soft)] px-3 py-2.5 space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <Pin className="w-3.5 h-3.5 mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-[12px] font-semibold text-[var(--text-primary)]">Every video uses your current style</p>
                      <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                        Switching to another song opens it in this style. Changes you make here update your current style.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    data-testid="stop-current-style"
                    onClick={onStopCurrentStyle}
                    className="w-full h-8 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface-raised)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors"
                  >
                    Stop using current style
                  </button>
                </div>
              ) : (
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-raised)] px-3 py-2.5 space-y-1.5">
                  <button
                    type="button"
                    data-testid="set-current-style"
                    onClick={onSetCurrentStyle}
                    className="w-full h-9 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-90 transition-opacity"
                  >
                    <Pin className="w-3.5 h-3.5" aria-hidden="true" /> Set as current style
                  </button>
                  <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                    Every video will open in this style when you switch between songs.
                  </p>
                </div>
              )}
            </div>


            {/* 0b. Account-Synced Saved Style Presets (all styles) */}
            <PSection group="presets" title="Saved style presets" order={20} testId="saved-presets-section" action={<span className="text-xs text-[var(--text-muted)]">Shared across your accounts</span>}>

              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  const trimmed = presetNameDraft.trim();
                  if (!trimmed) return;
                  const ok = await onSaveNewStylePreset(trimmed);
                  if (ok) setPresetNameDraft('');
                }}
                className="flex items-center gap-1.5"
              >
                <input
                  type="text"
                  aria-label="New preset name"
                  value={presetNameDraft}
                  maxLength={80}
                  onChange={(e) => setPresetNameDraft(e.target.value)}
                  placeholder={`Name ${ANIMATION_STYLES.find((s) => s.id === (style.animationStyle || 'kinetic-flip'))?.label || 'style'} preset…`}
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
                <button
                  type="submit"
                  disabled={!presetNameDraft.trim() || presetBusyId === 'new'}
                  className="h-8 px-2.5 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-[11px] font-medium inline-flex items-center gap-1 hover:opacity-90 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <BookmarkPlus className="w-3.5 h-3.5" />
                  Save new
                </button>
              </form>

              {activePreset && (
                <div className="flex items-center gap-1.5" data-testid="update-preset-row">
                  <button
                    type="button"
                    data-testid="update-preset-button"
                    disabled={!canUpdateActivePreset || !activePresetDirty || presetBusyId === activePreset.id}
                    onClick={() => void onUpdateStylePreset(activePreset.id)}
                    title={
                      !canUpdateActivePreset
                        ? 'Saved by another account: only that account can update it. Use Save new to keep your changes.'
                        : activePresetDirty
                          ? `Overwrite "${activePreset.name}" with the current style settings`
                          : 'No changes since this preset was loaded'
                    }
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-md border border-[var(--accent)] text-[var(--accent)] bg-[var(--accent-soft)] text-[11px] font-medium inline-flex items-center justify-center gap-1 hover:opacity-90 disabled:opacity-40 disabled:border-[var(--border-subtle)] disabled:text-[var(--text-muted)] disabled:bg-[var(--bg-input)]"
                  >
                    <Save className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {presetBusyId === activePreset.id
                        ? 'Updating…'
                        : `Update preset "${activePreset.name}"`}
                    </span>
                  </button>
                  {canUpdateActivePreset && (
                    <span className="text-[11px] text-[var(--text-muted)] whitespace-nowrap shrink-0">
                      {activePresetDirty ? 'Unsaved changes' : 'Up to date'}
                    </span>
                  )}
                </div>
              )}

              {stylePresets.length > 0 && (
                <div
                  role="tablist"
                  aria-label="Filter saved presets"
                  className="ui-seg ui-seg-ind !flex w-full !rounded-[10px]"
                  style={{ '--seg-n': 2, '--seg-i': presetFilter === 'all' ? 0 : 1 } as React.CSSProperties}
                >
                  <span className="ui-seg-puck !rounded-[7px]" aria-hidden="true" />
                  <button
                    type="button"
                    role="tab"
                    aria-selected={presetFilter === 'all'}
                    onClick={() => setPresetFilter('all')}
                    className="h-8 !text-[11px] !rounded-[7px]"
                  >
                    All styles ({stylePresets.length})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={presetFilter === 'current'}
                    onClick={() => setPresetFilter('current')}
                    className="h-8 !text-[11px] !rounded-[7px]"
                  >
                    This style ({stylePresets.filter((p) => p.styleId === (style.animationStyle || 'kinetic-flip')).length})
                  </button>
                </div>
              )}

              {(() => {
                const currentStyleId = style.animationStyle || 'kinetic-flip';
                const visiblePresets =
                  presetFilter === 'current'
                    ? stylePresets.filter((p) => p.styleId === currentStyleId)
                    : stylePresets;
                if (visiblePresets.length === 0) {
                  return (
                    <p className="text-[11px] text-[var(--text-muted)] py-2 px-2.5 rounded-md border border-dashed border-[var(--border-subtle)] bg-[var(--bg-input)]/50">
                      {stylePresets.length === 0
                        ? 'No saved presets yet. Customize any style and save it permanently to your account.'
                        : 'No presets saved for this style yet.'}
                    </p>
                  );
                }
                return (
                  <div className="space-y-1.5 max-h-64 overflow-y-auto pr-0.5 studio-scroll">
                    {visiblePresets.map((preset) => {
                      const styleMeta = ANIMATION_STYLES.find((s) => s.id === preset.styleId);
                      const isActivePreset = activePresetId === preset.id;
                      const isBusy = presetBusyId === preset.id;
                      const isEditing = editingPresetId === preset.id;
                      const isConfirmingDelete = confirmDeletePresetId === preset.id;
                      const isMine = canEditStylePreset(preset, currentUid);

                      return (
                        <div
                          key={preset.id}
                          className={`rounded-lg border p-2 transition-colors ${
                            isActivePreset
                              ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                              : 'border-[var(--border-subtle)] bg-[var(--bg-input)]'
                          }`}
                        >
                          {isEditing ? (
                            <form
                              onSubmit={async (e) => {
                                e.preventDefault();
                                const trimmed = editingPresetName.trim();
                                if (!trimmed) return;
                                const ok = await onUpdateStylePreset(preset.id, trimmed);
                                if (ok) setEditingPresetId(null);
                              }}
                              className="flex items-center gap-1"
                            >
                              <input
                                type="text"
                                aria-label="Rename preset"
                                value={editingPresetName}
                                maxLength={80}
                                onChange={(e) => setEditingPresetName(e.target.value)}
                                className="flex-1 min-w-0 h-7 px-2 rounded bg-[var(--bg-surface)] border border-[var(--border-strong)] text-xs text-[var(--text-primary)]"
                              />
                              <button
                                type="submit"
                                aria-label="Save preset name"
                                disabled={!editingPresetName.trim() || isBusy}
                                className="p-1.5 rounded bg-[var(--accent)] text-[var(--accent-ink)] disabled:opacity-40"
                              >
                                <Check className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                aria-label="Cancel rename"
                                onClick={() => setEditingPresetId(null)}
                                className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </form>
                          ) : (
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => onLoadStylePreset(preset)}
                                className="min-w-0 flex-1 text-left group"
                                title={`Load "${preset.name}" (${styleMeta?.label || preset.styleId})`}
                              >
                                <div className="text-xs font-medium text-[var(--text-primary)] truncate group-hover:text-[var(--accent)]">
                                  {preset.name}
                                </div>
                                <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-1.5 mt-0.5 truncate">
                                  <span>{styleMeta?.label || preset.styleId}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-time">{preset.aspectRatio}</span>
                                  {!isMine && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>by {preset.ownerName || 'another account'}</span>
                                    </>
                                  )}
                                  {preset.source === 'local' && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span title="Saved on this device. It uploads to the cloud automatically.">
                                        Uploading
                                      </span>
                                    </>
                                  )}
                                  {isActivePreset && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="text-[var(--accent)] font-medium">Loaded</span>
                                    </>
                                  )}
                                </div>
                              </button>

                              {isConfirmingDelete ? (
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={async () => {
                                      await onDeleteStylePreset(preset.id);
                                      setConfirmDeletePresetId(null);
                                    }}
                                    className="px-2 py-1 rounded bg-[var(--danger)]/15 border border-[var(--danger)]/50 text-xs font-medium text-[var(--danger)]"
                                  >
                                    Delete
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeletePresetId(null)}
                                    className="px-1.5 py-1 rounded text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => onLoadStylePreset(preset)}
                                    className="px-2 py-1 rounded text-xs font-medium bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)]"
                                  >
                                    Load
                                  </button>
                                  {isMine && (
                                  <>
                                  <button
                                    type="button"
                                    title="Update this preset with current style settings"
                                    aria-label={`Update preset ${preset.name}`}
                                    disabled={isBusy}
                                    onClick={() => void onUpdateStylePreset(preset.id)}
                                    className="p-1.5 rounded text-[var(--text-secondary)] hover:text-[var(--accent)] hover:bg-[var(--bg-surface)] disabled:opacity-40"
                                  >
                                    <Save className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Rename preset"
                                    aria-label={`Rename preset ${preset.name}`}
                                    disabled={isBusy}
                                    onClick={() => {
                                      setEditingPresetId(preset.id);
                                      setEditingPresetName(preset.name);
                                      setConfirmDeletePresetId(null);
                                    }}
                                    className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface)] disabled:opacity-40"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Delete preset"
                                    aria-label={`Delete preset ${preset.name}`}
                                    disabled={isBusy}
                                    onClick={() => setConfirmDeletePresetId(preset.id)}
                                    className="p-1.5 rounded text-[var(--text-muted)] hover:text-[var(--danger)] hover:bg-[var(--bg-surface)] disabled:opacity-40"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                  </>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}
            </PSection>

            {onUploadCommunityPreset && onUseCommunityPreset && onCopyCommunityPreset && onRemoveCommunityPreset && (
              <CommunityPresetsSection
                communityPresets={communityPresets}
                myPresets={stylePresets.filter((p) => canEditStylePreset(p, currentUid))}
                currentUid={currentUid}
                currentStyleId={style.animationStyle || 'kinetic-flip'}
                busyId={communityBusyId}
                loadError={communityError}
                onUse={onUseCommunityPreset}
                onSaveCopy={onCopyCommunityPreset}
                onUpload={onUploadCommunityPreset}
                onRemove={onRemoveCommunityPreset}
              />
            )}

            {(!isOwnPanel || isOurplaylist || isOurplaylist2 || isKenn || isRiri3 || isIlhamV5) && (
              <PSection group="effects" title="Word finisher" order={70} testId="finisher-section" keywords="dash hyphen syllable">
                {finisherControls}
              </PSection>
            )}
            {isOurplaylist && (
              <OurplaylistPanel
                style={style}
                onUpdateStyle={onUpdateStyle}
                getCurrentTime={getCurrentTime}
                userFonts={userFonts}
                onUploadFont={onUploadFont}
              />
            )}
            {isKenn && <KennPanel style={style} onUpdateStyle={onUpdateStyle} onUploadFont={onUploadFont} userFonts={userFonts} />}
            {isNatlus && <NatlusPanel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {isThunder2 && <Thunder2Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {(isNatlus || isThunder2) && (
              <PSection group="effects" title="Syllable timing" order={70} testId="syllable-timing-section" keywords="syllable sync vocals offset">
                <SyllableTimingControls />
              </PSection>
            )}
            {isEvx && <EvxPanel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {isEvx2 && <Evx2Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {isEvx && (
              <PSection group="effects" title="Word finisher" order={70} testId="finisher-section" keywords="dash hyphen syllable">
                {finisherControls}
                {finisher.mode === 'typing' && evxSettings(style).fadeMs > 0 && (
                  <p className="pt-1 text-[11px] leading-snug text-[var(--text-muted)]">Words fade in (Fade in above 0 ms), so they appear whole: set Fade in to 0 ms for the syllable finisher.</p>
                )}
              </PSection>
            )}
            {isOurplaylist2 && <Ourplaylist2Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} aspectRatio={project.aspectRatio} />}

            {isPrimoCd && (
              <PrimoPanel
                style={style}
                onUpdateStyle={onUpdateStyle}
                photoId={photoIds[0]}
                thumb={discThumb}
                photosPreparing={photosPreparing}
                onAddPhotos={onAddPhotos}
                onRemovePhoto={onRemovePhoto}
                onSetCdImage={onSetCdImage}
                onClearCdImage={onClearCdImage}
              />
            )}
            {isPrimoCd && (
              <PSection group="effects" title="Word finisher" order={70} testId="finisher-section" keywords="dash hyphen syllable">
                {finisherControls}
                {finisher.mode !== 'none' && primoSettings(style).reveal === 'fade' && (
                  <p className="pt-1 text-[11px] leading-snug text-[var(--text-muted)]">"Word appears: Fade in" fades words in, so it takes no finisher: pick Smear in or Instant to use it.</p>
                )}
              </PSection>
            )}
            {isRiri3 && <Riri3Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {isVibeyV1 && <VibeyV1Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} lyrics={project.lyrics} durationSec={project.durationSec} />}
            {isRincvzV1 && <RincvzV1Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {isEzretV1 && <EzretV1Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {isSirErokV1 && <SirErokV1Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {isSirErokV2 && (
              <SirErokV2Panel
                style={style}
                onUpdateStyle={onUpdateStyle}
                userFonts={userFonts}
                onUploadFont={onUploadFont}
                photoId={photoIds[0]}
                thumb={discThumb}
                photosPreparing={photosPreparing}
                onRemovePhoto={onRemovePhoto}
                onSetCdImage={onSetCdImage}
                onClearCdImage={onClearCdImage}
              />
            )}
            {isRainLyricsV1 && <RainLyricsV1Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} aspectRatio={project.aspectRatio} />}
            {isIlhamV3 && <IlhamV3Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {isIlhamV5 && <IlhamV5Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {isOurplaylist3 && <Ourplaylist3Panel style={style} onUpdateStyle={onUpdateStyle} />}
            {isOurplaylist4 && <Ourplaylist4Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {style.animationStyle === 'typography-edit-v1' && <TypographyEditV1Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {style.animationStyle === 'typography-edit-v2' && <TypographyEditV2Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {style.animationStyle === 'typography-edit-v3' && <TypographyEditV3Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {style.animationStyle === 'typography-edit-v4' && <TypographyEditV4Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {style.animationStyle === 'typography-edit-v5' && <TypographyEditV5Panel style={style} onUpdateStyle={onUpdateStyle} userFonts={userFonts} onUploadFont={onUploadFont} />}
            {isThunder1 && (
              <React.Suspense fallback={<div className="order-[1000] pt-4 text-[11px] text-[var(--text-muted)]">Loading settings…</div>}>
                <Thunder1Panel
                  style={style}
                  onUpdateStyle={onUpdateStyle}
                  photoId={photoIds[0]}
                  thumb={discThumb}
                  photosPreparing={photosPreparing}
                  onAddPhotos={onAddPhotos}
                  onRemovePhoto={onRemovePhoto}
                  onSetCdImage={onSetCdImage}
                  onClearCdImage={onClearCdImage}
                />
              </React.Suspense>
            )}

            {LEGACY_FX[style.animationStyle || 'kinetic-flip'] && (
              <LegacyStyleFxPanel
                style={style}
                onUpdateStyle={onUpdateStyle}
                aspectRatio={project.aspectRatio}
                rowExtra={(rowId) =>
                  rowId === 'fx:ridges' ? renderRidgesBody() : rowId === 'fx:palette' ? renderPaletteEditor() : rowId === 'fx:symbol' ? renderSymbolGrid() : null
                }
              />
            )}
            {isRiri && (
              <><PSection group="background" title="CD player" testId="riri-section">
                <CdImagePicker
                  testId="riri-disc-picture"
                  source={cdImageId ? 'own' : photoIds[0] ? 'photo' : 'default'}
                  thumb={discThumb}
                  preparing={photosPreparing > 0}
                  onPick={onSetCdImage}
                  onClear={onClearCdImage}
                  onRemoveFallback={!cdImageId && photoIds[0] ? () => onRemovePhoto(photoIds[0]) : undefined}
                />

                <div className="space-y-1" data-testid="riri-players">
                  <span className="text-[11px] text-[var(--text-muted)] block">Player</span>
                  <div className="grid grid-cols-2 gap-1" role="radiogroup" aria-label="CD player style">
                    {RIRI_PLAYERS.map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        role="radio"
                        aria-checked={riri.player === o.id}
                        title={o.hint}
                        onClick={() => setRiri({ player: o.id })}
                        className={`h-9 px-1.5 rounded-md border text-[11px] font-medium ${riri.player === o.id ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]' : 'bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-secondary)]'}`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)] block">Tint</span>
                  <div className="grid grid-cols-3 gap-1" role="radiogroup" aria-label="Player tint">
                    {([
                      { id: 'none' as const, label: 'None', sw: 'linear-gradient(135deg,#d8d8d8,#6a6a6a)' },
                      { id: 'purple' as const, label: 'Purple', sw: 'linear-gradient(135deg,#e6d6ee,#523050)' },
                      { id: 'gold' as const, label: 'Gold sepia', sw: 'linear-gradient(135deg,#fae2b0,#603a10)' },
                      { id: 'mono-red' as const, label: 'Mono + red', sw: 'linear-gradient(135deg,#f0f0f0 50%,#e01828 50%)' },
                      { id: 'custom' as const, label: 'Custom', sw: riri.tintColor },
                    ]).map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        role="radio"
                        aria-checked={riri.tint === o.id}
                        onClick={() => setRiri({ tint: o.id })}
                        className={`h-9 px-1.5 rounded-md border text-[11px] flex items-center gap-1.5 ${riri.tint === o.id ? 'bg-[var(--accent-soft)] border-[var(--accent)] text-[var(--text-primary)]' : 'bg-[var(--bg-input)] border-[var(--border-subtle)] text-[var(--text-secondary)]'}`}
                      >
                        <span className="w-4 h-4 rounded-full shrink-0 border border-black/20" style={{ background: o.sw }} aria-hidden="true" />
                        <span className="truncate">{o.label}</span>
                      </button>
                    ))}
                  </div>
                  {riri.tint === 'custom' && (
                    <label className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)] pt-1">
                      <span>Custom tint colour</span>
                      <input
                        type="color"
                        aria-label="Custom tint colour"
                        value={riri.tintColor}
                        onChange={(e) => setRiri({ tintColor: e.target.value })}
                        className="w-10 h-8 rounded border border-[var(--border-subtle)] bg-transparent"
                      />
                    </label>
                  )}
                </div>


              </PSection>
              <PSection group="background" title="Ornament" order={60} testId="riri-ornament">
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label htmlFor="riri-ornament-select" className="text-[11px] text-[var(--text-muted)] block">Ornament</label>
                    <select
                      id="riri-ornament-select"
                      value={riri.ornament}
                      onChange={(e) => setRiri({ ornament: e.target.value as RiriSettings['ornament'] })}
                      className="w-full h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                    >
                      <option value="ornate">Flower lines</option>
                      <option value="sleigh">Sleigh</option>
                      <option value="crown">Crown</option>
                      <option value="none">None</option>
                    </select>
                  </div>
                </div>
              </PSection></>
            )}

            {isFx && (
              <><PSection group="colours" title={isRiriV2 ? 'Big background text colour' : isIlhamV2 ? 'Accent colour' : 'Second row colour'} order={20} testId="ilham-fx-section">
                {(
                <div className="space-y-1.5">
                  <span className="text-[11px] text-[var(--text-muted)] block">{isRiriV2 ? 'Big background text colour' : isIlhamV2 ? (fx.palette ? 'Accent colour (palette is on: each phrase gets the next colour)' : 'Accent colour') : 'Second row colour'}</span>
                  <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label={isRiriV2 ? 'Big background text colour' : 'Second row colour'}>
                    {(isRiriV2 ? RIRI_V2_BIG_SWATCHES : ILHAM_FX_ACCENT_SWATCHES).map((sw) => (
                      <button
                        key={sw.color}
                        type="button"
                        role="radio"
                        aria-checked={fx.accentColor === sw.color}
                        aria-label={sw.label}
                        title={sw.label}
                        onClick={() => setFx({ accentColor: sw.color })}
                        className={`w-7 h-7 rounded-full border ${fx.accentColor === sw.color ? 'border-white ring-2 ring-[var(--accent)]' : 'border-[var(--border-subtle)]'}`}
                        style={{ background: sw.color }}
                      />
                    ))}
                    <input
                      type="color"
                      aria-label="Custom colour"
                      value={fx.accentColor}
                      onChange={(e) => setFx({ accentColor: e.target.value.toUpperCase() })}
                      className="w-7 h-7 rounded border border-[var(--border-subtle)] bg-transparent"
                    />
                  </div>
                </div>
                )}
              </PSection>
              <PSection group="motion" title="Text fade-out" testId="fx-motion">
                {isStacked && style.fontFamily === 'Vogue' && !style.customFontFamily && !isFontFamilyAvailable('Vogue', userFonts.length) && (
                  <p className="text-xs leading-snug text-[var(--text-muted)]" data-testid="vogue-hint">
                    Vogue is a paid font, so it isn&apos;t bundled. Upload your licensed copy with &quot;Upload font&quot; below and
                    {isRiriV2 ? 'riri v2' : 'ilham v2'} uses it straight away; Playfair Display stands in until then.
                  </p>
                )}
                <div className="space-y-1" key="fadeOut" data-testid="ilham-fade-out">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[var(--text-muted)]">Text fade-out</span>
                    <span className="font-mono-time text-[var(--text-secondary)]">{fx.fadeOut === 0 ? 'Cut' : `${fx.fadeOut.toFixed(2)} s`}</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Text fade-out duration"
                    min={0}
                    max={FX_FADE_OUT_MAX}
                    step={0.05}
                    value={fx.fadeOut}
                    onChange={(e) => setFx({ fadeOut: clampFadeOut(Number(e.target.value), fx.fadeOut) })}
                    className="w-full studio-slider"
                  />
                </div>
              </PSection>
              <PSection group="background" title="Moving background & dim" order={30} testId="fx-background">
                {fxSlider(isStacked ? 'Background darken' : 'Background dim', 'bgDim', 0, 100)}
                <div className="space-y-1.5 pt-3 border-t border-[var(--border-subtle)]" data-testid="moving-background-section">
                  <span className="text-[11px] text-[var(--text-secondary)] block">Moving background (video or GIF)</span>
                  <p className="text-xs text-[var(--text-muted)] leading-snug">
                    Loops behind the lyrics in sync with the timeline, in the preview and the export. Its own colours are kept.
                  </p>
                  <div className="flex items-center gap-2">
                    <label className="h-8 px-3 inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] cursor-pointer">
                      {fx.bgMediaId ? 'Replace video / GIF' : 'Choose video / GIF'}
                      <input
                        type="file"
                        accept={GALLERY_BACKDROP_ACCEPT}
                        aria-label="Moving background file"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) void pickMovingBackground(f);
                        }}
                      />
                    </label>
                    {fx.bgMediaId && (
                      <>
                        <span className="text-[11px] text-[var(--text-muted)] truncate flex-1" title={fx.bgMediaName}>
                          {fx.bgMediaKind === 'gif' ? 'GIF' : 'Video'}: {fx.bgMediaName || 'background'}
                        </span>
                        <button type="button" className="text-[11px] underline text-[var(--text-muted)]" onClick={() => setFx({ bgMediaId: '', bgMediaKind: '', bgMediaName: '' })}>
                          Remove
                        </button>
                      </>
                    )}
                  </div>
                  {bgPickError && <p className="text-xs text-red-400">{bgPickError}</p>}
                </div>
              </PSection></>
            )}


            {(isIlham || isFx) && (
              <PSection group="background" title="Background photos" order={10} testId="photo-background-section" action={<span className="text-xs text-[var(--text-muted)]">{photoIds.length}/12</span>}>
                <p className="text-xs leading-snug text-[var(--text-muted)]">
                  {isFx
                    ? 'Add one or more photos. They slowly push in and change on each lyric phrase with a short cross-fade, in a shuffled order. Without photos, the imported video is used.'
                    : 'Add one or more photos. They move like a drifting handheld camera and change in a shuffled order (never the same photo twice in a row). Without photos, the imported video is used.'}
                </p>
                {isIlham && (
                  <div className="space-y-1" key="bgMotion">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[var(--text-muted)]">Background motion intensity</span>
                      <span className="font-mono-time text-[var(--text-secondary)]">{Math.round(fx.bgMotion)}</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Background motion intensity"
                      min={0}
                      max={100}
                      step={1}
                      value={fx.bgMotion}
                      onChange={(e) => setFx({ bgMotion: Number(e.target.value) })}
                      className="w-full studio-slider"
                    />
                  </div>
                )}
                {isIlham && (
                  <div className="space-y-1" key="backdropDim">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[var(--text-muted)]">Background dim</span>
                      <span className="font-mono-time text-[var(--text-secondary)]">{Math.round(style.backdropDim ?? 0)}%</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Background dim"
                      min={0}
                      max={90}
                      step={1}
                      value={style.backdropDim ?? 0}
                      onChange={(e) => onUpdateStyle({ backdropDim: Number(e.target.value) })}
                      className="w-full studio-slider"
                    />
                  </div>
                )}
                {photosPreparing > 0 && (
                  <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]" role="status" aria-live="polite" data-testid="photos-preparing">
                    <span className="inline-block w-3 h-3 rounded-full border-2 border-[var(--accent)] border-t-transparent animate-spin" aria-hidden="true" />
                    Preparing {photosPreparing === 1 ? '1 photo' : `${photosPreparing} photos`}…
                  </div>
                )}
                {photoIds.length > 0 && (
                  <div className="grid grid-cols-4 gap-1.5">
                    {photoIds.map((id, idx) => (
                      <div key={id} className="relative aspect-square rounded-md overflow-hidden border border-[var(--border-subtle)] bg-black">
                        <PhotoThumb photo={photoById.get(id)} />
                        <span className="absolute left-1 top-1 text-[11px] px-1 rounded bg-black/60 text-white">{idx + 1}</span>
                        <div className="absolute inset-x-0 bottom-0 flex justify-between bg-black/55">
                          <button
                            type="button"
                            aria-label={`Move photo ${idx + 1} earlier`}
                            disabled={idx === 0}
                            onClick={() => onMovePhoto(id, -1)}
                            className="w-6 h-6 text-white text-[11px] disabled:opacity-30"
                          >
                            ‹
                          </button>
                          <button
                            type="button"
                            aria-label={`Remove photo ${idx + 1}`}
                            onClick={() => onRemovePhoto(id)}
                            className="w-6 h-6 text-white flex items-center justify-center"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Move photo ${idx + 1} later`}
                            disabled={idx === photoIds.length - 1}
                            onClick={() => onMovePhoto(id, 1)}
                            className="w-6 h-6 text-white text-[11px] disabled:opacity-30"
                          >
                            ›
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
                <label
                  className={`w-full h-10 rounded-md border border-dashed border-[var(--accent)]/70 bg-[var(--accent-soft)] text-xs font-medium text-[var(--text-primary)] flex items-center justify-center gap-2 cursor-pointer ${photoIds.length >= 12 ? 'opacity-50 pointer-events-none' : ''}`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  {photoIds.length ? 'Add more photos' : 'Choose photos'}
                  <input
                    type="file"
                    accept={GALLERY_IMAGE_ACCEPT}
                    multiple
                    aria-label="Upload background photos"
                    className="sr-only"
                    onChange={(e) => {
                      const files = Array.from(e.target.files || []);
                      e.target.value = '';
                      if (files.length) onAddPhotos(files);
                    }}
                  />
                </label>
              </PSection>
            )}

            {/* 2. Typography & Separate Sizes (ourplaylist v1 / kenn v1 / natlusmd v1 have their own text controls) */}
            {!isOwnPanel && (
            <>
            <PSection group="text" testId="typography-section">
              <div className="space-y-1.5">
                <label htmlFor="lyric-font-select" className="text-[11px] text-[var(--text-muted)]">
                  {style.animationStyle === 'kinetic-flip' ? 'Normal words font' : 'Font family (big words always uppercase)'}
                </label>
                <div className="flex gap-1.5">
                  <select
                    id="lyric-font-select"
                    value={style.customFontFamily ? `custom:${style.customFontFamily}` : style.fontFamily}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v.startsWith('custom:')) onUpdateStyle({ customFontFamily: v.slice(7) });
                      else onUpdateStyle({ fontFamily: v as LyricFontFamily, customFontFamily: '' });
                    }}
                    className="flex-1 min-w-0 h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                  >
                    {FONT_OPTIONS.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label} — {f.style}
                      </option>
                    ))}
                    {userFonts.length > 0 && (
                      <optgroup label="Your fonts">
                        {userFonts.map((f) => (
                          <option key={f.id} value={`custom:${f.family}`}>
                            {f.label} (uploaded)
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {style.customFontFamily && !userFonts.some((f) => f.family === style.customFontFamily) && (
                      <option value={`custom:${style.customFontFamily}`}>Uploaded font (not on this device)</option>
                    )}
                  </select>
                  <label className="shrink-0 h-9 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center gap-1 cursor-pointer">
                    <Upload className="w-3 h-3" /> Upload font
                    <input
                      type="file"
                      accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
                      aria-label="Upload a font file"
                      className="sr-only"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (f) onUploadFont(f);
                      }}
                    />
                  </label>
                </div>
                {style.animationStyle === 'kinetic-flip' && (
                  <div className="space-y-1 pt-1">
                    {/* 2026-12-29 Big words font (primoFonts.ts): Same as normal words by default */}
                    <label htmlFor="lyric-big-font-select" className="text-[11px] text-[var(--text-muted)]">
                      Big words font (always uppercase)
                    </label>
                    <select
                      id="lyric-big-font-select"
                      data-testid="primo-big-font"
                      value={primoBigFontChoice(style.bigWordFont)}
                      onChange={(e) => onUpdateStyle({ bigWordFont: e.target.value })}
                      className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                    >
                      <option value={PRIMO_BIG_FONT_SAME}>Same as normal words</option>
                      {FONT_OPTIONS.map((f) => (
                        <option key={f.value} value={f.value}>
                          {f.label} — {f.style}
                        </option>
                      ))}
                      {userFonts.length > 0 && (
                        <optgroup label="Your fonts">
                          {userFonts.map((f) => (
                            <option key={f.id} value={`${PRIMO_BIG_FONT_CUSTOM}${f.family}`}>
                              {f.label} (uploaded)
                            </option>
                          ))}
                        </optgroup>
                      )}
                      {primoBigFontChoice(style.bigWordFont).startsWith(PRIMO_BIG_FONT_CUSTOM) && !userFonts.some((f) => `${PRIMO_BIG_FONT_CUSTOM}${f.family}` === style.bigWordFont) && (
                        <option value={primoBigFontChoice(style.bigWordFont)}>Uploaded font (not on this device)</option>
                      )}
                    </select>
                  </div>
                )}
                <p className="text-xs leading-snug text-[var(--text-muted)]">
                  Arial Narrow is used when your device has it; otherwise the bundled look-alike Liberation Sans Narrow.
                  Upload your own Arial Narrow (.ttf/.otf/.woff) to use the exact font.
                </p>
              </div>

              {(isStandard || isIlham || isRiri) && (
                <div className="space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)] block">Font weight</span>
                  <select
                    aria-label="Font weight"
                    value={style.fontWeight ?? 400}
                    onChange={(e) => onUpdateStyle({ fontWeight: Number(e.target.value) as LyricStyleConfig['fontWeight'] })}
                    className="w-full h-8 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                  >
                    <option value={400}>Regular (400)</option>
                    <option value={500}>Medium (500)</option>
                    <option value={600}>Semibold (600)</option>
                    <option value={700}>Bold (700)</option>
                    <option value={800}>Extra bold (800)</option>
                  </select>
                  <p className="text-[11px] leading-snug text-[var(--text-muted)]">Used when the font has that weight; most bundled fonts have one or two.</p>
                </div>
              )}
                {!isRiri && !isIlham && (
                <div className="space-y-1">
                  <span className="text-[11px] text-[var(--text-muted)] block">Verse case</span>
                  <select
                    aria-label="Verse text case transform"
                    value={style.textCase}
                    onChange={(e) => onUpdateStyle({ textCase: e.target.value as LyricStyleConfig['textCase'] })}
                    className="w-full h-8 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                  >
                    <option value="lower">lowercase</option>
                    <option value="none">Original</option>
                    <option value="title">Title Case</option>
                    <option value="upper">UPPERCASE</option>
                  </select>
                </div>
                )}
              {/* the sheen is drawn by the editorial layout only (Primo v2 / Brat Lyrics v1 never read it) */}
              {style.animationStyle === 'editorial' && (
              <label className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] cursor-pointer pt-1">
                <span>Soft pearl sheen</span>
                <input
                  type="checkbox"
                  checked={textSheen}
                  onChange={(e) => onUpdateStyle({ textSheen: e.target.checked })}
                  className="accent-[var(--accent)] w-4 h-4 rounded"
                />
              </label>
              )}
              <label className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] cursor-pointer pt-1">
                <span>Censor curse words (b-)</span>
                <input
                  type="checkbox"
                  aria-label="Censor curse words with dashed shorthand"
                  checked={style.blurProfanity !== false}
                  onChange={(e) => onUpdateStyle({ blurProfanity: e.target.checked })}
                  className="accent-[var(--accent)] w-4 h-4 rounded"
                />
              </label>
              {isRiri && (
                <div className="space-y-1" data-testid="riri-reveal">
                  <span className="text-[11px] text-[var(--text-muted)] block">Lyric reveal</span>
                  <div className="grid grid-cols-2 gap-1 p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-input))] border border-[var(--border-subtle)]" role="radiogroup" aria-label="Lyric reveal">
                    {([
                      { id: 'fade' as const, label: 'Fade in' },
                      { id: 'type' as const, label: 'Word type' },
                    ]).map((o) => (
                      <button
                        key={o.id}
                        type="button"
                        role="radio"
                        aria-checked={riri.reveal === o.id}
                        onClick={() => setRiri({ reveal: o.id })}
                        className={`h-9 text-xs font-medium rounded-[7px] transition-[background-color,color,border-color] duration-200 ${riri.reveal === o.id ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-[var(--hl)]' : 'text-[var(--text-muted)] border border-transparent'}`}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                    {riri.reveal === 'type' ? 'Each word appears at once when it is sung (no fade).' : 'Words fade in as they are sung.'}
                  </p>
                </div>
              )}
            </PSection>

            <PSection group="layout" testId="layout-section">
              {(isStandard || isIlham) && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[var(--text-muted)]">Line spacing</span>
                    <span className="font-mono-time text-[var(--text-secondary)]">{(style.lineSpacing || (isIlham ? 1.16 : 1.06)).toFixed(2)}×</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Line spacing"
                    min={0.9}
                    max={1.8}
                    step={0.01}
                    value={style.lineSpacing || (isIlham ? 1.16 : 1.06)}
                    onChange={(e) => onUpdateStyle({ lineSpacing: Number(e.target.value) })}
                    className="w-full studio-slider"
                  />
                  <p className="text-[11px] leading-snug text-[var(--text-muted)]">Space between stacked rows. Some styles keep it inside their own range (editorial 0.95–1.18×).</p>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[var(--text-muted)]">Normal text</span>
                    <span className="font-mono-time text-[var(--text-secondary)]">{normalSize}px</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Normal text size"
                    min={24}
                    max={300}
                    value={normalSize}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      onUpdateStyle({ normalTextSize: val, fontSize: val });
                    }}
                    className="w-full studio-slider"
                  />
                </div>
                {/* only Primo v2 (kinetic flip) has big-word lines */}
                {style.animationStyle === 'kinetic-flip' && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[var(--text-muted)]">Big words</span>
                    <span className="font-mono-time text-[var(--text-secondary)]">{bigWordSize}%</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Big words size"
                    min={35}
                    max={100}
                    value={bigWordSize}
                    onChange={(e) => onUpdateStyle({ bigWordSize: Number(e.target.value) })}
                    className="w-full studio-slider"
                  />
                </div>
                )}
              </div>

              {(isIlham || isRiri) && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[var(--text-muted)]">Text width</span>
                    <span className="font-mono-time text-[var(--text-secondary)]">{style.textWidthPct ?? 100}%</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Text width"
                    min={60}
                    max={100}
                    value={style.textWidthPct ?? 100}
                    onChange={(e) => onUpdateStyle({ textWidthPct: Number(e.target.value) })}
                    className="w-full studio-slider"
                  />
                  <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                    100% = the font as designed (not condensed). Lower squeezes the letters sideways.
                  </p>
                </div>
              )}

              {!isRiri && (
              <>
              <div className="grid grid-cols-2 gap-3 items-end">
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <span className="text-[var(--text-muted)]">Vertical</span>
                    <span className="font-mono-time text-[var(--text-secondary)]">{style.verticalPosition}%</span>
                  </div>
                  <input
                    type="range"
                    aria-label="Lyric vertical position"
                    min={22}
                    max={78}
                    value={style.verticalPosition}
                    onChange={(e) => onUpdateStyle({ verticalPosition: Number(e.target.value) })}
                    className="w-full studio-slider"
                  />
                </div>
              </div>

              </>
              )}



            </PSection>
            </>
            )}

            {/* 3. Color Combinations: every style (fx styles map them onto their own text / background colours) */}
            {!isOwnPanel && (
<PSection group="colours" testId="colours-section" keywords="color colour palette combination">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-medium text-[var(--text-secondary)]">
                  Combinations
                  <span className="ml-1.5 font-mono-time text-[11px] text-[var(--text-muted)]">
                    {filteredPalettes.length}
                  </span>
                </h3>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    title="Swap Color A and Color B"
                    aria-label="Swap foreground and background colors"
                    onClick={() => applyColorPair(comboFg, comboBg)}
                    className="p-1 rounded border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                  >
                    <ArrowLeftRight className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title="Pick a random color pair"
                    aria-label="Shuffle color combination"
                    onClick={() => {
                      const pool = filteredPalettes.length > 0 ? filteredPalettes : COLOR_COMBINATIONS;
                      const pick = pool[Math.floor(Math.random() * pool.length)];
                      if (pick) applyColorPair(pick.bg, pick.fg);
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--border-subtle)] text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                  >
                    <Shuffle className="w-3 h-3" />
                    Shuffle
                  </button>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="search"
                  aria-label="Search color combinations"
                  value={paletteQuery}
                  onChange={(e) => setPaletteQuery(e.target.value)}
                  placeholder="Search palettes…"
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
                <select
                  aria-label="Filter palette category"
                  value={paletteCategory}
                  onChange={(e) => setPaletteCategory(e.target.value as ColorPaletteCategory)}
                  className="h-8 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] shrink-0"
                >
                  {PALETTE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-4 gap-1.5 max-h-[188px] overflow-y-auto studio-scroll pr-1">
                {filteredPalettes.map((pair) => {
                  const selected =
                    comboBg.toLowerCase() === pair.bg.toLowerCase() &&
                    comboFg.toLowerCase() === pair.fg.toLowerCase();
                  return (
                    <button
                      key={pair.id}
                      type="button"
                      title={`${pair.label} (${pair.category})`}
                      onClick={() => applyColorPair(pair.bg, pair.fg)}
                      className={`p-1 rounded-md border text-center transition-colors ${
                        selected
                          ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                          : 'border-[var(--border-subtle)] hover:border-[var(--border-strong)] bg-[var(--bg-input)]'
                      }`}
                    >
                      <div className="flex h-4 rounded-sm overflow-hidden border border-black/15">
                        <span className="flex-1" style={{ backgroundColor: pair.bg }} />
                        <span className="flex-1" style={{ backgroundColor: pair.fg }} />
                      </div>
                      <span className="text-[11px] text-[var(--text-secondary)] block mt-1 truncate">
                        {pair.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <label className="space-y-1">
                  <span className="text-xs text-[var(--text-muted)] block">Color A</span>
                  <div className="flex items-center gap-2 p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)]">
                    <input
                      type="color"
                      aria-label="Color A background"
                      value={comboBg.slice(0, 7)}
                      onChange={(e) => setComboBg(e.target.value)}
                      className="w-5 h-5 rounded border-0 bg-transparent p-0"
                    />
                    <span className="text-xs font-mono-time text-[var(--text-secondary)]">
                      {comboBg.slice(0, 7).toUpperCase()}
                    </span>
                  </div>
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-[var(--text-muted)] block">Color B</span>
                  <div className="flex items-center gap-2 p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-input)]">
                    <input
                      type="color"
                      aria-label="Color B foreground"
                      value={comboFg.slice(0, 7)}
                      onChange={(e) => setComboFg(e.target.value)}
                      className="w-5 h-5 rounded border-0 bg-transparent p-0"
                    />
                    <span className="text-xs font-mono-time text-[var(--text-secondary)]">
                      {comboFg.slice(0, 7).toUpperCase()}
                    </span>
                  </div>
                </label>
              </div>
              {isRiri && (
                <label className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                  <span>Word fade-in colour (words fade from this to Color B)</span>
                  <input
                    type="color"
                    aria-label="Word fade-in colour"
                    value={(style.inactiveColor && style.inactiveColor.startsWith('#') ? style.inactiveColor : '#8A8A8A').slice(0, 7)}
                    onChange={(e) => onUpdateStyle({ inactiveColor: e.target.value.toUpperCase() })}
                    className="w-8 h-7 rounded border border-[var(--border-subtle)] bg-transparent"
                  />
                </label>
              )}
              {isFx && (
                <p className="text-xs leading-snug text-[var(--text-muted)]">
                  Color A tints this style&apos;s background{isRiriV2 ? ' light' : ''}, Color B is the lyric colour.{' '}
                  {fx.bgColor && (
                    <button type="button" className="underline" onClick={() => setFx({ bgColor: '' })}>
                      Use the style&apos;s own background
                    </button>
                  )}
                </p>
              )}
            </PSection>

            )}

            {/* 5. Watermark Controls (kenn v1 / natlusmd v1 draw their own handle, set in their panels) */}
            {!isKenn && !isNatlus && !isEvx && !isEvx2 && !isPrimoCd && !isOurplaylist2 && !isThunder2 && !isRiri3 && !isThunder1 && !isVibeyV1 && !isRincvzV1 && !isEzretV1 && !isSirErokV1 && !isSirErokV2 && !isRainLyricsV1 && !isIlhamV3 && !isIlhamV5 && !isOurplaylist3 && !isTypoEdit && (
            <PSection group="watermark" testId="watermark-section">
              <TikTokWatermarkControls style={style} onUpdateStyle={onUpdateStyle} />
              <ToggleSection label="Show watermark" hint="Your handle on the video." checked={wmMode !== 'off'} onChange={(v) => onUpdateStyle({ watermarkMode: v ? 'always' : 'off' })} testId="watermark-toggle">
              <div className="space-y-1.5">
                <label htmlFor="watermark-text-input" className="text-[11px] text-[var(--text-muted)]">
                  Handle or credit
                </label>
                <WatermarkTextField
                  id="watermark-text-input"
                  ariaLabel="Watermark handle or credit"
                  value={style.watermarkText || ''}
                  creator={creatorHandle(style)}
                  onChange={(v) => onUpdateStyle({ watermarkText: v })}
                  className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
              </div>

{!isRiri && (
              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label htmlFor="watermark-mode-select" className="text-[11px] text-[var(--text-muted)] block">
                    Frequency
                  </label>
                  <select
                    id="watermark-mode-select"
                    value={wmMode}
                    onChange={(e) => onUpdateStyle({ watermarkMode: e.target.value as WatermarkMode })}
                    className="w-full h-8 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)]"
                  >
                    <option value="off">Off</option>
                    <option value="always">Always</option>
                    <option value="big">Big words only</option>
                    <option value="normal">Normal words only</option>
                    <option value="every">Every N lines</option>
                    <option value="random">Random (1–6 lines)</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="watermark-position-select" className="text-[11px] text-[var(--text-muted)] block">
                    Position
                  </label>
                  <select
                    id="watermark-position-select"
                    value={wmPosition}
                    onChange={(e) => onUpdateStyle({ watermarkPosition: e.target.value as WatermarkPosition })}
                    className="w-full h-8 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)]"
                  >
                    {isRiri && (
                      <optgroup label="riri v1">
                        <option value="player-right">Beside the player (vertical)</option>
                      </optgroup>
                    )}
                    <optgroup label="Around the lyrics">
                      <option value="block-below">Just below lyrics</option>
                      <option value="block-above">Just above lyrics</option>
                      <option value="follow">Follow the words</option>
                    </optgroup>
                    <optgroup label="In the frame">
                      <option value="frame-bottom-center">Bottom centre</option>
                      <option value="frame-top-center">Top centre</option>
                      <option value="frame-bottom-left">Bottom left</option>
                      <option value="frame-bottom-right">Bottom right</option>
                      <option value="frame-top-left">Top left</option>
                      <option value="frame-top-right">Top right</option>
                    </optgroup>
                    <optgroup label="Hop around the text">
                      <option value="near-auto">Above or below</option>
                      <option value="above">Above text</option>
                      <option value="below">Below text</option>
                      <option value="top-left">Above left</option>
                      <option value="top-right">Above right</option>
                      <option value="bottom-left">Below left</option>
                      <option value="bottom-right">Below right</option>
                    </optgroup>
                  </select>
                </div>
              </div>
              )}

              {isRiri && (
                <div className="space-y-2.5" data-testid="riri-watermark">
                  <div className="space-y-1">
                    <span className="text-[11px] text-[var(--text-muted)] block">Where</span>
                    <div className="grid grid-cols-3 gap-1 p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-input))] border border-[var(--border-subtle)]" role="radiogroup" aria-label="Watermark placement">
                      {(
                        [
                          { id: 'player' as const, label: 'By the CD' },
                          { id: 'lyrics' as const, label: 'On lyrics' },
                          { id: 'both' as const, label: 'Both' },
                        ]
                      ).map((o) => (
                        <button
                          key={o.id}
                          type="button"
                          role="radio"
                          aria-checked={riri.wmPlace === o.id}
                          onClick={() => {
                            setRiri({ wmPlace: o.id });
                            if (wmPosition !== 'player-right') onUpdateStyle({ watermarkPosition: 'player-right' });
                          }}
                          className={`h-8 text-[11px] font-medium rounded-[7px] transition-[background-color,color,border-color] duration-200 ${riri.wmPlace === o.id ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-[var(--hl)]' : 'text-[var(--text-muted)] border border-transparent'}`}
                        >
                          {o.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  {riri.wmPlace !== 'lyrics' && (
                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="space-y-1">
                        <label htmlFor="riri-wm-side" className="text-[11px] text-[var(--text-muted)] block">Side of the CD</label>
                        <select
                          id="riri-wm-side"
                          value={riri.wmSide}
                          onChange={(e) => setRiri({ wmSide: e.target.value as RiriSettings['wmSide'] })}
                          className="w-full h-8 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)]"
                        >
                          <option value="right">Right</option>
                          <option value="left">Left</option>
                          <option value="above">Above</option>
                          <option value="below">Below</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label htmlFor="riri-wm-orient" className="text-[11px] text-[var(--text-muted)] block">Reads</label>
                        <select
                          id="riri-wm-orient"
                          value={riri.wmSide === 'above' || riri.wmSide === 'below' ? 'horizontal' : riri.wmOrient}
                          disabled={riri.wmSide === 'above' || riri.wmSide === 'below'}
                          onChange={(e) => setRiri({ wmOrient: e.target.value as RiriSettings['wmOrient'] })}
                          className="w-full h-8 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-[11px] text-[var(--text-primary)] disabled:opacity-50"
                        >
                          <option value="vertical">Vertical</option>
                          <option value="horizontal">Horizontal</option>
                        </select>
                      </div>
                    </div>
                  )}
                  {riri.wmPlace !== 'player' && (
                    <div className="space-y-2">
                      <div className="grid grid-cols-2 gap-x-3 gap-y-2">
                        <MiniSlider label="Every" aria="Watermark every N lyric lines" value={riri.wmEvery} min={1} max={6} unit={riri.wmEvery === 1 ? ' line' : ' lines'} onChange={(v) => setRiri({ wmEvery: v })} />
                        <MiniSlider label="From line" aria="Watermark first lyric line" value={riri.wmStart + 1} min={1} max={6} onChange={(v) => setRiri({ wmStart: v - 1 })} />
                      </div>
                      <div className="grid grid-cols-2 gap-1 p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-input))] border border-[var(--border-subtle)]" role="radiogroup" aria-label="Watermark animation on the lyrics">
                        {(
                          [
                            { id: 'type' as const, label: 'Typing' },
                            { id: 'fade' as const, label: 'Fade' },
                          ]
                        ).map((o) => (
                          <button
                            key={o.id}
                            type="button"
                            role="radio"
                            aria-checked={riri.wmAnim === o.id}
                            onClick={() => setRiri({ wmAnim: o.id })}
                            className={`h-8 text-[11px] font-medium rounded-[7px] transition-[background-color,color,border-color] duration-200 ${riri.wmAnim === o.id ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-[var(--hl)]' : 'text-[var(--text-muted)] border border-transparent'}`}
                          >
                            {o.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {!isRiri && wmMode === 'every' && (
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px]">
                    <label htmlFor="watermark-every-lines" className="text-[var(--text-muted)]">Repeat every</label>
                    <span className="font-mono-time text-[var(--text-secondary)]">
                      {wmEveryLines} {wmEveryLines === 1 ? 'line' : 'lines'}
                    </span>
                  </div>
                  <input
                    id="watermark-every-lines"
                    type="range"
                    aria-label="Watermark frequency in lyric lines"
                    min={1}
                    max={6}
                    step={1}
                    value={wmEveryLines}
                    onChange={(e) => onUpdateStyle({ watermarkEveryLines: Number(e.target.value) })}
                    className="w-full studio-slider"
                  />
                </div>
              )}

                <div className="space-y-2.5 pt-0.5">
                  {!(isRiri && riri.wmPlace === 'lyrics') && (
                  <label className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                    <span>{isRiri ? 'Typing (by the CD)' : 'Typing animation (blinking cursor)'}</span>
                    <input
                      type="checkbox"
                      aria-label="Watermark typing animation"
                      checked={wmTyping}
                      onChange={(e) => onUpdateStyle({ watermarkTyping: e.target.checked })}
                      className="accent-[var(--accent)] w-4 h-4 rounded"
                    />
                  </label>
                  )}
                  {isLegacySpawnPosition(wmPosition) && !isIlham && !isRiri && (
                  <label className="flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                    <span>Smooth slide</span>
                    <input
                      type="checkbox"
                      aria-label="Watermark smooth slide"
                      checked={wmMotion}
                      onChange={(e) => onUpdateStyle({ watermarkMotion: e.target.checked })}
                      className="accent-[var(--accent)] w-4 h-4 rounded"
                    />
                  </label>
                  )}
                  {wmMotion && isLegacySpawnPosition(wmPosition) && !isIlham && !isRiri && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--text-muted)]">Slide intensity</span>
                        <span className="font-mono-time text-[var(--text-secondary)]">{wmMotionIntensity}%</span>
                      </div>
                      <input
                        type="range"
                        aria-label="Watermark smooth movement intensity"
                        min={0}
                        max={100}
                        value={wmMotionIntensity}
                        onChange={(e) => onUpdateStyle({ watermarkMotionIntensity: Number(e.target.value) })}
                        className="w-full studio-slider"
                      />
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--text-muted)]">Size</span>
                        <span className="font-mono-time text-[var(--text-secondary)]">{wmSize}px</span>
                      </div>
                      <input
                        type="range"
                        aria-label="Watermark size"
                        min={12}
                        max={300}
                        value={wmSize}
                        onChange={(e) => onUpdateStyle({ watermarkSize: Number(e.target.value) })}
                        className="w-full studio-slider"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--text-muted)]">Opacity</span>
                        <span className="font-mono-time text-[var(--text-secondary)]">{wmOpacity}%</span>
                      </div>
                      <input
                        type="range"
                        aria-label="Watermark opacity"
                        min={15}
                        max={100}
                        value={wmOpacity}
                        onChange={(e) => onUpdateStyle({ watermarkOpacity: Number(e.target.value) })}
                        className="w-full studio-slider"
                      />
                    </div>
                  </div>
                </div>
              </ToggleSection>
            </PSection>
            )}


            {((!isRiri && !isFx && !isOwnPanel) || isKenn || isOurplaylist2 || isIlhamV5 || isVibeyV1 || isRainLyricsV1) && (
            <>
{/* 6. Fractal Warp (Alight Motion–style distortion; also on kenn v1 for its watery look, ourplaylist v2 and vibey v1) */}
            <PSection
              group="effects"
              title="Fractal warp"
              order={80}
              testId="fractal-warp-section"
              keywords="distortion water"
              action={warpDirty ? <FeatureReset label="Fractal warp" testId="fractal-warp-reset" onClick={resetWarpToDefault} /> : undefined}
            >
              <ToggleSection
                label="Fractal warp"
                hint="Wavy, watery distortion over the whole video."
                ariaLabel="Enable fractal warp"
                checked={warpEnabled}
                onChange={(checked) => {
                    if (checked && warpMagnitude <= 0) {
                      onUpdateStyle({
                        fractalWarpEnabled: true,
                        fractalWarpMagnitude: 24,
                        ...(!warpPosXEnabled && !warpPosYEnabled && !warpParallaxXEnabled && !warpParallaxYEnabled
                          ? { fractalWarpParallaxYEnabled: true, fractalWarpParallaxY: 22 }
                          : warpParallaxYEnabled && warpParallaxY === 0
                            ? { fractalWarpParallaxY: 22 }
                            : {}),
                      });
                    } else {
                      onUpdateStyle({ fractalWarpEnabled: checked });
                    }
                  }}
              >

              {/* Quick Fractal Warp presets */}
              {(() => {
                  const activeWarpPresetId = findMatchingFractalWarpPresetId(style);
                  return (
                    <div className="flex items-center gap-1">
                      <div className="flex-1 grid grid-cols-4 gap-1 p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-input))] border border-[var(--border-subtle)]">
                        {QUICK_FRACTAL_WARP_PRESETS.map((preset) => {
                          const isSelected = activeWarpPresetId === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => onUpdateStyle(preset.patch)}
                              className={`h-7 text-[11px] font-medium rounded-[7px] transition-colors duration-200 ${
                                isSelected
                                  ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-[var(--hl)]'
                                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] border border-transparent'
                              }`}
                            >
                              {preset.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                {isRainLyricsV1 && <RainWarpOptions style={style} onUpdateStyle={onUpdateStyle} />}
                {isIlhamV5 && <IlhamV5WarpOptions style={style} onUpdateStyle={onUpdateStyle} />}
                {/* Watermark v3 (TikTok stamp) on Primo v1 / v2, kenn v1, ourplaylist v2: bend it with the warp */}
                <TikTokWarpToggle style={style} onUpdateStyle={onUpdateStyle} />

                <div className="space-y-3">

                  {/* Magnitude & Detail */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--text-muted)]">Strength</span>
                        <span className="font-mono-time text-[var(--text-secondary)]">
                          {(warpMagnitude / 100).toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Fractal warp magnitude"
                        min={0}
                        max={100}
                        value={warpMagnitude}
                        onChange={(e) => onUpdateStyle({ fractalWarpMagnitude: Number(e.target.value) })}
                        className="w-full studio-slider"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--text-muted)]">Size</span>
                        <span className="font-mono-time text-[var(--text-secondary)]">
                          {(warpDetail / 100).toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Fractal warp detail"
                        min={10}
                        max={400}
                        value={warpDetail}
                        onChange={(e) => onUpdateStyle({ fractalWarpDetail: Number(e.target.value) })}
                        className="w-full studio-slider"
                      />
                    </div>
                  </div>

                  <p className="text-xs leading-snug text-[var(--text-muted)]">
                    Pick a preset above, then fine-tune Strength and Size. The rest is optional.
                  </p>
                  <div data-testid="fractal-warp-advanced">
                    <div className="space-y-3">
                  {/* Independent Position X/Y & Parallax X/Y channels with enable toggle + speed */}
                  <div className="space-y-2">
                    {[
                      {
                        key: 'posX',
                        label: 'Position X',
                        enabled: warpPosXEnabled,
                        value: warpPosX,
                        speed: warpPosXSpeed,
                        speedMin: -300,
                        speedMax: 300,
                        valueLabel: 'Offset',
                        onToggle: (checked: boolean) => onUpdateStyle({ fractalWarpPosXEnabled: checked }),
                        onValue: (v: number) => onUpdateStyle({ fractalWarpPosX: v }),
                        onSpeed: (s: number) => onUpdateStyle({ fractalWarpPosXSpeed: s }),
                      },
                      {
                        key: 'posY',
                        label: 'Position Y',
                        enabled: warpPosYEnabled,
                        value: warpPosY,
                        speed: warpPosYSpeed,
                        speedMin: -300,
                        speedMax: 300,
                        valueLabel: 'Offset',
                        onToggle: (checked: boolean) => onUpdateStyle({ fractalWarpPosYEnabled: checked }),
                        onValue: (v: number) => onUpdateStyle({ fractalWarpPosY: v }),
                        onSpeed: (s: number) => onUpdateStyle({ fractalWarpPosYSpeed: s }),
                      },
                      {
                        key: 'parallaxX',
                        label: 'Parallax X',
                        enabled: warpParallaxXEnabled,
                        value: warpParallaxX,
                        speed: warpParallaxXSpeed,
                        speedMin: 0,
                        speedMax: 300,
                        valueLabel: 'Flow',
                        onToggle: (checked: boolean) =>
                          onUpdateStyle({
                            fractalWarpParallaxXEnabled: checked,
                            ...(checked && warpParallaxX === 0 ? { fractalWarpParallaxX: 22 } : {}),
                          }),
                        onValue: (v: number) => onUpdateStyle({ fractalWarpParallaxX: v }),
                        onSpeed: (s: number) => onUpdateStyle({ fractalWarpParallaxXSpeed: s }),
                      },
                      {
                        key: 'parallaxY',
                        label: 'Parallax Y',
                        enabled: warpParallaxYEnabled,
                        value: warpParallaxY,
                        speed: warpParallaxYSpeed,
                        speedMin: 0,
                        speedMax: 300,
                        valueLabel: 'Flow',
                        onToggle: (checked: boolean) =>
                          onUpdateStyle({
                            fractalWarpParallaxYEnabled: checked,
                            ...(checked && warpParallaxY === 0 ? { fractalWarpParallaxY: 22 } : {}),
                          }),
                        onValue: (v: number) => onUpdateStyle({ fractalWarpParallaxY: v }),
                        onSpeed: (s: number) => onUpdateStyle({ fractalWarpParallaxYSpeed: s }),
                      },
                    ].map((ch) => (
                      <div
                        key={ch.key}
                        className={`p-2 rounded-md border transition-colors ${
                          ch.enabled
                            ? 'bg-[var(--bg-input)] border-[var(--border-strong)]'
                            : 'bg-[var(--bg-input)]/50 border-[var(--border-subtle)]'
                        }`}
                      >
                        <label className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--text-secondary)] cursor-pointer">
                          <span className={ch.enabled ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}>
                            {ch.label}
                          </span>
                          <input
                            type="checkbox"
                            aria-label={`Enable fractal warp ${ch.label.toLowerCase()}`}
                            checked={ch.enabled}
                            onChange={(e) => ch.onToggle(e.target.checked)}
                            className="accent-[var(--accent)] w-3.5 h-3.5 rounded"
                          />
                        </label>
                        <Reveal open={ch.enabled} indent={false}>
                          <div className="grid grid-cols-2 gap-2.5 mt-2">
                            <div className="space-y-1">
                              <div className="flex justify-between text-xs">
                                <span className="text-[var(--text-muted)]">{ch.valueLabel}</span>
                                <span className="font-mono-time text-[var(--text-secondary)]">{ch.value}</span>
                              </div>
                              <input
                                type="range"
                                aria-label={`Fractal warp ${ch.label.toLowerCase()}`}
                                min={-200}
                                max={200}
                                value={ch.value}
                                onChange={(e) => ch.onValue(Number(e.target.value))}
                                className="w-full studio-slider"
                              />
                            </div>
                            <div className="space-y-1">
                              <div className="flex justify-between text-xs">
                                <span className="text-[var(--text-muted)]">Speed</span>
                                <span className="font-mono-time text-[var(--text-secondary)]">
                                  {(ch.speed / 100).toFixed(1)}×
                                </span>
                              </div>
                              <input
                                type="range"
                                aria-label={`Fractal warp ${ch.label.toLowerCase()} speed`}
                                min={ch.speedMin}
                                max={ch.speedMax}
                                step={10}
                                value={ch.speed}
                                onChange={(e) => ch.onSpeed(Number(e.target.value))}
                                className="w-full studio-slider"
                              />
                            </div>
                          </div>
                        </Reveal>
                      </div>
                    ))}
                  </div>

                  {/* Lacunarity & Octaves (1–9) */}
                  <div className="space-y-2.5">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--text-muted)]">Lacunarity</span>
                        <span className="font-mono-time text-[var(--text-secondary)]">
                          {(warpLacunarity / 100).toFixed(2)}
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Fractal warp lacunarity"
                        min={100}
                        max={400}
                        value={warpLacunarity}
                        onChange={(e) => onUpdateStyle({ fractalWarpLacunarity: Number(e.target.value) })}
                        className="w-full studio-slider"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--text-muted)]">Octaves</span>
                        <span className="font-mono-time text-[var(--text-secondary)]">{warpOctaves}</span>
                      </div>
                      <div
                        className="grid grid-cols-9 gap-0.5 p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-input))] border border-[var(--border-subtle)]"
                        role="group"
                        aria-label="Fractal warp octaves"
                      >
                        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((oct) => {
                          const active = warpOctaves === oct;
                          return (
                            <button
                              key={oct}
                              type="button"
                              aria-pressed={active}
                              onClick={() => onUpdateStyle({ fractalWarpOctaves: oct })}
                              className={`h-6 text-[11px] font-mono-time rounded transition-colors ${
                                active
                                  ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-[var(--hl)]'
                                  : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)] border border-transparent'
                              }`}
                            >
                              {oct}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* Screen Space */}
                  <label className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--text-secondary)] cursor-pointer pt-0.5">
                    <span>Screen space</span>
                    <input
                      type="checkbox"
                      aria-label="Fractal warp screen space"
                      checked={warpScreenSpace}
                      onChange={(e) => onUpdateStyle({ fractalWarpScreenSpace: e.target.checked })}
                      className="accent-[var(--accent)] w-4 h-4 rounded"
                    />
                  </label>
                    </div>
                  </div>
                </div>
              </ToggleSection>
            </PSection>
            {/* Fractal warp v2 (Alight Motion–style Simplex fBm distortion; separate from v1, both selectable) */}
            <PSection
              group="effects"
              title="Fractal warp v2"
              order={81}
              testId="fractal-warp-v2-section"
              keywords="distortion water ripple flow alight motion"
              action={fw2Dirty ? <FeatureReset label="Fractal warp v2" testId="fractal-warp-v2-reset" onClick={resetFw2ToDefault} /> : undefined}
            >
              <ToggleSection
                label="Fractal warp v2"
                hint="Smoother, more organic fractal ripple that flows like water."
                ariaLabel="Enable fractal warp v2"
                checked={fw2.enabled}
                onChange={(checked) => {
                  if (checked) {
                    setFw2({
                      enabled: true,
                      ...(Math.abs(fw2.magnitude) < 0.5 ? { magnitude: FRACTAL_WARP_V2_DEFAULTS.magnitude } : {}),
                      ...(!fw2.parallaxXEnabled && !fw2.parallaxYEnabled && fw2.parallaxX === 0 && fw2.parallaxY === 0
                        ? { parallaxXEnabled: true, parallaxYEnabled: true, parallaxX: FRACTAL_WARP_V2_DEFAULTS.parallaxX, parallaxY: FRACTAL_WARP_V2_DEFAULTS.parallaxY }
                        : {}),
                    });
                  } else {
                    setFw2({ enabled: false });
                  }
                }}
              >
                {/* Quick looks */}
                <div className="grid grid-cols-4 gap-1 p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-input))] border border-[var(--border-subtle)]" role="group" aria-label="Fractal warp v2 presets">
                  {FRACTAL_WARP_V2_PRESETS.map((preset) => {
                    const isSelected = fw2PresetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.tagline}
                        aria-pressed={isSelected}
                        onClick={() => onUpdateStyle({ fractalWarpV2: { ...fw2, ...preset.patch, enabled: true } })}
                        className={`h-7 text-[11px] font-medium rounded-[7px] transition-colors duration-200 ${
                          isSelected
                            ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-[var(--hl)]'
                            : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] border border-transparent'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>

                <div className="space-y-3">
                  {/* Magnitude (signed) & Detail */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--text-muted)]">Magnitude</span>
                        <span className="font-mono-time text-[var(--text-secondary)]">{(fw2.magnitude / 100).toFixed(2)}</span>
                      </div>
                      <input
                        type="range"
                        aria-label="Fractal warp v2 magnitude"
                        min={-100}
                        max={100}
                        value={fw2.magnitude}
                        onChange={(e) => setFw2({ magnitude: Number(e.target.value) })}
                        className="w-full studio-slider"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--text-muted)]">Detail</span>
                        <span className="font-mono-time text-[var(--text-secondary)]">{(fw2.detail / 100).toFixed(2)}</span>
                      </div>
                      <input
                        type="range"
                        aria-label="Fractal warp v2 detail"
                        min={10}
                        max={400}
                        value={fw2.detail}
                        onChange={(e) => setFw2({ detail: Number(e.target.value) })}
                        className="w-full studio-slider"
                      />
                    </div>
                  </div>
                  <p className="text-xs leading-snug text-[var(--text-muted)]">
                    Pick a look above, then fine-tune Magnitude and Detail. Magnitude 0.00 leaves the picture untouched; a negative value pushes the ripple the other way.
                  </p>

                  <div data-testid="fractal-warp-v2-advanced">
                    <div className="space-y-3">
                      {/* Position X/Y (static shift, optional drift) & Parallax X/Y (flowing over time) */}
                      <div className="space-y-2">
                        {[
                          {
                            key: 'posX',
                            label: 'Position X',
                            enabled: fw2.posXEnabled,
                            value: fw2.posX,
                            speed: fw2.posXSpeed,
                            speedMin: -300,
                            speedMax: 300,
                            valueLabel: 'Offset',
                            onToggle: (checked: boolean) => setFw2({ posXEnabled: checked }),
                            onValue: (v: number) => setFw2({ posX: v }),
                            onSpeed: (s: number) => setFw2({ posXSpeed: s }),
                          },
                          {
                            key: 'posY',
                            label: 'Position Y',
                            enabled: fw2.posYEnabled,
                            value: fw2.posY,
                            speed: fw2.posYSpeed,
                            speedMin: -300,
                            speedMax: 300,
                            valueLabel: 'Offset',
                            onToggle: (checked: boolean) => setFw2({ posYEnabled: checked }),
                            onValue: (v: number) => setFw2({ posY: v }),
                            onSpeed: (s: number) => setFw2({ posYSpeed: s }),
                          },
                          {
                            key: 'parallaxX',
                            label: 'Parallax X',
                            enabled: fw2.parallaxXEnabled,
                            value: fw2.parallaxX,
                            speed: fw2.parallaxXSpeed,
                            speedMin: 0,
                            speedMax: 300,
                            valueLabel: 'Flow',
                            onToggle: (checked: boolean) =>
                              setFw2({ parallaxXEnabled: checked, ...(checked && fw2.parallaxX === 0 ? { parallaxX: FRACTAL_WARP_V2_DEFAULTS.parallaxX } : {}) }),
                            onValue: (v: number) => setFw2({ parallaxX: v }),
                            onSpeed: (s: number) => setFw2({ parallaxXSpeed: s }),
                          },
                          {
                            key: 'parallaxY',
                            label: 'Parallax Y',
                            enabled: fw2.parallaxYEnabled,
                            value: fw2.parallaxY,
                            speed: fw2.parallaxYSpeed,
                            speedMin: 0,
                            speedMax: 300,
                            valueLabel: 'Flow',
                            onToggle: (checked: boolean) =>
                              setFw2({ parallaxYEnabled: checked, ...(checked && fw2.parallaxY === 0 ? { parallaxY: FRACTAL_WARP_V2_DEFAULTS.parallaxY } : {}) }),
                            onValue: (v: number) => setFw2({ parallaxY: v }),
                            onSpeed: (s: number) => setFw2({ parallaxYSpeed: s }),
                          },
                        ].map((ch) => (
                          <div
                            key={ch.key}
                            className={`p-2 rounded-md border transition-colors ${
                              ch.enabled
                                ? 'bg-[var(--bg-input)] border-[var(--border-strong)]'
                                : 'bg-[var(--bg-input)]/50 border-[var(--border-subtle)]'
                            }`}
                          >
                            <label className="flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--text-secondary)] cursor-pointer">
                              <span className={ch.enabled ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}>{ch.label}</span>
                              <input
                                type="checkbox"
                                aria-label={`Enable fractal warp v2 ${ch.label.toLowerCase()}`}
                                checked={ch.enabled}
                                onChange={(e) => ch.onToggle(e.target.checked)}
                                className="accent-[var(--accent)] w-3.5 h-3.5 rounded"
                              />
                            </label>
                            <Reveal open={ch.enabled} indent={false}>
                              <div className="grid grid-cols-2 gap-2.5 mt-2">
                                <div className="space-y-1">
                                  <div className="flex justify-between text-xs">
                                    <span className="text-[var(--text-muted)]">{ch.valueLabel}</span>
                                    <span className="font-mono-time text-[var(--text-secondary)]">{ch.value}</span>
                                  </div>
                                  <input
                                    type="range"
                                    aria-label={`Fractal warp v2 ${ch.label.toLowerCase()}`}
                                    min={-200}
                                    max={200}
                                    value={ch.value}
                                    onChange={(e) => ch.onValue(Number(e.target.value))}
                                    className="w-full studio-slider"
                                  />
                                </div>
                                <div className="space-y-1">
                                  <div className="flex justify-between text-xs">
                                    <span className="text-[var(--text-muted)]">Speed</span>
                                    <span className="font-mono-time text-[var(--text-secondary)]">{(ch.speed / 100).toFixed(1)}×</span>
                                  </div>
                                  <input
                                    type="range"
                                    aria-label={`Fractal warp v2 ${ch.label.toLowerCase()} speed`}
                                    min={ch.speedMin}
                                    max={ch.speedMax}
                                    step={10}
                                    value={ch.speed}
                                    onChange={(e) => ch.onSpeed(Number(e.target.value))}
                                    className="w-full studio-slider"
                                  />
                                </div>
                              </div>
                            </Reveal>
                          </div>
                        ))}
                      </div>

                      {/* Lacunarity & Octaves (1–6) */}
                      <div className="space-y-2.5">
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-[var(--text-muted)]">Lacunarity</span>
                            <span className="font-mono-time text-[var(--text-secondary)]">{(fw2.lacunarity / 100).toFixed(2)}</span>
                          </div>
                          <input
                            type="range"
                            aria-label="Fractal warp v2 lacunarity"
                            min={100}
                            max={400}
                            value={fw2.lacunarity}
                            onChange={(e) => setFw2({ lacunarity: Number(e.target.value) })}
                            className="w-full studio-slider"
                          />
                        </div>
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-[var(--text-muted)]">Octaves</span>
                            <span className="font-mono-time text-[var(--text-secondary)]">{fw2.octaves}</span>
                          </div>
                          <div
                            className="grid grid-cols-6 gap-0.5 p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-input))] border border-[var(--border-subtle)]"
                            role="group"
                            aria-label="Fractal warp v2 octaves"
                          >
                            {Array.from({ length: FRACTAL_WARP_V2_MAX_OCTAVES - FRACTAL_WARP_V2_MIN_OCTAVES + 1 }, (_, i) => FRACTAL_WARP_V2_MIN_OCTAVES + i).map((oct) => {
                              const active = fw2.octaves === oct;
                              return (
                                <button
                                  key={oct}
                                  type="button"
                                  aria-pressed={active}
                                  onClick={() => setFw2({ octaves: oct })}
                                  className={`h-6 text-[11px] font-mono-time rounded transition-colors ${
                                    active
                                      ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-[var(--hl)]'
                                      : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)] border border-transparent'
                                  }`}
                                >
                                  {oct}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Screen space */}
                      <label className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--text-secondary)] cursor-pointer pt-0.5">
                        <span>Screen space</span>
                        <input
                          type="checkbox"
                          aria-label="Fractal warp v2 screen space"
                          checked={fw2.screenSpace}
                          onChange={(e) => setFw2({ screenSpace: e.target.checked })}
                          className="accent-[var(--accent)] w-4 h-4 rounded"
                        />
                      </label>
                    </div>
                  </div>
                </div>
              </ToggleSection>
            </PSection>
            </>
            )}

            {/* Deep Glow (After Effects–style GPU bloom for ALL styles) */}
            <PSection
              group="effects"
              title="Deep glow"
              order={90}
              testId="deep-glow-section"
              keywords="bloom"
              action={deepGlowDirty ? <FeatureReset label="Deep glow" testId="deep-glow-reset" onClick={() => updateDeepGlow({ ...DEEP_GLOW_DEFAULTS })} /> : undefined}
            >
              <ToggleSection label="Deep glow" hint="Soft bloom around the bright parts of the frame." ariaLabel="Enable deep glow" checked={deepGlow.enabled} onChange={(v) => updateDeepGlow({ enabled: v })}>


                <div className="space-y-3">
                  {/* Radius (0 - 2000) */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[var(--text-muted)]">Radius</span>
                      <span className="font-mono-time text-[var(--text-secondary)]">{Math.round(deepGlow.radius)}</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Deep glow radius"
                      min={0}
                      max={DEEP_GLOW_MAX_RADIUS}
                      step={5}
                      value={deepGlow.radius}
                      onChange={(e) => updateDeepGlow({ radius: Number(e.target.value) })}
                      className="w-full studio-slider"
                    />
                  </div>

                  {/* Exposure (0 - 10) */}
                  <div className="space-y-1">
                    <div className="flex justify-between text-[11px]">
                      <span className="text-[var(--text-muted)]">Exposure</span>
                      <span className="font-mono-time text-[var(--text-secondary)]">{deepGlow.exposure.toFixed(2)}</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Deep glow exposure"
                      min={0}
                      max={DEEP_GLOW_MAX_EXPOSURE}
                      step={0.05}
                      value={deepGlow.exposure}
                      onChange={(e) => updateDeepGlow({ exposure: Number(e.target.value) })}
                      className="w-full studio-slider"
                    />
                  </div>

                  {/* Threshold (0 - 200 HDR) & Threshold Smooth (0 - 100) */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--text-muted)]">Threshold</span>
                        <span className="font-mono-time text-[var(--text-secondary)]">
                          {Math.round(deepGlow.threshold)}%{deepGlow.threshold > 100 ? ' HDR' : ''}
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Deep glow threshold"
                        min={0}
                        max={DEEP_GLOW_MAX_THRESHOLD}
                        step={1}
                        value={deepGlow.threshold}
                        onChange={(e) => updateDeepGlow({ threshold: Number(e.target.value) })}
                        className="w-full studio-slider"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--text-muted)]">Smooth</span>
                        <span className="font-mono-time text-[var(--text-secondary)]">
                          {Math.round(deepGlow.thresholdSmooth)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label="Deep glow threshold smooth"
                        min={0}
                        max={DEEP_GLOW_MAX_SMOOTH}
                        step={1}
                        value={deepGlow.thresholdSmooth}
                        onChange={(e) => updateDeepGlow({ thresholdSmooth: Number(e.target.value) })}
                        className="w-full studio-slider"
                      />
                    </div>
                  </div>

                  {/* Falloff, colour, streak (new engine) */}
                  {([
                    { key: 'falloff' as const, label: 'Falloff', min: 0, max: 100, unit: '', hint: 'tight … hazy' },
                    { key: 'saturation' as const, label: 'Glow saturation', min: 0, max: 200, unit: '%', hint: '' },
                    { key: 'aspect' as const, label: 'Streak (aspect)', min: -100, max: 100, unit: '', hint: '' },
                    { key: 'chromatic' as const, label: 'Chromatic fringe', min: 0, max: 100, unit: '', hint: '' },
                  ]).map((c) => (
                    <div className="space-y-1" key={c.key}>
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[var(--text-muted)]">{c.label}</span>
                        <span className="font-mono-time text-[var(--text-secondary)]">
                          {Math.round(Number(deepGlow[c.key] ?? 0))}
                          {c.unit}
                        </span>
                      </div>
                      <input
                        type="range"
                        aria-label={`Deep glow ${c.label.toLowerCase()}`}
                        min={c.min}
                        max={c.max}
                        step={1}
                        value={Number(deepGlow[c.key] ?? 0)}
                        onChange={(e) => updateDeepGlow({ [c.key]: Number(e.target.value) })}
                        className="w-full studio-slider"
                      />
                    </div>
                  ))}

                  {/* Repeat edge pixels */}
                  <label className="flex items-center justify-between gap-2 text-[11.5px] text-[var(--text-secondary)] cursor-pointer">
                    <span>Repeat edge pixels</span>
                    <input
                      type="checkbox"
                      aria-label="Deep glow repeat edge pixels"
                      checked={deepGlow.repeatEdgePixels}
                      onChange={(e) => updateDeepGlow({ repeatEdgePixels: e.target.checked })}
                      className="accent-[var(--accent)] w-4 h-4 rounded"
                    />
                  </label>

                  {/* Color mode: Original or Custom tint */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[var(--text-muted)]">Glow color</span>
                      <div className="flex p-[3px] rounded-[10px] bg-[color-mix(in_srgb,var(--text-primary)_5%,var(--bg-input))] border border-[var(--border-subtle)]">
                        {(['original', 'custom'] as const).map((mode) => (
                          <button
                            key={mode}
                            type="button"
                            aria-pressed={deepGlow.colorMode === mode}
                            onClick={() => updateDeepGlow({ colorMode: mode })}
                            className={`px-2 py-0.5 text-xs font-medium rounded capitalize transition-colors ${
                              deepGlow.colorMode === mode
                                ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] border border-[color-mix(in_srgb,var(--accent)_50%,transparent)] shadow-[var(--hl)]'
                                : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)] border border-transparent'
                            }`}
                          >
                            {mode}
                          </button>
                        ))}
                      </div>
                    </div>

                    {deepGlow.colorMode === 'custom' && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="color"
                            aria-label="Deep glow custom color"
                            value={deepGlow.glowColor}
                            onChange={(e) => updateDeepGlow({ glowColor: e.target.value.toUpperCase() })}
                            className="w-8 h-7 rounded border border-[var(--border-subtle)] bg-transparent cursor-pointer"
                          />
                          <input
                            type="text"
                            aria-label="Deep glow hex color"
                            value={deepGlow.glowColor}
                            onChange={(e) => {
                              const raw = e.target.value.trim();
                              if (/^#[0-9a-fA-F]{0,6}$/.test(raw)) {
                                updateDeepGlow({ glowColor: raw.toUpperCase() });
                              }
                            }}
                            className="w-24 h-7 px-2 rounded bg-[var(--bg-input)] border border-[var(--border-subtle)] font-mono-time text-[11px] text-[var(--text-primary)]"
                          />
                        </div>
                        <div className="grid grid-cols-8 gap-1">
                          {DEEP_GLOW_SWATCHES.map((swatch) => {
                            const selected = deepGlow.glowColor.toUpperCase() === swatch.color.toUpperCase();
                            return (
                              <button
                                key={swatch.color}
                                type="button"
                                title={swatch.label}
                                aria-label={`Deep glow color ${swatch.label}`}
                                aria-pressed={selected}
                                onClick={() => updateDeepGlow({ glowColor: swatch.color })}
                                className={`h-5 rounded border transition-transform ${
                                  selected
                                    ? 'border-white scale-110 ring-1 ring-[var(--accent)]'
                                    : 'border-white/20 hover:scale-105'
                                }`}
                                style={{ backgroundColor: swatch.color }}
                              />
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </ToggleSection>
            </PSection>

          {/* Galaxy particles (every style): the React Bits "Galaxy" starfield, behind or over the lyrics */}
          <GalaxySection style={style} onUpdateStyle={onUpdateStyle} />
          {/* Instrumental beat invert (every style with an auto invert): gap symbol + beat flips */}
          <BeatInvertSection style={style} onUpdateStyle={onUpdateStyle} />

          {/* Raindrops v1 / v2 / v3 (every style): over the finished frame */}
          <RaindropsSection style={style} onUpdateStyle={onUpdateStyle} />

          {/* Motion blur (every style): frame blending in the export, a light trail in the preview */}
          <MotionBlurSection style={style} onUpdateStyle={onUpdateStyle} durationSec={project.durationSec} />

          {/* Advanced: put the whole look back to the reference (keeps your own text, photos, clips, font) */}
          <PSection group="advanced" title="Reset look" order={90} testId="reset-look" keywords="reset effects defaults reference">
            {confirmResetLook ? (
              <div className="space-y-1.5">
                <p className="text-xs leading-snug text-[var(--text-muted)]">
                  Every effect, colour, size and motion setting of this style goes back to the reference look. Your lyrics, typed watermark and text, photos, CD image, videos and uploaded font stay.
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmResetLook(false);
                      onUpdateStyle(resetStyleLookPatch(style));
                    }}
                    className="flex-1 h-10 rounded-md bg-[var(--danger)]/15 border border-[var(--danger)]/50 text-xs font-medium text-[var(--danger)]"
                  >
                    Reset all effects
                  </button>
                  <button type="button" onClick={() => setConfirmResetLook(false)} className="h-10 px-4 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs text-[var(--text-secondary)]">
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmResetLook(true)}
                className="w-full h-10 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-input)] text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] flex items-center justify-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Reset all effects
              </button>
            )}
            <p className="text-xs leading-snug text-[var(--text-muted)]">Keeps your lyrics, typed text, photos, CD image, videos and uploaded font. &quot;Reset this style&quot; at the top resets everything.</p>
          </PSection>
            </StyleResetProvider>
          </SettingsHost>
          </div>
        )}

        {activeTab === 'track' && (
          <div className="p-4 space-y-4">
            <div className="space-y-3">
              <div>
                <label htmlFor="track-title" className="text-[11px] text-[var(--text-muted)] block mb-1">
                  Song title
                </label>
                <input
                  id="track-title"
                  type="text"
                  value={project.title}
                  onChange={(e) => onUpdateMeta({ title: e.target.value.slice(0, 160) })}
                  className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label htmlFor="track-artist" className="text-[11px] text-[var(--text-muted)] block mb-1">
                  Artist
                </label>
                <input
                  id="track-artist"
                  type="text"
                  value={project.artist}
                  onChange={(e) => onUpdateMeta({ artist: e.target.value.slice(0, 160) })}
                  className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="track-album" className="text-[11px] text-[var(--text-muted)] block mb-1">
                    Album
                  </label>
                  <input
                    id="track-album"
                    type="text"
                    value={project.album || ''}
                    onChange={(e) => onUpdateMeta({ album: e.target.value.slice(0, 160) })}
                    className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label htmlFor="track-language" className="text-[11px] text-[var(--text-muted)] block mb-1">
                    Language
                  </label>
                  <input
                    id="track-language"
                    type="text"
                    value={project.language}
                    onChange={(e) => onUpdateMeta({ language: e.target.value.slice(0, 64) })}
                    className="w-full h-9 px-2.5 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label htmlFor="track-genre" className="text-[11px] text-[var(--text-muted)] block mb-1">
                    Genre
                  </label>
                  <input
                    id="track-genre"
                    type="text"
                    value={project.genre || ''}
                    onChange={(e) => onUpdateMeta({ genre: e.target.value.slice(0, 80) })}
                    className="w-full h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label htmlFor="track-mood" className="text-[11px] text-[var(--text-muted)] block mb-1">
                    Mood
                  </label>
                  <input
                    id="track-mood"
                    type="text"
                    value={project.mood || ''}
                    onChange={(e) => onUpdateMeta({ mood: e.target.value.slice(0, 80) })}
                    className="w-full h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs text-[var(--text-primary)]"
                  />
                </div>
                <div>
                  <label htmlFor="track-bpm" className="text-[11px] text-[var(--text-muted)] block mb-1">
                    BPM
                  </label>
                  <input
                    id="track-bpm"
                    type="number"
                    min={0}
                    max={320}
                    value={project.bpm || 0}
                    onChange={(e) => onUpdateMeta({ bpm: clamp(Number(e.target.value), 0, 320) })}
                    className="w-full h-9 px-2 rounded-md bg-[var(--bg-input)] border border-[var(--border-subtle)] text-xs font-mono-time text-[var(--text-primary)]"
                  />
                </div>
              </div>
            </div>

            {/* Timing & sync */}
            <div className="pt-4 border-t border-[var(--border-subtle)] space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-secondary)]">Sync quality</span>
                  <span className="text-[11px] text-[var(--accent)]">Maximum · every AI sync</span>
                </div>
                <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                  Every import, Re-sync and AI Resync runs the full engine: the song&apos;s real lyrics and human line timing when it is found, a word pass over the whole song, a close-up pass on each line, and an audio check that picks the timing the vocals agree with (it also catches sped-up and slowed edits).
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-secondary)]">Hold lyrics on screen</span>
                  <span className="font-mono-time text-[var(--accent)]">{syncSettings.holdMaxSec === 0 ? 'off' : `up to ${syncSettings.holdMaxSec}s`}</span>
                </div>
                <input
                  type="range"
                  aria-label="Keep a line and its last word on screen until the next line, up to this many seconds"
                  min={0}
                  max={15}
                  step={0.5}
                  value={syncSettings.holdMaxSec}
                  onChange={(e) => updateSyncSettings({ holdMaxSec: Number(e.target.value) })}
                  className="w-full studio-slider"
                />
                <label className="flex items-start gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={syncSettings.holdThroughEnd}
                    onChange={(e) => updateSyncSettings({ holdThroughEnd: e.target.checked })}
                    className="mt-0.5"
                  />
                  <span>Keep the last line until the video ends</span>
                </label>
                <p className="text-[11px] leading-snug text-[var(--text-muted)]">A line and its last word stay until the next one starts (in every style). Only a longer instrumental gap than this clears the screen.</p>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-secondary)]">Reveal lead</span>
                  <span className="font-mono-time text-[var(--accent)]">{syncSettings.revealLeadMs}ms</span>
                </div>
                <input
                  type="range"
                  aria-label="Show each word this many milliseconds before it is sung"
                  min={0}
                  max={REVEAL_LEAD_MAX_MS}
                  step={10}
                  value={syncSettings.revealLeadMs}
                  onChange={(e) => updateSyncSettings({ revealLeadMs: Number(e.target.value) })}
                  className="w-full studio-slider"
                />
                <p className="text-[11px] leading-snug text-[var(--text-muted)]">Words appear this much before they are sung, so reading feels in time (30–60 ms feels natural).</p>
              </div>

              <label className="flex items-start gap-2 text-xs text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={syncSettings.audioSnap}
                  onChange={(e) => updateSyncSettings({ audioSnap: e.target.checked })}
                  className="mt-0.5"
                />
                <span>
                  Snap words to vocal onsets <span className="text-[var(--text-muted)]">(experimental — can misfire on drums)</span>
                </span>
              </label>

<div>
                <SyncEffortPicker
                  label="Sync effort (import and Find song + sync)"
                  value={syncSettings.syncEffort}
                  onChange={(v) => updateSyncSettings(syncEffortPatch(v))}
                  durationSec={project.durationSec}
                />
                <p className="mt-1 text-[11px] leading-snug text-[var(--text-muted)]">Verified songs use their official lyrics; the AI only times them. Normal: every model votes (6 Gemini passes) and every word is re-timed on the vocals. Powerful: 12 passes, every model on the isolated vocals and a close-up on every line. Ultra Max: double song check, 24 passes and a second round.</p>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text-secondary)]">Sync offset calibration</span>
                  <span className="font-mono-time text-[var(--accent)]">
                    {project.timingOffsetMs > 0 ? `+${project.timingOffsetMs}ms` : `${project.timingOffsetMs}ms`}
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Global timing offset in milliseconds"
                  min={-1000}
                  max={1000}
                  step={10}
                  value={clamp(project.timingOffsetMs, -1000, 1000)}
                  onChange={(e) => onUpdateMeta({ timingOffsetMs: Number(e.target.value) })}
                  className="w-full studio-slider"
                />
                <div className="flex justify-between text-[11px] text-[var(--text-muted)]">
                  <span>Earlier (-1s)</span>
                  <button
                    type="button"
                    onClick={() => onUpdateMeta({ timingOffsetMs: 0 })}
                    className="hover:text-[var(--text-primary)]"
                  >
                    Reset
                  </button>
                  <span>Later (+1s)</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Nudge the sync offset">
                  {[-50, -10, 10, 50].map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() => onUpdateMeta({ timingOffsetMs: clamp((project.timingOffsetMs || 0) + d, -1000, 1000) })}
                      className="min-h-9 px-3 rounded-full border border-[var(--border-subtle)] text-[11px] font-mono-time text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                      title={d < 0 ? `Show lyrics ${-d} ms earlier` : `Show lyrics ${d} ms later`}
                    >
                      {d > 0 ? `+${d}` : d} ms
                    </button>
                  ))}
                </div>
                <p className="text-[11px] leading-snug text-[var(--text-muted)]">Lyrics a little early or late everywhere (e.g. Bluetooth headphones)? Nudge the offset. It applies to the preview and the exported video.</p>
              </div>

              {onStretchAll && project.lyrics.length > 1 && (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-[var(--text-secondary)]">Fix drift</div>
                  <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                    In time at the start but more and more off later in the song? The first line stays put and everything after it moves a little more the later it is. One undo step each.
                  </p>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => onStretchAll(0.99)}
                      className="min-h-9 px-2 rounded-xl border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                      title="Lyrics fall behind the vocals later in the song: pull them earlier (1%)"
                    >
                      Later lyrics too late → pull in 1%
                    </button>
                    <button
                      type="button"
                      onClick={() => onStretchAll(1.01)}
                      className="min-h-9 px-2 rounded-xl border border-[var(--border-subtle)] text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
                      title="Lyrics run ahead of the vocals later in the song: push them later (1%)"
                    >
                      Later lyrics too early → push out 1%
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-[var(--border-subtle)] space-y-2">
              <button
                type="button"
                onClick={onOpenImport}
                className="w-full py-2.5 px-3 rounded-md bg-[var(--bg-surface-raised)] border border-[var(--border-subtle)] text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] inline-flex items-center justify-center gap-2"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                Upload new audio or video
              </button>
              {project.sourceFileName && (
                <p className="text-[11px] text-[var(--text-muted)] truncate text-center">
                  Source: {project.sourceFileName}
                </p>
              )}
            </div>
          </div>
        )}
        </PanelErrorBoundary>
      </div>
    </aside>
  );
});

/** Keeps only entries a preset panel can show (an id and a name); anything else from the database is dropped. */
function cleanPresetList<T extends { id: string; name: string }>(list: readonly T[] | null | undefined): T[] {
  if (!Array.isArray(list)) return [];
  return list.filter(
    (p): p is T =>
      !!p && typeof p === 'object' && typeof p.id === 'string' && p.id !== '' && typeof (p as { name?: unknown }).name === 'string'
  );
}

/** Compact labelled range slider (riri v1 controls; fits two per row on a 360 px phone). */
function MiniSlider({
  label,
  aria,
  value,
  min,
  max,
  step = 1,
  unit = '',
  onChange,
}: {
  label: string;
  aria: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
}) {
  return (
    <div className="space-y-1 min-w-0">
      <div className="flex justify-between gap-1 text-[11px]">
        <span className="text-[var(--text-muted)] truncate">{label}</span>
        <span className="font-mono-time text-[var(--text-secondary)] shrink-0">
          {Math.round(value)}
          {unit}
        </span>
      </div>
      <input
        type="range"
        aria-label={aria}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full studio-slider"
      />
    </div>
  );
}
