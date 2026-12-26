/**
 * "Review automatically after every lyrics generation" (Lyrics Review agent). On by default: the
 * user asked for the review to happen on its own; it is one switch in the Lyrics panel.
 */
const KEY = 'cadence:lyricsReview:auto';

export function loadAutoReview(): boolean {
  try {
    const v = localStorage.getItem(KEY);
    return v === null ? true : v === '1';
  } catch {
    return true;
  }
}

export function saveAutoReview(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* storage full / blocked: the switch just is not remembered */
  }
}

/**
 * Free Review & Fix: re-listen to doubtful parts with the on-device Whisper model (downloads once,
 * only when a part actually needs re-listening; then offline). On by default.
 */
const LISTEN_KEY = 'cadence:freeReview:listen';

export function loadFreeReviewListen(): boolean {
  try {
    const v = localStorage.getItem(LISTEN_KEY);
    return v === null ? true : v === '1';
  } catch {
    return true;
  }
}

export function saveFreeReviewListen(on: boolean): void {
  try {
    localStorage.setItem(LISTEN_KEY, on ? '1' : '0');
  } catch {
    /* not remembered */
  }
}
