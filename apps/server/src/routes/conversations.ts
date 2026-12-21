import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { Effect } from 'effect';
import {
  deleteConversation,
  getConnectionById,
  getConversationById,
  insertConversation,
  listConversationMessages,
  listConversations,
  updateConversation,
} from '../db.js';
import { ConnectionNotFound, ConversationNotFound } from '../errors.js';
import { getDefaultModelForProvider, resolveProviderKeys } from '../llm/providers.js';
import { listConversationSurfaces } from '../repositories/surfaces.js';
import type { AppRuntime } from '../runtime.js';
import {
  ConnectionFilterQuerySchema,
  CreateConversationSchema,
  IdParamSchema,
  UpdateConversationSchema,
} from '../schemas.js';
import { runJson } from './run-request.js';

export async function registerConversationRoutes(app: FastifyInstance, runtime: AppRuntime) {
  app.get('/api/conversations', (req, reply) => {
    const { connectionId } = ConnectionFilterQuerySchema.parse(req.query);
    return runJson(
      reply,
      runtime,
      listConversations(connectionId).pipe(Effect.map((conversations) => ({ conversations }))),
    );
  });

  app.post('/api/conversations', (req, reply) => {
    const body = CreateConversationSchema.parse(req.body);
    return runJson(
      reply,
      runtime,
      Effect.gen(function* () {
        const conn = yield* getConnectionById(body.connectionId);
        if (!conn) return yield* new ConnectionNotFound({ id: body.connectionId });

        const keys = yield* resolveProviderKeys();
        const modelProvider = body.modelProvider ?? keys.defaultProvider;
        const modelName = body.modelName ?? getDefaultModelForProvider(modelProvider, keys);

        const conversation = yield* insertConversation({
          id: `conv_${crypto.randomUUID().slice(0, 12)}`,
          connectionId: conn.id,
          title: body.title ?? 'New chat',
          modelProvider,
          modelName,
        });
        return { conversation };
      }),
    );
  });

  app.get('/api/conversations/:id', (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    return runJson(
      reply,
      runtime,
      Effect.gen(function* () {
        const conversation = yield* getConversationById(id);
        if (!conversation) return yield* new ConversationNotFound({ id });

        const { messages, surfaces } = yield* Effect.all(
          {
            messages: listConversationMessages(id),
            surfaces: listConversationSurfaces(id),
          },
          { concurrency: 2 },
        );
        return { conversation, messages, surfaces };
      }),
    );
  });

  app.patch('/api/conversations/:id', (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    const body = UpdateConversationSchema.parse(req.body);
    return runJson(reply, runtime, updateConversation(id, body).pipe(Effect.as({ ok: true })));
  });

  app.delete('/api/conversations/:id', (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    return runJson(reply, runtime, deleteConversation(id).pipe(Effect.as({ ok: true })));
  });
}
