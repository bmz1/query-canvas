import { Context, Effect, Exit, Layer } from 'effect';
import { Pool, type PoolClient, type QueryResultRow } from 'pg';
import { AppConfig } from '../env.js';
import { metadata, StorageFailure } from '../workflows/metadata.js';

export class MetadataDb extends Context.Service<MetadataDb, Pool>()('MetadataDb') {}

export const metadataLive = Layer.effect(
  MetadataDb,
  Effect.gen(function* () {
    const config = yield* AppConfig;
    return yield* Effect.acquireRelease(
      Effect.sync(
        () =>
          new Pool({
            connectionString: config.appDatabaseUrl,
            max: 10,
            idleTimeoutMillis: 30_000,
            connectionTimeoutMillis: 5_000,
            statement_timeout: 30_000,
          }),
      ),
      (pool) => Effect.promise(() => pool.end()),
    );
  }),
);

// A transaction belongs to the calling fiber, never to the shared pool or layer.
const currentClient = Context.Reference<PoolClient | undefined>('TransactionClient', {
  defaultValue: () => undefined,
});

export function query<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]) {
  return Effect.gen(function* () {
    const client = (yield* currentClient) ?? (yield* MetadataDb);
    return yield* metadata(() => client.query<T>(sql, values));
  }).pipe(Effect.withSpan('Metadata.query'));
}

// Nested repository calls join the outer transaction. BEGIN and finalization
// cannot be interrupted. Only a client known to be idle can go back into the pool.
export function transaction<A, E, R>(
  program: Effect.Effect<A, E, R>,
): Effect.Effect<A, E | StorageFailure, R | MetadataDb> {
  return Effect.gen(function* () {
    if (yield* currentClient) return yield* program;
    const pool = yield* MetadataDb;
    return yield* Effect.acquireUseRelease(
      metadata(() => pool.connect()),
      (client) =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            yield* metadata(() => client.query('BEGIN'));
            const outcome = yield* Effect.exit(
              restore(Effect.provideService(program, currentClient, client)),
            );
            if (Exit.isFailure(outcome)) {
              yield* Effect.ignore(metadata(() => client.query('ROLLBACK')));
              return yield* Effect.failCause(outcome.cause);
            }
            const commit = yield* metadata(() => client.query('COMMIT'));
            if (commit.command !== 'COMMIT')
              return yield* new StorageFailure({ cause: new Error('Transaction rolled back') });
            return outcome.value;
          }),
        ),
      (client, exit) => Effect.sync(() => client.release(Exit.isFailure(exit))),
    );
  }).pipe(Effect.withSpan('Metadata.transaction'));
}
