import {
  chat,
  maxIterations,
  type AnyTextAdapter,
  type ModelMessage,
  type StreamChunk,
} from '@tanstack/ai';
import { Effect, Stream } from 'effect';

/**
 * Isolated Effect ↔ TanStack AI adapter boundary.
 * Captures the current Effect context for Promise-based tool callbacks and binds
 * AbortController lifecycle to Effect fiber interruption.
 */
export const makeToolBridge = <R>(signal: AbortSignal) =>
  Effect.gen(function* () {
    const context = yield* Effect.context<R>();
    const run = Effect.runPromiseWith(context);
    return <A, E>(effect: Effect.Effect<A, E, R>): Promise<A> => run(effect, { signal });
  });

type ChatOptions = Parameters<typeof chat>[0];

export function streamTanStackChat<TBuildError, TStreamError, TChunkError, R1, R2>(params: {
  adapter: AnyTextAdapter;
  systemPrompts: string[];
  messages: ModelMessage[];
  maxSteps: number;
  threadId: string;
  runId: string;
  buildTools: (signal: AbortSignal) => Effect.Effect<ChatOptions['tools'], TBuildError, R1>;
  mapError: (cause: unknown) => TStreamError;
  onChunk: (chunk: StreamChunk) => Effect.Effect<void, TChunkError, R2>;
}) {
  return Effect.acquireUseRelease(
    Effect.sync(() => new AbortController()),
    (abortController) =>
      Effect.gen(function* () {
        const tools = yield* params.buildTools(abortController.signal);
        const iterable = chat({
          adapter: params.adapter,
          systemPrompts: params.systemPrompts,
          messages: params.messages,
          tools,
          agentLoopStrategy: maxIterations(params.maxSteps),
          threadId: params.threadId,
          runId: params.runId,
          abortController,
        });
        yield* Stream.fromAsyncIterable(iterable, params.mapError).pipe(
          Stream.runForEach(params.onChunk),
        );
      }),
    (abortController) => Effect.sync(() => abortController.abort()),
  ).pipe(Effect.withSpan('Agent.generateQuery'));
}
