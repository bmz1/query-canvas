import crypto from 'node:crypto';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { z } from 'zod';
import {
  A2UI_PROTOCOL_VERSION,
  A2uiClientActionSchema,
  type A2uiServerMessage,
} from '@chat-with-db/a2ui-catalog';
import {
  ConnectionPoolManager,
  diffSchemas,
  parsePostgresUri,
  testPostgresConnection,
  type PostgresConnectionConfig,
} from '@chat-with-db/db-core';
import {
  appDb,
  getConnectionById,
  getSetting,
  loadStoredSchema,
  runMigrations,
  saveDiscoveredSchema,
  setSetting,
  toPoolConfig,
  type StoredConnectionRow,
} from './db.js';
import { env } from './env.js';
import { CURATED_MODELS, type StoredProviderSettings } from './llm/types.js';
import { pingProvider, resolveProviderKeys } from './llm/providers.js';
import { buildSchemaAwareStarters, runChatTurn } from './agent/orchestrator.js';
import { encryptSecret, maskSecret } from './vault.js';

const poolManager = new ConnectionPoolManager();

function sanitizeConnection(row: StoredConnectionRow, tableCount?: number) {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    host: row.host,
    port: row.port,
    database: row.database_name,
    username: row.username,
    sslMode: row.ssl_mode,
    privacyMode: row.privacy_mode,
    isSample: row.is_sample,
    isReadOnlyRole: row.is_read_only_role,
    postgresVersion: row.postgres_version,
    status: row.status,
    lastSyncedAt: row.last_synced_at,
    createdAt: row.created_at,
    tableCount: tableCount ?? 0,
  };
}

const ConnectionInputSchema = z.object({
  name: z.string().min(1).max(80),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#6366f1'),
  host: z.string().min(1),
  port: z.coerce.number().int().min(1).max(65535).default(5432),
  database: z.string().min(1),
  username: z.string().min(1),
  password: z.string().default(''),
  sslMode: z.enum(['disable', 'require', 'verify-full']).default('disable'),
  privacyMode: z.enum(['schema_only', 'sample_rows']).default('schema_only'),
  profileSamples: z.boolean().default(true),
});

const TestInputSchema = z.object({
  connectionId: z.string().optional(),
  host: z.string().optional(),
  port: z.coerce.number().int().optional(),
  database: z.string().optional(),
  username: z.string().optional(),
  password: z.string().optional(),
  sslMode: z.enum(['disable', 'require', 'verify-full']).optional(),
});

