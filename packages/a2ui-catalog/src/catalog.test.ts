import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeterministicSurface,
  computePeriodDelta,
  deriveResultComponents,
  evaluateCall,
  evaluateCondition,
  formatValue,
  recomputeChartRows,
  resolvePointer,
  setPointer,
  validateSurfaceGraph,
  A2uiComponentSchema,
} from './index.js';

describe('a2ui-catalog pointer utilities', () => {
  it('resolves nested RFC 6901 JSON pointers', () => {
    const model = { query: { rows: [{ revenue: 4200 }, { revenue: 1800 }] } };
    assert.equal(resolvePointer(model, '/query/rows/0/revenue'), 4200);
    assert.equal(resolvePointer(model, '/query/rows/1/revenue'), 1800);
    assert.equal(resolvePointer(model, '/query/missing'), undefined);
  });

  it('immutably sets nested values', () => {
    const base = { filters: { region: 'NA' } };
    const next = setPointer(base, '/filters/region', 'EMEA');
    assert.equal(resolvePointer(base, '/filters/region'), 'NA');
    assert.equal(resolvePointer(next, '/filters/region'), 'EMEA');
  });

  it('formats currency, cents, percent, and compact values', () => {
    assert.equal(formatValue(125000, 'currency_cents'), '$1,250');
    assert.equal(formatValue(84.234, 'percent'), '84.2%');
    assert.equal(formatValue(1250, 'currency'), '$1,250');
  });
});

