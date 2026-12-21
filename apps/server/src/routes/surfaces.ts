import type { FastifyInstance } from 'fastify';
import {
  A2UI_PROTOCOL_VERSION,
  recomputeChartRows,
  type A2uiComponent,
  type A2uiServerMessage,
} from '@chat-with-db/a2ui-catalog';
import type { ConnectionPoolManager } from '@chat-with-db/db-core';
import { z } from 'zod';
import { appDb, getConnectionById, getSetting, setSetting, toPoolConfig } from '../db.js';
import { env } from '../env.js';
import { PinSurfaceSchema, SurfaceIdParamSchema } from '../schemas.js';

const GalleryLayoutSchema = z.object({
  viewMode: z.enum(['grid', 'canvas']).default('grid'),
  order: z.array(z.string()).default([]),
  spans: z.record(z.string(), z.union([z.literal(1), z.literal(2)])).default({}),
  dateRange: z.enum(['all', '30d', '90d', '12m', 'ytd']).default('all'),
});

const DEFAULT_GALLERY_LAYOUT = {
  viewMode: 'grid' as const,
  order: [] as string[],
  spans: {} as Record<string, 1 | 2>,
  dateRange: 'all' as const,
};

export async function registerSurfaceRoutes(
  app: FastifyInstance,
  poolManager: ConnectionPoolManager,
) {
  app.get('/api/artifacts', async () => {
    const res = await appDb.query(`
      SELECT s.surface_id AS "surfaceId", s.conversation_id AS "conversationId",
             s.message_id AS "messageId", s.title, s.catalog_id AS "catalogId",
             s.root_id AS "rootId", s.components_json AS "components",
             s.data_model_json AS "dataModel", s.messages_json AS "messages",
             s.sql_text AS "sqlText", s.is_pinned AS "isPinned", s.updated_at AS "updatedAt",
             c.connection_id AS "connectionId", conn.name AS "connectionName", conn.color AS "connectionColor"
      FROM a2ui_surfaces s
      JOIN conversations c ON c.id = s.conversation_id
      JOIN connections conn ON conn.id = c.connection_id
      WHERE s.is_pinned = true
      ORDER BY s.updated_at DESC
    `);
    return { artifacts: res.rows };
  });

  app.get('/api/gallery/layout', async () => {
    const saved = await getSetting<Partial<typeof DEFAULT_GALLERY_LAYOUT>>('gallery_layout');
    return { layout: { ...DEFAULT_GALLERY_LAYOUT, ...(saved ?? {}) } };
  });

  app.put('/api/gallery/layout', async (req) => {
    const layout = GalleryLayoutSchema.parse(req.body);
    await setSetting('gallery_layout', layout);
    return { ok: true, layout };
  });

  app.patch('/api/surfaces/:surfaceId/pin', async (req) => {
    const { surfaceId } = SurfaceIdParamSchema.parse(req.params);
    const { isPinned } = PinSurfaceSchema.parse(req.body);
    await appDb.query(
      `UPDATE a2ui_surfaces SET is_pinned = $2, updated_at = NOW() WHERE surface_id = $1`,
      [surfaceId, isPinned],
    );
    return { ok: true, surfaceId, isPinned };
  });

  // Zero-token live refresh of a saved surface's SQL dataModel (recomputes derived chartRows too)
  app.post('/api/surfaces/:surfaceId/refresh', async (req, reply) => {
    const { surfaceId } = SurfaceIdParamSchema.parse(req.params);
    const res = await appDb.query<{
      surface_id: string;
      sql_text: string | null;
      components_json: A2uiComponent[];
      data_model_json: Record<string, unknown>;
      connection_id: string;
    }>(
      `SELECT s.surface_id, s.sql_text, s.components_json, s.data_model_json, c.connection_id
       FROM a2ui_surfaces s
       JOIN conversations c ON c.id = s.conversation_id
       WHERE s.surface_id = $1`,
      [surfaceId],
    );
    const row = res.rows[0];
    if (!row || !row.sql_text) {
      return reply.code(404).send({ error: 'Surface or saved SQL not found.' });
    }
    const conn = await getConnectionById(row.connection_id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found.' });

    try {
      const exec = await poolManager.executeReadOnlyQuery(
        conn.id,
        toPoolConfig(conn),
        row.sql_text,
        {
          maxRows: env.sqlMaxRows,
          timeoutMs: env.sqlStatementTimeoutMs,
        },
      );
      const recomputed = recomputeChartRows(row.components_json, row.data_model_json, exec.rows);
      const nextQuery: Record<string, unknown> = {
        rows: exec.rows,
        ...(recomputed ? { chartRows: recomputed.chartRows } : {}),
        ...(recomputed?.chartSource ? { chartSource: recomputed.chartSource } : {}),
        rowCount: exec.rowCount,
        executionMs: exec.executionMs,
        truncated: exec.truncated,
        ...(exec.stats ? { stats: exec.stats } : {}),
      };
      const nextDataModel: Record<string, unknown> = {
        ...row.data_model_json,
        query: nextQuery,
      };
      const updateMsg: A2uiServerMessage = {
        version: A2UI_PROTOCOL_VERSION,
        updateDataModel: {
          surfaceId,
          dataModel: nextDataModel,
        },
      };
      const updated = await appDb.query<{ updatedAt: string }>(
        `UPDATE a2ui_surfaces
         SET data_model_json = $2::jsonb, updated_at = NOW()
         WHERE surface_id = $1
         RETURNING updated_at AS "updatedAt"`,
        [surfaceId, JSON.stringify(nextDataModel)],
      );
      const updatedAt = updated.rows[0]?.updatedAt ?? new Date().toISOString();
      return { ok: true, surfaceId, dataModel: nextDataModel, updatedAt, message: updateMsg };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
