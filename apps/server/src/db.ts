import pg from 'pg';
import type { DatabaseEngine, DiscoveredObject, DiscoveredSchema } from '@chat-with-db/db-core';
import { env } from './env.js';
import { decryptSecret } from './vault.js';

const { Pool } = pg;

export const appDb = new Pool({
  connectionString: env.appDatabaseUrl,
  max: 10,
  idleTimeoutMillis: 30_000,
});

export async function runMigrations(): Promise<void> {
  await appDb.query(`
    CREATE TABLE IF NOT EXISTS connections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      engine TEXT NOT NULL DEFAULT 'postgres',
      color TEXT NOT NULL DEFAULT '#6366f1',
      host TEXT NOT NULL,
      port INTEGER NOT NULL DEFAULT 5432,
      database_name TEXT NOT NULL,
      username TEXT NOT NULL,
      encrypted_password TEXT NOT NULL,
      ssl_mode TEXT NOT NULL DEFAULT 'disable',
      privacy_mode TEXT NOT NULL DEFAULT 'schema_only',
      is_sample BOOLEAN NOT NULL DEFAULT false,
      is_read_only_role BOOLEAN NOT NULL DEFAULT false,
      postgres_version TEXT,
      status TEXT NOT NULL DEFAULT 'connected',
      last_synced_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE connections ADD COLUMN IF NOT EXISTS engine TEXT NOT NULL DEFAULT 'postgres';

    CREATE TABLE IF NOT EXISTS schema_objects (
      id TEXT PRIMARY KEY,
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      schema_name TEXT NOT NULL,
      table_name TEXT NOT NULL,
      object_type TEXT NOT NULL DEFAULT 'table',
      estimated_rows BIGINT NOT NULL DEFAULT 0,
      comment TEXT,
      description TEXT,
      is_included BOOLEAN NOT NULL DEFAULT true,
      UNIQUE (connection_id, schema_name, table_name)
    );

    CREATE TABLE IF NOT EXISTS schema_columns (
      id TEXT PRIMARY KEY,
      object_id TEXT NOT NULL REFERENCES schema_objects(id) ON DELETE CASCADE,
      column_name TEXT NOT NULL,
      ordinal_position INTEGER NOT NULL DEFAULT 0,
      data_type TEXT NOT NULL,
      udt_name TEXT NOT NULL DEFAULT '',
      is_nullable BOOLEAN NOT NULL DEFAULT true,
      is_primary_key BOOLEAN NOT NULL DEFAULT false,
      is_foreign_key BOOLEAN NOT NULL DEFAULT false,
      fk_target TEXT,
      enum_values JSONB,
      sample_values JSONB,
      comment TEXT,
      description TEXT,
      is_included BOOLEAN NOT NULL DEFAULT true,
      UNIQUE (object_id, column_name)
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      model_provider TEXT NOT NULL DEFAULT 'openrouter',
      model_name TEXT NOT NULL DEFAULT 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content_markdown TEXT NOT NULL DEFAULT '',
      agent_steps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS a2ui_surfaces (
      id TEXT PRIMARY KEY,
      surface_id TEXT NOT NULL UNIQUE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      catalog_id TEXT NOT NULL,
      root_id TEXT NOT NULL DEFAULT 'root',
      title TEXT,
      components_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      data_model_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      messages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      sql_text TEXT,
      is_pinned BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS query_logs (
      id TEXT PRIMARY KEY,
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      conversation_id TEXT,
      sql_text TEXT NOT NULL,
      execution_ms INTEGER NOT NULL DEFAULT 0,
      row_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ok',
      error_text TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS semantic_metrics (
      id TEXT PRIMARY KEY,
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      display_name TEXT NOT NULL,
      sql_expression TEXT NOT NULL,
      table_name TEXT,
      filter_clause TEXT,
      default_date_column TEXT,
      format TEXT NOT NULL DEFAULT 'number',
      synonyms JSONB NOT NULL DEFAULT '[]'::jsonb,
      description TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (connection_id, name)
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages (conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_surfaces_conv ON a2ui_surfaces (conversation_id);
    CREATE INDEX IF NOT EXISTS idx_surfaces_pinned ON a2ui_surfaces (is_pinned) WHERE is_pinned = true;
    CREATE INDEX IF NOT EXISTS idx_schema_objects_conn ON schema_objects (connection_id);
    CREATE INDEX IF NOT EXISTS idx_semantic_metrics_conn ON semantic_metrics (connection_id);
  `);
}

