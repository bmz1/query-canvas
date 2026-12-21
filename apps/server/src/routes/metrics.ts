import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { appDb, getConnectionById, loadSemanticMetrics, loadStoredSchema } from '../db.js';
import { IdParamSchema } from '../schemas.js';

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

export async function registerMetricRoutes(app: FastifyInstance) {
  app.get('/api/connections/:id/metrics', async (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });
    const metrics = await loadSemanticMetrics(id);
    return { metrics };
  });

  app.post('/api/connections/:id/metrics', async (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });
    const body = MetricBodySchema.parse(req.body);

    const metricId = `met_${crypto.randomUUID().slice(0, 12)}`;
    try {
      await appDb.query(
        `INSERT INTO semantic_metrics (
           id, connection_id, name, display_name, sql_expression, table_name,
           filter_clause, default_date_column, format, synonyms, description
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
        [
          metricId,
          id,
          body.name,
          body.displayName,
          body.sqlExpression,
          body.tableName ?? null,
          body.filterClause ?? null,
          body.defaultDateColumn ?? null,
          body.format,
          JSON.stringify(body.synonyms),
          body.description ?? null,
        ],
      );
      const metrics = await loadSemanticMetrics(id);
      return { ok: true, metric: metrics.find((m) => m.id === metricId), metrics };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.patch('/api/connections/:id/metrics/:metricId', async (req, reply) => {
    const { id, metricId } = MetricParamSchema.parse(req.params);
    const body = UpdateMetricBodySchema.parse(req.body);
    const res = await appDb.query(
      `UPDATE semantic_metrics
       SET name = COALESCE($3, name),
           display_name = COALESCE($4, display_name),
           sql_expression = COALESCE($5, sql_expression),
           table_name = CASE WHEN $6::boolean THEN $7 ELSE table_name END,
           filter_clause = CASE WHEN $8::boolean THEN $9 ELSE filter_clause END,
           default_date_column = CASE WHEN $10::boolean THEN $11 ELSE default_date_column END,
           format = COALESCE($12, format),
           synonyms = COALESCE($13::jsonb, synonyms),
           description = CASE WHEN $14::boolean THEN $15 ELSE description END,
           updated_at = NOW()
       WHERE connection_id = $1 AND id = $2`,
      [
        id,
        metricId,
        body.name ?? null,
        body.displayName ?? null,
        body.sqlExpression ?? null,
        body.tableName !== undefined,
        body.tableName ?? null,
        body.filterClause !== undefined,
        body.filterClause ?? null,
        body.defaultDateColumn !== undefined,
        body.defaultDateColumn ?? null,
        body.format ?? null,
        body.synonyms !== undefined ? JSON.stringify(body.synonyms) : null,
        body.description !== undefined,
        body.description ?? null,
      ],
    );
    if (res.rowCount === 0) return reply.code(404).send({ error: 'Metric not found' });
    const metrics = await loadSemanticMetrics(id);
    return { ok: true, metrics };
  });

  app.delete('/api/connections/:id/metrics/:metricId', async (req) => {
    const { id, metricId } = MetricParamSchema.parse(req.params);
    await appDb.query(`DELETE FROM semantic_metrics WHERE connection_id = $1 AND id = $2`, [
      id,
      metricId,
    ]);
    const metrics = await loadSemanticMetrics(id);
    return { ok: true, metrics };
  });

  app.post('/api/connections/:id/metrics/seed-sample', async (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });
    const objects = await loadStoredSchema(id);
    const tableNames = new Set(objects.map((o) => o.tableName.toLowerCase()));

    const starters =
      tableNames.has('orders') && tableNames.has('subscriptions')
        ? [
            {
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

    for (const s of starters) {
      await appDb.query(
        `INSERT INTO semantic_metrics (
           id, connection_id, name, display_name, sql_expression, table_name,
           filter_clause, default_date_column, format, synonyms, description
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)
         ON CONFLICT (connection_id, name) DO NOTHING`,
        [
          `met_${crypto.randomUUID().slice(0, 12)}`,
          id,
          s.name,
          s.displayName,
          s.sqlExpression,
          s.tableName,
          s.filterClause,
          s.defaultDateColumn,
          s.format,
          JSON.stringify(s.synonyms),
          s.description,
        ],
      );
    }

    const metrics = await loadSemanticMetrics(id);
    return { ok: true, metrics };
  });
}
