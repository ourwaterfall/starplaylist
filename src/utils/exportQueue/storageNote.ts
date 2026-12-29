/**
 * The export queue's note when some of its files are only kept for this visit. Plain words, no
 * alarm: exports still render either way (files stay in memory, songs also on the server).
 */
import type { StorageTrouble } from './queueStore';

export interface StorageNote {
  text: string;
  /** Offer the app's link to open in its own tab (only inside another site's frame, e.g. AI Studio's preview). */
  offerOwnTab: boolean;
}

export function storageNoteFor(kind: StorageTrouble | null, embedded: boolean): StorageNote | null {
  if (!kind) return null;
  if (kind === 'full') {
    return {
      text: "This device's storage for ourstarplaylist is full, so new exports are kept in memory while this page is open. Exports still work. Download finished videos and tap Clear finished to free space.",
      offerOwnTab: false,
    };
  }
  if (kind === 'slow') {
    return {
      text: "The device's storage was slow to answer, so a few files are kept in memory for now. Exports keep going.",
      offerOwnTab: false,
    };
  }
  return embedded
    ? {
        text: "This preview can't save files on your device (the browser limits storage inside AI Studio's frame). Exports still work while this page stays open, and songs are also backed up on the server when possible. To keep the queue after closing the page, open ourstarplaylist in its own Chrome tab.",
        offerOwnTab: true,
      }
    : {
        text: "This browser isn't letting ourstarplaylist save files (private browsing?). Exports still work while this page stays open; the queue is cleared when you close it.",
        offerOwnTab: false,
      };
}
