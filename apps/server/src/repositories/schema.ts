import { Effect } from 'effect';
import type { DatabaseEngine, DiscoveredObject, DiscoveredSchema } from '@chat-with-db/db-core';
import { decryptSecret } from '../vault.js';
import { query, transaction } from '../infrastructure/metadata-db.js';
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

export const getConnectionById = Effect.fn('Connections.get')(function* (id: string) {
  const res = yield* query<StoredConnectionRow>(`SELECT * FROM connections WHERE id = $1`, [id]);
  return res.rows[0] ?? null;
});

export function toPoolConfig(row: StoredConnectionRow, key?: Buffer) {
  return {
    engine: row.engine ?? 'postgres',
    host: row.host,
    port: row.port,
    database: row.database_name,
    username: row.username,
    password: decryptSecret(row.encrypted_password, key),
    sslMode: row.ssl_mode,
  };
}

export const loadStoredSchema = Effect.fn('Schema.load')(function* (connectionId: string) {
  const objs = yield* query<{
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

  const cols = yield* query<{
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
});

/** Persist discovered schema while preserving user curation flags & custom descriptions. */
export function saveDiscoveredSchema(connectionId: string, schema: DiscoveredSchema) {
  return transaction(
    Effect.gen(function* () {
      const existing = yield* loadStoredSchema(connectionId);
      const existingObjMap = new Map(existing.map((o) => [`${o.schemaName}.${o.tableName}`, o]));

      const keepObjectKeys = new Set<string>();

      for (const obj of schema.objects) {
        const key = `${obj.schemaName}.${obj.tableName}`;
        keepObjectKeys.add(key);
        const prev = existingObjMap.get(key);
        const objId = `${connectionId}::${key}`;

        yield* query(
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
          yield* query(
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
          yield* query(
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
        yield* query(`DELETE FROM schema_objects WHERE id = ANY($1::text[])`, [existingIds]);
      }

      yield* query(
        `UPDATE connections SET last_synced_at = NOW(), updated_at = NOW(), status = 'connected' WHERE id = $1`,
        [connectionId],
      );
    }),
  ).pipe(Effect.withSpan('Schema.save'));
}