describe('buildDeterministicSurface', () => {
  it('emits valid A2UI v1.0 surface messages and passes graph validation', () => {
    const result = buildDeterministicSurface({
      surfaceId: 'surf_1',
      title: 'Monthly Revenue',
      sql: 'SELECT month, revenue_usd FROM monthly_org_revenue',
      executionMs: 24,
      rowCount: 3,
      truncated: false,
      tables: ['monthly_org_revenue'],
      columns: [
        { name: 'month', semanticType: 'date', format: 'date', nullCount: 0, distinctCount: 3 },
        {
          name: 'revenue_usd',
          semanticType: 'number',
          format: 'currency',
          nullCount: 0,
          distinctCount: 3,
          sum: 30000,
          avg: 10000,
        },
      ],
      rows: [
        { month: '2026-10-01', revenue_usd: 8000 },
        { month: '2026-11-01', revenue_usd: 10000 },
        { month: '2026-12-01', revenue_usd: 12000 },
      ],
      followUps: [{ label: 'By region', prompt: 'Break down by region' }],
    });

    assert.equal(result.messages.length, 3);
    for (const c of result.components) {
      assert.doesNotThrow(() => A2uiComponentSchema.parse(c));
    }
    const graph = validateSurfaceGraph(result.components, 'root');
    assert.equal(graph.ok, true, graph.errors.join(', '));
  });

  it('renders aggregated chart for 1,000 ungrouped rows and honors chart_only mode', () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      metric_date: `2026-01-${String((i % 28) + 1).padStart(2, '0')}`,
      gross_revenue_usd: 100,
    }));
    const result = buildDeterministicSurface({
      surfaceId: 'surf_big',
      title: 'Daily Revenue Trend',
      sql: 'SELECT metric_date, gross_revenue_usd FROM daily_revenue_metrics',
      executionMs: 6,
      rowCount: 1000,
      truncated: true,
      tables: ['daily_revenue_metrics'],
      columns: [
        {
          name: 'metric_date',
          semanticType: 'date',
          format: 'date',
          nullCount: 0,
          distinctCount: 28,
        },
        {
          name: 'gross_revenue_usd',
          semanticType: 'number',
          format: 'currency',
          nullCount: 0,
          distinctCount: 1,
          sum: 100000,
          avg: 100,
        },
      ],
      rows,
      chartHint: 'line',
      viewMode: 'chart_only',
    });

    const chart = result.components.find((c) => c.component === 'Chart');
    assert.ok(chart, 'Expected Chart component even for 1,000 rows');
    if (chart && chart.component === 'Chart') {
      assert.equal(chart.dataPath, '/query/chartRows');
    }
    assert.equal(
      result.components.some((c) => c.component === 'DataTable'),
      false,
      'Expected no DataTable in chart_only mode',
    );
    assert.equal(
      result.components.some((c) => c.component === 'KpiGrid'),
      false,
      'Expected no KpiGrid in chart_only mode',
    );
    assert.equal(
      result.components.some((c) => c.component === 'SqlInspector'),
      false,
      'Expected no SqlInspector in chart_only mode',
    );
    const chartRows = (result.dataModel.query as { chartRows: unknown[] }).chartRows;
    assert.equal(chartRows.length, 28);
    assert.equal(validateSurfaceGraph(result.components, 'root').ok, true);
  });

  it('supports explicit individual component combos via includeBlocks', () => {
    const result = buildDeterministicSurface({
      surfaceId: 'surf_combo',
      title: 'Revenue KPI + Chart',
      sql: 'SELECT month, revenue_usd FROM monthly_org_revenue',
      executionMs: 5,
      rowCount: 2,
      truncated: false,
      tables: ['monthly_org_revenue'],
      columns: [
        { name: 'month', semanticType: 'date', format: 'date', nullCount: 0, distinctCount: 2 },
        {
          name: 'revenue_usd',
          semanticType: 'number',
          format: 'currency',
          nullCount: 0,
          distinctCount: 2,
          sum: 5000,
          avg: 2500,
        },
      ],
      rows: [
        { month: '2026-11-01', revenue_usd: 2000 },
        { month: '2026-12-01', revenue_usd: 3000 },
      ],
      includeBlocks: ['kpi', 'chart'],
    });
    assert.equal(
      result.components.some((c) => c.component === 'KpiGrid'),
      true,
    );
    assert.equal(
      result.components.some((c) => c.component === 'Chart'),
      true,
    );
    assert.equal(
      result.components.some((c) => c.component === 'DataTable'),
      false,
    );
    assert.equal(
      result.components.some((c) => c.component === 'SqlInspector'),
      false,
    );
    assert.equal(validateSurfaceGraph(result.components, 'root').ok, true);
  });

  it('defaults multi-row time series to chart only without unsolicited KPI cards', () => {
    const result = buildDeterministicSurface({
      surfaceId: 'surf_minimal',
      title: 'Daily Trend',
      sql: 'SELECT metric_date, revenue_usd FROM daily_revenue_metrics',
      executionMs: 4,
      rowCount: 2,
      truncated: false,
      tables: ['daily_revenue_metrics'],
      columns: [
        {
          name: 'metric_date',
          semanticType: 'date',
          format: 'date',
          nullCount: 0,
          distinctCount: 2,
        },
        {
          name: 'revenue_usd',
          semanticType: 'number',
          format: 'currency',
          nullCount: 0,
          distinctCount: 2,
          sum: 5000,
          avg: 2500,
        },
      ],
      rows: [
        { metric_date: '2026-11-01', revenue_usd: 2000 },
        { metric_date: '2026-11-02', revenue_usd: 3000 },
      ],
    });
    assert.equal(
      result.components.some((c) => c.component === 'Chart'),
      true,
    );
    assert.equal(
      result.components.some((c) => c.component === 'KpiGrid'),
      false,
    );
    assert.equal(
      result.components.some((c) => c.component === 'SqlInspector'),
      false,
    );
    assert.equal(
      result.components.some((c) => c.component === 'DataTable'),
      false,
    );
  });

  it('emits Accordion, CardGrid, Progress, and Slider shadcn components', () => {
    const result = buildDeterministicSurface({
      surfaceId: 'surf_shadcn',
      title: 'Regional Breakdown',
      sql: 'SELECT region, revenue_usd FROM regional_rev',
      executionMs: 3,
      rowCount: 2,
      truncated: false,
      tables: ['regional_rev'],
      columns: [
        { name: 'region', semanticType: 'string', format: 'text', nullCount: 0, distinctCount: 2 },
        {
          name: 'revenue_usd',
          semanticType: 'number',
          format: 'currency',
          nullCount: 0,
          distinctCount: 2,
          sum: 3000,
          avg: 1500,
        },
      ],
      rows: [
        { region: 'EMEA', revenue_usd: 2000 },
        { region: 'NA', revenue_usd: 1000 },
      ],
      includeBlocks: ['slider', 'cards', 'accordion', 'progress'],
    });
    assert.equal(
      result.components.some((c) => c.component === 'Slider'),
      true,
    );
    assert.equal(
      result.components.some((c) => c.component === 'CardGrid'),
      true,
    );
    assert.equal(
      result.components.some((c) => c.component === 'Accordion'),
      true,
    );
    assert.equal(
      result.components.some((c) => c.component === 'Progress'),
      true,
    );
    assert.equal(validateSurfaceGraph(result.components, 'root').ok, true);
  });

  it('pivots long-form rows into multi-series stacked_bar / stacked_area charts', () => {
    const result = buildDeterministicSurface({
      surfaceId: 'surf_stacked',
      title: 'Monthly Revenue by Region',
      sql: 'SELECT month, region, revenue_usd FROM rev_by_region',
      executionMs: 5,
      rowCount: 4,
      truncated: false,
      tables: ['rev_by_region'],
      columns: [
        { name: 'month', semanticType: 'date', format: 'date', nullCount: 0, distinctCount: 2 },
        { name: 'region', semanticType: 'string', format: 'badge', nullCount: 0, distinctCount: 2 },
        {
          name: 'revenue_usd',
          semanticType: 'number',
          format: 'currency',
          nullCount: 0,
          distinctCount: 4,
          sum: 9000,
          avg: 2250,
        },
      ],
      rows: [
        { month: '2026-10-01', region: 'EMEA', revenue_usd: 3000 },
        { month: '2026-10-01', region: 'NA', revenue_usd: 1500 },
        { month: '2026-11-01', region: 'EMEA', revenue_usd: 2500 },
        { month: '2026-11-01', region: 'NA', revenue_usd: 2000 },
      ],
      chartHint: 'stacked_bar',
      includeBlocks: ['chart'],
    });
    const chart = result.components.find((c) => c.component === 'Chart');
    assert.ok(chart && chart.component === 'Chart');
    assert.equal(chart.chartType, 'stacked_bar');
    assert.equal(chart.dataPath, '/query/chartRows');
    assert.equal(chart.series.length, 2);
    assert.deepEqual(
      chart.series.map((s) => s.label),
      ['EMEA', 'NA'],
    );
    const chartRows = (result.dataModel.query as { chartRows: Array<Record<string, unknown>> })
      .chartRows;
    assert.equal(chartRows.length, 2);
    assert.equal(chartRows[0]!.EMEA, 3000);
    assert.equal(chartRows[0]!.NA, 1500);
    assert.doesNotThrow(() => A2uiComponentSchema.parse(chart));
    assert.doesNotThrow(() => A2uiComponentSchema.parse({ ...chart, chartType: 'stacked_area' }));
    assert.doesNotThrow(() =>
      A2uiComponentSchema.parse({ ...chart, chartType: 'stacked_horizontal_bar' }),
    );
    assert.equal(validateSurfaceGraph(result.components, 'root').ok, true);
  });

  it('recomputes aggregated and pivoted chartRows on live refresh (with or without chartSource)', () => {
    const aggSurface = buildDeterministicSurface({
      surfaceId: 'surf_agg_refresh',
      title: 'Daily Revenue',
      sql: 'SELECT metric_date, gross_revenue_usd FROM daily_revenue_metrics',
      executionMs: 4,
      rowCount: 3,
      truncated: false,
      tables: ['daily_revenue_metrics'],
      columns: [
        {
          name: 'metric_date',
          semanticType: 'date',
          format: 'date',
          nullCount: 0,
          distinctCount: 2,
        },
        {
          name: 'gross_revenue_usd',
          semanticType: 'number',
          format: 'currency',
          nullCount: 0,
          distinctCount: 3,
          sum: 350,
          avg: 116.67,
        },
      ],
      rows: [
        { metric_date: '2026-01-01', gross_revenue_usd: 100 },
        { metric_date: '2026-01-01', gross_revenue_usd: 50 },
        { metric_date: '2026-01-02', gross_revenue_usd: 200 },
      ],
      chartHint: 'line',
      viewMode: 'chart_only',
    });

    const refreshedAgg = recomputeChartRows(aggSurface.components, aggSurface.dataModel, [
      { metric_date: '2026-01-02', gross_revenue_usd: 300 },
      { metric_date: '2026-01-01', gross_revenue_usd: 120 },
      { metric_date: '2026-01-01', gross_revenue_usd: 80 },
    ]);
    assert.ok(refreshedAgg);
    assert.deepEqual(refreshedAgg.chartRows, [
      { metric_date: '2026-01-01', gross_revenue_usd: 200 },
      { metric_date: '2026-01-02', gross_revenue_usd: 300 },
    ]);

    const stackedSurface = buildDeterministicSurface({
      surfaceId: 'surf_pivot_refresh',
      title: 'Monthly Revenue by Region',
      sql: 'SELECT month, region, revenue_usd FROM rev_by_region',
      executionMs: 5,
      rowCount: 4,
      truncated: false,
      tables: ['rev_by_region'],
      columns: [
        { name: 'month', semanticType: 'date', format: 'date', nullCount: 0, distinctCount: 2 },
        { name: 'region', semanticType: 'string', format: 'badge', nullCount: 0, distinctCount: 2 },
        {
          name: 'revenue_usd',
          semanticType: 'number',
          format: 'currency',
          nullCount: 0,
          distinctCount: 4,
          sum: 9000,
          avg: 2250,
        },
      ],
      rows: [
        { month: '2026-10-01', region: 'EMEA', revenue_usd: 3000 },
        { month: '2026-10-01', region: 'NA', revenue_usd: 1500 },
        { month: '2026-11-01', region: 'EMEA', revenue_usd: 2500 },
        { month: '2026-11-01', region: 'NA', revenue_usd: 2000 },
      ],
      chartHint: 'stacked_bar',
      includeBlocks: ['chart'],
    });

    // Simulate legacy persisted surface without chartSource metadata
    const legacyDataModel = {
      ...stackedSurface.dataModel,
      query: { rows: (stackedSurface.dataModel.query as { rows: unknown[] }).rows },
    };
    const refreshedPivot = recomputeChartRows(stackedSurface.components, legacyDataModel, [
      { month: '2026-11-01', region: 'EMEA', revenue_usd: 5000 },
      { month: '2026-11-01', region: 'NA', revenue_usd: 2200 },
      { month: '2026-10-01', region: 'EMEA', revenue_usd: 3100 },
      { month: '2026-10-01', region: 'NA', revenue_usd: 1600 },
    ]);
    assert.ok(refreshedPivot);
    assert.equal(refreshedPivot.chartRows.length, 2);
    assert.equal(refreshedPivot.chartRows[0]!.month, '2026-10-01');
    assert.equal(refreshedPivot.chartRows[0]!.EMEA, 3100);
    assert.equal(refreshedPivot.chartRows[1]!.EMEA, 5000);
  });

  it('evaluates @call expressions, visibility conditions, and auto KPI period deltas', () => {
    const model = {
      filters: { region: 'EMEA', min: 100 },
      query: {
        rows: [
          { month: '2026-08', region: 'EMEA', rev: 200 },
          { month: '2026-09', region: 'NA', rev: 50 },
          { month: '2026-10', region: 'EMEA', rev: 300 },
        ],
      },
    };
    assert.equal(
      evaluateCondition({ '@call': 'eq', args: [{ '@path': '/filters/region' }, 'EMEA'] }, model),
      true,
    );
    assert.equal(
      evaluateCondition({ '@call': 'gt', args: [{ '@path': '/filters/min' }, 500] }, model),
      false,
    );
    const filtered = evaluateCall(
      {
        '@call': 'filter',
        args: { rows: { '@path': '/query/rows' }, key: 'region', op: 'eq', value: 'EMEA' },
      },
      model,
    ) as Array<Record<string, unknown>>;
    assert.equal(filtered.length, 2);
    assert.equal(
      evaluateCall({ '@call': 'sum', args: { rows: filtered, key: 'rev' } }, model),
      500,
    );

    const delta = computePeriodDelta(
      [
        { d: '2026-01', v: 100 },
        { d: '2026-02', v: 100 },
        { d: '2026-03', v: 100 },
        { d: '2026-04', v: 150 },
        { d: '2026-05', v: 150 },
        { d: '2026-06', v: 150 },
      ],
      'd',
      'v',
    );
    assert.deepEqual(delta, { delta: '+50.0%', deltaLabel: 'vs prior half', trend: 'up' });
  });

  it('emits valid Heatmap, Funnel, PivotTable, Treemap, Histogram, and MetricComparison blocks', () => {
    const result = buildDeterministicSurface({
      surfaceId: 'surf_analytical',
      title: 'Revenue Analysis',
      sql: 'SELECT month, region, revenue_usd FROM rev',
      executionMs: 8,
      rowCount: 4,
      truncated: false,
      stats: { rowsRead: 12400, bytesRead: 2048000, elapsedSec: 0.008 },
      tables: ['rev'],
      columns: [
        { name: 'month', semanticType: 'date', format: 'date', nullCount: 0, distinctCount: 2 },
        { name: 'region', semanticType: 'string', format: 'badge', nullCount: 0, distinctCount: 2 },
        {
          name: 'revenue_usd',
          semanticType: 'number',
          format: 'currency',
          nullCount: 0,
          distinctCount: 4,
          sum: 1000,
          avg: 250,
        },
      ],
      rows: [
        { month: '2026-01-01', region: 'EMEA', revenue_usd: 100 },
        { month: '2026-01-01', region: 'NA', revenue_usd: 200 },
        { month: '2026-02-01', region: 'EMEA', revenue_usd: 300 },
        { month: '2026-02-01', region: 'NA', revenue_usd: 400 },
      ],
      includeBlocks: ['kpi', 'heatmap', 'funnel', 'pivot', 'treemap', 'histogram', 'comparison'],
    });
    for (const c of result.components) {
      assert.doesNotThrow(() => A2uiComponentSchema.parse(c));
    }
    const kpi = result.components.find((c) => c.id === 'kpi_sum');
    assert.ok(kpi && kpi.component === 'KpiCard' && kpi.trend === 'up');
    for (const type of [
      'Heatmap',
      'Funnel',
      'PivotTable',
      'Treemap',
      'Histogram',
      'MetricComparison',
    ]) {
      assert.equal(
        result.components.some((c) => c.component === type),
        true,
        `Expected ${type}`,
      );
    }
    assert.equal(validateSurfaceGraph(result.components, 'root').ok, true);
  });
});

