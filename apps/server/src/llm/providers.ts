import { chat, streamToText, maxIterations, type AnyTextAdapter } from '@tanstack/ai';
import { createAnthropicChat } from '@tanstack/ai-anthropic';
import { createGeminiChat } from '@tanstack/ai-gemini';
import { createOpenaiChat } from '@tanstack/ai-openai';
import { createOpenRouterText } from '@tanstack/ai-openrouter';
import { Context, Effect, Layer, Semaphore } from 'effect';
import type { UpdateSettingsSchema } from '../schemas.js';
import { makeCatalog, ProviderFailure } from './catalog.js';
import { encryptSecret } from '../vault.js';
import { getSetting, setSetting, MetadataDb } from '../db.js';
import { AppConfig } from '../env.js';
import { decryptSecret } from '../vault.js';
import type { DecisionProviderSelection, LlmProviderId, StoredProviderSettings } from './types.js';

export { ProviderFailure };
type Config = typeof AppConfig.Service;
type SettingsPatch = ReturnType<typeof UpdateSettingsSchema.parse>;

export interface ResolvedProviderKeys {
  geminiKey: string;
  openRouterKey: string;
  openaiKey: string;
  anthropicKey: string;
  defaultProvider: LlmProviderId;
  defaultGeminiModel: string;
  defaultOpenRouterModel: string;
  defaultOpenaiModel: string;
  defaultAnthropicModel: string;
  decisionProvider: DecisionProviderSelection;
  decisionGeminiModel: string;
  decisionOpenRouterModel: string;
}

function tryDecrypt(encrypted: string | undefined, fallback: string, key: Buffer): string {
  if (!encrypted) return fallback;
  try {
    return decryptSecret(encrypted, key);
  } catch {
    return fallback;
  }
}

export function getDefaultModelForProvider(
  provider: LlmProviderId,
  keys: ResolvedProviderKeys,
): string {
  switch (provider) {
    case 'gemini':
      return keys.defaultGeminiModel;
    case 'openrouter':
      return keys.defaultOpenRouterModel;
    case 'openai':
      return keys.defaultOpenaiModel;
    case 'anthropic':
      return keys.defaultAnthropicModel;
  }
}

function resolveKeys(stored: StoredProviderSettings, env: Config): ResolvedProviderKeys {
  return {
    geminiKey: tryDecrypt(stored.encryptedGeminiKey, env.geminiApiKey, env.encryptionKey),
    openRouterKey: tryDecrypt(
      stored.encryptedOpenRouterKey,
      env.openRouterApiKey,
      env.encryptionKey,
    ),
    openaiKey: tryDecrypt(stored.encryptedOpenaiKey, env.openaiApiKey, env.encryptionKey),
    anthropicKey: tryDecrypt(stored.encryptedAnthropicKey, env.anthropicApiKey, env.encryptionKey),
    defaultProvider: stored.defaultProvider ?? env.defaultProvider,
    defaultGeminiModel: stored.defaultGeminiModel ?? env.defaultGeminiModel,
    defaultOpenRouterModel: stored.defaultOpenRouterModel ?? env.defaultOpenRouterModel,
    defaultOpenaiModel: stored.defaultOpenaiModel ?? env.defaultOpenaiModel,
    defaultAnthropicModel: stored.defaultAnthropicModel ?? env.defaultAnthropicModel,
    decisionProvider: stored.decisionProvider ?? env.decisionProvider,
    decisionGeminiModel: stored.decisionGeminiModel ?? env.decisionGeminiModel,
    decisionOpenRouterModel: stored.decisionOpenRouterModel ?? env.decisionOpenRouterModel,
  };
}

/**
 * Create a TanStack AI text adapter for the selected provider & model.
 * Uses `@tanstack/ai-gemini`, `@tanstack/ai-openrouter`, `@tanstack/ai-openai`,
 * or `@tanstack/ai-anthropic` with locally stored encrypted keys.
 */
function buildAdapter(
  keys: ResolvedProviderKeys,
  env: Config,
  provider: LlmProviderId,
  model?: string,
): { adapter: AnyTextAdapter; resolvedModel: string } {
  switch (provider) {
    case 'gemini': {
      if (!keys.geminiKey) {
        throw new Error(
          'Gemini API key is not configured. Open Settings -> AI Providers to add your Google AI Studio key.',
        );
      }
      const resolvedModel = model?.trim() || keys.defaultGeminiModel;
      const adapter = createGeminiChat(
        resolvedModel as Parameters<typeof createGeminiChat>[0],
        keys.geminiKey,
      );
      return { adapter, resolvedModel };
    }

    case 'openai': {
      if (!keys.openaiKey) {
        throw new Error(
          'OpenAI API key is not configured. Open Settings -> AI Providers to add your OpenAI key.',
        );
      }
      const resolvedModel = model?.trim() || keys.defaultOpenaiModel;
      const adapter = createOpenaiChat(
        resolvedModel as Parameters<typeof createOpenaiChat>[0],
        keys.openaiKey,
      );
      return { adapter, resolvedModel };
    }

    case 'anthropic': {
      if (!keys.anthropicKey) {
        throw new Error(
          'Anthropic API key is not configured. Open Settings -> AI Providers to add your Anthropic key.',
        );
      }
      const resolvedModel = model?.trim() || keys.defaultAnthropicModel;
      const adapter = createAnthropicChat(
        resolvedModel as Parameters<typeof createAnthropicChat>[0],
        keys.anthropicKey,
      );
      return { adapter, resolvedModel };
    }

    case 'openrouter': {
      if (!keys.openRouterKey) {
        throw new Error(
          'OpenRouter API key is not configured. Open Settings -> AI Providers to add your OpenRouter key.',
        );
      }
      const resolvedModel = model?.trim() || keys.defaultOpenRouterModel;
      const adapter = createOpenRouterText(
        resolvedModel as Parameters<typeof createOpenRouterText>[0],
        keys.openRouterKey,
        {
          httpReferer: env.corsOrigin,
          appTitle: 'QueryCanvas (Chat with DB)',
        },
      );
      return { adapter, resolvedModel };
    }
  }
}

