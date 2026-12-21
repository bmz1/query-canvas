import { chat, streamToText, maxIterations, type AnyTextAdapter } from '@tanstack/ai';
import { createAnthropicChat } from '@tanstack/ai-anthropic';
import { createGeminiChat } from '@tanstack/ai-gemini';
import { createOpenaiChat } from '@tanstack/ai-openai';
import { createOpenRouterText } from '@tanstack/ai-openrouter';
import { getSetting } from '../db.js';
import { env } from '../env.js';
import { decryptSecret } from '../vault.js';
import type { DecisionProviderSelection, LlmProviderId, StoredProviderSettings } from './types.js';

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

function tryDecrypt(encrypted: string | undefined, fallback: string): string {
  if (!encrypted) return fallback;
  try {
    return decryptSecret(encrypted);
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

export async function resolveProviderKeys(): Promise<ResolvedProviderKeys> {
  const stored = (await getSetting<StoredProviderSettings>('llm_providers')) ?? {};

  return {
    geminiKey: tryDecrypt(stored.encryptedGeminiKey, env.geminiApiKey),
    openRouterKey: tryDecrypt(stored.encryptedOpenRouterKey, env.openRouterApiKey),
    openaiKey: tryDecrypt(stored.encryptedOpenaiKey, env.openaiApiKey),
    anthropicKey: tryDecrypt(stored.encryptedAnthropicKey, env.anthropicApiKey),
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
export async function createTextAdapter(
  provider: LlmProviderId,
  model?: string,
): Promise<{
  adapter: AnyTextAdapter;
  resolvedModel: string;
}> {
  const keys = await resolveProviderKeys();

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

/** Lightweight connectivity ping executed through the TanStack AI runtime. */
export async function pingProvider(provider: LlmProviderId, model: string): Promise<string> {
  const { adapter } = await createTextAdapter(provider, model);
  const stream = chat({
    adapter,
    threadId: `ping_${Date.now()}`,
    systemPrompts: ['Reply with a single word: OK'],
    messages: [{ role: 'user', content: 'Ping' }],
    agentLoopStrategy: maxIterations(1),
  });
  const { text } = await streamToText(stream);
  return text.trim();
}
