/**
 * Which environment variable holds the Gemini key (2026-12-26). AI Studio injects GEMINI_API_KEY
 * from its Secrets panel at runtime; other hosts and older setups use API_KEY or GOOGLE_API_KEY.
 * Placeholders copied from .env.example ("MY_GEMINI_API_KEY", "your-key-here") count as missing.
 * Pure.
 */
const PLACEHOLDER = /^(?:my_[a-z_]*key|your[-_ ]?(?:api[-_ ]?)?key[-_ ]?here|changeme|xxx+|undefined|null|<.*>)$/i;

export function isPlaceholderKey(v: string | undefined | null): boolean {
  const s = String(v ?? '').trim().replace(/^["']|["']$/g, '');
  return !s || PLACEHOLDER.test(s) || s.length < 10;
}

export function resolveGeminiKeyFromEnv(env: Record<string, string | undefined>): string {
  for (const name of ['GEMINI_API_KEY', 'API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GENAI_API_KEY']) {
    const v = String(env[name] ?? '').trim().replace(/^["']|["']$/g, '');
    if (!isPlaceholderKey(v)) return v;
  }
  return '';
}
