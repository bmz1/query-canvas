import type { ServerResponse } from 'node:http';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { A2uiClientActionSchema } from '@chat-with-db/a2ui-catalog';
import { Effect, Stream, type ManagedRuntime } from 'effect';
import type { AppRuntime } from '../runtime.js';
import { ChatStreamSchema, ConversationIdParamSchema } from '../schemas.js';
import {
  chatEvents,
  prepareActionTurn,
  prepareStreamTurn,
  type TurnInput,
} from '../workflows/chat.js';
import { errorResponse, runRequest, type RequestError } from './run-request.js';

export type SseWritable = Pick<
  ServerResponse,
  'write' | 'once' | 'off' | 'writableEnded' | 'destroyed'
>;

export function writeSseEvent(raw: SseWritable, event: string, data: unknown) {
  return Effect.callback<void>((resume) => {
    if (raw.writableEnded || raw.destroyed) {
      resume(Effect.void);
      return;
    }
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    if (raw.write(payload)) {
      resume(Effect.void);
      return;
    }
    let settled = false;
    const cleanup = () => {
      raw.off('drain', finish);
      raw.off('close', finish);
      raw.off('error', finish);
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resume(Effect.void);
    };
    raw.once('drain', finish);
    raw.once('close', finish);
    raw.once('error', finish);
    return Effect.sync(cleanup);
  });
}

async function prepareAndStream<R>(
  req: FastifyRequest,
  reply: FastifyReply,
  runtime: ManagedRuntime.ManagedRuntime<R, never>,
  prepare: Effect.Effect<{ turn: TurnInput; corsOrigin: string }, RequestError, R>,
) {
  const prepared = await runRequest(
    reply,
    runtime,
    prepare.pipe(
      Effect.match({
        onSuccess: (value) => ({ ok: true as const, value }),
        onFailure: (error) => {
          const { _tag: tag } = error;
          if (tag === 'StorageFailure') {
            reply.log.error(
              { failure: tag, code: (error.cause as { code?: string })?.code },
              'Failed to load chat context',
            );
          }
          return { ok: false as const, response: errorResponse(error) };
        },
      }),
    ),
  );

  if (!prepared) return;
  if (!prepared.ok) {
    return reply.code(prepared.response.status).send(prepared.response.body);
  }

  return streamChatTurn({
    req,
    reply,
    runtime: runtime as AppRuntime,
    turn: prepared.value.turn,
    corsOrigin: prepared.value.corsOrigin,
  });
}

async function streamChatTurn(params: {
  req: FastifyRequest;
  reply: FastifyReply;
  runtime: AppRuntime;
  turn: TurnInput;
  corsOrigin: string;
}) {
  const { req, reply, runtime, turn, corsOrigin } = params;

  reply.hijack();
  reply.raw.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'Access-Control-Allow-Origin': req.headers.origin || corsOrigin,
  });

  let terminalSent = false;
  const send = (event: string, data: unknown) => {
    if (event === 'done' || event === 'error') {
      if (terminalSent) return Effect.void;
      terminalSent = true;
    }
    return writeSseEvent(reply.raw, event, data);
  };

  try {
    await runRequest(
      reply,
      runtime,
      chatEvents(turn).pipe(
        Stream.runForEach(({ event, data }) => send(event, data)),
        Effect.catchTags({
          StorageFailure: (error) => {
            req.log.error(
              { failure: 'StorageFailure', code: (error.cause as { code?: string })?.code },
              'Failed to persist chat turn',
            );
            return send('error', { message: 'Could not load or save chat context.' });
          },
          AgentFailure: (error) => send('error', { message: error.message }),
          ProviderFailure: (error) => send('error', { message: error.message }),
        }),
      ),
    );
  } catch (err) {
    if (!reply.raw.destroyed && !reply.raw.writableEnded && !terminalSent) {
      terminalSent = true;
      const message = err instanceof Error ? err.message : String(err);
      reply.raw.write(`event: error\ndata: ${JSON.stringify({ message })}\n\n`);
    }
  } finally {
    if (!reply.raw.writableEnded && !reply.raw.destroyed) reply.raw.end();
  }
}

export async function registerChatRoutes(app: FastifyInstance, runtime: AppRuntime) {
  app.post('/api/chat/:conversationId/stream', async (req, reply) => {
    const { conversationId } = ConversationIdParamSchema.parse(req.params);
    const body = ChatStreamSchema.parse(req.body);
    return prepareAndStream(req, reply, runtime, prepareStreamTurn(conversationId, body));
  });

  // Upward A2UI Action roundtrip (drill-down, follow-up, interactive filter)
  app.post('/api/chat/:conversationId/action', async (req, reply) => {
    const { conversationId } = ConversationIdParamSchema.parse(req.params);
    const parsed = A2uiClientActionSchema.parse(req.body);
    return prepareAndStream(req, reply, runtime, prepareActionTurn(conversationId, parsed.action));
  });
}
