import { expect, it } from '@effect/vitest';
import { Effect, Layer, Stream } from 'effect';
import { buildDeterministicSurface } from '@chat-with-db/a2ui-catalog';
import { normalizeRowsAndStats } from '@chat-with-db/db-core';
import { AgentFailure, type TurnResult } from '../agent/events.js';
import type { StoredConnectionRow } from '../db.js';
import { ProviderFailure } from '../llm/catalog.js';
import { ChatAgent, TurnStore, chatEvents, type AgentInput, type TurnInput } from './chat.js';
import { QueryExecutor, QueryTimeout } from './query.js';
import { AnalysisStore, refreshAnalysis, type SavedAnalysis } from './refresh.js';

const connection: StoredConnectionRow = {
  id: 'db',
  name: 'Demo',
  engine: 'postgres',
  color: 'blue',
  host: 'localhost',
  port: 5432,
  database_name: 'demo',
  username: 'reader',
  encrypted_password: '',
  ssl_mode: 'disable',
  privacy_mode: 'schema_only',
  is_sample: true,
  is_read_only_role: true,
  postgres_version: null,
  status: 'connected',
  last_synced_at: null,
  created_at: '',
};

const input: TurnInput = {
  connection,
  conversationId: 'thread',
  userPrompt: 'Revenue?',
  provider: 'gemini',
  model: 'fake',
};

const result = (factor: number) => ({
  ...normalizeRowsAndStats(
    [],
    [
      { region: 'West', revenue: 10 * factor },
      { region: 'East', revenue: 20 * factor },
    ],
  ),
  sql: 'SELECT region,revenue FROM orders',
  tables: ['orders'],
  rowCount: 2,
  executionMs: 4,
  truncated: false,
});

const initial = buildDeterministicSurface({
  ...result(1),
  title: 'Revenue',
  surfaceId: 's',
  viewMode: 'dashboard',
});

const row: SavedAnalysis = {
  surface_id: 's',
  connection_id: 'db',
  title: 'Revenue',
  sql_text: result(1).sql,
  revision: 'v1',
  data_model_json: initial.dataModel,
  components_json: initial.components,
};

const executor = Layer.succeed(QueryExecutor, { execute: () => Effect.succeed(result(10)) });

function store(saved: SavedAnalysis | undefined, revision?: string) {
  return Layer.succeed(AnalysisStore, {
    load: () => Effect.succeed(saved),
    connection: () => Effect.succeed(connection),
    save: (snapshot, expected) =>
      Effect.sync(() => {
        expect(expected).toBe('v1');
        expect(snapshot.messages[2]).toEqual(snapshot.message);
        return revision;
      }),
  });
}

it.effect('refreshes cards, rows and replayable frames as one snapshot', () =>
  Effect.gen(function* () {
    const refreshed = yield* refreshAnalysis('s').pipe(
      Effect.provide(Layer.merge(store(row, 'v2'), executor)),
    );
    expect(refreshed.components.find((c) => c.id === 'kpi_sum')).toMatchObject({ value: 300 });
    expect(refreshed.dataModel.query.rows).toEqual(result(10).rows);
    expect(refreshed.messages[1]).toMatchObject({
      updateComponents: { components: refreshed.components },
    });
    expect(refreshed.updatedAt).toBe('v2');
  }),
);

it.effect('distinguishes deletion, edit conflicts and query timeouts', () =>
  Effect.gen(function* () {
    const failed = Layer.succeed(QueryExecutor, {
      execute: () => Effect.fail(new QueryTimeout({ message: 'timeout' })),
    });
    for (const [data, query, tag] of [
      [store(undefined), executor, 'MissingAnalysis'],
      [store(row), executor, 'ConcurrentEdit'],
      [store(row), failed, 'QueryTimeout'],
    ] as const) {
      const failure = yield* refreshAnalysis('s').pipe(
        Effect.provide(Layer.merge(data, query)),
        Effect.flip,
      );
      expect(failure).toMatchObject({ _tag: tag });
    }
  }),
);

