/**
 * One place the AI tab asks for a chat reply or a picture (2026-12-24). It picks the provider
 * (Auto: the user's order, default Gemini → Pollinations → AI Horde; or one pinned provider),
 * remembers each provider's cooldown for the session, and falls back on limits and errors.
 * Network calls are injected (tested in cloudAgent.test.ts).
 */
import { DEFAULT_ORDER, POLLINATIONS_LIMITS, type CloudModel, type ProviderId } from './cloudCatalog';
import { Cooldowns, runWithFallback, type ChatMessage } from './cloudFallback';
import { geminiChat, geminiImage, hordeChat, hordeImage, pollinationsChat, pollinationsImage, type HordeProgress, type NetDeps } from './cloudProviders';

export interface CloudPrefs {
  /** 'auto' falls back down `order`; a provider id uses only that provider. */
  mode: 'auto' | ProviderId;
  order: ProviderId[];
  geminiModel: string;
  hordeTextModel: string;
  hordeImageModels: string[];
  temperature: number;
  maxTokens: number;
}

export const DEFAULT_CLOUD_PREFS: CloudPrefs = {
  mode: 'auto',
  order: [...DEFAULT_ORDER],
  geminiModel: '',
  hordeTextModel: '',
  hordeImageModels: [],
  temperature: 0.3,
  maxTokens: 1024,
};

/** A saved order with every provider once, unknown ones dropped (old or hand-edited prefs). */
export function normalizeOrder(order: unknown): ProviderId[] {
  const out: ProviderId[] = [];
  for (const p of Array.isArray(order) ? order : []) if ((DEFAULT_ORDER as string[]).includes(String(p)) && !out.includes(p as ProviderId)) out.push(p as ProviderId);
  for (const p of DEFAULT_ORDER) if (!out.includes(p)) out.push(p);
  return out;
}

export function providersFor(prefs: Pick<CloudPrefs, 'mode' | 'order'>): ProviderId[] {
  return prefs.mode === 'auto' ? normalizeOrder(prefs.order) : [prefs.mode];
}

export interface AgentCallbacks {
  onNotice?: (text: string) => void;
  onWait?: (provider: ProviderId, secondsLeft: number) => void;
  onProgress?: (text: string) => void;
  isStopped?: () => boolean;
}

export interface CloudAgentDeps {
  net: NetDeps;
  authHeaders: () => Promise<Record<string, string>>;
  /** Picks a Horde text model when none is chosen (the live list's best instruct model). */
  hordeDefaultTextModel?: () => string | undefined;
  hordeDefaultImageModels?: () => string[];
}

const hordeLine = (p: HordeProgress, what: string) => (p.processing ? `AI Horde is ${what}…` : p.queuePosition > 0 ? `AI Horde queue: #${p.queuePosition}, about ${p.waitSec} s` : `Waiting for an AI Horde worker…`);

export function createCloudAgent(deps: CloudAgentDeps) {
  const cooldowns = new Cooldowns(deps.net.now);
  const disabledText = new Set<ProviderId>();
  const disabledImage = new Set<ProviderId>();

  async function chat(messages: ChatMessage[], prefs: CloudPrefs, cb: AgentCallbacks = {}, temperature = prefs.temperature): Promise<{ text: string; provider: ProviderId }> {
    const { provider, value } = await runWithFallback(
      async (p) => {
        if (p === 'gemini') return geminiChat(messages, { model: prefs.geminiModel, temperature, maxTokens: prefs.maxTokens }, deps.net, deps.authHeaders);
        if (p === 'pollinations') return pollinationsChat(messages, { temperature }, deps.net);
        return hordeChat(
          messages,
          {
            model: prefs.hordeTextModel || deps.hordeDefaultTextModel?.(),
            maxTokens: Math.min(512, prefs.maxTokens),
            temperature,
            onProgress: (pr) => cb.onProgress?.(hordeLine(pr, 'writing')),
            isStopped: cb.isStopped,
          },
          deps.net
        );
      },
      { order: providersFor(prefs), kind: 'text', cooldowns, disabled: disabledText, sleep: deps.net.sleep, onNotice: cb.onNotice, onWait: cb.onWait, isStopped: cb.isStopped }
    );
    // Pollinations allows one reply per 45 s per network: wait it out here (countdown) or use the
    // next provider, instead of spending a request on a certain 402
    if (provider === 'pollinations') cooldowns.set('pollinations:text', POLLINATIONS_LIMITS.textEverySec);
    return { text: value, provider };
  }

  async function image(prompt: string, size: { width: number; height: number }, prefs: CloudPrefs, cb: AgentCallbacks = {}): Promise<{ blob: Blob; provider: ProviderId }> {
    const { provider, value } = await runWithFallback(
      async (p) => {
        if (p === 'gemini') return geminiImage(prompt, size, deps.net, deps.authHeaders);
        if (p === 'pollinations') return pollinationsImage(prompt, size, deps.net);
        return hordeImage(prompt, { models: prefs.hordeImageModels.length ? prefs.hordeImageModels : deps.hordeDefaultImageModels?.(), width: size.width, height: size.height, onProgress: (pr) => cb.onProgress?.(hordeLine(pr, 'drawing')), isStopped: cb.isStopped }, deps.net);
      },
      // pictures: Gemini's image model only when the key has one (a 404 disables it for the session)
      { order: providersFor(prefs), kind: 'image', cooldowns, disabled: disabledImage, sleep: deps.net.sleep, onNotice: cb.onNotice, onWait: cb.onWait, isStopped: cb.isStopped, maxWaitSec: 60 }
    );
    if (provider === 'pollinations') cooldowns.set('pollinations:image', POLLINATIONS_LIMITS.imageEverySec);
    return { blob: value, provider };
  }

  /** Seconds until a provider is ready again (for the Models tab). */
  const cooldownLeft = (p: ProviderId, kind: 'text' | 'image' = 'text') => cooldowns.left(`${p}:${kind}`);
  const isDisabled = (p: ProviderId, kind: 'text' | 'image' = 'text') => (kind === 'text' ? disabledText : disabledImage).has(p);

  /** The provider the next chat turn would go to right now (null = all cooling down / unavailable). */
  const nextProvider = (prefs: Pick<CloudPrefs, 'mode' | 'order'>): ProviderId | null => providersFor(prefs).find((p) => !disabledText.has(p) && cooldowns.left(`${p}:text`) === 0) ?? null;

  return { chat, image, cooldownLeft, isDisabled, nextProvider };
}

export type CloudAgent = ReturnType<typeof createCloudAgent>;

/** Which model a provider would use right now (status line). */
export function activeModelLabel(p: ProviderId, prefs: CloudPrefs, geminiDefault: string, hordeDefault?: string): string {
  if (p === 'gemini') return prefs.geminiModel || geminiDefault || 'Gemini';
  if (p === 'pollinations') return 'openai-fast';
  return prefs.hordeTextModel || hordeDefault || 'any Horde model';
}

export type { CloudModel };
