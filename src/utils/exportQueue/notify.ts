/**
 * "Your video is ready" notifications.
 *
 * Android Chrome only shows notifications through a service worker
 * (`new Notification()` throws there), so a tiny worker (public/export-sw.js) is registered. It has
 * no fetch handler: it never caches or intercepts the app, it only shows notifications and, when
 * one is tapped, focuses Cadence and opens the export queue. Desktop browsers fall back to the
 * plain Notification API. Everything is best-effort: inside an embedding iframe (AI Studio preview)
 * the browser may refuse both, and the in-app toast is all you get.
 */

export const OPEN_QUEUE_MESSAGE = 'cadence-open-export-queue';
export const OPEN_QUEUE_HASH = '#export-queue';

type Perm = NotificationPermission | 'unsupported';

export function notificationPermission(): Perm {
  try {
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
  } catch {
    return 'unsupported';
  }
}

/** Must be called from a tap (browsers ignore permission prompts without one). */
export async function requestNotificationPermission(): Promise<Perm> {
  if (typeof Notification === 'undefined') return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

let regP: Promise<ServiceWorkerRegistration | null> | null = null;

export function registerQueueServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (regP) return regP;
  regP = (async () => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return null;
    try {
      const base = (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL || '/';
      const url = `${base.endsWith('/') ? base : `${base}/`}export-sw.js`;
      const reg = await navigator.serviceWorker.register(url);
      return reg;
    } catch (err) {
      console.info('[export queue] notifications worker unavailable here:', (err as Error)?.message ?? err);
      return null;
    }
  })();
  return regP;
}

export interface SystemNotice {
  title: string;
  body: string;
  tag: string;
  icon?: string;
}

/** Shows a system notification; returns false when the browser would not show one. */
export async function showSystemNotification(n: SystemNotice, onClickInPage: () => void): Promise<boolean> {
  if (notificationPermission() !== 'granted') return false;
  const url = `${location.href.split('#')[0]}${OPEN_QUEUE_HASH}`;
  const reg = await registerQueueServiceWorker();
  if (reg) {
    try {
      // `renotify` is valid for service-worker notifications but missing from some DOM typings.
      await reg.showNotification(n.title, { body: n.body, tag: n.tag, icon: n.icon, data: { url }, renotify: true } as NotificationOptions);
      return true;
    } catch {
      // fall through
    }
  }
  try {
    const note = new Notification(n.title, { body: n.body, tag: n.tag, icon: n.icon });
    note.onclick = () => {
      window.focus();
      onClickInPage();
      note.close();
    };
    return true;
  } catch {
    return false;
  }
}

/** Taps on a notification (worker message) or a reopened tab with #export-queue open the queue. */
export function listenForOpenQueue(open: () => void): () => void {
  const onMsg = (e: MessageEvent) => {
    if ((e.data as { type?: string })?.type === OPEN_QUEUE_MESSAGE) open();
  };
  let sw: ServiceWorkerContainer | null = null;
  try {
    sw = typeof navigator !== 'undefined' && 'serviceWorker' in navigator ? navigator.serviceWorker : null;
    sw?.addEventListener('message', onMsg);
  } catch {
    sw = null;
  }
  try {
    if (location.hash === OPEN_QUEUE_HASH) {
      open();
      history.replaceState(null, '', location.href.split('#')[0]);
    }
  } catch {
    /* restricted history/location in iframe */
  }
  return () => {
    try {
      sw?.removeEventListener('message', onMsg);
    } catch {
      /* ignore */
    }
  };
}