function chatLayer(
  run: (agentInput: AgentInput) => Effect.Effect<TurnResult, AgentFailure | ProviderFailure>,
  onComplete?: (completed: TurnResult) => void,
) {
  return Layer.mergeAll(
    Layer.succeed(TurnStore, {
      begin: () =>
        Effect.succeed({
          modelMessages: [],
          userMessageId: 'user',
          schema: [],
          semanticMetrics: [],
          lastSurface: null,
        }),
      complete: (_input, turnResult) =>
        Effect.sync(() => {
          onComplete?.(turnResult);
          return 'assistant_1';
        }),
    }),
    Layer.succeed(ChatAgent, { run }),
  );
}

it.effect('preserves ordered streamed events including the terminal event and persists once', () =>
  Effect.gen(function* () {
    const persisted: TurnResult[] = [];
    const fake = chatLayer(
      (agentInput) =>
        Effect.gen(function* () {
          const queryExec = yield* QueryExecutor;
          const data = yield* queryExec.execute(agentInput.connection, 'SELECT 1');
          for (let i = 0; i < 500; i++) {
            yield* agentInput.emit({ event: 'text_delta', data: { delta: String(i) } });
          }
          return {
            assistantNarrative: `rows:${data.rowCount}`,
            steps: [],
            renderedSurface: null,
          };
        }).pipe(Effect.provide(executor), Effect.orDie),
      (turnResult) => {
        persisted.push(turnResult);
      },
    );
    const events = yield* chatEvents(input).pipe(Stream.runCollect, Effect.provide(fake));
    expect(events).toHaveLength(501);
    expect(events[499]).toEqual({ event: 'text_delta', data: { delta: '499' } });
    expect(events.at(-1)).toEqual({
      event: 'done',
      data: {
        userMessageId: 'user',
        messageId: 'assistant_1',
        surfaceId: undefined,
        contentMarkdown: 'rows:2',
      },
    });
    expect(persisted).toHaveLength(1);
    expect(persisted[0]?.assistantNarrative).toBe('rows:2');
  }),
);

it.effect('propagates typed AgentFailure and ProviderFailure without persisting turn', () =>
  Effect.gen(function* () {
    let completed = 0;
    const agentFailed = chatLayer(
      () => Effect.fail(new AgentFailure({ message: 'model offline' })),
      () => {
        completed++;
      },
    );
    const agentError = yield* chatEvents(input).pipe(
      Stream.runDrain,
      Effect.flip,
      Effect.provide(agentFailed),
    );
    expect(agentError).toMatchObject({ _tag: 'AgentFailure', message: 'model offline' });

    const providerFailed = chatLayer(
      () => Effect.fail(new ProviderFailure({ status: 429, message: 'rate limited' })),
      () => {
        completed++;
      },
    );
    const providerError = yield* chatEvents(input).pipe(
      Stream.runDrain,
      Effect.flip,
      Effect.provide(providerFailed),
    );
    expect(providerError).toMatchObject({
      _tag: 'ProviderFailure',
      status: 429,
      message: 'rate limited',
    });
    expect(completed).toBe(0);
  }),
);

it.effect(
  'closing the event consumer interrupts both agent and in-flight query without persisting',
  () =>
    Effect.gen(function* () {
      let start!: () => void;
      const started = new Promise<void>((resolve) => {
        start = resolve;
      });
      let queryStopped = false;
      let agentStopped = false;
      let completed = 0;

      const waiting = Layer.succeed(QueryExecutor, {
        execute: () =>
          Effect.promise<never>(
            (signal) =>
              new Promise(() => {
                signal.addEventListener('abort', () => {
                  queryStopped = true;
                });
                start();
              }),
          ),
      });

      const fake = chatLayer(
        (agentInput) =>
          Effect.gen(function* () {
            const queryExec = yield* QueryExecutor;
            yield* agentInput.emit({
              event: 'agent_step',
              data: { id: 's1', label: 'Running', status: 'running' },
            });
            yield* Effect.onInterrupt(queryExec.execute(agentInput.connection, 'SELECT 1'), () =>
              Effect.sync(() => {
                agentStopped = true;
              }),
            );
            return { assistantNarrative: 'unreachable', steps: [], renderedSurface: null };
          }).pipe(Effect.provide(waiting), Effect.orDie),
        () => {
          completed++;
        },
      );

      const stream = chatEvents(input).pipe(Stream.take(1), Stream.runDrain, Effect.provide(fake));
      void started;
      yield* stream;
      expect(agentStopped).toBe(true);
      expect(queryStopped).toBe(true);
      expect(completed).toBe(0);
    }),
);
