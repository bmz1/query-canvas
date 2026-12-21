import { Context, Data, Effect, Layer } from 'effect';
import type { QueryExecutionResult } from '@chat-with-db/db-core';
import { toPoolConfig, type StoredConnectionRow } from '../db.js';
import { AppConfig } from '../env.js';
import { ConnectionPools } from '../infrastructure/pools.js';

export class QueryFailed extends Data.TaggedError('QueryFailed')<{ message: string }> {}
export class QueryTimeout extends Data.TaggedError('QueryTimeout')<{ message: string }> {}

export class QueryExecutor extends Context.Service<
  QueryExecutor,
  {
    execute: (
      connection: StoredConnectionRow,
      sql: string,
    ) => Effect.Effect<QueryExecutionResult, QueryFailed | QueryTimeout>;
  }
>()('QueryExecutor') {}

export const queryLayer = Layer.effect(
  QueryExecutor,
  Effect.gen(function* () {
    const pool = yield* ConnectionPools;
    const env = yield* AppConfig;
    return QueryExecutor.of({
      execute: (connection, sql) =>
        Effect.tryPromise({
          try: (signal) =>
            pool.executeReadOnlyQuery(
              connection.id,
              toPoolConfig(connection, env.encryptionKey),
              sql,
              {
                signal,
                maxRows: env.sqlMaxRows,
                timeoutMs: env.sqlStatementTimeoutMs,
              },
            ),
          catch: (cause) => {
            const message = cause instanceof Error ? cause.message : 'Query execution failed';
            return (cause as { code?: string })?.code === '57014' ||
              /timed out|statement timeout/i.test(message)
              ? new QueryTimeout({
                  message: 'Query timed out. Try a narrower date range or fewer rows.',
                })
              : new QueryFailed({ message });
          },
        }).pipe(Effect.withSpan('Database.executeReadOnly')),
    });
  }),
);
