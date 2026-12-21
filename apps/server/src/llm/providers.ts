import { chat, streamToText, maxIterations, type AnyTextAdapter } from '@tanstack/ai';
import { createGeminiChat } from '@tanstack/ai-gemini';
import { createOpenRouterText } from '@tanstack/ai-openrouter';
import { getSetting } from '../db.js';
import { env } from '../env.js';
import { decryptSecret } from '../vault.js';
import type { DecisionProviderSelection, LlmProviderId, StoredProviderSettings } from './types.js';

export async function resolveProviderKeys(): Promise<{
  geminiKey: string;
  openRouterKey: string;
  defaultProvider: LlmProviderId;
  defaultGeminiModel: string;
  defaultOpenRouterModel: string;
  decisionProvider: DecisionProviderSelection;
  decisionGeminiModel: string;
  decisionOpenRouterModel: string;
}> {
  const stored = (await getSetting<StoredProviderSettings>('llm_providers')) ?? {};
  let geminiKey = env.geminiApiKey;
  let openRouterKey = env.openRouterApiKey;

  if (stored.encryptedGeminiKey) {
    try {
      geminiKey = decryptSecret(stored.encryptedGeminiKey);
    } catch {
      // Fall back to env if key rotated
    }
  }
  if (stored.encryptedOpenRouterKey) {
    try {
      openRouterKey = decryptSecret(stored.encryptedOpenRouterKey);
    } catch {
      // Fall back to env if key rotated
    }
  }

  return {
    geminiKey,
    openRouterKey,
    defaultProvider: stored.defaultProvider ?? env.defaultProvider,
    defaultGeminiModel: stored.defaultGeminiModel ?? env.defaultGeminiModel,
    defaultOpenRouterModel: stored.defaultOpenRouterModel ?? env.defaultOpenRouterModel,
    decisionProvider: stored.decisionProvider ?? env.decisionProvider,
    decisionGeminiModel: stored.decisionGeminiModel ?? env.decisionGeminiModel,
    decisionOpenRouterModel: stored.decisionOpenRouterModel ?? env.decisionOpenRouterModel,
  };
}

/**
 * Create a TanStack AI text adapter for the selected provider & model.
 * Uses `@tanstack/ai-gemini` or `@tanstack/ai-openrouter` with locally stored encrypted keys.
 */
export async function createTextAdapter(
  provider: LlmProviderId,
  model?: string,
): Promise<{
  adapter: AnyTextAdapter;
  resolvedModel: string;
}> {
  const keys = await resolveProviderKeys();

  if (provider === 'gemini') {
    if (!keys.geminiKey) {
      throw new Error(
        'Gemini API key is not configured. Open Settings -> AI Providers to add your Google AI Studio key, or switch to OpenRouter.',
      );
    }
    const resolvedModel = model?.trim() || keys.defaultGeminiModel;
    // Allow custom Gemini model IDs while preserving full adapter typing
    const adapter = createGeminiChat(
      resolvedModel as Parameters<typeof createGeminiChat>[0],
      keys.geminiKey,
    );
    return { adapter, resolvedModel };
  }

  if (!keys.openRouterKey) {
    throw new Error(
      'OpenRouter API key is not configured. Open Settings -> AI Providers to add your OpenRouter key, or switch to Gemini.',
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
