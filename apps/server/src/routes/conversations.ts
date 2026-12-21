import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { appDb, getConnectionById } from '../db.js';
import { resolveProviderKeys } from '../llm/providers.js';
import {
  ConnectionFilterQuerySchema,
  CreateConversationSchema,
  IdParamSchema,
  UpdateConversationSchema,
} from '../schemas.js';

export async function registerConversationRoutes(app: FastifyInstance) {
  app.get('/api/conversations', async (req) => {
    const { connectionId } = ConnectionFilterQuerySchema.parse(req.query);
    const res = connectionId
      ? await appDb.query(
          `SELECT id, connection_id AS "connectionId", title, model_provider AS "modelProvider",
                  model_name AS "modelName", created_at AS "createdAt", updated_at AS "updatedAt"
           FROM conversations WHERE connection_id = $1 ORDER BY updated_at DESC`,
          [connectionId],
        )
      : await appDb.query(
          `SELECT id, connection_id AS "connectionId", title, model_provider AS "modelProvider",
                  model_name AS "modelName", created_at AS "createdAt", updated_at AS "updatedAt"
           FROM conversations ORDER BY updated_at DESC`,
        );
    return { conversations: res.rows };
  });

  app.post('/api/conversations', async (req, reply) => {
    const body = CreateConversationSchema.parse(req.body);
    const conn = await getConnectionById(body.connectionId);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });

    const keys = await resolveProviderKeys();
    const provider = body.modelProvider ?? keys.defaultProvider;
    const model =
      body.modelName ??
      (provider === 'gemini' ? keys.defaultGeminiModel : keys.defaultOpenRouterModel);

    const id = `conv_${crypto.randomUUID().slice(0, 12)}`;
    const res = await appDb.query(
      `INSERT INTO conversations (id, connection_id, title, model_provider, model_name)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, connection_id AS "connectionId", title, model_provider AS "modelProvider",
                 model_name AS "modelName", created_at AS "createdAt", updated_at AS "updatedAt"`,
      [id, conn.id, body.title ?? 'New chat', provider, model],
    );
    return { conversation: res.rows[0] };
  });

  app.get('/api/conversations/:id', async (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    const convRes = await appDb.query(
      `SELECT id, connection_id AS "connectionId", title, model_provider AS "modelProvider",
              model_name AS "modelName", created_at AS "createdAt", updated_at AS "updatedAt"
       FROM conversations WHERE id = $1`,
      [id],
    );
    const conversation = convRes.rows[0];
    if (!conversation) return reply.code(404).send({ error: 'Conversation not found' });

    const msgsRes = await appDb.query(
      `SELECT id, role, content_markdown AS "contentMarkdown",
              agent_steps_json AS "agentSteps", created_at AS "createdAt"
       FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC`,
      [id],
    );
    const surfRes = await appDb.query(
      `SELECT surface_id AS "surfaceId", message_id AS "messageId", catalog_id AS "catalogId",
              root_id AS "rootId", title, components_json AS "components",
              data_model_json AS "dataModel", messages_json AS "messages",
              sql_text AS "sqlText", is_pinned AS "isPinned", updated_at AS "updatedAt"
       FROM a2ui_surfaces WHERE conversation_id = $1 ORDER BY created_at ASC`,
      [id],
    );

    return { conversation, messages: msgsRes.rows, surfaces: surfRes.rows };
  });

  app.patch('/api/conversations/:id', async (req) => {
    const { id } = IdParamSchema.parse(req.params);
    const body = UpdateConversationSchema.parse(req.body);
    await appDb.query(
      `UPDATE conversations
       SET title = COALESCE($2, title),
           model_provider = COALESCE($3, model_provider),
           model_name = COALESCE($4, model_name),
           updated_at = NOW()
       WHERE id = $1`,
      [id, body.title ?? null, body.modelProvider ?? null, body.modelName ?? null],
    );
    return { ok: true };
  });

  app.delete('/api/conversations/:id', async (req) => {
    const { id } = IdParamSchema.parse(req.params);
    await appDb.query(`DELETE FROM conversations WHERE id = $1`, [id]);
    return { ok: true };
  });
}
