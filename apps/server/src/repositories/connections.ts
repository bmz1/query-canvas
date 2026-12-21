import { Effect } from 'effect';
import type { z } from 'zod';
import type { PrivilegeAudit } from '@chat-with-db/db-core';
import { query, type StoredConnectionRow } from '../db.js';
import type {
  ConnectionInputSchema,
  SchemaCurationSchema,
  UpdateConnectionSchema,
} from '../schemas.js';

export const listRows = query<StoredConnectionRow & { table_count: string }>(`
  SELECT c.*, COUNT(so.id) FILTER (WHERE so.is_included = true)::text AS table_count
  FROM connections c
  LEFT JOIN schema_objects so ON so.connection_id = c.id
  GROUP BY c.id
  ORDER BY c.is_sample DESC, c.created_at DESC
`);

export const sampleRow = query<StoredConnectionRow>(
  'SELECT * FROM connections WHERE is_sample = true LIMIT 1',
);

export function insertConnection(
  id: string,
  input: z.output<typeof ConnectionInputSchema> & { port: number },
  encryptedPassword: string,
  sample: boolean,
  audit: PrivilegeAudit,
) {
  return query(
    `INSERT INTO connections (
       id, name, engine, color, host, port, database_name, username, encrypted_password,
       ssl_mode, privacy_mode, is_sample, is_read_only_role, postgres_version, status
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'connected')
     ${sample ? 'ON CONFLICT (id) DO NOTHING' : ''}`,
    [
      id,
      input.name,
      input.engine,
      input.color,
      input.host,
      input.port,
      input.database,
      input.username,
      encryptedPassword,
      input.sslMode,
      input.privacyMode,
      sample,
      audit.isReadOnlyRole,
      audit.postgresVersion,
    ],
  );
}

export function updateRow(id: string, body: z.output<typeof UpdateConnectionSchema>) {
  return query<StoredConnectionRow>(
    `UPDATE connections
       SET name = COALESCE($2, name),
           color = COALESCE($3, color),
           privacy_mode = COALESCE($4, privacy_mode),
           updated_at = NOW()
       WHERE id = $1 RETURNING *`,
    [id, body.name ?? null, body.color ?? null, body.privacyMode ?? null],
  );
}

export function updateAudit(id: string, audit: PrivilegeAudit) {
  return query(
    'UPDATE connections SET is_read_only_role = $2, postgres_version = $3 WHERE id = $1',
    [id, audit.isReadOnlyRole, audit.postgresVersion],
  );
}

export function deleteRow(id: string) {
  return query('DELETE FROM connections WHERE id = $1', [id]);
}

export const writeCuration = Effect.fn('Connections.writeCuration')(function* (
  id: string,
  body: z.output<typeof SchemaCurationSchema>,
) {
  for (const obj of body.objects) {
    const objId = `${id}::${obj.schemaName}.${obj.tableName}`;
    const updated = yield* query(
      `UPDATE schema_objects SET is_included = $2, description = COALESCE($3, description)
       WHERE id = $1 AND connection_id = $4`,
      [objId, obj.isIncluded, obj.description ?? null, id],
    );
    if (!updated.rowCount) continue;
    for (const col of obj.columns ?? []) {
      yield* query(
        `UPDATE schema_columns
           SET is_included = COALESCE($2, is_included),
               description = CASE WHEN $3::boolean THEN $4 ELSE description END
           WHERE object_id = $1 AND column_name = $5`,
        [
          objId,
          col.isIncluded ?? null,
          col.description !== undefined,
          col.description ?? null,
          col.columnName,
        ],
      );
    }
  }
});
