import React, { useEffect, useState } from 'react';
import { fetchKeyStatus, removeApiKey, saveApiKey, type KeyStatus } from '../utils/providerClient';
import type { ApiKeyProvider } from '../utils/songProviders';

const KEYS: Array<{ id: ApiKeyProvider; label: string; env: string; help: string; link: string }> = [
  { id: 'groq', label: 'Groq (free)', env: 'GROQ_API_KEY', help: 'Turns on Groq Whisper large-v3 and large-v3-turbo - each has its own free limit (about 100 requests / 2 h of audio a day per model).', link: 'https://console.groq.com/keys' },
  { id: 'cohere', label: 'Cohere (free trial)', env: 'COHERE_API_KEY', help: 'Turns on Cohere Transcribe 2 with word timestamps (trial key: 20 a minute, 1,000 a month; trial keys are for non-commercial use).', link: 'https://dashboard.cohere.com/api-keys' },
  { id: 'huggingface', label: 'Hugging Face', env: 'HF_TOKEN', help: 'Turns on Whisper large-v3 / turbo, Qwen3-ASR and Parakeet through Hugging Face Inference Providers (a token with the "Inference Providers" permission; PRO includes $2 a month, free accounts pay per use).', link: 'https://huggingface.co/settings/tokens/new?ownUserPermissions=inference.serverless.write&tokenType=fineGrained' },
  { id: 'openrouter', label: 'OpenRouter', env: 'OPENROUTER_API_KEY', help: 'Turns on OpenRouter Whisper large-v3, also the backup when Gemini is out of quota.', link: 'https://openrouter.ai/settings/keys' },
  { id: 'elevenlabs', label: 'ElevenLabs (free)', env: 'ELEVENLABS_API_KEY', help: 'Turns on ElevenLabs Scribe, very strong on sung vocals (free plan, about 30 min a month).', link: 'https://elevenlabs.io/app/settings/api-keys' },
  { id: 'deepgram', label: 'Deepgram (free $200)', env: 'DEEPGRAM_API_KEY', help: 'Turns on Deepgram Nova-3 (free $200 credit, no card).', link: 'https://console.deepgram.com/' },
  { id: 'assemblyai', label: 'AssemblyAI (free $50)', env: 'ASSEMBLYAI_API_KEY', help: 'Turns on AssemblyAI (free $50 credit, no card).', link: 'https://www.assemblyai.com/app/api-keys' },
  { id: 'sambanova', label: 'SambaNova', env: 'SAMBANOVA_API_KEY', help: 'Saved for SambaNova models (SambaNova no longer offers speech-to-text, so it does not make lyrics).', link: 'https://cloud.sambanova.ai/apis' },
  { id: 'replicate', label: 'Replicate', env: 'REPLICATE_API_TOKEN', help: 'Turns on WhisperX (large-v3 + forced alignment).', link: 'https://replicate.com/account/api-tokens' },
  { id: 'gpuserver', label: 'My GPU server (Modal)', env: 'STT_SERVER', help: 'Your own transcription server (scripts/stt-server in this repo, one command on Modal): Whisper large-v3, Cohere Transcribe 2, VibeVoice-ASR, VocalParse and forced alignment to the official lyrics. Paste its URL and the token you set.', link: 'https://modal.com/signup' },
  { id: 'genius', label: 'Genius (optional)', env: 'GENIUS_ACCESS_TOKEN', help: 'Adds the official Genius API and annotations. Genius works without it.', link: 'https://genius.com/api-clients' },
];

/**
 * Settings → API keys. A key is sent once to the server, stored there encrypted, and never shown
 * again in full (only a masked preview). An environment secret with the same name always wins.
 */
