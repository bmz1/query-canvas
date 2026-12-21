import { EventEmitter } from 'node:events';
import Fastify from 'fastify';
import { Effect, Fiber, Layer, ManagedRuntime } from 'effect';
import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { AgentFailure } from '../agent/events.js';
import { AppConfig, env } from '../env.js';
import { registerErrorHandler } from '../error-handler.js';
import { MetadataDb } from '../infrastructure/metadata-db.js';
import { ConnectionPools } from '../infrastructure/pools.js';
import { ProviderFailure } from '../llm/catalog.js';
import { ProviderService } from '../llm/providers.js';
import type { AppRuntime } from '../runtime.js';
import { ChatAgent, TurnStore } from '../workflows/chat.js';
import { QueryExecutor } from '../workflows/query.js';
import { AnalysisStore } from '../workflows/refresh.js';
import { writeSseEvent, type SseWritable } from './chat.js';
import { registerRoutes } from './index.js';

type QueryHandler = (sql: string, values?: unknown[]) => { rows: unknown[]; rowCount?: number };

function makeTestApp(options: {
  onQuery: QueryHandler;
  agentRun?: (typeof ChatAgent.Service)['run'];
}) {
  const pool = {
    query: async (sql: string, values?: unknown[]) => {
      const result = options.onQuery(sql, values);
      return { rows: result.rows, rowCount: result.rowCount ?? result.rows.length, command: 'OK' };
    },
    connect: async () => {
      let failed = false;
      return {
        query: async (sql: string, values?: unknown[]) => {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
            return { rows: [], rowCount: 0, command: sql };
          }
          try {
            const result = options.onQuery(sql, values);
            return {
              rows: result.rows,
              rowCount: result.rowCount ?? result.rows.length,
              command: 'OK',
            };
          } catch (err) {
            failed = true;
            throw err;
          }
        },
        release: () => {
          void failed;
        },
      };
    },
  } as unknown as Pool;

  const providerService = {
    resolve: Effect.succeed({
      geminiKey: '',
      openRouterKey: '',
      openaiKey: '',
      anthropicKey: '',
      defaultProvider: 'openai' as const,
      defaultGeminiModel: 'gemini-3-flash-preview',
      defaultOpenRouterModel: 'openrouter/free',
      defaultOpenaiModel: 'gpt-5.2',
      defaultAnthropicModel: 'claude-sonnet-5-5',
      decisionProvider: 'none' as const,
      decisionGeminiModel: 'gemini-decision-2',
      decisionOpenRouterModel: 'typesafe/jev-1.16',
    }),
    adapter: () => Effect.fail(new ProviderFailure({ status: 400, message: 'No key' })),
    update: () => Effect.die('unused'),
    list: () => Effect.die('unused'),
  };

  const layer = Layer.mergeAll(
    Layer.succeed(AppConfig, env),
    Layer.succeed(MetadataDb, pool),
    Layer.succeed(ConnectionPools, {} as typeof ConnectionPools.Service),
    Layer.succeed(ProviderService, providerService),
    Layer.succeed(QueryExecutor, { execute: () => Effect.die('unused') }),
    Layer.succeed(AnalysisStore, {
      load: () => Effect.succeed(undefined),
      connection: () => Effect.succeed(null),
      save: () => Effect.succeed(undefined),
    }),
    Layer.succeed(TurnStore, {
      begin: () =>
        Effect.succeed({
          userMessageId: 'msg_u1',
          modelMessages: [],
          schema: [],
          semanticMetrics: [],
          lastSurface: null,
        }),
      complete: () => Effect.succeed('msg_a1'),
    }),
    Layer.succeed(ChatAgent, {
      run:
        options.agentRun ??
        ((input) =>
          input
            .emit({ event: 'text_delta', data: { delta: 'Hello' } })
            .pipe(Effect.as({ assistantNarrative: 'Hello', steps: [], renderedSurface: null }))),
    }),
  );

  const runtime = ManagedRuntime.make(layer) as unknown as AppRuntime;
  const app = Fastify();
  registerErrorHandler(app);
  return { app, runtime };
}

const sampleConn = {
  id: 'conn_1',
  name: 'Prod',
  engine: 'postgres',
  color: '#6366f1',
  host: 'localhost',
  port: 5432,
  database_name: 'app',
  username: 'ro',
  encrypted_password: '',
  ssl_mode: 'disable',
  privacy_mode: 'schema_only',
  is_sample: false,
  is_read_only_role: true,
  postgres_version: null,
  status: 'connected',
  last_synced_at: null,
  created_at: '',
};

