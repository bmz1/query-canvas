import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import {
  diffSchemas,
  parseConnectionUri,
  testDatabaseConnection,
  type ConnectionPoolManager,
  type DatabaseConnectionConfig,
} from '@chat-with-db/db-core';
import { buildSchemaAwareStarters } from '../agent/orchestrator.js';
import {
  appDb,
  getConnectionById,
  loadStoredSchema,
  saveDiscoveredSchema,
  toPoolConfig,
  type StoredConnectionRow,
} from '../db.js';
import { env } from '../env.js';
import {
  ConnectionInputSchema,
  ExecuteQuerySchema,
  IdParamSchema,
  ParseUriSchema,
  PreviewTableSchema,
  SchemaCurationSchema,
  TestConnectionSchema,
  UpdateConnectionSchema,
  sanitizeConnection,
} from '../schemas.js';
import { encryptSecret } from '../vault.js';

function resolveDefaultPort(
  engine: 'postgres' | 'clickhouse',
  sslMode: 'disable' | 'require' | 'verify-full',
): number {
  switch (engine) {
    case 'clickhouse':
      return sslMode === 'disable' ? 8123 : 8443;
    case 'postgres':
      return 5432;
  }
}

export async function registerConnectionRoutes(
  app: FastifyInstance,
  poolManager: ConnectionPoolManager,
) {
  app.post('/api/connections/parse-uri', async (req, reply) => {
    const { uri } = ParseUriSchema.parse(req.body);
    try {
      return { ok: true, config: parseConnectionUri(uri) };
    } catch (err) {
      return reply
        .code(400)
        .send({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/connections/test', async (req) => {
    const body = TestConnectionSchema.parse(req.body);
    let cfg: DatabaseConnectionConfig;
    if (body.connectionId) {
      const existing = await getConnectionById(body.connectionId);
      if (!existing) return { ok: false, latencyMs: 0, error: 'Connection not found.' };
      cfg = toPoolConfig(existing);
    } else {
      const engine = body.engine ?? 'postgres';
      const sslMode = body.sslMode ?? 'disable';
      const defaultPort = resolveDefaultPort(engine, sslMode);
      const defaultDb = engine === 'clickhouse' ? 'default' : 'postgres';
      cfg = {
        engine,
        host: body.host || 'localhost',
        port: body.port || defaultPort,
        database: body.database || defaultDb,
        username: body.username || defaultDb,
        password: body.password || '',
        sslMode,
      };
    }
    return testDatabaseConnection(cfg);
  });

  app.get('/api/connections', async () => {
    const res = await appDb.query<StoredConnectionRow & { table_count: string }>(`
      SELECT c.*, COUNT(so.id) FILTER (WHERE so.is_included = true)::text AS table_count
      FROM connections c
      LEFT JOIN schema_objects so ON so.connection_id = c.id
      GROUP BY c.id
      ORDER BY c.is_sample DESC, c.created_at DESC
    `);
    return { connections: res.rows.map((r) => sanitizeConnection(r, Number(r.table_count) || 0)) };
  });

  app.post('/api/connections', async (req, reply) => {
    const input = ConnectionInputSchema.parse(req.body);
    const id = `conn_${crypto.randomUUID().slice(0, 12)}`;
    const defaultPort = resolveDefaultPort(input.engine, input.sslMode);
    const resolvedPort = input.port ?? defaultPort;
    const cfg: DatabaseConnectionConfig = {
      engine: input.engine,
      host: input.host,
      port: resolvedPort,
      database: input.database,
      username: input.username,
      password: input.password,
      sslMode: input.sslMode,
    };

    try {
      const { schema, audit } = await poolManager.discover(id, cfg, {
        profileSamples: input.profileSamples,
      });

      await appDb.query(
        `INSERT INTO connections (
           id, name, engine, color, host, port, database_name, username, encrypted_password,
           ssl_mode, privacy_mode, is_sample, is_read_only_role, postgres_version, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,false,$12,$13,'connected')`,
        [
          id,
          input.name,
          input.engine,
          input.color,
          input.host,
          resolvedPort,
          input.database,
          input.username,
          encryptSecret(input.password),
          input.sslMode,
          input.privacyMode,
          audit.isReadOnlyRole,
          audit.postgresVersion,
        ],
      );

      await saveDiscoveredSchema(id, schema);
      const saved = await getConnectionById(id);
      return {
        connection: sanitizeConnection(saved!, schema.objects.length),
        schema,
        audit,
      };
    } catch (err) {
      await poolManager.evict(id);
      return reply.code(400).send({
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  app.post('/api/connections/sample', async (_req, reply) => {
    const existingRes = await appDb.query<StoredConnectionRow>(
      `SELECT * FROM connections WHERE is_sample = true LIMIT 1`,
    );
    if (existingRes.rows[0]) {
      const existing = existingRes.rows[0];
      const objs = await loadStoredSchema(existing.id);
      return {
        connection: sanitizeConnection(existing, objs.filter((o) => o.isIncluded).length),
        schema: {
          schemas: Array.from(new Set(objs.map((o) => o.schemaName))).sort(),
          objects: objs,
          relationshipCount: objs.reduce(
            (n, o) => n + o.columns.filter((c) => c.isForeignKey).length,
            0,
          ),
        },
        alreadyExists: true,
      };
    }

    const id = 'conn_sample_northstar';
    const cfg: DatabaseConnectionConfig = {
      engine: 'postgres',
      host: '127.0.0.1',
      port: env.samplePgPort,
      database: 'northstar_analytics',
      username: 'sample_ro',
      password: env.sampleRoPassword,
      sslMode: 'disable',
    };

    try {
      const { schema, audit } = await poolManager.discover(id, cfg, { profileSamples: true });
      await appDb.query(
        `INSERT INTO connections (
           id, name, color, host, port, database_name, username, encrypted_password,
           ssl_mode, privacy_mode, is_sample, is_read_only_role, postgres_version, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'disable','schema_only',true,$9,$10,'connected')
         ON CONFLICT (id) DO NOTHING`,
        [
          id,
          'Northstar Cloud (Sample)',
          '#10b981',
          cfg.host,
          cfg.port,
          cfg.database,
          cfg.username,
          encryptSecret(cfg.password),
          audit.isReadOnlyRole,
          audit.postgresVersion,
        ],
      );
      await saveDiscoveredSchema(id, schema);
      const saved = await getConnectionById(id);
      return {
        connection: sanitizeConnection(saved!, schema.objects.length),
        schema,
        audit,
      };
    } catch (err) {
      await poolManager.evict(id);
      return reply.code(400).send({
        error: `Could not connect to sample Postgres on port ${env.samplePgPort}. Run "docker compose up -d" first. (${err instanceof Error ? err.message : String(err)})`,
      });
    }
  });

  app.patch('/api/connections/:id', async (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    const body = UpdateConnectionSchema.parse(req.body);
    const existing = await getConnectionById(id);
    if (!existing) return reply.code(404).send({ error: 'Connection not found' });

    await appDb.query(
      `UPDATE connections
       SET name = COALESCE($2, name),
           color = COALESCE($3, color),
           privacy_mode = COALESCE($4, privacy_mode),
           updated_at = NOW()
       WHERE id = $1`,
      [id, body.name ?? null, body.color ?? null, body.privacyMode ?? null],
    );
    const updated = await getConnectionById(id);
    const objs = await loadStoredSchema(id);
    return { connection: sanitizeConnection(updated!, objs.filter((o) => o.isIncluded).length) };
  });

  app.delete('/api/connections/:id', async (req) => {
    const { id } = IdParamSchema.parse(req.params);
    await poolManager.evict(id);
    await appDb.query(`DELETE FROM connections WHERE id = $1`, [id]);
    return { ok: true };
  });

  app.get('/api/connections/:id/schema', async (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });
    const objects = await loadStoredSchema(id);
    return {
      schemas: Array.from(new Set(objects.map((o) => o.schemaName))).sort(),
      objects,
      relationshipCount: objects.reduce(
        (acc, o) => acc + o.columns.filter((c) => c.isForeignKey).length,
        0,
      ),
    };
  });

  app.put('/api/connections/:id/schema/curation', async (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });

    const body = SchemaCurationSchema.parse(req.body);

    const client = await appDb.connect();
    try {
      await client.query('BEGIN');
      for (const obj of body.objects) {
        const objId = `${id}::${obj.schemaName}.${obj.tableName}`;
        await client.query(
          `UPDATE schema_objects SET is_included = $2, description = COALESCE($3, description) WHERE id = $1 AND connection_id = $4`,
          [objId, obj.isIncluded, obj.description === undefined ? null : obj.description, id],
        );
        if (obj.columns) {
          for (const col of obj.columns) {
            const colId = `${objId}::${col.columnName}`;
            await client.query(
              `UPDATE schema_columns
               SET is_included = COALESCE($2, is_included),
                   description = CASE WHEN $3::boolean THEN $4 ELSE description END
               WHERE id = $1`,
              [
                colId,
                col.isIncluded ?? null,
                col.description !== undefined,
                col.description ?? null,
              ],
            );
          }
        }
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    const objects = await loadStoredSchema(id);
    return { ok: true, objects };
  });

  app.post('/api/connections/:id/sync', async (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });

    const previous = await loadStoredSchema(id);
    const { schema, audit } = await poolManager.discover(id, toPoolConfig(conn), {
      profileSamples: true,
    });
    const diff = diffSchemas(previous, schema.objects);
    await saveDiscoveredSchema(id, schema);
    await appDb.query(
      `UPDATE connections SET is_read_only_role = $2, postgres_version = $3 WHERE id = $1`,
      [id, audit.isReadOnlyRole, audit.postgresVersion],
    );
    const objects = await loadStoredSchema(id);
    return { diff, schema: { ...schema, objects }, audit };
  });

  app.post('/api/connections/:id/preview', async (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    const body = PreviewTableSchema.parse(req.body);
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });

    try {
      return await poolManager.previewTable(
        id,
        toPoolConfig(conn),
        body.schemaName,
        body.tableName,
        body.limit,
      );
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/connections/:id/starters', async (req, reply) => {
    const { id } = IdParamSchema.parse(req.params);
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });
    const objects = await loadStoredSchema(id);
    return { starters: buildSchemaAwareStarters(objects) };
  });

  // Manual read-only SQL Editor execution
  app.post('/api/query/execute', async (req, reply) => {
    const body = ExecuteQuerySchema.parse(req.body);
    const conn = await getConnectionById(body.connectionId);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });
    try {
      const result = await poolManager.executeReadOnlyQuery(conn.id, toPoolConfig(conn), body.sql, {
        maxRows: env.sqlMaxRows,
        timeoutMs: env.sqlStatementTimeoutMs,
      });
      await appDb.query(
        `INSERT INTO query_logs (id, connection_id, sql_text, execution_ms, row_count, status)
         VALUES ($1,$2,$3,$4,$5,'ok')`,
        [`q_${crypto.randomUUID()}`, conn.id, result.sql, result.executionMs, result.rowCount],
      );
      return result;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });
}
