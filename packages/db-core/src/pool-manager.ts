import pg from 'pg';
import type { QueryColumnMeta } from '@chat-with-db/a2ui-catalog';
import {
  discoverClickHouseSchema,
  executeClickHouseReadOnlyQuery,
  testClickHouseConnection,
} from './clickhouse.js';
import { auditPrivileges, discoverSchema } from './introspector.js';
import { validateReadOnlySql } from './sql-guard.js';
import { normalizeRowsAndStats } from './stats.js';
import {
  quoteIdent,
  type DatabaseConnectionConfig,
  type DiscoveredSchema,
  type PostgresConnectionConfig,
  type PrivilegeAudit,
} from './types.js';

const { Pool } = pg;

export interface QueryExecutionResult {
  sql: string;
  columns: QueryColumnMeta[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  executionMs: number;
  tables: string[];
  stats?: {
    rowsRead?: number;
    bytesRead?: number;
    elapsedSec?: number;
  };
}

export interface ConnectionTestResult {
  ok: boolean;
  latencyMs: number;
  audit?: PrivilegeAudit;
  error?: string;
}

function toSslOption(sslMode: PostgresConnectionConfig['sslMode']) {
  if (sslMode === 'disable') return false;
  if (sslMode === 'verify-full') return { rejectUnauthorized: true };
  return { rejectUnauthorized: false };
}

function buildPoolConfig(
  cfg: PostgresConnectionConfig,
  connectionTimeoutMillis = 7000,
): pg.PoolConfig {
  return {
    host: cfg.host,
    port: cfg.port,
    database: cfg.database,
    user: cfg.username,
    password: cfg.password,
    ssl: toSslOption(cfg.sslMode),
    max: 5,
    idleTimeoutMillis: 60_000,
    connectionTimeoutMillis,
  };
}

// Cancelling a checked-out client must destroy the socket, never return an
// interrupted transaction to another request. A queued checkout is still bounded
// by connectionTimeoutMillis and immediately released if its caller disconnected.
async function withClient<A>(
  pool: pg.Pool,
  signal: AbortSignal | undefined,
  run: (client: pg.PoolClient) => Promise<A>,
): Promise<A> {
  signal?.throwIfAborted();
  const client = await pool.connect();
  let discarded = false;
  const discard = () => {
    discarded = true;
    client.release(true);
  };
  signal?.addEventListener('abort', discard, { once: true });
  try {
    signal?.throwIfAborted();
    const result = await run(client);
    signal?.throwIfAborted();
    return result;
  } catch (err) {
    signal?.throwIfAborted();
    throw err;
  } finally {
    signal?.removeEventListener('abort', discard);
    if (!discarded) client.release();
  }
}

async function readOnly<A>(
  pool: pg.Pool,
  signal: AbortSignal | undefined,
  timeoutMs: number,
  run: (client: pg.PoolClient) => Promise<A>,
): Promise<A> {
  return withClient(pool, signal, async (client) => {
    await client.query('BEGIN READ ONLY');
    try {
      await client.query(
        `SET LOCAL statement_timeout = '${Math.max(500, Math.min(timeoutMs, 60_000))}'`,
      );
      await client.query("SET LOCAL lock_timeout = '3000'");
      return await run(client);
    } finally {
      if (!signal?.aborted) await client.query('ROLLBACK');
    }
  });
}

export async function testPostgresConnection(
  cfg: PostgresConnectionConfig,
  signal?: AbortSignal,
): Promise<ConnectionTestResult> {
  const pool = new Pool(buildPoolConfig(cfg, 5000));
  const started = performance.now();
  try {
    return await readOnly(pool, signal, 5000, async (client) => {
      await client.query('SELECT 1');
      const latencyMs = Math.round(performance.now() - started);
      const audit = await auditPrivileges(client);
      return { ok: true, latencyMs, audit };
    });
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - started),
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    await pool.end().catch(() => {});
  }
}