describe('HTTP routes and SSE contracts', () => {
  it('serves health, conversations CRUD, metrics CRUD, and Zod 400 errors', async () => {
    const metrics = new Map<string, Record<string, unknown>>();
    const { app, runtime } = makeTestApp({
      onQuery: (sql, values) => {
        if (sql === 'SELECT 1') return { rows: [{ '?column?': 1 }] };
        if (sql.includes('FROM connections WHERE id = $1')) {
          return { rows: values?.[0] === 'conn_1' ? [sampleConn] : [] };
        }
        if (sql.includes('FROM conversations ORDER BY')) return { rows: [] };
        if (sql.includes('INSERT INTO conversations')) {
          return {
            rows: [
              {
                id: values?.[0],
                connectionId: values?.[1],
                title: values?.[2],
                modelProvider: values?.[3],
                modelName: values?.[4],
                createdAt: '',
                updatedAt: '',
              },
            ],
          };
        }
        if (sql.includes('FROM conversations WHERE id = $1')) {
          return { rows: values?.[0] === 'conv_ok' ? [{ id: 'conv_ok' }] : [] };
        }
        if (sql.includes('FROM messages WHERE conversation_id')) return { rows: [] };
        if (sql.includes('FROM a2ui_surfaces WHERE conversation_id')) return { rows: [] };
        if (sql.includes('UPDATE conversations') || sql.includes('DELETE FROM conversations')) {
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO semantic_metrics')) {
          const name = String(values?.[2]);
          for (const existing of metrics.values()) {
            if (existing.name === name) {
              if (sql.includes('ON CONFLICT')) return { rows: [], rowCount: 0 };
              const err = Object.assign(new Error('duplicate key value'), { code: '23505' });
              throw err;
            }
          }
          metrics.set(String(values?.[0]), {
            id: values?.[0],
            connectionId: values?.[1],
            name,
            displayName: values?.[3],
            sqlExpression: values?.[4],
          });
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('DELETE FROM semantic_metrics')) {
          metrics.delete(String(values?.[1]));
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE semantic_metrics')) {
          const target = metrics.get(String(values?.[1]));
          if (!target) return { rows: [], rowCount: 0 };
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('FROM semantic_metrics')) return { rows: [...metrics.values()] };
        if (sql.includes('FROM schema_objects')) return { rows: [] };
        return { rows: [] };
      },
    });

    await registerRoutes(app, { runtime });
    try {
      const health = await app.inject({ method: 'GET', url: '/api/health' });
      expect(health.statusCode).toBe(200);
      expect(health.json().status).toBe('ok');

      const missingConn = await app.inject({
        method: 'POST',
        url: '/api/conversations',
        payload: { connectionId: 'missing' },
      });
      expect(missingConn.statusCode).toBe(404);

      const createdConv = await app.inject({
        method: 'POST',
        url: '/api/conversations',
        payload: { connectionId: 'conn_1', title: 'Sales' },
      });
      expect(createdConv.statusCode).toBe(200);
      expect(createdConv.json().conversation).toMatchObject({
        title: 'Sales',
        modelProvider: 'openai',
        modelName: 'gpt-5.2',
      });

      const badBody = await app.inject({
        method: 'POST',
        url: '/api/conversations',
        payload: {},
      });
      expect(badBody.statusCode).toBe(400);

      const missingConv = await app.inject({ method: 'GET', url: '/api/conversations/none' });
      expect(missingConv.statusCode).toBe(404);

      const foundConv = await app.inject({ method: 'GET', url: '/api/conversations/conv_ok' });
      expect(foundConv.statusCode).toBe(200);
      expect(foundConv.json()).toMatchObject({ messages: [], surfaces: [] });

      const metricPayload = {
        name: 'total_revenue',
        displayName: 'Total Revenue',
        sqlExpression: 'SUM(amount)',
      };
      const createdMetric = await app.inject({
        method: 'POST',
        url: '/api/connections/conn_1/metrics',
        payload: metricPayload,
      });
      expect(createdMetric.statusCode).toBe(200);
      const metricId = createdMetric.json().metric.id as string;

      const dupMetric = await app.inject({
        method: 'POST',
        url: '/api/connections/conn_1/metrics',
        payload: metricPayload,
      });
      expect(dupMetric.statusCode).toBe(400);

      const missingMetric = await app.inject({
        method: 'PATCH',
        url: '/api/connections/conn_1/metrics/nope',
        payload: { displayName: 'X' },
      });
      expect(missingMetric.statusCode).toBe(404);

      const deletedMetric = await app.inject({
        method: 'DELETE',
        url: `/api/connections/conn_1/metrics/${metricId}`,
      });
      expect(deletedMetric.statusCode).toBe(200);
      expect(deletedMetric.json().metrics).toHaveLength(0);

      const seeded = await app.inject({
        method: 'POST',
        url: '/api/connections/conn_1/metrics/seed-sample',
      });
      expect(seeded.statusCode).toBe(200);
    } finally {
      await app.close();
      await runtime.dispose();
    }
  });

  it('returns 404 JSON before SSE hijack and enforces a single terminal event', async () => {
    const convRow = {
      id: 'conv_1',
      connection_id: 'conn_1',
      model_provider: 'openai',
      model_name: 'gpt-5.2',
    };
    const queryHandler: QueryHandler = (sql, values) => {
      if (sql.includes('FROM conversations WHERE id = $1')) {
        return { rows: values?.[0] === 'conv_1' ? [convRow] : [] };
      }
      if (sql.includes('FROM connections WHERE id = $1')) {
        return { rows: values?.[0] === 'conn_1' ? [sampleConn] : [] };
      }
      return { rows: [] };
    };

    const okApp = makeTestApp({ onQuery: queryHandler });
    await registerRoutes(okApp.app, { runtime: okApp.runtime });
    try {
      const missing = await okApp.app.inject({
        method: 'POST',
        url: '/api/chat/unknown/stream',
        payload: { prompt: 'Hi' },
      });
      expect(missing.statusCode).toBe(404);
      expect(missing.headers['content-type']).toContain('application/json');

      const streamed = await okApp.app.inject({
        method: 'POST',
        url: '/api/chat/conv_1/stream',
        payload: { prompt: 'Hi' },
      });
      expect(streamed.statusCode).toBe(200);
      expect(streamed.headers['content-type']).toContain('text/event-stream');
      expect(streamed.body.match(/event: done/g)).toHaveLength(1);
      expect(streamed.body).not.toContain('event: error');
    } finally {
      await okApp.app.close();
      await okApp.runtime.dispose();
    }

    const failApp = makeTestApp({
      onQuery: queryHandler,
      agentRun: () => Effect.fail(new AgentFailure({ message: 'boom' })),
    });
    await registerRoutes(failApp.app, { runtime: failApp.runtime });
    try {
      const failed = await failApp.app.inject({
        method: 'POST',
        url: '/api/chat/conv_1/stream',
        payload: { prompt: 'Hi' },
      });
      expect(failed.statusCode).toBe(200);
      expect(failed.body.match(/event: error/g)).toHaveLength(1);
      expect(failed.body).not.toContain('event: done');
      expect(failed.body).toContain('boom');
    } finally {
      await failApp.app.close();
      await failApp.runtime.dispose();
    }
  });

  it('waits for drain on SSE backpressure and removes listeners on interruption', async () => {
    const emitter = new EventEmitter();
    const raw: SseWritable = {
      writableEnded: false,
      destroyed: false,
      write: () => false,
      once: (event, listener) =>
        emitter.once(event, listener) as unknown as ReturnType<SseWritable['once']>,
      off: (event, listener) =>
        emitter.off(event, listener) as unknown as ReturnType<SseWritable['off']>,
    };

    let finished = false;
    const drainProgram = Effect.gen(function* () {
      const fiber = yield* writeSseEvent(raw, 'text_delta', { delta: 'a' }).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            finished = true;
          }),
        ),
        Effect.forkChild,
      );
      yield* Effect.yieldNow;
      expect(finished).toBe(false);
      expect(emitter.listenerCount('drain')).toBe(1);
      emitter.emit('drain');
      yield* Fiber.join(fiber);
      expect(finished).toBe(true);
      expect(emitter.listenerCount('drain')).toBe(0);
    });
    await Effect.runPromise(drainProgram);

    const interruptProgram = Effect.gen(function* () {
      const fiber = yield* writeSseEvent(raw, 'text_delta', { delta: 'b' }).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect(emitter.listenerCount('drain')).toBe(1);
      yield* Fiber.interrupt(fiber);
      expect(emitter.listenerCount('drain')).toBe(0);
      expect(emitter.listenerCount('close')).toBe(0);
      expect(emitter.listenerCount('error')).toBe(0);
    });
    await Effect.runPromise(interruptProgram);
  });
});
