import type { FastifyInstance } from 'fastify';
import { Clock, Effect } from 'effect';
import { AppConfig } from '../env.js';
import { HttpFailure } from '../errors.js';
import type { AppRuntime } from '../runtime.js';
import { pingProvider, ProviderService, type ResolvedProviderKeys } from '../llm/providers.js';
import { CURATED_MODELS } from '../llm/types.js';
import {
  ProviderSchema,
  RefreshQuerySchema,
  TestLlmSchema,
  UpdateSettingsSchema,
} from '../schemas.js';
import { maskSecret } from '../vault.js';
import { runJson } from './run-request.js';

function publicSettings(keys: ResolvedProviderKeys) {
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
  };
}

export async function registerSettingsRoutes(app: FastifyInstance, runtime: AppRuntime) {
  app.get('/api/settings', async (_req, reply) =>
    runJson(
      reply,
      runtime,
      Effect.gen(function* () {
        const service = yield* ProviderService;
        const config = yield* AppConfig;
        return {
          ...publicSettings(yield* service.resolve),
          models: CURATED_MODELS,
          sqlMaxRows: config.sqlMaxRows,
          sqlStatementTimeoutMs: config.sqlStatementTimeoutMs,
        };
      }),
    ),
  );

  app.put('/api/settings', async (req, reply) => {
    const body = UpdateSettingsSchema.parse(req.body);
    return runJson(
      reply,
      runtime,
      Effect.gen(function* () {
        const service = yield* ProviderService;
        return { ok: true, ...publicSettings(yield* service.update(body)) };
      }),
    );
  });

  app.post('/api/settings/test-llm', async (req, reply) => {
    const body = TestLlmSchema.parse(req.body);
    return runJson(
      reply,
      runtime,
      Effect.gen(function* () {
        const started = yield* Clock.currentTimeMillis;
        const text = yield* pingProvider(body.provider, body.model).pipe(
          Effect.catchTag('ProviderFailure', (error) =>
            Effect.fail(
              new HttpFailure({ status: error.status, body: { ok: false, error: error.message } }),
            ),
          ),
        );
        return {
          ok: true,
          latencyMs: (yield* Clock.currentTimeMillis) - started,
          reply: text.slice(0, 60),
        };
      }),
    );
  });

  for (const provider of ProviderSchema.options) {
    app.get(`/api/models/${provider}`, async (req, reply) => {
      const { refresh } = RefreshQuerySchema.parse(req.query);
      return runJson(
        reply,
        runtime,
        Effect.gen(function* () {
          const service = yield* ProviderService;
          return yield* service.list(provider, refresh === '1' || refresh === 'true').pipe(
            Effect.catchTag('ProviderFailure', (error) =>
              Effect.fail(
                new HttpFailure({
                  status: error.status,
                  body: {
                    error: error.message,
                    source: 'fallback',
                    models: CURATED_MODELS.filter((model) => model.provider === provider),
                  },
                }),
              ),
            ),
          );
        }),
      );
    });
  }
}
