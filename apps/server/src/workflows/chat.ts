import crypto from 'node:crypto';
import { Context, Effect, Layer, Queue, Stream } from 'effect';
import type { ModelMessage } from '@tanstack/ai';
import type { DiscoveredObject } from '@chat-with-db/db-core';
import type { z } from 'zod';
import {
  getConnectionById,
  getConversationRow,
  insertAssistantMessage,
  insertUserMessage,
  loadRecentHistory,
  loadSemanticMetrics,
  loadStoredSchema,
  touchConversationAfterTurn,
  transaction,
  type MetadataDb,
  type SemanticMetricRecord,
  type StorageFailure,
  type StoredConnectionRow,
} from '../db.js';
import { AppConfig } from '../env.js';
import { ConversationNotFound, HttpFailure, NotFound } from '../errors.js';
import {
  getDefaultModelForProvider,
  resolveProviderKeys,
  type ProviderFailure,
  type ProviderService,
} from '../llm/providers.js';
import type { LlmProviderId } from '../llm/types.js';
import { runChatTurn } from '../agent/orchestrator.js';
import { actionPrompt } from '../agent/privacy.js';
import type { AgentFailure, Emit, TurnEvent, TurnResult } from '../agent/events.js';
import {
  getLatestConversationSurface,
  upsertRenderedSurface,
  type LatestConversationSurface,
} from '../repositories/surfaces.js';
import type { ChatStreamSchema } from '../schemas.js';
import type { QueryExecutor } from './query.js';

export type { TurnEvent } from '../agent/events.js';

export interface TurnInput {
  conversationId: string;
  connection: StoredConnectionRow;
  userPrompt: string;
  provider: LlmProviderId;
  model: string;
  targetSurfaceId?: string;
}

export interface TurnContext {
  userMessageId: string;
  modelMessages: ModelMessage[];
  schema: DiscoveredObject[];
  semanticMetrics: SemanticMetricRecord[];
  lastSurface: LatestConversationSurface | null;
}

export interface AgentInput extends TurnInput, TurnContext {
  emit: Emit;
}

export class TurnStore extends Context.Service<
  TurnStore,
  {
    begin: (input: TurnInput) => Effect.Effect<TurnContext, StorageFailure>;
    complete: (input: TurnInput, result: TurnResult) => Effect.Effect<string, StorageFailure>;
  }
>()('TurnStore') {}

type ChatError = StorageFailure | AgentFailure | ProviderFailure;
export class ChatAgent extends Context.Service<
  ChatAgent,
  {
    run: (input: AgentInput) => Effect.Effect<TurnResult, ChatError>;
  }
>()('ChatAgent') {}

const loadConversationAndConnection = Effect.fn('Chat.loadConversation')(function* (
  conversationId: string,
) {
  const conv = yield* getConversationRow(conversationId);
  if (!conv) return yield* new ConversationNotFound({ id: conversationId });

  const conn = yield* getConnectionById(conv.connection_id);
  if (!conn) return yield* new NotFound({ message: 'Connected database no longer exists' });

  return { conv, conn };
});

export const prepareStreamTurn = Effect.fn('Chat.prepareStream')(function* (
  conversationId: string,
  body: z.output<typeof ChatStreamSchema>,
) {
  const { conv, conn } = yield* loadConversationAndConnection(conversationId);
  const keys = yield* resolveProviderKeys();
  const config = yield* AppConfig;
  const provider = body.provider ?? conv.model_provider ?? keys.defaultProvider;
  const model = body.model ?? conv.model_name ?? getDefaultModelForProvider(provider, keys);
  return {
    turn: {
      conversationId,
      connection: conn,
      userPrompt: body.prompt,
      provider,
      model,
      targetSurfaceId: body.targetSurfaceId,
    } satisfies TurnInput,
    corsOrigin: config.corsOrigin,
  };
});