export interface StoredConnectionRow {
  id: string;
  name: string;
  engine: DatabaseEngine;
  color: string;
  host: string;
  port: number;
  database_name: string;
  username: string;
  encrypted_password: string;
  ssl_mode: 'disable' | 'require' | 'verify-full';
  privacy_mode: 'schema_only' | 'sample_rows';
  is_sample: boolean;
  is_read_only_role: boolean;
  postgres_version: string | null;
  status: string;
  last_synced_at: string | null;
  created_at: string;
}

export async function getConnectionById(id: string): Promise<StoredConnectionRow | null> {
  const res = await appDb.query<StoredConnectionRow>(`SELECT * FROM connections WHERE id = $1`, [
    id,
  ]);
  return res.rows[0] ?? null;
}

export function toPoolConfig(row: StoredConnectionRow) {
  return {
    engine: row.engine ?? 'postgres',
    host: row.host,
    port: row.port,
    database: row.database_name,
    username: row.username,
    password: decryptSecret(row.encrypted_password),
    sslMode: row.ssl_mode,
  };
}

export async function loadStoredSchema(connectionId: string): Promise<DiscoveredObject[]> {
  const objs = await appDb.query<{
    id: string;
    schema_name: string;
    table_name: string;
    object_type: 'table' | 'view' | 'matview';
    estimated_rows: string;
    comment: string | null;
    description: string | null;
    is_included: boolean;
  }>(`SELECT * FROM schema_objects WHERE connection_id = $1 ORDER BY schema_name, table_name`, [
    connectionId,
  ]);

  if (objs.rows.length === 0) return [];

  const cols = await appDb.query<{
    object_id: string;
    column_name: string;
    ordinal_position: number;
    data_type: string;
    udt_name: string;
    is_nullable: boolean;
    is_primary_key: boolean;
    is_foreign_key: boolean;
    fk_target: string | null;
    enum_values: string[] | null;
    sample_values: string[] | null;
    comment: string | null;
    description: string | null;
    is_included: boolean;
  }>(
    `SELECT sc.* FROM schema_columns sc
     JOIN schema_objects so ON so.id = sc.object_id
     WHERE so.connection_id = $1
     ORDER BY sc.object_id, sc.ordinal_position`,
    [connectionId],
  );

  const colsByObj = new Map<string, DiscoveredObject['columns']>();
  for (const c of cols.rows) {
    const arr = colsByObj.get(c.object_id) ?? [];
    arr.push({
      columnName: c.column_name,
      dataType: c.data_type,
      udtName: c.udt_name,
      isNullable: c.is_nullable,
      isPrimaryKey: c.is_primary_key,
      isForeignKey: c.is_foreign_key,
      fkTarget: c.fk_target,
      enumValues: c.enum_values,
      sampleValues: c.sample_values,
      comment: c.comment,
      description: c.description,
      isIncluded: c.is_included,
      ordinalPosition: c.ordinal_position,
    });
    colsByObj.set(c.object_id, arr);
  }

  return objs.rows.map((o) => ({
    schemaName: o.schema_name,
    tableName: o.table_name,
    objectType: o.object_type,
    estimatedRows: Number(o.estimated_rows) || 0,
    comment: o.comment,
    description: o.description,
    isIncluded: o.is_included,
    columns: colsByObj.get(o.id) ?? [],
  }));
}