export const ApiKeysSection: React.FC<{ signedIn: boolean; onChanged?: (k: KeyStatus) => void }> = ({ signedIn, onChanged }) => {
  const [status, setStatus] = useState<KeyStatus | null>(null);
  const [draft, setDraft] = useState<Partial<Record<ApiKeyProvider, string>>>({});
  // the GPU server takes a URL and a token; they are saved together as "URL TOKEN"
  const [serverToken, setServerToken] = useState('');
  const [busy, setBusy] = useState<ApiKeyProvider | null>(null);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    void fetchKeyStatus().then((k) => {
      setStatus(k);
      if (k) onChanged?.(k);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  const apply = (k: KeyStatus) => {
    setStatus(k);
    onChanged?.(k);
  };

  return (
    <section className="space-y-3" data-testid="api-keys-section">
      <div>
        <h2 className="ui-section-title">API keys</h2>
        <p className="text-xs text-[var(--text-muted)] mt-1">
          Optional keys for extra lyrics-transcription models; every free one you add gives more free quota (“Free models first” moves to the next when one runs out). Shazam, LRCLIB, Genius and Gemini need none. Keys are stored on the server, encrypted, and are never shown again in full.
        </p>
      </div>
      <div className="ui-card !rounded-2xl divide-y divide-[var(--border-subtle)] overflow-hidden">
        {KEYS.map((k) => {
          const st = status?.[k.id];
          return (
            <div key={k.id} className="px-4 sm:px-5 py-3 space-y-2 text-[13px]">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[var(--text-primary)] font-medium">{k.label}</div>
                  <div className="text-xs text-[var(--text-muted)]">
                    {k.help}{' '}
                    <a href={k.link} target="_blank" rel="noreferrer noopener" className="text-[var(--accent)] hover:underline">
                      Get a key
                    </a>
                  </div>
                </div>
                <span className="text-xs text-[var(--text-muted)] shrink-0">
                  {st?.source === 'env' ? `Set on the server (${k.env})` : st?.source === 'saved' ? `Saved ${st.preview || ''}` : 'Not set'}
                </span>
              </div>
              {st?.source !== 'env' && (
                <form
                  className="flex gap-2"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const raw = (draft[k.id] || '').trim();
                    const v = k.id === 'gpuserver' && raw && serverToken.trim() ? `${raw} ${serverToken.trim()}` : raw;
                    if (!v) return;
                    setBusy(k.id);
                    setMsg('');
                    try {
                      apply(await saveApiKey(k.id, v));
                      setDraft((d) => ({ ...d, [k.id]: '' }));
                      if (k.id === 'gpuserver') setServerToken('');
                      setMsg(`${k.label} key saved.`);
                    } catch (err) {
                      setMsg(err instanceof Error ? err.message : 'Could not save the key.');
                    } finally {
                      setBusy(null);
                    }
                  }}
                >
                  <input
                    type={k.id === 'gpuserver' ? 'url' : 'password'}
                    autoComplete="off"
                    aria-label={k.id === 'gpuserver' ? 'GPU server URL' : `${k.label} key`}
                    placeholder={!signedIn ? 'Sign in to save a key' : k.id === 'gpuserver' ? 'https://<you>--cadence-stt-web.modal.run' : `Paste your ${k.label} key`}
                    disabled={!signedIn || busy === k.id}
                    value={draft[k.id] || ''}
                    onChange={(e) => setDraft((d) => ({ ...d, [k.id]: e.target.value }))}
                    className="ui-field flex-1 min-w-0 !h-9 text-xs"
                  />
                  {k.id === 'gpuserver' && (
                    <input
                      type="password"
                      autoComplete="off"
                      aria-label="GPU server token"
                      placeholder="Token"
                      disabled={!signedIn || busy === k.id}
                      value={serverToken}
                      onChange={(e) => setServerToken(e.target.value)}
                      className="ui-field w-28 sm:w-40 min-w-0 !h-9 text-xs"
                    />
                  )}
                  <button type="submit" disabled={!signedIn || busy === k.id || !(draft[k.id] || '').trim()} className="ui-btn ui-btn-primary ui-btn-pill !h-9 !text-xs">
                    Save
                  </button>
                  {st?.source === 'saved' && (
                    <button
                      type="button"
                      disabled={busy === k.id}
                      className="ui-btn ui-btn-secondary ui-btn-pill !h-9 !text-xs"
                      onClick={async () => {
                        setBusy(k.id);
                        try {
                          apply(await removeApiKey(k.id));
                          setMsg(`${k.label} key removed.`);
                        } catch (err) {
                          setMsg(err instanceof Error ? err.message : 'Could not remove the key.');
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      Remove
                    </button>
                  )}
                </form>
              )}
            </div>
          );
        })}
      </div>
      {msg && <p className="text-xs text-[var(--text-muted)]" aria-live="polite">{msg}</p>}
    </section>
  );
};