export function testDatabaseConnection(
  cfg: DatabaseConnectionConfig,
  signal?: AbortSignal,
): Promise<ConnectionTestResult> {
  if (cfg.engine === 'clickhouse') {
    return testClickHouseConnection(cfg, signal);
  }
  return testPostgresConnection(cfg, signal);
}

export class ConnectionPoolManager {
  private pools = new Map<string, pg.Pool>();

  getPool(connectionId: string, cfg: PostgresConnectionConfig): pg.Pool {
    const existing = this.pools.get(connectionId);
    if (existing) return existing;
    const pool = new Pool(buildPoolConfig(cfg));
    this.pools.set(connectionId, pool);
    return pool;
  }

  async evict(connectionId: string): Promise<void> {
    const pool = this.pools.get(connectionId);
    if (pool) {
      this.pools.delete(connectionId);
      await pool.end().catch(() => {});
    }
  }

  async closeAll(): Promise<void> {
    const all = Array.from(this.pools.values());
    this.pools.clear();
    await Promise.allSettled(all.map((p) => p.end()));
  }

  async discover(
    connectionId: string,
    cfg: DatabaseConnectionConfig,
    options: { profileSamples?: boolean; signal?: AbortSignal } = {},
  ): Promise<{ schema: DiscoveredSchema; audit: PrivilegeAudit }> {
    if (cfg.engine === 'clickhouse') {
      return discoverClickHouseSchema(cfg, options);
    }
    return readOnly(this.getPool(connectionId, cfg), options.signal, 10_000, async (client) => {
      const audit = await auditPrivileges(client);
      const schema = await discoverSchema(client, options);
      return { schema, audit };
    });
  }

  async executeReadOnlyQuery(
    connectionId: string,
    cfg: DatabaseConnectionConfig,
    rawSql: string,
    options: { signal?: AbortSignal; maxRows?: number; timeoutMs?: number } = {},
  ): Promise<QueryExecutionResult> {
    const { signal } = options;
    signal?.throwIfAborted();
    if (cfg.engine === 'clickhouse') {
      return executeClickHouseReadOnlyQuery(cfg, rawSql, options);
    }
    const maxRows = options.maxRows ?? 1000;
    const timeoutMs = options.timeoutMs ?? 10_000;
    const check = validateReadOnlySql(rawSql, maxRows);
    if (!check.valid || !check.sanitizedSql) {
      throw new Error(check.reason ?? 'SQL query failed read-only validation.');
    }

    const sql = check.sanitizedSql;
    const { res, executionMs } = await readOnly(
      this.getPool(connectionId, cfg),
      signal,
      timeoutMs,
      async (client) => {
        const started = performance.now();
        const res = await client.query(sql);
        return { res, executionMs: Math.max(1, Math.round(performance.now() - started)) };
      },
    );
    const truncated = res.rows.length > maxRows;
    const sliced = truncated ? res.rows.slice(0, maxRows) : res.rows;
    const { columns, rows } = normalizeRowsAndStats(res.fields, sliced);
    return {
      sql: rawSql.trim().replace(/;\s*$/, ''),
      columns,
      rows,
      rowCount: rows.length,
      truncated,
      executionMs,
      tables: check.tables,
    };
  }

  async previewTable(
    connectionId: string,
    cfg: DatabaseConnectionConfig,
    schemaName: string,
    tableName: string,
    limit = 20,
    signal?: AbortSignal,
  ): Promise<QueryExecutionResult> {
    const safeLimit = Math.max(1, Math.min(limit, 100));
    const engine = cfg.engine ?? 'postgres';
    const sql = `SELECT * FROM ${quoteIdent(schemaName, engine)}.${quoteIdent(tableName, engine)} LIMIT ${safeLimit}`;
    return this.executeReadOnlyQuery(connectionId, cfg, sql, {
      signal,
      maxRows: safeLimit,
      timeoutMs: 5000,
    });
  }
}
