/**
 * Keeps the `--fill` CSS custom property in sync on every `input[type="range"].studio-slider`
 * so the played portion of the track renders with the theme's accent gradient.
 * UI polish only; no app state.
 */
const SLIDER_SELECTOR = 'input[type="range"].studio-slider';

export function sliderFillPercent(input: Pick<HTMLInputElement, 'min' | 'max' | 'value'>): number {
  const min = Number(input.min);
  const max = Number(input.max);
  const val = Number(input.value);
  const lo = Number.isFinite(min) ? min : 0;
  const hi = Number.isFinite(max) ? max : 100;
  if (hi <= lo || !Number.isFinite(val)) return 0;
  return Math.min(100, Math.max(0, ((val - lo) / (hi - lo)) * 100));
}

function updateSliderFill(el: HTMLInputElement): void {
  const pct = sliderFillPercent(el);
  el.style.setProperty('--fill', `${pct.toFixed(2)}%`);
}

function syncAllSliders(root: ParentNode): void {
  if (root instanceof HTMLInputElement && root.matches(SLIDER_SELECTOR)) {
    updateSliderFill(root);
    return;
  }
  const nodes = root.querySelectorAll?.(SLIDER_SELECTOR);
  if (!nodes) return;
  nodes.forEach((node) => {
    if (node instanceof HTMLInputElement) updateSliderFill(node);
  });
}

export function installSliderFill(doc: Document = document): () => void {
  if (!doc?.addEventListener) return () => undefined;

  const onInput = (e: Event) => {
    const target = e.target;
    if (target instanceof HTMLInputElement && target.matches(SLIDER_SELECTOR)) {
      updateSliderFill(target);
    }
  };

  syncAllSliders(doc);
  doc.addEventListener('input', onInput, true);
  doc.addEventListener('change', onInput, true);

  let observer: MutationObserver | null = null;
  if (typeof MutationObserver !== 'undefined' && doc.documentElement) {
    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && m.target instanceof HTMLInputElement && m.target.matches(SLIDER_SELECTOR)) {
          updateSliderFill(m.target);
        } else if (m.type === 'childList') {
          m.addedNodes.forEach((node) => {
            if (node instanceof Element) syncAllSliders(node);
          });
        }
      }
    });
    observer.observe(doc.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['value', 'min', 'max', 'class'],
    });
  }

  return () => {
    doc.removeEventListener('input', onInput, true);
    doc.removeEventListener('change', onInput, true);
    observer?.disconnect();
  };
}