it('never adds percentages, averages, balances or unknown measures to create a total', () => {
  const result = buildDeterministicSurface({
    surfaceId: 'rates',
    title: 'Rates',
    sql: 'SELECT * FROM rates',
    tables: ['rates'],
    executionMs: 1,
    rowCount: 2,
    truncated: false,
    viewMode: 'dashboard',
    columns: ['conversion_rate', 'avg_revenue', 'balance', 'unknown'].map((name) => ({
      name,
      semanticType: 'number',
      format: 'number',
      nullCount: 0,
      distinctCount: 2,
      sum: 37,
      avg: 18.5,
    })),
    rows: [
      { conversion_rate: 12, avg_revenue: 3, balance: 2, unknown: 1 },
      { conversion_rate: 25, avg_revenue: 4, balance: 3, unknown: 2 },
    ],
  });
  assert.deepEqual(
    result.components.filter((c) => c.component === 'KpiCard').map((c) => c.id),
    ['kpi_rows'],
  );
});

it('rebinds legacy literal KPIs and warns when results are capped', () => {
  const components = deriveResultComponents(
    [
      {
        component: 'KpiCard',
        id: 'kpi_sum',
        label: 'Total Revenue',
        value: 100,
        delta: '10%',
        trend: 'up',
      },
      { component: 'KpiCard', id: 'kpi_avg', label: 'Avg Revenue', value: 50 },
      { component: 'KpiCard', id: 'kpi_rows', label: 'Rows Returned', value: 2 },
    ],
    {
      rows: [{ revenue: 200 }, { revenue: 400 }, { revenue: 600 }],
      truncated: true,
      executionMs: 4,
    },
  );
  const cards = components.filter((node) => node.component === 'KpiCard');
  assert.deepEqual(
    cards.map((card) => card.value),
    [1200, 400, 3],
  );
  assert.ok(
    cards.every((card) => card.hint && card.delta === undefined && card.trend === undefined),
  );
});