export const prepareActionTurn = Effect.fn('Chat.prepareAction')(function* (
  conversationId: string,
  action: { name: string; context: Record<string, unknown> },
) {
  const { conv, conn } = yield* loadConversationAndConnection(conversationId);
  const derivedPrompt = actionPrompt(conn.privacy_mode, action.name, action.context);
  if (!derivedPrompt) {
    return yield* new HttpFailure({
      status: 400,
      body: {
        error:
          'Schema-only mode keeps selected values local. Enable sample rows to share the selection with AI.',
      },
    });
  }
  const config = yield* AppConfig;
  return {
    turn: {
      conversationId,
      connection: conn,
      userPrompt: derivedPrompt,
      provider: conv.model_provider,
      model: conv.model_name,
    } satisfies TurnInput,
    corsOrigin: config.corsOrigin,
  };
});

const begin = Effect.fn('Chat.loadContext')(function* ({
  conversationId,
  connection,
  userPrompt,
}: TurnInput) {
  const userMessageId = 'msg_' + crypto.randomUUID();
  yield* insertUserMessage({
    id: userMessageId,
    conversationId,
    content: userPrompt,
    privacyMode: connection.privacy_mode,
  });
  const context = yield* Effect.all(
    {
      schema: loadStoredSchema(connection.id),
      semanticMetrics: loadSemanticMetrics(connection.id),
      modelMessages: loadRecentHistory(conversationId, connection.privacy_mode, userMessageId).pipe(
        Effect.map((history): ModelMessage[] => [
          ...history,
          { role: 'user', content: userPrompt },
        ]),
      ),
      lastSurface: getLatestConversationSurface(conversationId),
    },
    { concurrency: 4 },
  );
  return { userMessageId, ...context };
});

const complete = Effect.fn('Chat.persistTurn')(function* (input: TurnInput, result: TurnResult) {
  const { conversationId, userPrompt, connection } = input;
  const { assistantNarrative, steps, renderedSurface } = result;
  const assistantMsgId = 'msg_' + crypto.randomUUID();
  yield* transaction(
    Effect.gen(function* () {
      yield* insertAssistantMessage({
        id: assistantMsgId,
        conversationId,
        content: assistantNarrative,
        steps,
        privacyMode: connection.privacy_mode,
      });

      if (renderedSurface) {
        yield* upsertRenderedSurface({
          rowId: `srow_${crypto.randomUUID()}`,
          conversationId,
          messageId: assistantMsgId,
          surface: renderedSurface,
        });
      }

      yield* touchConversationAfterTurn(
        conversationId,
        (renderedSurface?.title || userPrompt.slice(0, 48)).trim(),
      );
    }),
  );
  return assistantMsgId;
});

export const chatLive = Layer.merge(
  Layer.effect(
    TurnStore,
    Effect.gen(function* () {
      const db = yield* Effect.context<MetadataDb>();
      return {
        begin: (input) => begin(input).pipe(Effect.provideContext(db)),
        complete: (input, result) => complete(input, result).pipe(Effect.provideContext(db)),
      };
    }),
  ),
  Layer.effect(
    ChatAgent,
    Effect.gen(function* () {
      const services = yield* Effect.context<MetadataDb | QueryExecutor | ProviderService>();
      return { run: (input) => runChatTurn(input).pipe(Effect.provideContext(services)) };
    }),
  ),
);

export function chatEvents(input: TurnInput) {
  return Stream.callback<TurnEvent, ChatError, TurnStore | ChatAgent>(
    (queue) =>
      Effect.gen(function* () {
        const store = yield* TurnStore;
        const agent = yield* ChatAgent;
        const context = yield* store.begin(input);
        const result = yield* agent.run({
          ...input,
          ...context,
          emit: (event) => Queue.offer(queue, event).pipe(Effect.asVoid),
        });
        const messageId = yield* store.complete(input, result);
        yield* Queue.offer(queue, {
          event: 'done',
          data: {
            userMessageId: context.userMessageId,
            messageId,
            surfaceId: result.renderedSurface?.surfaceId,
            contentMarkdown: result.assistantNarrative,
          },
        });
        yield* Queue.end(queue);
      }).pipe(Effect.withSpan('Chat.runTurn')),
    { bufferSize: 16, strategy: 'suspend' },
  );
}
