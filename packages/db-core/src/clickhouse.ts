import http from 'node:http';
import https from 'node:https';
import type { ConnectionTestResult, QueryExecutionResult } from './pool-manager.js';
import { validateReadOnlyClickHouseSql } from './sql-guard.js';
import { normalizeClickHouseRowsAndStats, unwrapClickHouseType } from './stats.js';
import {
  quoteIdent,
  type DatabaseConnectionConfig,
  type DiscoveredColumn,
  type DiscoveredObject,
  type DiscoveredSchema,
  type PrivilegeAudit,
} from './types.js';

interface ClickHouseJsonResponse<T> {
  meta: Array<{ name: string; type: string }>;
  data: T[];
  rows?: number;
  statistics?: {
    elapsed?: number;
    rows_read?: number;
    bytes_read?: number;
  };
}

function escapeChString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function parseClickHouseEnumValues(baseType: string): string[] | null {
  if (!/^Enum(8|16)\(/i.test(baseType)) return null;
  const labels: string[] = [];
  const regex = /'((?:\\'|[^'])*)'\s*=\s*-?\d+/g;
  let match = regex.exec(baseType);
  while (match) {
    labels.push(match[1]!.replace(/\\'/g, "'"));
    match = regex.exec(baseType);
  }
  return labels.length > 0 ? labels : null;
}

export function clickhouseQuery<T = Record<string, unknown>>(
  cfg: DatabaseConnectionConfig,
  sql: string,
  options: { signal?: AbortSignal; timeoutMs?: number; maxResultRows?: number } = {},
): Promise<ClickHouseJsonResponse<T>> {
  const timeoutMs = Math.max(500, Math.min(options.timeoutMs ?? 10_000, 60_000));
  const timeoutSec = Math.max(1, Math.ceil(timeoutMs / 1000));
  const useTls = cfg.sslMode !== 'disable';

  const params = new URLSearchParams({
    database: cfg.database || 'default',
    default_format: 'JSON',
    output_format_json_quote_decimals: '1',
    output_format_json_quote_64bit_integers: '1',
    readonly: '1',
    max_execution_time: String(timeoutSec),
  });
  if (options.maxResultRows) {
    params.set('max_result_rows', String(options.maxResultRows));
    params.set('result_overflow_mode', 'break');
  }

  const headers: Record<string, string | number> = {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(sql, 'utf8'),
    'X-ClickHouse-User': cfg.username || 'default',
  };
  if (cfg.password) {
    headers['X-ClickHouse-Key'] = cfg.password;
  }

  return new Promise((resolve, reject) => {
    const reqOptions: https.RequestOptions = {
      hostname: cfg.host,
      port: cfg.port || (useTls ? 8443 : 8123),
      path: `/?${params.toString()}`,
      method: 'POST',
      headers,
      timeout: timeoutMs,
      signal: options.signal,
      ...(useTls ? { rejectUnauthorized: cfg.sslMode === 'verify-full' } : {}),
    };

    const transport = useTls ? https : http;
    const req = transport.request(reqOptions, (res) => {
      const chunks: Buffer[] = [];
      res.on('error', reject);
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          const concise = body.trim().split('\n')[0] || `ClickHouse HTTP ${status}`;
          reject(new Error(concise));
          return;
        }
        try {
          const parsed = JSON.parse(body) as ClickHouseJsonResponse<T>;
          resolve(parsed);
        } catch {
          reject(new Error('ClickHouse returned a non-JSON response.'));
        }
      });
    });

    req.on('timeout', () => {
      req.destroy(new Error(`ClickHouse query timed out after ${timeoutMs}ms`));
    });
    req.on('error', (err) => reject(err));
    req.write(sql, 'utf8');
    req.end();
  });
}

async function auditClickHousePrivileges(
  cfg: DatabaseConnectionConfig,
  signal?: AbortSignal,
): Promise<PrivilegeAudit> {
  const versionRes = await clickhouseQuery<{ version: string }>(
    cfg,
    'SELECT version() AS version',
    { signal, timeoutMs: 5000 },
  );
  const serverVersion = versionRes.data[0]?.version ?? 'unknown';

  const details: string[] = [];
  let isSuperuser = false;
  try {
    const grantsRes = await clickhouseQuery<{ grant: string }>(cfg, 'SHOW GRANTS', {
      signal,
      timeoutMs: 5000,
    });
    const writeRegex =
      /\b(ALL|INSERT|ALTER|DROP|CREATE|TRUNCATE|OPTIMIZE|SYSTEM|KILL|GRANT|ACCESS MANAGEMENT)\b/i;
    for (const row of grantsRes.data) {
      const line = String(row.grant ?? '');
      if (writeRegex.test(line)) {
        details.push(line.slice(0, 120));
        if (/\bGRANT ALL\b/i.test(line)) isSuperuser = true;
      }
    }
  } catch {
    signal?.throwIfAborted();
    // Restricted users may not have SHOW GRANTS permission; treat as read-only under readonly=1
  }

  let readonlySetting = true;
  try {
    const roRes = await clickhouseQuery<{ value: string }>(
      cfg,
      "SELECT value FROM system.settings WHERE name = 'readonly'",
      { signal, timeoutMs: 5000 },
    );
    const val = Number(roRes.data[0]?.value ?? 1);
    readonlySetting = Number.isFinite(val) && val > 0;
  } catch {
    signal?.throwIfAborted();
    readonlySetting = true;
  }

  const hasWritePrivileges = details.length > 0 && !readonlySetting;
  return {
    isReadOnlyRole: readonlySetting || (!isSuperuser && details.length === 0),
    isSuperuser,
    hasWritePrivileges,
    writePrivilegeDetails: details,
    postgresVersion: serverVersion,
  };
}

export async function testClickHouseConnection(
  cfg: DatabaseConnectionConfig,
  signal?: AbortSignal,
): Promise<ConnectionTestResult> {
  const started = performance.now();
  try {
    await clickhouseQuery(cfg, 'SELECT 1', { signal, timeoutMs: 5000 });
    const latencyMs = Math.round(performance.now() - started);
    const audit = await auditClickHousePrivileges(cfg, signal);
    return { ok: true, latencyMs, audit };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - started),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function discoverClickHouseSchema(
  cfg: DatabaseConnectionConfig,
  options: { signal?: AbortSignal; profileSamples?: boolean; maxProfileTables?: number } = {},
): Promise<{ schema: DiscoveredSchema; audit: PrivilegeAudit }> {
  const { signal } = options;
  const audit = await auditClickHousePrivileges(cfg, signal);
  const dbName = escapeChString(cfg.database || 'default');

  const objectsRes = await clickhouseQuery<{
    schema_name: string;
    table_name: string;
    engine: string;
    total_rows: string | number | null;
    comment: string;
  }>(
    cfg,
    `SELECT database AS schema_name, name AS table_name, engine, total_rows, comment
     FROM system.tables
     WHERE database = '${dbName}' AND is_temporary = 0
     ORDER BY database, name`,
    { signal, timeoutMs: 10_000 },
  );

  const columnsRes = await clickhouseQuery<{
    schema_name: string;
    table_name: string;
    column_name: string;
    ordinal_position: string | number;
    data_type: string;
    is_in_primary_key: string | number;
    comment: string;
  }>(
    cfg,
    `SELECT database AS schema_name, table AS table_name, name AS column_name,
            position AS ordinal_position, type AS data_type, is_in_primary_key, comment
     FROM system.columns
     WHERE database = '${dbName}'
     ORDER BY database, table, position`,
    { signal, timeoutMs: 10_000 },
  );

  const objectMap = new Map<string, DiscoveredObject>();
  const schemasSet = new Set<string>();

  for (const row of objectsRes.data) {
    schemasSet.add(row.schema_name);
    const key = `${row.schema_name}.${row.table_name}`;
    let objectType: DiscoveredObject['objectType'] = 'table';
    switch (row.engine) {
      case 'View':
        objectType = 'view';
        break;
      case 'MaterializedView':
        objectType = 'matview';
        break;
    }
    objectMap.set(key, {
      schemaName: row.schema_name,
      tableName: row.table_name,
      objectType,
      estimatedRows: Number(row.total_rows ?? 0) || 0,
      comment: row.comment?.trim() ? row.comment : null,
      description: null,
      isIncluded: true,
      columns: [],
    });
  }

  for (const col of columnsRes.data) {
    const objKey = `${col.schema_name}.${col.table_name}`;
    const obj = objectMap.get(objKey);
    if (!obj) continue;
    const { baseType, isNullable } = unwrapClickHouseType(col.data_type);
    const enumValues = parseClickHouseEnumValues(baseType);
    const discCol: DiscoveredColumn = {
      columnName: col.column_name,
      dataType: col.data_type,
      udtName: baseType,
      isNullable,
      isPrimaryKey: Boolean(Number(col.is_in_primary_key)),
      isForeignKey: false,
      fkTarget: null,
      enumValues,
      sampleValues: enumValues ? enumValues.slice(0, 12) : null,
      comment: col.comment?.trim() ? col.comment : null,
      description: null,
      isIncluded: true,
      ordinalPosition: Number(col.ordinal_position) || 0,
    };
    obj.columns.push(discCol);
  }

  const objects = Array.from(objectMap.values());

  if (options.profileSamples) {
    const maxTables = options.maxProfileTables ?? 15;
    const candidates = objects
      .filter((o) => o.objectType === 'table' && o.estimatedRows > 0 && o.estimatedRows <= 50_000)
      .slice(0, maxTables);
    for (const obj of candidates) {
      const stringCols = obj.columns.filter(
        (c) =>
          !c.enumValues &&
          /^String$|^FixedString/i.test(c.udtName) &&
          !/(email|name|description|comment|token|password|secret|hash|address|phone|url|number)/i.test(
            c.columnName,
          ),
      );
      for (const col of stringCols.slice(0, 4)) {
        try {
          const sampleRes = await clickhouseQuery<{ val: string }>(
            cfg,
            `SELECT DISTINCT toString(${quoteIdent(col.columnName, 'clickhouse')}) AS val
             FROM ${quoteIdent(obj.schemaName, 'clickhouse')}.${quoteIdent(obj.tableName, 'clickhouse')}
             WHERE ${quoteIdent(col.columnName, 'clickhouse')} IS NOT NULL
             LIMIT 13`,
            { signal, timeoutMs: 4000, maxResultRows: 13 },
          );
          if (sampleRes.data.length > 0 && sampleRes.data.length <= 12) {
            col.sampleValues = sampleRes.data.map((r) => String(r.val));
          }
        } catch {
          signal?.throwIfAborted();
          // Ignore individual column profiling failures cleanly
        }
      }
    }
  }

  return {
    schema: {
      schemas: Array.from(schemasSet).sort(),
      objects,
      relationshipCount: 0,
    },
    audit,
  };
}

export async function executeClickHouseReadOnlyQuery(
  cfg: DatabaseConnectionConfig,
  rawSql: string,
  options: { signal?: AbortSignal; maxRows?: number; timeoutMs?: number } = {},
): Promise<QueryExecutionResult> {
  const maxRows = options.maxRows ?? 1000;
  const timeoutMs = options.timeoutMs ?? 10_000;
  const check = validateReadOnlyClickHouseSql(rawSql, maxRows);
  if (!check.valid || !check.sanitizedSql) {
    throw new Error(check.reason ?? 'SQL query failed read-only validation.');
  }

  const started = performance.now();
  const res = await clickhouseQuery<Record<string, unknown>>(cfg, check.sanitizedSql, {
    timeoutMs,
    maxResultRows: maxRows + 1,
    signal: options.signal,
  });
  const executionMs = Math.max(1, Math.round(performance.now() - started));

  const truncated = res.data.length > maxRows;
  const sliced = truncated ? res.data.slice(0, maxRows) : res.data;
  const { columns, rows } = normalizeClickHouseRowsAndStats(res.meta, sliced);

  const stats = res.statistics
    ? {
        rowsRead:
          typeof res.statistics.rows_read === 'number' ? res.statistics.rows_read : undefined,
        bytesRead:
          typeof res.statistics.bytes_read === 'number' ? res.statistics.bytes_read : undefined,
        elapsedSec: typeof res.statistics.elapsed === 'number' ? res.statistics.elapsed : undefined,
      }
    : undefined;

  return {
    sql: rawSql.trim().replace(/;\s*$/, ''),
    columns,
    rows,
    rowCount: rows.length,
    truncated,
    executionMs,
    tables: check.tables,
    ...(stats ? { stats } : {}),
  };
}
