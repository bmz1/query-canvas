import { expect, it } from '@effect/vitest';
import { Deferred, Effect, Fiber, Layer } from 'effect';
import type { Pool, PoolClient } from 'pg';
import { MetadataDb, query, transaction } from './metadata-db.js';

interface FakeDbState {
  queries: string[];
  released: Array<boolean | undefined>;
  connectCount: number;
  clientIds: number[];
}

function makeFakePool(options?: { failRollback?: boolean }) {
  const state: FakeDbState = { queries: [], released: [], connectCount: 0, clientIds: [] };
  const pool = {
    connect: async () => {
      state.connectCount++;
      const clientId = state.connectCount;
      const client = {
        query: async (sql: string) => {
          state.queries.push(sql);
          state.clientIds.push(clientId);
          if (sql === 'ROLLBACK' && options?.failRollback) {
            throw new Error('socket closed during rollback');
          }
          return { command: sql, rows: [], rowCount: 1 };
        },
        release: (destroy?: boolean) => {
          state.released.push(destroy);
        },
      };
      return client as unknown as PoolClient;
    },
    query: async (sql: string) => {
      state.queries.push(sql);
      return { command: sql, rows: [], rowCount: 1 };
    },
  } as unknown as Pool;

  return { layer: Layer.succeed(MetadataDb, pool), state };
}

it.effect('commits on success and returns the client to the pool', () =>
  Effect.gen(function* () {
    const { layer, state } = makeFakePool();
    const result = yield* transaction(
      Effect.gen(function* () {
        yield* query('INSERT 1');
        yield* query('INSERT 2');
        return 'ok';
      }),
    ).pipe(Effect.provide(layer));

    expect(result).toBe('ok');
    expect(state.connectCount).toBe(1);
    expect(state.queries).toEqual(['BEGIN', 'INSERT 1', 'INSERT 2', 'COMMIT']);
    expect(state.clientIds).toEqual([1, 1, 1, 1]);
    expect(state.released).toEqual([false]);
  }),
);

it.effect('rolls back on failure and discards the client', () =>
  Effect.gen(function* () {
    const { layer, state } = makeFakePool();
    const failure = yield* transaction(
      Effect.gen(function* () {
        yield* query('INSERT 1');
        return yield* Effect.fail('boom' as const);
      }),
    ).pipe(Effect.flip, Effect.provide(layer));

    expect(failure).toBe('boom');
    expect(state.queries).toEqual(['BEGIN', 'INSERT 1', 'ROLLBACK']);
    expect(state.released).toEqual([true]);
  }),
);

it.effect('preserves original failure and discards client when ROLLBACK itself fails', () =>
  Effect.gen(function* () {
    const { layer, state } = makeFakePool({ failRollback: true });
    const failure = yield* transaction(
      Effect.gen(function* () {
        yield* query('INSERT 1');
        return yield* Effect.fail('domain_error' as const);
      }),
    ).pipe(Effect.flip, Effect.provide(layer));

    expect(failure).toBe('domain_error');
    expect(state.queries).toEqual(['BEGIN', 'INSERT 1', 'ROLLBACK']);
    expect(state.released).toEqual([true]);
  }),
);

it.effect('rolls back and discards the client on fiber interruption', () =>
  Effect.gen(function* () {
    const { layer, state } = makeFakePool();
    const entered = yield* Deferred.make<void>();
    const fiber = yield* transaction(
      Effect.gen(function* () {
        yield* query('INSERT 1');
        yield* Deferred.succeed(entered, undefined);
        yield* Effect.never;
      }),
    ).pipe(Effect.provide(layer), Effect.forkChild);

    yield* Deferred.await(entered);
    yield* Fiber.interrupt(fiber);
    expect(state.queries).toEqual(['BEGIN', 'INSERT 1', 'ROLLBACK']);
    expect(state.released).toEqual([true]);
  }),
);

it.effect('nested transaction calls share the outer checked-out client', () =>
  Effect.gen(function* () {
    const { layer, state } = makeFakePool();
    yield* transaction(
      Effect.gen(function* () {
        yield* query('OUTER');
        yield* transaction(query('INNER'));
      }),
    ).pipe(Effect.provide(layer));

    expect(state.connectCount).toBe(1);
    expect(state.queries).toEqual(['BEGIN', 'OUTER', 'INNER', 'COMMIT']);
    expect(state.clientIds).toEqual([1, 1, 1, 1]);
    expect(state.released).toEqual([false]);
  }),
);
