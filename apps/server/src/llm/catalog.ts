import { Cache, Clock, Data, Effect, Exit, Option, Schedule } from 'effect';
import { CURATED_MODELS, type LlmModelOption, type LlmProviderId } from './types.js';
import type { ResolvedProviderKeys } from './providers.js';

export class ProviderFailure extends Data.TaggedError('ProviderFailure')<{
  message: string;
  status: number;
}> {}

class TransientCatalogError extends Data.TaggedError('TransientCatalogError')<{
  message: string;
}> {}

const providerNames = {
  gemini: 'Gemini',
  openai: 'OpenAI',
  openrouter: 'OpenRouter',
  anthropic: 'Anthropic',
};

function modelRequest(
  provider: LlmProviderId,
  keys: ResolvedProviderKeys,
): { url: string; headers: Record<string, string> } | null {
  switch (provider) {
    case 'openrouter':
      return {
        url: 'https://openrouter.ai/api/v1/models',
        headers: keys.openRouterKey ? { Authorization: `Bearer ${keys.openRouterKey}` } : {},
      };
    case 'gemini':
      return keys.geminiKey
        ? {
            url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
            headers: { 'x-goog-api-key': keys.geminiKey },
          }
        : null;
    case 'openai':
      return keys.openaiKey
        ? {
            url: 'https://api.openai.com/v1/models',
            headers: { Authorization: `Bearer ${keys.openaiKey}` },
          }
        : null;
    case 'anthropic':
      return keys.anthropicKey
        ? {
            url: 'https://api.anthropic.com/v1/models?limit=100',
            headers: { 'x-api-key': keys.anthropicKey, 'anthropic-version': '2023-06-01' },
          }
        : null;
  }
}

function normalizeModels(provider: LlmProviderId, json: unknown): LlmModelOption[] {
  switch (provider) {
    case 'openrouter': {
      const payload = json as {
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

      return items;
    }
    case 'gemini': {
      const payload = json as {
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
      return items;
    }
    case 'openai': {
      const payload = json as { data?: Array<{ id: string }> };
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

      return items;
    }
    case 'anthropic': {
      const payload = json as {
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

      return items;
    }
  }
}

export const fetchCatalog = Effect.fn('Provider.fetchCatalog')(function* (
  provider: LlmProviderId,
  keys: ResolvedProviderKeys,
  fetchFn: typeof fetch = fetch,
) {
  const request = modelRequest(provider, keys);
  const name = providerNames[provider];
  const fallback = CURATED_MODELS.filter((m) => m.provider === provider);
  if (!request) {
    return {
      models: fallback,
      source: 'fallback' as const,
      reason: `Add a key for ${name} to load live models.`,
    };
  }
  const models = yield* Effect.tryPromise({
    try: async (signal) => {
      const response = await fetchFn(request.url, { headers: request.headers, signal });
      if (!response.ok) {
        if (response.status === 429) {
          throw new ProviderFailure({
            status: 429,
            message: `${name} rate limit reached (HTTP 429).`,
          });
        }
        if (response.status === 401 || response.status === 403) {
          throw new ProviderFailure({
            status: response.status,
            message: `${name} rejected the API key (HTTP ${response.status}).`,
          });
        }
        if (
          (response.status === 502 || response.status === 503 || response.status === 504) &&
          !response.headers.has('retry-after')
        ) {
          throw new TransientCatalogError({
            message: `${name} API returned HTTP ${response.status}`,
          });
        }
        throw new ProviderFailure({
          status: 502,
          message: `${name} API returned HTTP ${response.status}`,
        });
      }
      return normalizeModels(provider, await response.json());
    },
    catch: (cause) => {
      if (cause instanceof ProviderFailure || cause instanceof TransientCatalogError) {
        return cause;
      }
      return new TransientCatalogError({ message: `Could not load ${name} models.` });
    },
  }).pipe(
    Effect.retry({
      times: 2,
      while: (error) => error instanceof TransientCatalogError,
      schedule: Schedule.spaced('200 millis'),
    }),
    Effect.mapError((error) =>
      error instanceof TransientCatalogError
        ? new ProviderFailure({ status: 502, message: error.message })
        : error,
    ),
    Effect.timeout('10 seconds'),
    Effect.catchTag('TimeoutError', () =>
      Effect.fail(new ProviderFailure({ status: 504, message: `${name} model list timed out.` })),
    ),
  );
  if (models.length === 0)
    return { models: fallback, source: 'fallback' as const, reason: 'No matching models found.' };
  return { models, source: 'api' as const, fetchedAt: yield* Clock.currentTimeMillis };
});

export function makeCatalog<E>(
  resolve: Effect.Effect<ResolvedProviderKeys, E>,
  fetchFn: typeof fetch = fetch,
) {
  return Effect.gen(function* () {
    const cache = yield* Cache.makeWith(
      (provider: LlmProviderId) =>
        Effect.flatMap(resolve, (keys) => fetchCatalog(provider, keys, fetchFn)),
      {
        capacity: 4,
        timeToLive: (exit) =>
          Exit.isSuccess(exit) && exit.value.source === 'api' ? '10 minutes' : 0,
      },
    );

    const list = Effect.fn('Provider.listModels')(function* (
      provider: LlmProviderId,
      refresh = false,
    ) {
      // Only remove completed values. Concurrent refresh requests share in-flight work.
      const hit = yield* Cache.getSuccess(cache, provider);
      if (Option.isSome(hit)) {
        if (!refresh) return { ...hit.value, cached: true };
        yield* Cache.invalidateWhen(cache, provider, (entry) => entry === hit.value);
      }
      return { ...(yield* Cache.get(cache, provider)), cached: false };
    });
    return { list, invalidate: Cache.invalidateAll(cache) };
  });
}
