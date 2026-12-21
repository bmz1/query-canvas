import { randomUUID } from 'node:crypto';
import { Effect } from 'effect';
import type { z } from 'zod';
import {
  diffSchemas,
  parseConnectionUri,
  testDatabaseConnection,
  type DatabaseConnectionConfig,
  type DiscoveredObject,
} from '@chat-with-db/db-core';
import { buildSchemaAwareStarters } from '../agent/prompts.js';
import {
  getConnectionById,
  loadStoredSchema,
  saveDiscoveredSchema,
  transaction,
  toPoolConfig,
  type StoredConnectionRow,
} from '../db.js';
import { AppConfig } from '../env.js';
import { HttpFailure } from '../errors.js';
import { ConnectionPools } from '../infrastructure/pools.js';
import * as store from '../repositories/connections.js';
import { recordQuery } from '../repositories/query-logs.js';
import {
  sanitizeConnection,
  type ConnectionInputSchema,
  type TestConnectionSchema,
  type UpdateConnectionSchema,
  type SchemaCurationSchema,
  type PreviewTableSchema,
  type ExecuteQuerySchema,
} from '../schemas.js';
import { encryptSecret } from '../vault.js';
import { QueryExecutor } from './query.js';

type Registration = z.output<typeof ConnectionInputSchema>;

function defaultPort(engine: Registration['engine'], sslMode: Registration['sslMode']) {
  if (engine === 'postgres') return 5432;
  return sslMode === 'disable' ? 8123 : 8443;
}

function withTemporaryProbePool<A, E, R>(use: (probeId: string) => Effect.Effect<A, E, R>) {
  return Effect.gen(function* () {
    const pools = yield* ConnectionPools;
    return yield* Effect.acquireUseRelease(
      Effect.sync(() => `probe_${randomUUID()}`),
      use,
      (probeId) => Effect.promise(() => pools.evict(probeId)),
    );
  });
}

const missing = () => new HttpFailure({ status: 404, body: { error: 'Connection not found' } });
const invalid = (error: string) => new HttpFailure({ status: 400, body: { error } });
const detail = (e: unknown) => (e instanceof Error ? e.message : 'Database operation failed');

export function parseUri(uri: string) {
  return Effect.try({
    try: () => ({ ok: true, config: parseConnectionUri(uri) }),
    catch: (cause) => new HttpFailure({ status: 400, body: { ok: false, error: detail(cause) } }),
  });
}

const requireConnection = Effect.fn('Connections.lookup')(function* (id: string) {
  const row = yield* getConnectionById(id);
  if (!row) return yield* missing();
  return row;
});

export const testConnection = Effect.fn('Connections.test')(function* (
  body: z.output<typeof TestConnectionSchema>,
) {
  const config = yield* AppConfig;
  let cfg: DatabaseConnectionConfig;
  if (body.connectionId) {
    const row = yield* getConnectionById(body.connectionId);
    if (!row) return { ok: false, latencyMs: 0, error: 'Connection not found.' };
    cfg = toPoolConfig(row, config.encryptionKey);
  } else {
    const engine = body.engine ?? 'postgres';
    const sslMode = body.sslMode ?? 'disable';
    const defaultDb = engine === 'clickhouse' ? 'default' : 'postgres';
    cfg = {
      engine,
      sslMode,
      host: body.host || 'localhost',
      port: body.port || defaultPort(engine, sslMode),
      database: body.database || defaultDb,
      username: body.username || defaultDb,
      password: body.password || '',
    };
  }
  return yield* Effect.promise((signal) => testDatabaseConnection(cfg, signal)).pipe(
    Effect.timeout('15 seconds'),
    Effect.catchTag('TimeoutError', () =>
      Effect.succeed({ ok: false, latencyMs: 15000, error: 'Connection test timed out.' }),
    ),
  );
});

function summary(objects: DiscoveredObject[]) {
  return {
    schemas: [...new Set(objects.map((o) => o.schemaName))].sort(),
    objects,
    relationshipCount: objects.reduce(
      (count, o) => count + o.columns.filter((c) => c.isForeignKey).length,
      0,
    ),
  };
}

function sanitize(row: StoredConnectionRow, objects: DiscoveredObject[]) {
  return sanitizeConnection(row, objects.filter((o) => o.isIncluded).length);
}

export const listConnections = Effect.gen(function* () {
  const { rows } = yield* store.listRows;
  return { connections: rows.map((r) => sanitizeConnection(r, Number(r.table_count))) };
});

export const discover = Effect.fn('Connections.discover')(function* (
  id: string,
  cfg: DatabaseConnectionConfig,
  profileSamples: boolean,
) {
  const pools = yield* ConnectionPools;
  return yield* Effect.tryPromise({
    try: (signal) => pools.discover(id, cfg, { profileSamples, signal }),
    catch: (cause) => invalid(detail(cause)),
  }).pipe(
    Effect.timeout('45 seconds'),
    Effect.catchTag('TimeoutError', () =>
      Effect.fail(new HttpFailure({ status: 504, body: { error: 'Schema discovery timed out.' } })),
    ),
  );
});

const existingSample = Effect.fn('Connections.existingSample')(function* (
  existing: StoredConnectionRow,
) {
  const objects = yield* loadStoredSchema(existing.id);
  return { connection: sanitize(existing, objects), schema: summary(objects), alreadyExists: true };
});