function patchSettings(current: StoredProviderSettings, body: SettingsPatch, config: Config) {
  const next: StoredProviderSettings = { ...current };

  if (body.clearGeminiKey) delete next.encryptedGeminiKey;
  else if (body.geminiApiKey?.trim())
    next.encryptedGeminiKey = encryptSecret(body.geminiApiKey.trim(), config.encryptionKey);

  if (body.clearOpenRouterKey) delete next.encryptedOpenRouterKey;
  else if (body.openRouterApiKey?.trim()) {
    next.encryptedOpenRouterKey = encryptSecret(body.openRouterApiKey.trim(), config.encryptionKey);
  }

  if (body.clearOpenaiKey) delete next.encryptedOpenaiKey;
  else if (body.openaiApiKey?.trim()) {
    next.encryptedOpenaiKey = encryptSecret(body.openaiApiKey.trim(), config.encryptionKey);
  }

  if (body.clearAnthropicKey) delete next.encryptedAnthropicKey;
  else if (body.anthropicApiKey?.trim()) {
    next.encryptedAnthropicKey = encryptSecret(body.anthropicApiKey.trim(), config.encryptionKey);
  }

  if (body.defaultProvider) next.defaultProvider = body.defaultProvider;
  if (body.defaultGeminiModel?.trim()) next.defaultGeminiModel = body.defaultGeminiModel.trim();
  if (body.defaultOpenRouterModel?.trim())
    next.defaultOpenRouterModel = body.defaultOpenRouterModel.trim();
  if (body.defaultOpenaiModel?.trim()) next.defaultOpenaiModel = body.defaultOpenaiModel.trim();
  if (body.defaultAnthropicModel?.trim())
    next.defaultAnthropicModel = body.defaultAnthropicModel.trim();
  if (body.decisionProvider) next.decisionProvider = body.decisionProvider;
  if (body.decisionGeminiModel?.trim()) next.decisionGeminiModel = body.decisionGeminiModel.trim();
  if (body.decisionOpenRouterModel?.trim())
    next.decisionOpenRouterModel = body.decisionOpenRouterModel.trim();

  return next;
}

const makeProviders = Effect.gen(function* () {
  const config = yield* AppConfig;
  const db = yield* MetadataDb;
  const read = getSetting<StoredProviderSettings>('llm_providers').pipe(
    Effect.provideService(MetadataDb, db),
    Effect.map((stored) => stored ?? {}),
  );
  const resolve = Effect.map(read, (stored) => resolveKeys(stored, config));
  const catalog = yield* makeCatalog(resolve);
  const writes = yield* Semaphore.make(1);

  const update = (patch: SettingsPatch) =>
    writes.withPermit(
      Effect.gen(function* () {
        const next = patchSettings(yield* read, patch, config);
        yield* setSetting('llm_providers', next).pipe(
          Effect.provideService(MetadataDb, db),
          Effect.andThen(catalog.invalidate),
          Effect.uninterruptible,
        );
        return resolveKeys(next, config);
      }),
    );

  const adapter = Effect.fn('Provider.adapter')(function* (
    provider: LlmProviderId,
    model?: string,
  ) {
    const keys = yield* resolve;
    return yield* Effect.try({
      try: () => buildAdapter(keys, config, provider, model),
      catch: (cause) =>
        new ProviderFailure({
          status: 400,
          message:
            cause instanceof Error ? cause.message : 'Failed to initialize the selected provider.',
        }),
    });
  });
  return { resolve, adapter, update, list: catalog.list };
});

export class ProviderService extends Context.Service<
  ProviderService,
  Effect.Success<typeof makeProviders>
>()('ProviderService') {}
export const providersLive = Layer.effect(ProviderService, makeProviders);

export const resolveProviderKeys = () =>
  Effect.flatMap(ProviderService, (service) => service.resolve);
export const createTextAdapter = (provider: LlmProviderId, model?: string) =>
  Effect.flatMap(ProviderService, (service) => service.adapter(provider, model));

export const pingProvider = Effect.fn('Provider.ping')(function* (
  provider: LlmProviderId,
  model: string,
) {
  const { adapter } = yield* createTextAdapter(provider, model);
  return yield* Effect.tryPromise({
    try: async (signal) => {
      const abortController = new AbortController();
      const cancel = () => abortController.abort();
      signal.addEventListener('abort', cancel, { once: true });
      try {
        const stream = chat({
          adapter,
          abortController,
          threadId: `ping_${Date.now()}`,
          systemPrompts: ['Reply with a single word: OK'],
          messages: [{ role: 'user', content: 'Ping' }],
          agentLoopStrategy: maxIterations(1),
        });
        const { text } = await streamToText(stream);
        return text.trim();
      } finally {
        signal.removeEventListener('abort', cancel);
      }
    },
    catch: () =>
      new ProviderFailure({
        status: 400,
        message: 'Provider test failed. Check the API key and selected model.',
      }),
  }).pipe(
    Effect.timeout('15 seconds'),
    Effect.catchTag('TimeoutError', () =>
      Effect.fail(new ProviderFailure({ status: 504, message: 'Provider test timed out.' })),
    ),
  );
});
