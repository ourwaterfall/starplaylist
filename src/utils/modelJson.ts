/**
 * Reads the JSON a model wrote, even when it is not clean JSON: a ```json fence, a sentence before
 * or after it, trailing commas, smart quotes around keys, or an answer cut off mid-way (output
 * token limit / dropped stream). A cut-off answer keeps every complete item and drops the one that
 * was being written. Pure: shared by the server and the browser.
 *
 * Before (Dec 2026) the server ran JSON.parse on the fence-stripped text, so any of the above
 * turned a usable answer into "Could not parse AI timing output".
 */

export class ModelJsonError extends Error {
  constructor(message = 'Could not parse the AI answer (not JSON).') {
    super(message);
    this.name = 'ModelJsonError';
  }
}

function stripFences(raw: string): string {
  let t = raw.replace(/^\uFEFF/, '').trim();
  const fence = /```(?:json|JSON)?\s*([\s\S]*?)(?:```|$)/.exec(t);
  if (fence && fence[1].trim()) t = fence[1].trim();
  return t;
}

/** From the first { or [ to its matching close (or the end when it was cut off). */
function sliceFirstValue(t: string): string {
  const start = t.search(/[{[]/);
  if (start < 0) return '';
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      depth--;
      if (depth === 0) return t.slice(start, i + 1);
    }
  }
  return t.slice(start);
}

function removeTrailingCommas(t: string): string {
  // only outside strings
  let out = '';
  let inStr = false;
  let esc = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      out += c;
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
      continue;
    }
    if (c === ',') {
      let j = i + 1;
      while (j < t.length && /\s/.test(t[j])) j++;
      if (t[j] === '}' || t[j] === ']') continue;
    }
    out += c;
  }
  return out;
}

/**
 * Closes a cut-off value: drops the partial last element (back to the last complete one) and
 * appends the missing brackets.
 */
function closeTruncated(t: string): string | null {
  const stack: string[] = [];
  let inStr = false;
  let esc = false;
  // index just after the last point where an element inside a container was complete
  let lastSafe = -1;
  let safeStack: string[] = [];
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{' || c === '[') stack.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') {
      stack.pop();
      lastSafe = i + 1;
      safeStack = [...stack];
    } else if (c === ',') {
      lastSafe = i;
      safeStack = [...stack];
    }
  }
  if (!stack.length && !inStr) return t;
  if (lastSafe < 0) return null;
  let body = t.slice(0, lastSafe).replace(/,\s*$/, '');
  // a dangling `"key":` at the end of an object
  body = body.replace(/,?\s*"[^"]*"\s*:\s*$/, '');
  return body + safeStack.slice().reverse().join('');
}

/** Parses a model's JSON answer; throws ModelJsonError when nothing usable is there. */
export function parseModelJson<T = unknown>(raw: string | null | undefined): T {
  const text = String(raw ?? '');
  if (!text.trim()) throw new ModelJsonError('The AI returned an empty answer.');
  try {
    return JSON.parse(text.trim()) as T;
  } catch {
    /* repair below */
  }
  const unfenced = stripFences(text);
  const candidate = sliceFirstValue(unfenced) || unfenced;
  const attempts = [candidate, removeTrailingCommas(candidate)];
  const closed = closeTruncated(removeTrailingCommas(candidate));
  if (closed) attempts.push(closed, removeTrailingCommas(closed));
  for (const a of attempts) {
    try {
      return JSON.parse(a) as T;
    } catch {
      /* next */
    }
  }
  throw new ModelJsonError();
}
