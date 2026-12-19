/**
 * Canvas font stacks.
 *
 * "Arial Narrow" is the default for the condensed styles. It is used when the device has it
 * (Windows / macOS / Office installs); Android has no Arial Narrow and it cannot be redistributed,
 * so the app bundles Liberation Sans Narrow (metric-compatible with Arial Narrow; GPLv2 + font
 * exception, see public/fonts/LiberationSansNarrow-License.txt) as the fallback. A font the user
 * uploads (e.g. their own Arial Narrow file) goes first in the stack.
 */
export const ARIAL_NARROW_STACK =
  '"Arial Narrow", "ArialNarrow", "Liberation Sans Narrow", "Helvetica Neue Condensed", "Nimbus Sans Narrow", sans-serif';

export function formatCanvasFontStack(fontFamily: string, customFamily?: string): string {
  let stack: string;
  if (fontFamily === 'Arial Narrow') stack = ARIAL_NARROW_STACK;
  else if (fontFamily === 'Coolvetica') stack = '"Coolvetica", "Plus Jakarta Sans", sans-serif';
  else if (fontFamily === 'Fraunces') stack = '"Fraunces", Georgia, serif';
  else stack = `"${fontFamily}", "Coolvetica", "Plus Jakarta Sans", sans-serif`;
  const custom = (customFamily || '').replace(/"/g, '').trim();
  return custom ? `"${custom}", ${stack}` : stack;
}
