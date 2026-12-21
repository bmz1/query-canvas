import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { A2uiClientActionSchema } from '@chat-with-db/a2ui-catalog';
import type { ConnectionPoolManager } from '@chat-with-db/db-core';
import { runChatTurn } from '../agent/orchestrator.js';
import { appDb, getConnectionById, type StoredConnectionRow } from '../db.js';
import { env } from '../env.js';
import { resolveProviderKeys } from '../llm/providers.js';
import type { LlmProviderId } from '../llm/types.js';
import { ChatStreamSchema, ConversationIdParamSchema } from '../schemas.js';

interface ConversationRow {
  id: string;
  connection_id: string;
  model_provider: LlmProviderId;
  model_name: string;
}

type ConversationContext =
  | { ok: false; error: string; status: 404 }
  | { ok: true; conv: ConversationRow; conn: StoredConnectionRow };

async function loadConversationContext(conversationId: string): Promise<ConversationContext> {
  const convRes = await appDb.query<ConversationRow>(
    `SELECT id, connection_id, model_provider, model_name FROM conversations WHERE id = $1`,
    [conversationId],
  );
  const conv = convRes.rows[0];
  if (!conv) return { ok: false, error: 'Conversation not found', status: 404 };

  const conn = await getConnectionById(conv.connection_id);
  if (!conn) return { ok: false, error: 'Connected database no longer exists', status: 404 };

  return { ok: true, conv, conn };
}

async function streamChatTurn(params: {
  req: FastifyRequest;
  reply: FastifyReply;
  conversationId: string;
  connection: StoredConnectionRow;
  userPrompt: string;
  provider: LlmProviderId;
  model: string;
  poolManager: ConnectionPoolManager;
  targetSurfaceId?: string;
}) {
  const { req, reply, ...turnParams } = params;

  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'Access-Control-Allow-Origin': req.headers.origin || env.corsOrigin,
  });

  const controller = new AbortController();
  req.raw.on('close', () => controller.abort());

  const send = (event: string, data: unknown) => {
    if (reply.raw.writableEnded) return;
    reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  try {
    await runChatTurn({
      ...turnParams,
      emitter: { send },
      signal: controller.signal,
    });
  } catch (err) {
    if (!controller.signal.aborted) {
      send('error', { message: err instanceof Error ? err.message : String(err) });
    }
  } finally {
    if (!reply.raw.writableEnded) reply.raw.end();
  }
}

export async function registerChatRoutes(app: FastifyInstance, poolManager: ConnectionPoolManager) {
  app.post('/api/chat/:conversationId/stream', async (req, reply) => {
    const { conversationId } = ConversationIdParamSchema.parse(req.params);
    const body = ChatStreamSchema.parse(req.body);

    const ctx = await loadConversationContext(conversationId);
    if (!ctx.ok) return reply.code(ctx.status).send({ error: ctx.error });

    const keys = await resolveProviderKeys();
    const provider = body.provider ?? ctx.conv.model_provider ?? keys.defaultProvider;
    const model =
      body.model ??
      ctx.conv.model_name ??
      (provider === 'gemini' ? keys.defaultGeminiModel : keys.defaultOpenRouterModel);

    await streamChatTurn({
      req,
      reply,
      conversationId,
      connection: ctx.conn,
      userPrompt: body.prompt,
      provider,
      model,
      poolManager,
      targetSurfaceId: body.targetSurfaceId,
    });
  });

  // Upward A2UI Action roundtrip (drill-down, follow-up, interactive filter)
  app.post('/api/chat/:conversationId/action', async (req, reply) => {
    const { conversationId } = ConversationIdParamSchema.parse(req.params);
    const parsed = A2uiClientActionSchema.parse(req.body);
    const { surfaceId, name, context } = parsed.action;

    const ctx = await loadConversationContext(conversationId);
    if (!ctx.ok) return reply.code(ctx.status).send({ error: ctx.error });

    let derivedPrompt = '';
    if (name === 'follow_up' && typeof context.prompt === 'string') {
      derivedPrompt = context.prompt;
    } else if (name === 'drill_down') {
      const dim = typeof context.dimension === 'string' ? context.dimension : 'category';
      const val = context.value !== undefined ? String(context.value) : '';
      derivedPrompt = val
        ? `Drill down into records where ${dim} = "${val}". Show key KPIs, trend or breakdown, and top rows.`
        : `Break down the previous result further by ${dim}.`;
    } else {
      derivedPrompt = `User triggered UI action "${name}" on surface ${surfaceId} with context ${JSON.stringify(context)}. Update the view accordingly.`;
    }

    await streamChatTurn({
      req,
      reply,
      conversationId,
      connection: ctx.conn,
      userPrompt: derivedPrompt,
      provider: ctx.conv.model_provider,
      model: ctx.conv.model_name,
      poolManager,
    });
  });
}
