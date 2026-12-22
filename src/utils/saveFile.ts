import { isEmbeddedFrame } from './exportQueue/saveSupport';

/**
 * Saves a file the user asked for: a normal download, or the share sheet where a download does not
 * reach the phone (the app inside an embedding frame on Android / iOS).
 */
export async function saveOrShareFile(file: File): Promise<void> {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { canShare?: (d: ShareData) => boolean }) : null;
  if (isEmbeddedFrame() && nav?.share && nav.canShare?.({ files: [file] })) {
    await nav.share({ files: [file], title: file.name });
    return;
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
