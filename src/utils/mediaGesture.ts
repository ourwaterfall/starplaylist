/**
 * Unlocks a media element for later play() calls while a tap is still a user gesture.
 *
 * Chrome on Android unlocks media for the whole page after the first tap, but Android WebViews (an
 * app wrapping the site) and strict autoplay settings unlock each <audio> element only when play()
 * is called on it inside a gesture. Play waits for the opened video's song to load before calling
 * play() for real, which is after an await and no longer inside the tap, so the element is primed
 * here: a muted play() + pause() in the tap itself. Nothing is heard (muted, paused at once) and the
 * element's muted state and position are put back.
 */
export function primeMediaInGesture(el: HTMLMediaElement | null | undefined): void {
  if (!el || !el.paused) return;
  const wasMuted = el.muted;
  try {
    el.muted = true;
    const attempt = el.play();
    el.pause();
    if (attempt && typeof attempt.catch === 'function') attempt.catch(() => undefined);
  } catch {
    // no source yet or not allowed: nothing to unlock, the real play() reports its own error
  } finally {
    el.muted = wasMuted;
  }
}
