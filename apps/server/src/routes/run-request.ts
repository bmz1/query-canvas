import type { FastifyReply } from 'fastify';
import { Effect, type ManagedRuntime } from 'effect';
import type {
  ConnectionNotFound,
  ConversationNotFound,
  HttpFailure,
  NotFound,
  ProviderRateLimited,
  ProviderUnavailable,
  SurfaceNotFound,
} from '../errors.js';
import type { StorageFailure } from '../db.js';
import type { QueryFailed, QueryTimeout } from '../workflows/query.js';
import type { MissingAnalysis, ConcurrentEdit } from '../workflows/refresh.js';
import type { ProviderFailure } from '../llm/catalog.js';

export type RequestError =
  | HttpFailure
  | StorageFailure
  | NotFound
  | ConnectionNotFound
  | ConversationNotFound
  | SurfaceNotFound
  | ProviderRateLimited
  | ProviderUnavailable
  | QueryFailed
  | QueryTimeout
  | MissingAnalysis
  | ConcurrentEdit
  | ProviderFailure;

export function errorResponse(error: RequestError): {
  status: number;
  body: Record<string, unknown>;
  headers?: Record<string, string>;
} {
  const { _tag: tag } = error;
  switch (tag) {
    case 'HttpFailure':
      return { status: error.status, body: error.body };
    case 'StorageFailure':
      return { status: 500, body: { error: 'Internal server error' } };
    case 'NotFound':
      return { status: 404, body: { error: error.message } };
    case 'ConnectionNotFound':
      return { status: 404, body: { error: 'Connection not found' } };
    case 'ConversationNotFound':
      return { status: 404, body: { error: 'Conversation not found' } };
    case 'SurfaceNotFound':
      return { status: 404, body: { error: 'Surface not found' } };
    case 'ProviderRateLimited':
      return {
        status: 429,
        body: { error: error.message },
        headers:
          error.retryAfterMs !== undefined
            ? { 'Retry-After': String(Math.max(1, Math.ceil(error.retryAfterMs / 1000))) }
            : undefined,
      };
    case 'ProviderUnavailable':
      return { status: 502, body: { error: error.message } };
    case 'ProviderFailure':
      return { status: error.status, body: { error: error.message } };
    case 'MissingAnalysis':
    case 'ConcurrentEdit':
    case 'QueryTimeout':
    case 'QueryFailed':
      return {
        status: { MissingAnalysis: 404, ConcurrentEdit: 409, QueryTimeout: 504, QueryFailed: 400 }[
          tag
        ],
        body: { ok: false, error: error.message },
      };
  }
}

// IncomingMessage 'close' can fire once the request body has been consumed.
// The outgoing response owns the entire request lifetime, including SSE.
export async function runRequest<A, E, R>(
  reply: FastifyReply,
  runtime: ManagedRuntime.ManagedRuntime<R, never>,
  program: Effect.Effect<A, E, R>,
) {
  const controller = new AbortController();
  const close = () => controller.abort();
  if (reply.raw.destroyed) return;
  reply.raw.once('close', close);
  const requestId = reply.request.id;
  const route = reply.request.routeOptions.url;
  try {
    return await runtime.runPromise(
      program.pipe(
        Effect.annotateLogs({ requestId, route }),
        Effect.withSpan('HTTP.request', {
          attributes: { requestId, route, method: reply.request.method },
        }),
      ),
      { signal: controller.signal },
    );
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    reply.raw.off('close', close);
  }
}

export async function runJson<A, R>(
  reply: FastifyReply,
  runtime: ManagedRuntime.ManagedRuntime<R, never>,
  program: Effect.Effect<A, RequestError, R>,
  status = 200,
) {
  const response = await runRequest(
    reply,
    runtime,
    program.pipe(
      Effect.match({
        onSuccess: (body): { status: number; body: unknown; headers?: Record<string, string> } => ({
          status,
          body,
        }),
        onFailure: (error) => {
          const { _tag: tag } = error;
          if (tag === 'StorageFailure') {
            reply.log.error(
              { failure: tag, code: (error.cause as { code?: string })?.code },
              'Metadata operation failed',
            );
          }
          return errorResponse(error);
        },
      }),
    ),
  );
  if (response) {
    if (response.headers) {
      for (const [key, value] of Object.entries(response.headers)) {
        reply.header(key, value);
      }
    }
    return reply.code(response.status).send(response.body);
  }
}
