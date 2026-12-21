import Fastify from 'fastify';
import { Effect } from 'effect';
import { expect, test, vi } from 'vitest';
import { Client } from 'pg';
import { normalizeRowsAndStats } from '@chat-with-db/db-core';
import { buildDeterministicSurface } from '@chat-with-db/a2ui-catalog';

vi.mock('../agent/query-router.js', () => ({
  routeIncomingQuery: () => Effect.succeed({ route: 'restyle_last_surface', decidedBy: 'stub' }),
}));
vi.mock('../agent/block-resolver.js', () => ({
  resolveSurfacePresentation: () =>
    Effect.succeed({
      decidedBy: 'stub',
      hasExplicitOverride: true,
      viewMode: 'table_only',
    }),
}));

// Explicit opt-in. The app database configured in .env must never be used by this test.
const url = process.env.QUERYCANVAS_TEST_DATABASE_URL;
test.skipIf(!url)('Postgres refresh, SSE restyle and transactional replay', async () => {
  const target = new URL(url!);
  const schema = 'qc_test_' + crypto.randomUUID().replaceAll('-', '');
  const admin = new Client({ connectionString: url });
  await admin.connect();
  await admin.query('CREATE SCHEMA ' + schema);
  const isolated = new URL(target);
  isolated.searchParams.set('options', '-c search_path=' + schema);

  const app = Fastify();
  const { env } = await import('../env.js');
  const { getConnectionById, query, runMigrations, toPoolConfig } = await import('../db.js');
  const { ConnectionPools } = await import('../infrastructure/pools.js');
  const { makeRuntime } = await import('../runtime.js');
  const { encryptSecret } = await import('../vault.js');
  const { registerRoutes } = await import('../routes/index.js');

  const runtime = makeRuntime({ ...env, appDatabaseUrl: isolated.href });
  try {
    const current = await runtime.runPromise(
      query<{ name: string }>('SELECT current_schema() AS name'),
    );
    expect(current.rows[0]?.name).toBe(schema);

    await runtime.runPromise(runMigrations());
    await runtime.runPromise(runMigrations());
    await registerRoutes(app, { runtime });

    await runtime.runPromise(
      query(
        `INSERT INTO connections (id,name,host,port,database_name,username,encrypted_password)
         VALUES ('db','fixture',$1,$2,$3,$4,$5)`,
        [
          target.hostname,
          Number(target.port || 5432),
          target.pathname.slice(1),
          decodeURIComponent(target.username),
          encryptSecret(decodeURIComponent(target.password), env.encryptionKey),
        ],
      ),
    );
    await runtime.runPromise(
      query("INSERT INTO conversations (id,connection_id,title) VALUES ('thread','db','New chat')"),
    );

    const sql = "SELECT 'West' AS region, 100 AS revenue UNION ALL SELECT 'East', 200";
    const original = buildDeterministicSurface({
      surfaceId: 's',
      title: 'Revenue',
      sql,
      tables: [],
      viewMode: 'dashboard',
      executionMs: 2,
      rowCount: 2,
      truncated: false,
      ...normalizeRowsAndStats(
        [],
        [
          { region: 'West', revenue: 10 },
          { region: 'East', revenue: 20 },
        ],
      ),
    });
    await runtime.runPromise(
      query(
        `INSERT INTO a2ui_surfaces (id,surface_id,conversation_id,catalog_id,components_json,data_model_json,sql_text)
         VALUES ('row','s','thread','catalog',$1,$2,$3)`,
        [JSON.stringify(original.components), JSON.stringify(original.dataModel), sql],
      ),
    );

    const manual = await app.inject({
      method: 'POST',
      url: '/api/query/execute',
      payload: { connectionId: 'db', sql },
    });
    expect(manual.statusCode, manual.body).toBe(200);
    expect(manual.json().rowCount).toBe(2);

    const refreshed = await app.inject({ method: 'POST', url: '/api/surfaces/s/refresh' });
    expect(refreshed.statusCode, refreshed.body).toBe(200);
    expect(refreshed.json().components).toContainEqual(
      expect.objectContaining({ id: 'kpi_sum', value: 300 }),
    );

    const turn = await app.inject({
      method: 'POST',
      url: '/api/chat/thread/stream',
      payload: { prompt: 'Show as a table' },
    });
    expect(turn.body).toContain('event: done');
    expect(turn.body).not.toContain('event: error');

    const replay = await app.inject({ method: 'GET', url: '/api/conversations/thread' });
    expect(replay.json().messages).toHaveLength(2);
    expect(replay.json().surfaces).toHaveLength(2);
    expect(replay.json().surfaces[1].dataModel.query.rows).toEqual(
      refreshed.json().dataModel.query.rows,
    );

    // A query blocked on a table lock must release its client when interrupted.
    const pool = await runtime.runPromise(ConnectionPools);
    const conn = await runtime.runPromise(getConnectionById('db'));
    const config = toPoolConfig(conn!, env.encryptionKey);
    const controller = new AbortController();
    await admin.query('BEGIN');
    try {
      await admin.query(`LOCK TABLE ${schema}.connections IN ACCESS EXCLUSIVE MODE`);
      const blocked = pool.executeReadOnlyQuery(
        'db',
        config,
        `SELECT id FROM ${schema}.connections`,
        { signal: controller.signal },
      );
      const rejected = expect(blocked).rejects.toMatchObject({ name: 'AbortError' });
      await vi.waitFor(
        async () => {
          const { rowCount } = await admin.query(
            `SELECT pid FROM pg_locks WHERE relation=$1::regclass AND NOT granted`,
            [schema + '.connections'],
          );
          expect(rowCount).toBe(1);
        },
        { timeout: 1500, interval: 10 },
      );
      controller.abort();
      await rejected;
      const next = await pool.executeReadOnlyQuery('db', config, 'SELECT 42 AS answer');
      expect(next.rows).toEqual([{ answer: 42 }]);
    } finally {
      controller.abort();
      await admin.query('ROLLBACK');
    }
  } finally {
    await app.close();
    await runtime.dispose();
    await admin.query('DROP SCHEMA ' + schema + ' CASCADE');
    await admin.end();
  }
});