/** Persist discovered schema while preserving user curation flags & custom descriptions. */
export async function saveDiscoveredSchema(
  connectionId: string,
  schema: DiscoveredSchema,
): Promise<void> {
  const existing = await loadStoredSchema(connectionId);
  const existingObjMap = new Map(existing.map((o) => [`${o.schemaName}.${o.tableName}`, o]));

  const client = await appDb.connect();
  try {
    await client.query('BEGIN');
    const keepObjectKeys = new Set<string>();

    for (const obj of schema.objects) {
      const key = `${obj.schemaName}.${obj.tableName}`;
      keepObjectKeys.add(key);
      const prev = existingObjMap.get(key);
      const objId = `${connectionId}::${key}`;

      await client.query(
        `INSERT INTO schema_objects (id, connection_id, schema_name, table_name, object_type, estimated_rows, comment, description, is_included)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (connection_id, schema_name, table_name)
         DO UPDATE SET
           object_type = EXCLUDED.object_type,
           estimated_rows = EXCLUDED.estimated_rows,
           comment = EXCLUDED.comment`,
        [
          objId,
          connectionId,
          obj.schemaName,
          obj.tableName,
          obj.objectType,
          obj.estimatedRows,
          obj.comment,
          prev?.description ?? obj.description,
          prev?.isIncluded ?? obj.isIncluded,
        ],
      );

      const prevCols = new Map((prev?.columns ?? []).map((c) => [c.columnName, c]));
      const keepColNames: string[] = [];

      for (const col of obj.columns) {
        keepColNames.push(col.columnName);
        const prevCol = prevCols.get(col.columnName);
        const colId = `${objId}::${col.columnName}`;
        await client.query(
          `INSERT INTO schema_columns (
             id, object_id, column_name, ordinal_position, data_type, udt_name,
             is_nullable, is_primary_key, is_foreign_key, fk_target,
             enum_values, sample_values, comment, description, is_included
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
           ON CONFLICT (object_id, column_name)
           DO UPDATE SET
             ordinal_position = EXCLUDED.ordinal_position,
             data_type = EXCLUDED.data_type,
             udt_name = EXCLUDED.udt_name,
             is_nullable = EXCLUDED.is_nullable,
             is_primary_key = EXCLUDED.is_primary_key,
             is_foreign_key = EXCLUDED.is_foreign_key,
             fk_target = EXCLUDED.fk_target,
             enum_values = EXCLUDED.enum_values,
             sample_values = EXCLUDED.sample_values,
             comment = EXCLUDED.comment`,
          [
            colId,
            objId,
            col.columnName,
            col.ordinalPosition,
            col.dataType,
            col.udtName,
            col.isNullable,
            col.isPrimaryKey,
            col.isForeignKey,
            col.fkTarget,
            col.enumValues ? JSON.stringify(col.enumValues) : null,
            col.sampleValues ? JSON.stringify(col.sampleValues) : null,
            col.comment,
            prevCol?.description ?? col.description,
            prevCol?.isIncluded ?? col.isIncluded,
          ],
        );
      }

      if (keepColNames.length > 0) {
        await client.query(
          `DELETE FROM schema_columns WHERE object_id = $1 AND NOT (column_name = ANY($2::text[]))`,
          [objId, keepColNames],
        );
      }
    }

    // Remove dropped tables/views
    const existingIds = existing
      .filter((o) => !keepObjectKeys.has(`${o.schemaName}.${o.tableName}`))
      .map((o) => `${connectionId}::${o.schemaName}.${o.tableName}`);
    if (existingIds.length > 0) {
      await client.query(`DELETE FROM schema_objects WHERE id = ANY($1::text[])`, [existingIds]);
    }

    await client.query(
      `UPDATE connections SET last_synced_at = NOW(), updated_at = NOW(), status = 'connected' WHERE id = $1`,
      [connectionId],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function getSetting<T>(key: string): Promise<T | null> {
  const res = await appDb.query<{ value_json: T }>(
    `SELECT value_json FROM app_settings WHERE key = $1`,
    [key],
  );
  return res.rows[0]?.value_json ?? null;
}

export async function setSetting(key: string, value: unknown): Promise<void> {
  await appDb.query(
    `INSERT INTO app_settings (key, value_json, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value_json = EXCLUDED.value_json, updated_at = NOW()`,
    [key, JSON.stringify(value)],
  );
}

export interface SemanticMetricRecord {
  id: string;
  connectionId: string;
  name: string;
  displayName: string;
  sqlExpression: string;
  tableName: string | null;
  filterClause: string | null;
  defaultDateColumn: string | null;
  format: string;
  synonyms: string[];
  description: string | null;
  updatedAt: string;
}

export async function loadSemanticMetrics(connectionId: string): Promise<SemanticMetricRecord[]> {
  const res = await appDb.query<SemanticMetricRecord>(
    `SELECT id, connection_id AS "connectionId", name, display_name AS "displayName",
            sql_expression AS "sqlExpression", table_name AS "tableName",
            filter_clause AS "filterClause", default_date_column AS "defaultDateColumn",
            format, synonyms, description, updated_at AS "updatedAt"
     FROM semantic_metrics
     WHERE connection_id = $1
     ORDER BY display_name ASC`,
    [connectionId],
  );
  return res.rows;
}

export function serializeMetricsForLlm(metrics: SemanticMetricRecord[]): string {
  if (metrics.length === 0) return '';
  return metrics
    .map((m) => {
      const parts = [`- **${m.displayName}** (\`${m.name}\`): \`${m.sqlExpression}\``];
      if (m.tableName) parts.push(`on \`${m.tableName}\``);
      if (m.filterClause) parts.push(`WHERE \`${m.filterClause}\``);
      if (m.defaultDateColumn) parts.push(`(date: \`${m.defaultDateColumn}\`)`);
      if (m.synonyms.length > 0) parts.push(`aliases: ${m.synonyms.join(', ')}`);
      if (m.description) parts.push(`— ${m.description}`);
      return parts.join(' ');
    })
    .join('\n');
}