async function main() {
  await runMigrations();

  const app = Fastify({ logger: { level: 'info' } });

  await app.register(cors, {
    origin: [env.corsOrigin, 'http://127.0.0.1:5180', 'http://localhost:5173'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  });

  app.get('/api/health', async () => {
    await appDb.query('SELECT 1');
    return { status: 'ok', timestamp: new Date().toISOString() };
  });

  // ── Settings & LLM Providers (Gemini + OpenRouter) ─────────────────────────
  app.get('/api/settings', async () => {
    const keys = await resolveProviderKeys();
    return {
      defaultProvider: keys.defaultProvider,
      defaultGeminiModel: keys.defaultGeminiModel,
      defaultOpenRouterModel: keys.defaultOpenRouterModel,
      hasGeminiKey: Boolean(keys.geminiKey),
      hasOpenRouterKey: Boolean(keys.openRouterKey),
      geminiKeyHint: maskSecret(keys.geminiKey),
      openRouterKeyHint: maskSecret(keys.openRouterKey),
      models: CURATED_MODELS,
      sqlMaxRows: env.sqlMaxRows,
      sqlStatementTimeoutMs: env.sqlStatementTimeoutMs,
    };
  });

  app.put('/api/settings', async (req) => {
    const body = z
      .object({
        geminiApiKey: z.string().optional(),
        openRouterApiKey: z.string().optional(),
        clearGeminiKey: z.boolean().optional(),
        clearOpenRouterKey: z.boolean().optional(),
        defaultProvider: z.enum(['gemini', 'openrouter']).optional(),
        defaultGeminiModel: z.string().optional(),
        defaultOpenRouterModel: z.string().optional(),
      })
      .parse(req.body);

    const current = (await getSetting<StoredProviderSettings>('llm_providers')) ?? {};
    const next: StoredProviderSettings = { ...current };

    if (body.clearGeminiKey) delete next.encryptedGeminiKey;
    else if (body.geminiApiKey?.trim()) next.encryptedGeminiKey = encryptSecret(body.geminiApiKey.trim());

    if (body.clearOpenRouterKey) delete next.encryptedOpenRouterKey;
    else if (body.openRouterApiKey?.trim()) {
      next.encryptedOpenRouterKey = encryptSecret(body.openRouterApiKey.trim());
    }

    if (body.defaultProvider) next.defaultProvider = body.defaultProvider;
    if (body.defaultGeminiModel?.trim()) next.defaultGeminiModel = body.defaultGeminiModel.trim();
    if (body.defaultOpenRouterModel?.trim()) next.defaultOpenRouterModel = body.defaultOpenRouterModel.trim();

    await setSetting('llm_providers', next);
    const keys = await resolveProviderKeys();
    return {
      ok: true,
      defaultProvider: keys.defaultProvider,
      defaultGeminiModel: keys.defaultGeminiModel,
      defaultOpenRouterModel: keys.defaultOpenRouterModel,
      hasGeminiKey: Boolean(keys.geminiKey),
      hasOpenRouterKey: Boolean(keys.openRouterKey),
      geminiKeyHint: maskSecret(keys.geminiKey),
      openRouterKeyHint: maskSecret(keys.openRouterKey),
    };
  });

  app.post('/api/settings/test-llm', async (req, reply) => {
    const body = z
      .object({
        provider: z.enum(['gemini', 'openrouter']),
        model: z.string().min(1),
      })
      .parse(req.body);
    const started = performance.now();
    try {
      const text = await pingProvider(body.provider, body.model);
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - started),
        reply: text.slice(0, 60),
      };
    } catch (err) {
      return reply.code(400).send({
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  // Live OpenRouter models catalog (cached 10 min, supports search/filter on client)
  let openRouterModelsCache: { fetchedAt: number; models: Array<Record<string, unknown>> } | null = null;
  app.get('/api/models/openrouter', async (req, reply) => {
    const { refresh } = req.query as { refresh?: string };
    const now = Date.now();
    if (!refresh && openRouterModelsCache && now - openRouterModelsCache.fetchedAt < 10 * 60_000) {
      return { models: openRouterModelsCache.models, cached: true, fetchedAt: openRouterModelsCache.fetchedAt };
    }

    try {
      const keys = await resolveProviderKeys();
      const res = await fetch('https://openrouter.ai/api/v1/models', {
        headers: keys.openRouterKey ? { Authorization: `Bearer ${keys.openRouterKey}` } : undefined,
      });
      if (!res.ok) {
        return reply.code(502).send({ error: `OpenRouter API returned HTTP ${res.status}` });
      }
      const payload = (await res.json()) as {
        data?: Array<{
          id: string;
          name?: string;
          description?: string;
          context_length?: number;
          pricing?: { prompt?: string; completion?: string };
          supported_parameters?: string[];
        }>;
      };
      const items = (payload.data ?? []).map((m) => {
        const promptPrice = Number(m.pricing?.prompt ?? NaN);
        const completionPrice = Number(m.pricing?.completion ?? NaN);
        const isFree =
          m.id === 'openrouter/free' ||
          m.id.endsWith(':free') ||
          (promptPrice === 0 && completionPrice === 0);
        const supportsTools =
          m.id === 'openrouter/free' || (m.supported_parameters ?? []).includes('tools');
        const promptPricePer1M =
          Number.isFinite(promptPrice) && promptPrice >= 0 ? Number((promptPrice * 1_000_000).toFixed(3)) : undefined;

        return {
          provider: 'openrouter' as const,
          id: m.id,
          label: m.name || m.id,
          description: (m.description || m.id).slice(0, 120),
          supportsTools,
          isFree,
          contextLength: m.context_length,
          promptPricePer1M,
          badge: isFree ? 'Free' : undefined,
        };
      });

      // Keep popular/free tool-capable models near the top
      items.sort((a, b) => {
        if (a.id === 'openrouter/free') return -1;
        if (b.id === 'openrouter/free') return 1;
        if (a.supportsTools !== b.supportsTools) return a.supportsTools ? -1 : 1;
        if (a.isFree !== b.isFree) return a.isFree ? -1 : 1;
        return a.label.localeCompare(b.label);
      });

      openRouterModelsCache = { fetchedAt: now, models: items };
      return { models: items, cached: false, fetchedAt: now };
    } catch (err) {
      return reply.code(502).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Live Google Gemini models catalog (fetched directly from Google AI API when key is set)
  let geminiModelsCache: { fetchedAt: number; models: Array<Record<string, unknown>> } | null = null;
  app.get('/api/models/gemini', async (req, reply) => {
    const { refresh } = req.query as { refresh?: string };
    const now = Date.now();
    if (!refresh && geminiModelsCache && now - geminiModelsCache.fetchedAt < 10 * 60_000) {
      return { models: geminiModelsCache.models, cached: true, source: 'api' };
    }

    const keys = await resolveProviderKeys();
    const fallback = CURATED_MODELS.filter((m) => m.provider === 'gemini');
    if (!keys.geminiKey) {
      return { models: fallback, cached: false, source: 'fallback', reason: 'Add a Gemini API key to load live models.' };
    }

    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?pageSize=100&key=${encodeURIComponent(keys.geminiKey)}`
      );
      if (!res.ok) {
        return reply.code(502).send({ error: `Gemini API returned HTTP ${res.status}`, models: fallback, source: 'fallback' });
      }
      const payload = (await res.json()) as {
        models?: Array<{
          name?: string;
          displayName?: string;
          description?: string;
          inputTokenLimit?: number;
          supportedGenerationMethods?: string[];
        }>;
      };
      const items = (payload.models ?? [])
        .filter((m) => (m.supportedGenerationMethods ?? []).includes('generateContent'))
        .map((m) => ({
          id: (m.name || '').replace(/^models\//, ''),
          name: m.displayName || m.name || '',
          description: m.description || '',
          inputTokenLimit: m.inputTokenLimit,
        }))
        .filter(
          (m) =>
            m.id.startsWith('gemini-') &&
            !/(embedding|imagen|tts|veo|audio|live|robotics|computer-use|aqa)/i.test(m.id)
        )
        .map((m) => ({
          provider: 'gemini' as const,
          id: m.id,
          label: m.name || m.id,
          description: m.description.slice(0, 120),
          supportsTools: true,
          contextLength: m.inputTokenLimit,
        }));

      items.sort((a, b) => a.label.localeCompare(b.label));
      geminiModelsCache = { fetchedAt: now, models: items };
      return { models: items, cached: false, source: 'api' };
    } catch (err) {
      return {
        models: fallback,
        cached: false,
        source: 'fallback',
        reason: err instanceof Error ? err.message : String(err),
      };
    }
  });

  // ── Connections & Schema Discovery ─────────────────────────────────────────
  app.post('/api/connections/parse-uri', async (req, reply) => {
    const { uri } = z.object({ uri: z.string().min(1) }).parse(req.body);
    try {
      return { ok: true, config: parsePostgresUri(uri) };
    } catch (err) {
      return reply.code(400).send({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.post('/api/connections/test', async (req) => {
    const body = TestInputSchema.parse(req.body);
    let cfg: PostgresConnectionConfig;
    if (body.connectionId) {
      const existing = await getConnectionById(body.connectionId);
      if (!existing) return { ok: false, latencyMs: 0, error: 'Connection not found.' };
      cfg = toPoolConfig(existing);
    } else {
      cfg = {
        host: body.host || 'localhost',
        port: body.port || 5432,
        database: body.database || 'postgres',
        username: body.username || 'postgres',
        password: body.password || '',
        sslMode: body.sslMode || 'disable',
      };
    }
    return testPostgresConnection(cfg);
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
    const cfg: PostgresConnectionConfig = {
      host: input.host,
      port: input.port,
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
           id, name, color, host, port, database_name, username, encrypted_password,
           ssl_mode, privacy_mode, is_sample, is_read_only_role, postgres_version, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,false,$11,$12,'connected')`,
        [
          id,
          input.name,
          input.color,
          input.host,
          input.port,
          input.database,
          input.username,
          encryptSecret(input.password),
          input.sslMode,
          input.privacyMode,
          audit.isReadOnlyRole,
          audit.postgresVersion,
        ]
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
    // Reuse existing sample connection if already created
    const existingRes = await appDb.query<StoredConnectionRow>(
      `SELECT * FROM connections WHERE is_sample = true LIMIT 1`
    );
    if (existingRes.rows[0]) {
      const existing = existingRes.rows[0];
      const objs = await loadStoredSchema(existing.id);
      return {
        connection: sanitizeConnection(existing, objs.filter((o) => o.isIncluded).length),
        schema: {
          schemas: Array.from(new Set(objs.map((o) => o.schemaName))).sort(),
          objects: objs,
          relationshipCount: objs.reduce((n, o) => n + o.columns.filter((c) => c.isForeignKey).length, 0),
        },
        alreadyExists: true,
      };
    }

    const id = 'conn_sample_northstar';
    const cfg: PostgresConnectionConfig = {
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
        ]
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
    const { id } = req.params as { id: string };
    const body = z
      .object({
        name: z.string().min(1).max(80).optional(),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        privacyMode: z.enum(['schema_only', 'sample_rows']).optional(),
      })
      .parse(req.body);
    const existing = await getConnectionById(id);
    if (!existing) return reply.code(404).send({ error: 'Connection not found' });

    await appDb.query(
      `UPDATE connections
       SET name = COALESCE($2, name),
           color = COALESCE($3, color),
           privacy_mode = COALESCE($4, privacy_mode),
           updated_at = NOW()
       WHERE id = $1`,
      [id, body.name ?? null, body.color ?? null, body.privacyMode ?? null]
    );
    const updated = await getConnectionById(id);
    const objs = await loadStoredSchema(id);
    return { connection: sanitizeConnection(updated!, objs.filter((o) => o.isIncluded).length) };
  });

  app.delete('/api/connections/:id', async (req) => {
    const { id } = req.params as { id: string };
    await poolManager.evict(id);
    await appDb.query(`DELETE FROM connections WHERE id = $1`, [id]);
    return { ok: true };
  });

  app.get('/api/connections/:id/schema', async (req, reply) => {
    const { id } = req.params as { id: string };
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });
    const objects = await loadStoredSchema(id);
    return {
      schemas: Array.from(new Set(objects.map((o) => o.schemaName))).sort(),
      objects,
      relationshipCount: objects.reduce((acc, o) => acc + o.columns.filter((c) => c.isForeignKey).length, 0),
    };
  });

  app.put('/api/connections/:id/schema/curation', async (req, reply) => {
    const { id } = req.params as { id: string };
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });

    const body = z
      .object({
        objects: z.array(
          z.object({
            schemaName: z.string(),
            tableName: z.string(),
            isIncluded: z.boolean(),
            description: z.string().nullable().optional(),
            columns: z
              .array(
                z.object({
                  columnName: z.string(),
                  isIncluded: z.boolean().optional(),
                  description: z.string().nullable().optional(),
                })
              )
              .optional(),
          })
        ),
      })
      .parse(req.body);

    const client = await appDb.connect();
    try {
      await client.query('BEGIN');
      for (const obj of body.objects) {
        const objId = `${id}::${obj.schemaName}.${obj.tableName}`;
        await client.query(
          `UPDATE schema_objects SET is_included = $2, description = COALESCE($3, description) WHERE id = $1 AND connection_id = $4`,
          [objId, obj.isIncluded, obj.description === undefined ? null : obj.description, id]
        );
        if (obj.columns) {
          for (const col of obj.columns) {
            const colId = `${objId}::${col.columnName}`;
            await client.query(
              `UPDATE schema_columns
               SET is_included = COALESCE($2, is_included),
                   description = CASE WHEN $3::boolean THEN $4 ELSE description END
               WHERE id = $1`,
              [colId, col.isIncluded ?? null, col.description !== undefined, col.description ?? null]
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
    const { id } = req.params as { id: string };
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });

    const previous = await loadStoredSchema(id);
    const { schema, audit } = await poolManager.discover(id, toPoolConfig(conn), {
      profileSamples: true,
    });
    const diff = diffSchemas(previous, schema.objects);
    await saveDiscoveredSchema(id, schema);
    await appDb.query(`UPDATE connections SET is_read_only_role = $2, postgres_version = $3 WHERE id = $1`, [
      id,
      audit.isReadOnlyRole,
      audit.postgresVersion,
    ]);
    const objects = await loadStoredSchema(id);
    return { diff, schema: { ...schema, objects }, audit };
  });

  app.post('/api/connections/:id/preview', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        schemaName: z.string().min(1),
        tableName: z.string().min(1),
        limit: z.number().int().min(1).max(100).default(25),
      })
      .parse(req.body);
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });

    try {
      const result = await poolManager.previewTable(
        id,
        toPoolConfig(conn),
        body.schemaName,
        body.tableName,
        body.limit
      );
      return result;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  app.get('/api/connections/:id/starters', async (req, reply) => {
    const { id } = req.params as { id: string };
    const conn = await getConnectionById(id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });
    const objects = await loadStoredSchema(id);
    return { starters: buildSchemaAwareStarters(objects) };
  });

  // Manual read-only SQL Editor execution
  app.post('/api/query/execute', async (req, reply) => {
    const body = z
      .object({
        connectionId: z.string().min(1),
        sql: z.string().min(1),
      })
      .parse(req.body);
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
        [`q_${crypto.randomUUID()}`, conn.id, result.sql, result.executionMs, result.rowCount]
      );
      return result;
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // ── Conversations ──────────────────────────────────────────────────────────
  app.get('/api/conversations', async (req) => {
    const { connectionId } = req.query as { connectionId?: string };
    const res = connectionId
      ? await appDb.query(
          `SELECT id, connection_id AS "connectionId", title, model_provider AS "modelProvider",
                  model_name AS "modelName", created_at AS "createdAt", updated_at AS "updatedAt"
           FROM conversations WHERE connection_id = $1 ORDER BY updated_at DESC`,
          [connectionId]
        )
      : await appDb.query(
          `SELECT id, connection_id AS "connectionId", title, model_provider AS "modelProvider",
                  model_name AS "modelName", created_at AS "createdAt", updated_at AS "updatedAt"
           FROM conversations ORDER BY updated_at DESC`
        );
    return { conversations: res.rows };
  });

  app.post('/api/conversations', async (req, reply) => {
    const body = z
      .object({
        connectionId: z.string().min(1),
        title: z.string().optional(),
        modelProvider: z.enum(['gemini', 'openrouter']).optional(),
        modelName: z.string().optional(),
      })
      .parse(req.body);
    const conn = await getConnectionById(body.connectionId);
    if (!conn) return reply.code(404).send({ error: 'Connection not found' });

    const keys = await resolveProviderKeys();
    const provider = body.modelProvider ?? keys.defaultProvider;
    const model =
      body.modelName ?? (provider === 'gemini' ? keys.defaultGeminiModel : keys.defaultOpenRouterModel);

    const id = `conv_${crypto.randomUUID().slice(0, 12)}`;
    const res = await appDb.query(
      `INSERT INTO conversations (id, connection_id, title, model_provider, model_name)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, connection_id AS "connectionId", title, model_provider AS "modelProvider",
                 model_name AS "modelName", created_at AS "createdAt", updated_at AS "updatedAt"`,
      [id, conn.id, body.title ?? 'New chat', provider, model]
    );
    return { conversation: res.rows[0] };
  });

  app.get('/api/conversations/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const convRes = await appDb.query(
      `SELECT id, connection_id AS "connectionId", title, model_provider AS "modelProvider",
              model_name AS "modelName", created_at AS "createdAt", updated_at AS "updatedAt"
       FROM conversations WHERE id = $1`,
      [id]
    );
    const conversation = convRes.rows[0];
    if (!conversation) return reply.code(404).send({ error: 'Conversation not found' });

    const msgsRes = await appDb.query(
      `SELECT id, role, content_markdown AS "contentMarkdown",
              agent_steps_json AS "agentSteps", created_at AS "createdAt"
       FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC`,
      [id]
    );
    const surfRes = await appDb.query(
      `SELECT surface_id AS "surfaceId", message_id AS "messageId", catalog_id AS "catalogId",
              root_id AS "rootId", title, components_json AS "components",
              data_model_json AS "dataModel", messages_json AS "messages",
              sql_text AS "sqlText", is_pinned AS "isPinned", updated_at AS "updatedAt"
       FROM a2ui_surfaces WHERE conversation_id = $1 ORDER BY created_at ASC`,
      [id]
    );

    return { conversation, messages: msgsRes.rows, surfaces: surfRes.rows };
  });

  app.patch('/api/conversations/:id', async (req) => {
    const { id } = req.params as { id: string };
    const body = z
      .object({
        title: z.string().min(1).max(120).optional(),
        modelProvider: z.enum(['gemini', 'openrouter']).optional(),
        modelName: z.string().min(1).optional(),
      })
      .parse(req.body);
    await appDb.query(
      `UPDATE conversations
       SET title = COALESCE($2, title),
           model_provider = COALESCE($3, model_provider),
           model_name = COALESCE($4, model_name),
           updated_at = NOW()
       WHERE id = $1`,
      [id, body.title ?? null, body.modelProvider ?? null, body.modelName ?? null]
    );
    return { ok: true };
  });

  app.delete('/api/conversations/:id', async (req) => {
    const { id } = req.params as { id: string };
    await appDb.query(`DELETE FROM conversations WHERE id = $1`, [id]);
    return { ok: true };
  });

  // ── SSE Chat & A2UI Streaming ──────────────────────────────────────────────
  app.post('/api/chat/:conversationId/stream', async (req, reply) => {
    const { conversationId } = req.params as { conversationId: string };
    const body = z
      .object({
        prompt: z.string().min(1),
        provider: z.enum(['gemini', 'openrouter']).optional(),
        model: z.string().optional(),
        targetSurfaceId: z.string().optional(),
      })
      .parse(req.body);

    const convRes = await appDb.query<{
      id: string;
      connection_id: string;
      model_provider: 'gemini' | 'openrouter';
      model_name: string;
    }>(`SELECT id, connection_id, model_provider, model_name FROM conversations WHERE id = $1`, [
      conversationId,
    ]);
    const conv = convRes.rows[0];
    if (!conv) return reply.code(404).send({ error: 'Conversation not found' });

    const conn = await getConnectionById(conv.connection_id);
    if (!conn) return reply.code(404).send({ error: 'Connected database no longer exists' });

    const keys = await resolveProviderKeys();
    const provider = body.provider ?? conv.model_provider ?? keys.defaultProvider;
    const model =
      body.model ??
      conv.model_name ??
      (provider === 'gemini' ? keys.defaultGeminiModel : keys.defaultOpenRouterModel);

    // Hijack response for clean SSE streaming
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': req.headers.origin || env.corsOrigin,
    });

    const controller = new AbortController();
    req.raw.on('close', () => controller.abort());

    const send = (event: string, data: unknown) => {
      if (reply.raw.writableEnded) return;
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      await runChatTurn({
        conversationId,
        connection: conn,
        userPrompt: body.prompt,
        provider,
        model,
        poolManager,
        emitter: { send },
        targetSurfaceId: body.targetSurfaceId,
        signal: controller.signal,
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        send('error', { message: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      if (!reply.raw.writableEnded) reply.raw.end();
    }
  });

  // Upward A2UI Action roundtrip (drill-down, follow-up, interactive filter)
  app.post('/api/chat/:conversationId/action', async (req, reply) => {
    const { conversationId } = req.params as { conversationId: string };
    const parsed = A2uiClientActionSchema.parse(req.body);
    const { surfaceId, name, context } = parsed.action;

    const convRes = await appDb.query<{
      id: string;
      connection_id: string;
      model_provider: 'gemini' | 'openrouter';
      model_name: string;
    }>(`SELECT id, connection_id, model_provider, model_name FROM conversations WHERE id = $1`, [
      conversationId,
    ]);
    const conv = convRes.rows[0];
    if (!conv) return reply.code(404).send({ error: 'Conversation not found' });
    const conn = await getConnectionById(conv.connection_id);
    if (!conn) return reply.code(404).send({ error: 'Connected database not found' });

    // Translate structured A2UI action into a targeted analytical prompt
    let derivedPrompt = '';
    if (name === 'follow_up' && typeof context.prompt === 'string') {
      derivedPrompt = context.prompt;
    } else if (name === 'drill_down') {
      const dim = typeof context.dimension === 'string' ? context.dimension : 'category';
      const val = context.value !== undefined ? String(context.value) : '';
      derivedPrompt = val
        ? `Drill down into records where ${dim} = "${val}". Show key KPIs, trend or breakdown, and top rows.`
        : `Break down the previous result further by ${dim}.`;
    } else {
      derivedPrompt = `User triggered UI action "${name}" on surface ${surfaceId} with context ${JSON.stringify(context)}. Update the view accordingly.`;
    }

    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': req.headers.origin || env.corsOrigin,
    });

    const controller = new AbortController();
    req.raw.on('close', () => controller.abort());
    const send = (event: string, data: unknown) => {
      if (reply.raw.writableEnded) return;
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      await runChatTurn({
        conversationId,
        connection: conn,
        userPrompt: derivedPrompt,
        provider: conv.model_provider,
        model: conv.model_name,
        poolManager,
        emitter: { send },
        signal: controller.signal,
      });
    } catch (err) {
      if (!controller.signal.aborted) {
        send('error', { message: err instanceof Error ? err.message : String(err) });
      }
    } finally {
      if (!reply.raw.writableEnded) reply.raw.end();
    }
  });

  // ── Pinned Artifacts & Live Surface Refresh ────────────────────────────────
  app.get('/api/artifacts', async () => {
    const res = await appDb.query(`
      SELECT s.surface_id AS "surfaceId", s.conversation_id AS "conversationId",
             s.title, s.catalog_id AS "catalogId", s.root_id AS "rootId",
             s.components_json AS "components", s.data_model_json AS "dataModel",
             s.messages_json AS "messages", s.sql_text AS "sqlText",
             s.is_pinned AS "isPinned", s.updated_at AS "updatedAt",
             c.connection_id AS "connectionId", conn.name AS "connectionName", conn.color AS "connectionColor"
      FROM a2ui_surfaces s
      JOIN conversations c ON c.id = s.conversation_id
      JOIN connections conn ON conn.id = c.connection_id
      WHERE s.is_pinned = true
      ORDER BY s.updated_at DESC
    `);
    return { artifacts: res.rows };
  });

  app.patch('/api/surfaces/:surfaceId/pin', async (req) => {
    const { surfaceId } = req.params as { surfaceId: string };
    const { isPinned } = z.object({ isPinned: z.boolean() }).parse(req.body);
    await appDb.query(`UPDATE a2ui_surfaces SET is_pinned = $2, updated_at = NOW() WHERE surface_id = $1`, [
      surfaceId,
      isPinned,
    ]);
    return { ok: true, surfaceId, isPinned };
  });

  // Zero-token live refresh of a pinned surface's SQL dataModel!
  app.post('/api/surfaces/:surfaceId/refresh', async (req, reply) => {
    const { surfaceId } = req.params as { surfaceId: string };
    const res = await appDb.query<{
      surface_id: string;
      sql_text: string | null;
      data_model_json: Record<string, unknown>;
      connection_id: string;
    }>(
      `SELECT s.surface_id, s.sql_text, s.data_model_json, c.connection_id
       FROM a2ui_surfaces s
       JOIN conversations c ON c.id = s.conversation_id
       WHERE s.surface_id = $1`,
      [surfaceId]
    );
    const row = res.rows[0];
    if (!row || !row.sql_text) {
      return reply.code(404).send({ error: 'Surface or saved SQL not found.' });
    }
    const conn = await getConnectionById(row.connection_id);
    if (!conn) return reply.code(404).send({ error: 'Connection not found.' });

    try {
      const exec = await poolManager.executeReadOnlyQuery(conn.id, toPoolConfig(conn), row.sql_text, {
        maxRows: env.sqlMaxRows,
        timeoutMs: env.sqlStatementTimeoutMs,
      });
      const nextDataModel: Record<string, unknown> = {
        ...row.data_model_json,
        query: {
          rows: exec.rows,
          rowCount: exec.rowCount,
          executionMs: exec.executionMs,
          truncated: exec.truncated,
        },
      };
      const updateMsg: A2uiServerMessage = {
        version: A2UI_PROTOCOL_VERSION,
        updateDataModel: {
          surfaceId,
          dataModel: nextDataModel,
        },
      };
      await appDb.query(
        `UPDATE a2ui_surfaces SET data_model_json = $2::jsonb, updated_at = NOW() WHERE surface_id = $1`,
        [surfaceId, JSON.stringify(nextDataModel)]
      );
      return { ok: true, surfaceId, dataModel: nextDataModel, message: updateMsg };
    } catch (err) {
      return reply.code(400).send({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // Graceful shutdown
  const close = async () => {
    await app.close();
    await poolManager.closeAll();
    await appDb.end();
    process.exit(0);
  };
  process.on('SIGINT', close);
  process.on('SIGTERM', close);

  await app.listen({ port: env.serverPort, host: env.serverHost });
}

main().catch((err) => {
  console.error('[server] fatal startup error:', err);
  process.exit(1);
});
