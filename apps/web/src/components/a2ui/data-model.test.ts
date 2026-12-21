import { expect, test } from 'vitest';
import { buildDeterministicSurface, deriveResultComponents } from '@chat-with-db/a2ui-catalog';
import { deriveEffectiveDataModel } from './data-model';

test('local edits survive refresh and update grouped charts, KPIs and row counts together', () => {
  const rows = [
    { region: 'West', revenue: 10 },
    { region: 'West', revenue: 20 },
  ];
  const surface = buildDeterministicSurface({
    surfaceId: 'demo',
    title: 'Revenue',
    sql: 'SELECT region, revenue FROM sales',
    tables: ['sales'],
    executionMs: 1,
    truncated: false,
    rowCount: 2,
    rows,
    viewMode: 'dashboard',
    columns: [
      { name: 'region', semanticType: 'string', format: 'text', nullCount: 0, distinctCount: 1 },
      {
        name: 'revenue',
        semanticType: 'number',
        format: 'currency',
        nullCount: 0,
        distinctCount: 2,
      },
    ],
  });
  const patch = { '/filters/minThreshold': 150 };
  const query = surface.dataModel.query as {
    rows: typeof rows;
    chartRows: typeof rows;
    truncated: boolean;
    executionMs: number;
  };
  const refreshed = { ...query, rows: rows.map((r) => ({ ...r, revenue: r.revenue * 10 })) };
  const filtered = deriveEffectiveDataModel({ query: refreshed }, patch, 'all', surface.components)
    .query as typeof query;
  expect(filtered.rows).toEqual([{ region: 'West', revenue: 200 }]);
  expect(filtered.chartRows).toEqual(filtered.rows);
  const kpis = (q: typeof query) =>
    deriveResultComponents(surface.components, q)
      .filter((c) => c.component === 'KpiCard')
      .map((c) => c.value);
  expect(kpis(query)).toEqual([30, 15, 2]);
  expect(kpis(refreshed)).toEqual([300, 150, 2]);
  expect(kpis(filtered)).toEqual([200, 200, 1]);
  expect(kpis({ ...filtered, rows: [] })).toEqual(['—', '—', 0]);
});
