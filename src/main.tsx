import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';
import { installSliderFill } from './utils/sliderFill';

const root = createRoot(document.getElementById('root')!);
// accent fill on every range slider's track (UI only)
installSliderFill();

// Dev-only style library harness: `import.meta.env.MODE` is fixed at build time, so a normal
// (production) build drops this branch and the harness entirely.
if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'style-library') {
  document.documentElement.setAttribute('data-theme', new URLSearchParams(location.search).get('theme') || 'amber');
  document.documentElement.classList.add('dark');
  void import('./harness/StyleLibraryHarness').then(({ StyleLibraryHarness }) => root.render(<StyleLibraryHarness />));
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'style-frames') {
  void import('./harness/StyleFramesHarness');
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'library-perf') {
  document.documentElement.setAttribute('data-theme', 'amber');
  document.documentElement.classList.add('dark');
  void import('./harness/LibraryPerfHarness').then(({ LibraryPerfHarness }) => root.render(<LibraryPerfHarness />));
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'style-thumbs') {
  void import('./harness/StyleThumbsHarness');
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'inspector') {
  document.documentElement.setAttribute('data-theme', new URLSearchParams(location.search).get('theme') || 'amber');
  document.documentElement.classList.add('dark');
  void import('./harness/InspectorHarness').then(({ InspectorHarness }) => root.render(<InspectorHarness />));
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'export') {
  void import('./harness/ExportHarness');
} else if (import.meta.env.MODE === 'harness' && new URLSearchParams(location.search).get('harness') === 'preview') {
  void import('./harness/PreviewHarness').then(({ PreviewHarness }) => root.render(<PreviewHarness />));
} else {
  root.render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
}