export const register = Effect.fn('Connections.register')(function* (
  input: Registration,
  sample = false,
) {
  const config = yield* AppConfig;
  const id = sample ? 'conn_sample_northstar' : `conn_${randomUUID()}`;
  const port = input.port ?? defaultPort(input.engine, input.sslMode);
  const cfg: DatabaseConnectionConfig = {
    engine: input.engine,
    host: input.host,
    port,
    database: input.database,
    username: input.username,
    password: input.password,
    sslMode: input.sslMode,
  };
  // Isolate concurrent sample registrations. A failed or interrupted probe must
  // never evict a live connection with the same deterministic sample ID.
  const { schema, audit } = yield* withTemporaryProbePool((probe) =>
    discover(probe, cfg, input.privacyMode === 'sample_rows' && input.profileSamples),
  ).pipe(
    Effect.mapError((error) =>
      sample && error.status === 400
        ? invalid(
            `Could not connect to sample Postgres on port ${port}. Run "docker compose up -d" first.`,
          )
        : error,
    ),
  );
  const password = encryptSecret(input.password, config.encryptionKey);
  return yield* transaction(
    Effect.gen(function* () {
      const inserted = yield* store.insertConnection(
        id,
        { ...input, port },
        password,
        sample,
        audit,
      );
      if (sample && inserted.rowCount === 0)
        return yield* existingSample(yield* requireConnection(id));
      yield* saveDiscoveredSchema(id, schema);
      const saved = yield* requireConnection(id);
      return { connection: sanitize(saved, schema.objects), schema, audit };
    }),
  );
});

export const registerSample = Effect.fn('Connections.sample')(function* () {
  const existing = (yield* store.sampleRow).rows[0];
  if (existing) return yield* existingSample(existing);
  const config = yield* AppConfig;
  return yield* register(
    {
      name: 'Northstar Cloud (Sample)',
      color: '#10b981',
      engine: 'postgres',
      host: '127.0.0.1',
      port: config.samplePgPort,
      database: 'northstar_analytics',
      username: 'sample_ro',
      password: config.sampleRoPassword,
      sslMode: 'disable',
      privacyMode: 'schema_only',
      profileSamples: false,
    },
    true,
  );
});

export const updateConnection = Effect.fn('Connections.update')(function* (
  id: string,
  body: z.output<typeof UpdateConnectionSchema>,
) {
  const row = (yield* store.updateRow(id, body)).rows[0];
  if (!row) return yield* missing();
  return { connection: sanitize(row, yield* loadStoredSchema(id)) };
});

export const removeConnection = Effect.fn('Connections.remove')(function* (id: string) {
  const pools = yield* ConnectionPools;
  yield* store.deleteRow(id).pipe(Effect.ensuring(Effect.promise(() => pools.evict(id))));
  return { ok: true };
});

export const schemaFor = Effect.fn('Connections.schema')(function* (id: string) {
  yield* requireConnection(id);
  return summary(yield* loadStoredSchema(id));
});

export const starters = Effect.fn('Connections.starters')(function* (id: string) {
  return { starters: buildSchemaAwareStarters((yield* schemaFor(id)).objects) };
});

export const curate = Effect.fn('Connections.curate')(function* (
  id: string,
  body: z.output<typeof SchemaCurationSchema>,
) {
  yield* requireConnection(id);
  yield* transaction(store.writeCuration(id, body));
  return { ok: true, objects: yield* loadStoredSchema(id) };
});

export const sync = Effect.fn('Connections.sync')(function* (id: string) {
  const config = yield* AppConfig;
  const row = yield* requireConnection(id);
  const { schema, audit } = yield* discover(
    id,
    toPoolConfig(row, config.encryptionKey),
    row.privacy_mode === 'sample_rows',
  );
  return yield* transaction(
    Effect.gen(function* () {
      const previous = yield* loadStoredSchema(id);
      yield* store.updateAudit(id, audit);
      yield* saveDiscoveredSchema(id, schema);
      const objects = yield* loadStoredSchema(id);
      return { diff: diffSchemas(previous, schema.objects), schema: { ...schema, objects }, audit };
    }),
  );
});

export const preview = Effect.fn('Connections.preview')(function* (
  id: string,
  body: z.output<typeof PreviewTableSchema>,
) {
  const row = yield* requireConnection(id);
  const config = yield* AppConfig;
  const pools = yield* ConnectionPools;
  return yield* Effect.tryPromise({
    try: (signal) =>
      pools.previewTable(
        id,
        toPoolConfig(row, config.encryptionKey),
        body.schemaName,
        body.tableName,
        body.limit,
        signal,
      ),
    catch: (cause) => invalid(detail(cause)),
  });
});

export const executeManual = Effect.fn('Connections.executeManual')(function* (
  body: z.output<typeof ExecuteQuerySchema>,
) {
  const row = yield* requireConnection(body.connectionId);
  const executor = yield* QueryExecutor;
  const log = { id: `q_${randomUUID()}`, connectionId: row.id };
  const result = yield* executor.execute(row, body.sql).pipe(
    Effect.tapError((error) => recordQuery({ ...log, sql: body.sql, error: error.message })),
    Effect.catchTags({
      QueryTimeout: (error) =>
        Effect.fail(new HttpFailure({ status: 504, body: { error: error.message } })),
      QueryFailed: (error) => Effect.fail(invalid(error.message)),
    }),
  );
  yield* recordQuery({
    ...log,
    sql: result.sql,
    executionMs: result.executionMs,
    rowCount: result.rowCount,
  });
  return result;
});
