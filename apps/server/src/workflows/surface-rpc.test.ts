import { expect, it } from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { buildDeterministicSurface } from '@chat-with-db/a2ui-catalog';
import { normalizeRowsAndStats } from '@chat-with-db/db-core';
import type { StoredConnectionRow } from '../db.js';
import { QueryExecutor } from './query.js';
import { AnalysisStore, type SavedAnalysis } from './refresh.js';
import { executeRpc } from './surface-rpc.js';

const connection: StoredConnectionRow = {
  id: 'db',
  name: 'Demo',
  engine: 'postgres',
  color: '#6366f1',
  host: 'localhost',
  port: 5432,
  database_name: 'demo',
  username: 'reader',
  encrypted_password: '',
  ssl_mode: 'disable',
  privacy_mode: 'schema_only',
  is_sample: false,
  is_read_only_role: true,
  postgres_version: null,
  status: 'connected',
  last_synced_at: null,
  created_at: '',
};

const baseRows = [
  { month: '2026-01-10', revenue: 10 },
  { month: '2026-01-20', revenue: 15 },
  { month: '2026-02-05', revenue: 20 },
];

const initialSurface = buildDeterministicSurface({
  ...normalizeRowsAndStats([], baseRows),
  sql: 'SELECT month, revenue FROM orders',
  tables: ['orders'],
  rowCount: baseRows.length,
  executionMs: 5,
  truncated: false,
  title: 'Monthly Revenue',
  surfaceId: 'surf_1',
  viewMode: 'dashboard',
});

const savedRow: SavedAnalysis = {
  surface_id: 'surf_1',
  connection_id: 'db',
  title: 'Monthly Revenue',
  sql_text: 'SELECT month, revenue FROM orders',
  components_json: initialSurface.components,
  data_model_json: initialSurface.dataModel,
  revision: 'rev_1',
};

function makeLayers(options?: {
  row?: SavedAnalysis;
  saveResult?: string | undefined;
  onSql?: (sql: string) => void;
}) {
  const row = 'row' in (options ?? {}) ? options?.row : savedRow;
  const saveResult = 'saveResult' in (options ?? {}) ? options?.saveResult : 'rev_2';
  const store = Layer.succeed(AnalysisStore, {
    load: () => Effect.succeed(row),
    connection: () => Effect.succeed(connection),
    save: () => Effect.succeed(saveResult),
  });
  const executor = Layer.succeed(QueryExecutor, {
    execute: (_conn, sql) => {
      options?.onSql?.(sql);
      return Effect.succeed({
        ...normalizeRowsAndStats([], baseRows),
        sql,
        tables: ['orders'],
        rowCount: baseRows.length,
        executionMs: 3,
        truncated: false,
      });
    },
  });
  return Layer.merge(store, executor);
}

it.effect('enforces caller permissions with 403', () =>
  Effect.gen(function* () {
    const error = yield* executeRpc('surf_1', {
      version: '1.0',
      functionName: 'rename_surface',
      caller: 'agent',
      args: { title: 'Blocked' },
    }).pipe(Effect.flip, Effect.provide(makeLayers()));
    expect(error).toMatchObject({ _tag: 'HttpFailure', status: 403 });
  }),
);

it.effect('handles rename, update_chart_spec, paginate, and change_time_grain', () =>
  Effect.gen(function* () {
    const renamed = yield* executeRpc('surf_1', {
      version: '1.0',
      functionName: 'rename_surface',
      caller: 'renderer',
      args: { title: 'Q1 Revenue' },
    }).pipe(Effect.provide(makeLayers()));
    expect(renamed).toMatchObject({ ok: true, title: 'Q1 Revenue', updatedAt: 'rev_2' });

    const chartComp = savedRow.components_json.find((c) => c.component === 'Chart')!;
    const updated = yield* executeRpc('surf_1', {
      version: '1.0',
      functionName: 'update_chart_spec',
      caller: 'renderer',
      args: { componentId: chartComp.id, chartType: 'bar', title: 'Bar Revenue' },
    }).pipe(Effect.provide(makeLayers()));
    expect(updated).toMatchObject({ ok: true, updatedAt: 'rev_2' });

    const page = yield* executeRpc('surf_1', {
      version: '1.0',
      functionName: 'paginate_surface',
      caller: 'agent',
      args: { page: 2, pageSize: 2 },
    }).pipe(Effect.provide(makeLayers()));
    expect(page).toMatchObject({ ok: true, page: 2, pageSize: 2, totalRows: 3 });
    expect((page as { rows: unknown[] }).rows).toHaveLength(1);

    const grained = yield* executeRpc('surf_1', {
      version: '1.0',
      functionName: 'change_time_grain',
      caller: 'renderer',
      args: { grain: 'month', dateKey: 'month' },
    }).pipe(Effect.provide(makeLayers()));
    expect(grained).toMatchObject({ ok: true, grain: 'month', updatedAt: 'rev_2' });
    const chartRows = (
      grained as unknown as {
        dataModel: { query: { chartRows: Array<{ month: string; revenue: number }> } };
      }
    ).dataModel.query.chartRows;
    expect(chartRows).toEqual([
      { month: '2026-01-01', revenue: 25 },
      { month: '2026-02-01', revenue: 20 },
    ]);
  }),
);

it.effect('wraps SQL for sort_surface and filter_surface', () =>
  Effect.gen(function* () {
    const executed: string[] = [];
    const layers = makeLayers({ onSql: (sql) => executed.push(sql) });
    yield* executeRpc('surf_1', {
      version: '1.0',
      functionName: 'sort_surface',
      caller: 'renderer',
      args: { column: 'revenue', direction: 'asc' },
    }).pipe(Effect.provide(layers));
    yield* executeRpc('surf_1', {
      version: '1.0',
      functionName: 'filter_surface',
      caller: 'renderer',
      args: { column: 'month', value: '2026-01-10' },
    }).pipe(Effect.provide(layers));

    expect(executed[0]).toContain('ORDER BY "revenue" ASC');
    expect(executed[1]).toContain(`CAST("month" AS text) = '2026-01-10'`);
  }),
);

it.effect(
  'returns MissingAnalysis for unknown surface and ConcurrentEdit on revision conflict',
  () =>
    Effect.gen(function* () {
      const missing = yield* executeRpc('missing', {
        version: '1.0',
        functionName: 'paginate_surface',
        caller: 'renderer',
        args: {},
      }).pipe(Effect.flip, Effect.provide(makeLayers({ row: undefined })));
      expect(missing).toMatchObject({ _tag: 'MissingAnalysis' });

      const conflict = yield* executeRpc('surf_1', {
        version: '1.0',
        functionName: 'rename_surface',
        caller: 'renderer',
        args: { title: 'Race' },
      }).pipe(Effect.flip, Effect.provide(makeLayers({ saveResult: undefined })));
      expect(conflict).toMatchObject({ _tag: 'ConcurrentEdit' });
    }),
);
