import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';
import './styles/motion3d.css';
import './components/reactbits/StarBorder.css';
import './components/reactbits/ElectricLogo.css';
import './components/reactbits/TechText.css';
import './components/reactbits/LineSpiral.css';
import './styles/flagship.css';
import './styles/polish.css';
import './styles/calm.css';
import { installSliderFill } from './utils/sliderFill';
import { installTilt } from './utils/tilt';
import { installSpatialGlow } from './utils/spatialPolish';
import { reloadForFreshCode } from './utils/moduleLoad';
import { applyThemeVars } from './theme/accentThemes';
import { dismissIntroNow, installIntro } from './utils/introController';
import { installMotionMode } from './utils/motionPref';
import { installFetchGuard } from './utils/rateGuard';

// pace same-origin /api requests and back off when the preview proxy says "Rate exceeded."
installFetchGuard();

window.addEventListener('vite:preloadError', (event) => {
  if (reloadForFreshCode()) {
    event.preventDefault();
  }
});

// <html data-motion="calm|full">: calm on phones / tablets / embedded previews unless Settings says
// otherwise (src/utils/motionPref.ts); set before anything paints so no screen swings in first
installMotionMode();

// the opening intro index.html is already playing: tap to skip, and it leaves once it has played
// and the app signals ready (App, once the account check is done)
installIntro();

const root = createRoot(document.getElementById('root')!);
// interface polish only (no app state): ice fill on range sliders, soft 3D tilt, spatial glass glow
installSliderFill();
installTilt();
installSpatialGlow();

// Dev-only style library harness: `import.meta.env.MODE` is fixed at build time, so a normal
// (production) build drops this branch and the harness entirely.
if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness')) dismissIntroNow();
if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'style-library') {
  applyThemeVars(document.documentElement, new URLSearchParams(location.search).get('theme') || 'amber');
  document.documentElement.classList.add('dark');
  void import('./harness/StyleLibraryHarness').then(({ StyleLibraryHarness }) => root.render(<StyleLibraryHarness />));
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'style-frames') {
  void import('./harness/StyleFramesHarness');
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'library-perf') {
  applyThemeVars(document.documentElement, 'amber');
  document.documentElement.classList.add('dark');
  void import('./harness/LibraryPerfHarness').then(({ LibraryPerfHarness }) => root.render(<LibraryPerfHarness />));
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'style-thumbs') {
  void import('./harness/StyleThumbsHarness');
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'inspector') {
  applyThemeVars(document.documentElement, new URLSearchParams(location.search).get('theme') || 'amber');
  document.documentElement.classList.add('dark');
  void import('./harness/InspectorHarness').then(({ InspectorHarness }) => root.render(<InspectorHarness />));
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'batch') {
  applyThemeVars(document.documentElement, new URLSearchParams(location.search).get('theme') || 'amber');
  document.documentElement.classList.add('dark');
  void import('./harness/BatchHarness').then(({ BatchHarness }) => root.render(<BatchHarness />));
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'export') {
  void import('./harness/ExportHarness');
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'export-missing') {
  void import('./harness/ExportMissingHarness');
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'lyrics-review') {
  applyThemeVars(document.documentElement, new URLSearchParams(location.search).get('theme') || 'amber');
  document.documentElement.classList.add('dark');
  void import('./harness/LyricsReviewHarness').then(({ LyricsReviewHarness }) => root.render(<LyricsReviewHarness />));
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'preview') {
  void import('./harness/PreviewHarness').then(({ PreviewHarness }) => root.render(<PreviewHarness />));
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'multi-song') {
  applyThemeVars(document.documentElement, new URLSearchParams(location.search).get('theme') || 'amber');
  document.documentElement.classList.add('dark');
  void import('./harness/MultiSongHarness').then(({ MultiSongHarness }) => root.render(<MultiSongHarness />));
} else {
  root.render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}
