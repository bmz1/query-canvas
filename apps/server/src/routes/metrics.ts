import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Effect } from 'effect';
import { z } from 'zod';
import {
  StorageFailure,
  deleteSemanticMetric,
  getConnectionById,
  insertSampleSemanticMetrics,
  insertSemanticMetric,
  loadSemanticMetrics,
  loadStoredSchema,
  transaction,
  updateSemanticMetric,
} from '../db.js';
import { ConnectionNotFound, HttpFailure, NotFound } from '../errors.js';
import type { AppRuntime } from '../runtime.js';
import { IdParamSchema } from '../schemas.js';
import { runJson } from './run-request.js';

const MetricParamSchema = z.object({
  id: z.string().min(1),
  metricId: z.string().min(1),
});

const MetricBodySchema = z.object({
  name: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, 'Metric key must be snake_case or identifier characters'),
  displayName: z.string().min(1).max(80),
  sqlExpression: z.string().min(1).max(500),
  tableName: z.string().max(120).nullable().optional(),
  filterClause: z.string().max(300).nullable().optional(),
  defaultDateColumn: z.string().max(80).nullable().optional(),
  format: z
    .enum(['currency', 'currency_cents', 'number', 'compact', 'percent', 'percent_ratio'])
    .default('number'),
  synonyms: z.array(z.string().min(1).max(40)).max(12).default([]),
  description: z.string().max(300).nullable().optional(),
});

const UpdateMetricBodySchema = MetricBodySchema.partial();

function mapUniqueMetricError(err: StorageFailure) {
  const cause = err.cause as { code?: string; message?: string } | undefined;
  if (cause?.code === '23505') {
    return new HttpFailure({
      status: 400,
      body: { error: cause.message || 'Metric key already exists for this connection.' },
    });
  }
  return err;
}

export async function registerMetricRoutes(app: FastifyInstance, runtime: AppRuntime) {
  app.get('/api/connections/:id/metrics', (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    return runJson(
      reply,
      runtime,
      Effect.gen(function* () {
        const conn = yield* getConnectionById(id);
        if (!conn) return yield* new ConnectionNotFound({ id });
        const metrics = yield* loadSemanticMetrics(id);
        return { metrics };
      }),
    );
  });

  app.post('/api/connections/:id/metrics', (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    const body = MetricBodySchema.parse(req.body);
    return runJson(
      reply,
      runtime,
      Effect.gen(function* () {
        const conn = yield* getConnectionById(id);
        if (!conn) return yield* new ConnectionNotFound({ id });

        const metricId = `met_${crypto.randomUUID().slice(0, 12)}`;
        yield* insertSemanticMetric(metricId, id, body).pipe(Effect.mapError(mapUniqueMetricError));
        const metrics = yield* loadSemanticMetrics(id);
        return { ok: true, metric: metrics.find((m) => m.id === metricId), metrics };
      }),
    );
  });

  app.patch('/api/connections/:id/metrics/:metricId', (req, reply) => {
    const { id, metricId } = MetricParamSchema.parse(req.params);
    const body = UpdateMetricBodySchema.parse(req.body);
    return runJson(
      reply,
      runtime,
      Effect.gen(function* () {
        const updated = yield* updateSemanticMetric(id, metricId, body).pipe(
          Effect.mapError(mapUniqueMetricError),
        );
        if (!updated) return yield* new NotFound({ message: 'Metric not found' });
        const metrics = yield* loadSemanticMetrics(id);
        return { ok: true, metrics };
      }),
    );
  });

  app.delete('/api/connections/:id/metrics/:metricId', (req, reply) => {
    const { id, metricId } = MetricParamSchema.parse(req.params);
    return runJson(
      reply,
      runtime,
      Effect.gen(function* () {
        yield* deleteSemanticMetric(id, metricId);
        const metrics = yield* loadSemanticMetrics(id);
        return { ok: true, metrics };
      }),
    );
  });

  app.post('/api/connections/:id/metrics/seed-sample', (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    return runJson(
      reply,
      runtime,
      Effect.gen(function* () {
        const conn = yield* getConnectionById(id);
        if (!conn) return yield* new ConnectionNotFound({ id });
        return yield* transaction(
          Effect.gen(function* () {
            const objects = yield* loadStoredSchema(id);
            const tableNames = new Set(objects.map((o) => o.tableName.toLowerCase()));

            const starters =
              tableNames.has('orders') && tableNames.has('subscriptions')
                ? [
                    {
                      id: `met_${crypto.randomUUID().slice(0, 12)}`,
                      name: 'paid_revenue_usd',
                      displayName: 'Paid Revenue',
                      sqlExpression: 'SUM(total_cents) / 100.0',
                      tableName: 'public.orders',
                      filterClause: "status = 'paid'",
                      defaultDateColumn: 'created_at',
                      format: 'currency',
                      synonyms: ['revenue', 'gross revenue', 'sales'],
                      description: 'Total USD value of paid orders.',
                    },
                    {
                      id: `met_${crypto.randomUUID().slice(0, 12)}`,
                      name: 'paid_orders',
                      displayName: 'Paid Orders',
                      sqlExpression: 'COUNT(*)',
                      tableName: 'public.orders',
                      filterClause: "status = 'paid'",
                      defaultDateColumn: 'created_at',
                      format: 'number',
                      synonyms: ['order count', 'orders', 'purchases'],
                      description: 'Count of completed paid orders.',
                    },
                    {
                      id: `met_${crypto.randomUUID().slice(0, 12)}`,
                      name: 'active_mrr_usd',
                      displayName: 'Active MRR',
                      sqlExpression: 'SUM(mrr_cents) / 100.0',
                      tableName: 'public.subscriptions',
                      filterClause: "status = 'active'",
                      defaultDateColumn: 'started_at',
                      format: 'currency',
                      synonyms: ['mrr', 'recurring revenue'],
                      description: 'Monthly recurring revenue across active subscriptions.',
                    },
                  ]
                : objects.slice(0, 1).map((o) => ({
                    id: `met_${crypto.randomUUID().slice(0, 12)}`,
                    name: `${o.tableName}_count`,
                    displayName: `${o.tableName} Count`,
                    sqlExpression: 'COUNT(*)',
                    tableName: `${o.schemaName}.${o.tableName}`,
                    filterClause: null,
                    defaultDateColumn: null,
                    format: 'number',
                    synonyms: ['rows', 'records'],
                    description: `Total records in ${o.schemaName}.${o.tableName}.`,
                  }));

            yield* insertSampleSemanticMetrics(id, starters);
            const metrics = yield* loadSemanticMetrics(id);
            return { ok: true, metrics };
          }),
        );
      }),
    );
  });
}
