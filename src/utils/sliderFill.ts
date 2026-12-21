/**
 * Range sliders (`.studio-slider`) show the part of the track up to the thumb in the accent colour.
 * CSS cannot read a range's value, so this keeps a `--fill` percentage on each slider: on input,
 * when sliders mount, and when React writes a new value (Reset, presets). UI only; no app state.
 */
function fill(el: HTMLInputElement) {
  const min = Number(el.min || 0);
  const max = Number(el.max || 100);
  const v = Number(el.value);
  const pct = max > min ? ((v - min) / (max - min)) * 100 : 0;
  el.style.setProperty('--fill', `${Math.max(0, Math.min(100, pct)).toFixed(2)}%`);
}

function fillAll(root: ParentNode) {
  root.querySelectorAll<HTMLInputElement>('input[type="range"].studio-slider').forEach(fill);
}

export function installSliderFill(doc: Document = document): () => void {
  const onInput = (e: Event) => {
    const t = e.target as HTMLInputElement | null;
    if (t && t.type === 'range' && t.classList.contains('studio-slider')) fill(t);
  };
  doc.addEventListener('input', onInput, true);
  let queued = false;
  const mo = new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      fillAll(doc);
    });
  });
  mo.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['value', 'min', 'max'] });
  fillAll(doc);
  return () => {
    doc.removeEventListener('input', onInput, true);
    mo.disconnect();
  };
}
