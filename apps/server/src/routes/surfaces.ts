import type { FastifyInstance } from 'fastify';
import { A2UI_PROTOCOL_VERSION, type A2uiServerMessage } from '@chat-with-db/a2ui-catalog';
import type { ConnectionPoolManager } from '@chat-with-db/db-core';
import { appDb, getConnectionById, toPoolConfig } from '../db.js';
import { env } from '../env.js';
import { PinSurfaceSchema, SurfaceIdParamSchema } from '../schemas.js';

export async function registerSurfaceRoutes(
  app: FastifyInstance,
  poolManager: ConnectionPoolManager,
) {
  app.get('/api/artifacts', async () => {
    const res = await appDb.query(`
      SELECT s.surface_id AS "surfaceId", s.conversation_id AS "conversationId",
             s.title, s.catalog_id AS "catalogId", s.root_id AS "rootId",
             s.components_json AS "components", s.data_model_json AS "dataModel",
             s.messages_json AS "messages", s.sql_text AS "sqlText",
             s.is_pinned AS "isPinned", s.updated_at AS "updatedAt",
             c.connection_id AS "connectionId", conn.name AS "connectionName", conn.color AS "connectionColor"
      FROM a2ui_surfaces s
      JOIN conversations c ON c.id = s.conversation_id
      JOIN connections conn ON conn.id = c.connection_id
      WHERE s.is_pinned = true
      ORDER BY s.updated_at DESC
    `);
    return { artifacts: res.rows };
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

  // Zero-token live refresh of a pinned surface's SQL dataModel
  app.post('/api/surfaces/:surfaceId/refresh', async (req, reply) => {
    const { surfaceId } = SurfaceIdParamSchema.parse(req.params);
    const res = await appDb.query<{
      surface_id: string;
      sql_text: string | null;
      data_model_json: Record<string, unknown>;
      connection_id: string;
    }>(
      `SELECT s.surface_id, s.sql_text, s.data_model_json, c.connection_id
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
      const nextDataModel: Record<string, unknown> = {
        ...row.data_model_json,
        query: {
          rows: exec.rows,
          rowCount: exec.rowCount,
          executionMs: exec.executionMs,
          truncated: exec.truncated,
        },
      };
      const updateMsg: A2uiServerMessage = {
        version: A2UI_PROTOCOL_VERSION,
        updateDataModel: {
          surfaceId,
          dataModel: nextDataModel,
        },
      };
      await appDb.query(
        `UPDATE a2ui_surfaces SET data_model_json = $2::jsonb, updated_at = NOW() WHERE surface_id = $1`,
        [surfaceId, JSON.stringify(nextDataModel)],
      );
      return { ok: true, surfaceId, dataModel: nextDataModel, message: updateMsg };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
