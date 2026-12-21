import type { FastifyInstance } from 'fastify';
import { getSetting, setSetting } from '../db.js';
import { env } from '../env.js';
import { pingProvider, resolveProviderKeys } from '../llm/providers.js';
import { CURATED_MODELS, type LlmModelOption, type StoredProviderSettings } from '../llm/types.js';
import { RefreshQuerySchema, TestLlmSchema, UpdateSettingsSchema } from '../schemas.js';
import { encryptSecret, maskSecret } from '../vault.js';

const MODELS_CACHE_TTL_MS = 10 * 60_000;

interface ModelsCacheEntry {
  fetchedAt: number;
  models: LlmModelOption[];
}

export async function registerSettingsRoutes(app: FastifyInstance) {
  app.get('/api/settings', async () => {
    const keys = await resolveProviderKeys();
    return {
      defaultProvider: keys.defaultProvider,
      defaultGeminiModel: keys.defaultGeminiModel,
      defaultOpenRouterModel: keys.defaultOpenRouterModel,
      defaultOpenaiModel: keys.defaultOpenaiModel,
      defaultAnthropicModel: keys.defaultAnthropicModel,
      decisionProvider: keys.decisionProvider,
      decisionGeminiModel: keys.decisionGeminiModel,
      decisionOpenRouterModel: keys.decisionOpenRouterModel,
      hasGeminiKey: Boolean(keys.geminiKey),
      hasOpenRouterKey: Boolean(keys.openRouterKey),
      hasOpenaiKey: Boolean(keys.openaiKey),
      hasAnthropicKey: Boolean(keys.anthropicKey),
      geminiKeyHint: maskSecret(keys.geminiKey),
      openRouterKeyHint: maskSecret(keys.openRouterKey),
      openaiKeyHint: maskSecret(keys.openaiKey),
      anthropicKeyHint: maskSecret(keys.anthropicKey),
      models: CURATED_MODELS,
      sqlMaxRows: env.sqlMaxRows,
      sqlStatementTimeoutMs: env.sqlStatementTimeoutMs,
    };
  });

  app.put('/api/settings', async (req) => {
    const body = UpdateSettingsSchema.parse(req.body);

    const current = (await getSetting<StoredProviderSettings>('llm_providers')) ?? {};
    const next: StoredProviderSettings = { ...current };

    if (body.clearGeminiKey) delete next.encryptedGeminiKey;
    else if (body.geminiApiKey?.trim())
      next.encryptedGeminiKey = encryptSecret(body.geminiApiKey.trim());

    if (body.clearOpenRouterKey) delete next.encryptedOpenRouterKey;
    else if (body.openRouterApiKey?.trim()) {
      next.encryptedOpenRouterKey = encryptSecret(body.openRouterApiKey.trim());
    }

    if (body.clearOpenaiKey) delete next.encryptedOpenaiKey;
    else if (body.openaiApiKey?.trim()) {
      next.encryptedOpenaiKey = encryptSecret(body.openaiApiKey.trim());
    }

    if (body.clearAnthropicKey) delete next.encryptedAnthropicKey;
    else if (body.anthropicApiKey?.trim()) {
      next.encryptedAnthropicKey = encryptSecret(body.anthropicApiKey.trim());
    }

    if (body.defaultProvider) next.defaultProvider = body.defaultProvider;
    if (body.defaultGeminiModel?.trim()) next.defaultGeminiModel = body.defaultGeminiModel.trim();
    if (body.defaultOpenRouterModel?.trim())
      next.defaultOpenRouterModel = body.defaultOpenRouterModel.trim();
    if (body.defaultOpenaiModel?.trim()) next.defaultOpenaiModel = body.defaultOpenaiModel.trim();
    if (body.defaultAnthropicModel?.trim())
      next.defaultAnthropicModel = body.defaultAnthropicModel.trim();
    if (body.decisionProvider) next.decisionProvider = body.decisionProvider;
    if (body.decisionGeminiModel?.trim())
      next.decisionGeminiModel = body.decisionGeminiModel.trim();
    if (body.decisionOpenRouterModel?.trim())
      next.decisionOpenRouterModel = body.decisionOpenRouterModel.trim();

    await setSetting('llm_providers', next);
    const keys = await resolveProviderKeys();
    return {
      ok: true,
      defaultProvider: keys.defaultProvider,
      defaultGeminiModel: keys.defaultGeminiModel,
      defaultOpenRouterModel: keys.defaultOpenRouterModel,
      defaultOpenaiModel: keys.defaultOpenaiModel,
      defaultAnthropicModel: keys.defaultAnthropicModel,
      decisionProvider: keys.decisionProvider,
      decisionGeminiModel: keys.decisionGeminiModel,
      decisionOpenRouterModel: keys.decisionOpenRouterModel,
      hasGeminiKey: Boolean(keys.geminiKey),
      hasOpenRouterKey: Boolean(keys.openRouterKey),
      hasOpenaiKey: Boolean(keys.openaiKey),
      hasAnthropicKey: Boolean(keys.anthropicKey),
      geminiKeyHint: maskSecret(keys.geminiKey),
      openRouterKeyHint: maskSecret(keys.openRouterKey),
      openaiKeyHint: maskSecret(keys.openaiKey),
      anthropicKeyHint: maskSecret(keys.anthropicKey),
    };
  });

  app.post('/api/settings/test-llm', async (req, reply) => {
    const body = TestLlmSchema.parse(req.body);
    const started = performance.now();
    try {
      const text = await pingProvider(body.provider, body.model);
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - started),
        reply: text.slice(0, 60),
      };
    } catch (err) {
      return reply.code(400).send({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Live OpenRouter models catalog (cached 10 min)
  let openRouterModelsCache: ModelsCacheEntry | null = null;
  app.get('/api/models/openrouter', async (req, reply) => {
    const { refresh } = RefreshQuerySchema.parse(req.query);
    const now = Date.now();
    if (
      !refresh &&
      openRouterModelsCache &&
      now - openRouterModelsCache.fetchedAt < MODELS_CACHE_TTL_MS
    ) {
      return {
        models: openRouterModelsCache.models,
        cached: true,
        fetchedAt: openRouterModelsCache.fetchedAt,
      };
    }

    try {
      const keys = await resolveProviderKeys();
      const res = await fetch('https://openrouter.ai/api/v1/models', {
        headers: keys.openRouterKey ? { Authorization: `Bearer ${keys.openRouterKey}` } : undefined,
      });
      if (!res.ok) {
        return reply.code(502).send({ error: `OpenRouter API returned HTTP ${res.status}` });
      }
      const payload = (await res.json()) as {
        data?: Array<{
          id: string;
          name?: string;
          description?: string;
          context_length?: number;
          pricing?: { prompt?: string; completion?: string };
          supported_parameters?: string[];
        }>;
      };
      const items = (payload.data ?? []).map((m) => {
        const promptPrice = Number(m.pricing?.prompt ?? NaN);
        const completionPrice = Number(m.pricing?.completion ?? NaN);
        const isFree =
          m.id === 'openrouter/free' ||
          m.id.endsWith(':free') ||
          (promptPrice === 0 && completionPrice === 0);
        const supportsTools =
          m.id === 'openrouter/free' || (m.supported_parameters ?? []).includes('tools');
        const promptPricePer1M =
          Number.isFinite(promptPrice) && promptPrice >= 0
            ? Number((promptPrice * 1_000_000).toFixed(3))
            : undefined;

        return {
          provider: 'openrouter' as const,
          id: m.id,
          label: m.name || m.id,
          description: (m.description || m.id).slice(0, 120),
          supportsTools,
          isFree,
          contextLength: m.context_length,
          promptPricePer1M,
          badge: isFree ? 'Free' : undefined,
        };
      });

      items.sort((a, b) => {
        if (a.id === 'openrouter/free') return -1;
        if (b.id === 'openrouter/free') return 1;
        if (a.supportsTools !== b.supportsTools) return a.supportsTools ? -1 : 1;
        if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
        return a.label.localeCompare(b.label);
      });

      openRouterModelsCache = { fetchedAt: now, models: items };
      return { models: items, cached: false, fetchedAt: now };
    } catch (err) {
      return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Live Google Gemini models catalog (fetched directly from Google AI API when key is set)
  let geminiModelsCache: ModelsCacheEntry | null = null;
  app.get('/api/models/gemini', async (req, reply) => {
    const { refresh } = RefreshQuerySchema.parse(req.query);
    const now = Date.now();
    if (!refresh && geminiModelsCache && now - geminiModelsCache.fetchedAt < MODELS_CACHE_TTL_MS) {
      return { models: geminiModelsCache.models, cached: true, source: 'api' };
    }

    const keys = await resolveProviderKeys();
    const fallback = CURATED_MODELS.filter((m) => m.provider === 'gemini');
    if (!keys.geminiKey) {
      return {
        models: fallback,
        cached: false,
        source: 'fallback',
        reason: 'Add a Gemini API key to load live models.',
      };
    }

    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(keys.geminiKey)}`,
      );
      if (!res.ok) {
        return reply.code(502).send({
          error: `Gemini API returned HTTP ${res.status}`,
          models: fallback,
          source: 'fallback',
        });
      }
      const payload = (await res.json()) as {
        models?: Array<{
          name?: string;
          displayName?: string;
          description?: string;
          inputTokenLimit?: number;
          supportedGenerationMethods?: string[];
        }>;
      };
      const items = (payload.models ?? [])
        .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
        .map((m) => ({
          id: (m.name || '').replace(/^models\//, ''),
          name: m.displayName || m.name || '',
          description: m.description || '',
          inputTokenLimit: m.inputTokenLimit,
        }))
        .filter(
          (m) =>
            m.id.startsWith('gemini-') &&
            !/(embedding|imagen|tts|veo|audio|live|robotics|computer-use|aqa)/i.test(m.id),
        )
        .map((m) => ({
          provider: 'gemini' as const,
          id: m.id,
          label: m.name || m.id,
          description: m.description.slice(0, 120),
          supportsTools: true,
          contextLength: m.inputTokenLimit,
        }));

      items.sort((a, b) => a.label.localeCompare(b.label));
      geminiModelsCache = { fetchedAt: now, models: items };
      return { models: items, cached: false, source: 'api' };
    } catch (err) {
      return {
        models: fallback,
        cached: false,
        source: 'fallback',
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  });

  // Live OpenAI models catalog
  let openaiModelsCache: ModelsCacheEntry | null = null;
  app.get('/api/models/openai', async (req, reply) => {
    const { refresh } = RefreshQuerySchema.parse(req.query);
    const now = Date.now();
    if (!refresh && openaiModelsCache && now - openaiModelsCache.fetchedAt < MODELS_CACHE_TTL_MS) {
      return { models: openaiModelsCache.models, cached: true, source: 'api' };
    }

    const keys = await resolveProviderKeys();
    const fallback = CURATED_MODELS.filter((m) => m.provider === 'openai');
    if (!keys.openaiKey) {
      return {
        models: fallback,
        cached: false,
        source: 'fallback',
        reason: 'Add an OpenAI API key to load live models.',
      };
    }

    try {
      const res = await fetch('https://api.openai.com/v1/models', {
        headers: { Authorization: `Bearer ${keys.openaiKey}` },
      });
      if (!res.ok) {
        return reply.code(502).send({
          error: `OpenAI API returned HTTP ${res.status}`,
          models: fallback,
          source: 'fallback',
        });
      }
      const payload = (await res.json()) as { data?: Array<{ id: string }> };
      const items = (payload.data ?? [])
        .map((m) => m.id)
        .filter(
          (id) =>
            /^(gpt-|o[134])/i.test(id) &&
            !/(embedding|tts|whisper|dall-e|image|realtime|audio|transcribe|moderation|babbage|davinci)/i.test(
              id,
            ),
        )
        .map((id) => ({
          provider: 'openai' as const,
          id,
          label: id,
          description: `OpenAI model ${id}`,
          supportsTools: true,
        }))
        .sort((a, b) => a.id.localeCompare(b.id));

      const finalModels: LlmModelOption[] = items.length > 0 ? items : fallback;
      openaiModelsCache = { fetchedAt: now, models: finalModels };
      return { models: finalModels, cached: false, source: 'api' };
    } catch (err) {
      return {
        models: fallback,
        cached: false,
        source: 'fallback',
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  });

  // Live Anthropic models catalog
  let anthropicModelsCache: ModelsCacheEntry | null = null;
  app.get('/api/models/anthropic', async (req, reply) => {
    const { refresh } = RefreshQuerySchema.parse(req.query);
    const now = Date.now();
    if (
      !refresh &&
      anthropicModelsCache &&
      now - anthropicModelsCache.fetchedAt < MODELS_CACHE_TTL_MS
    ) {
      return { models: anthropicModelsCache.models, cached: true, source: 'api' };
    }

    const keys = await resolveProviderKeys();
    const fallback = CURATED_MODELS.filter((m) => m.provider === 'anthropic');
    if (!keys.anthropicKey) {
      return {
        models: fallback,
        cached: false,
        source: 'fallback',
        reason: 'Add an Anthropic API key to load live models.',
      };
    }

    try {
      const res = await fetch('https://api.anthropic.com/v1/models?limit=100', {
        headers: {
          'x-api-key': keys.anthropicKey,
          'anthropic-version': '2023-06-01',
        },
      });
      if (!res.ok) {
        return reply.code(502).send({
          error: `Anthropic API returned HTTP ${res.status}`,
          models: fallback,
          source: 'fallback',
        });
      }
      const payload = (await res.json()) as {
        data?: Array<{ id: string; display_name?: string }>;
      };
      const items = (payload.data ?? [])
        .map((m) => ({
          provider: 'anthropic' as const,
          id: m.id,
          label: m.display_name || m.id,
          description: `Anthropic model ${m.id}`,
          supportsTools: true,
        }))
        .sort((a, b) => a.label.localeCompare(b.label));

      const finalModels: LlmModelOption[] = items.length > 0 ? items : fallback;
      anthropicModelsCache = { fetchedAt: now, models: finalModels };
      return { models: finalModels, cached: false, source: 'api' };
    } catch (err) {
      return {
        models: fallback,
        cached: false,
        source: 'fallback',
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  });
}
