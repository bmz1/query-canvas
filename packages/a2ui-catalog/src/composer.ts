import {
  A2UI_PROTOCOL_VERSION,
  ANALYTICS_CATALOG_ID,
  type A2uiComponent,
  type A2uiServerMessage,
  type TableColumn,
  type ValueFormat,
} from './schema.js';
import {
  aggregateRowsForChart,
  humanizeColumnName,
  inferColumnFormat,
  pivotRowsForStackedChart,
  recomputeChartRows,
  type ChartSourceMeta,
} from './composer-utils.js';
import { buildCatalogPromptInstructions } from './composer-prompt.js';
import { canSumMeasure, deriveResultComponents } from './result-components.js';

export {
  aggregateRowsForChart,
  humanizeColumnName,
  inferColumnFormat,
  pivotRowsForStackedChart,
  recomputeChartRows,
  buildCatalogPromptInstructions,
  type ChartSourceMeta,
};

export interface QueryColumnMeta {
  name: string;
  semanticType: 'number' | 'date' | 'boolean' | 'string';
  format: ValueFormat;
  nullCount: number;
  distinctCount: number;
  min?: string | number;
  max?: string | number;
  sum?: number;
  avg?: number;
}

export type SurfaceBlock =
  | 'sql'
  | 'kpi'
  | 'chart'
  | 'table'
  | 'cards'
  | 'accordion'
  | 'progress'
  | 'slider'
  | 'heatmap'
  | 'funnel'
  | 'pivot'
  | 'treemap'
  | 'histogram'
  | 'comparison'
  | 'followUps';

export interface QueryScanStats {
  rowsRead?: number;
  bytesRead?: number;
  elapsedSec?: number;
}

export interface DeterministicSurfaceInput {
  surfaceId: string;
  title: string;
  sql: string;
  executionMs: number;
  rowCount: number;
  truncated: boolean;
  stats?: QueryScanStats;
  tables: string[];
  columns: QueryColumnMeta[];
  rows: Record<string, unknown>[];
  followUps?: Array<{ label: string; prompt: string }>;
  chartHint?:
    | 'bar'
    | 'stacked_bar'
    | 'horizontal_bar'
    | 'stacked_horizontal_bar'
    | 'line'
    | 'area'
    | 'stacked_area'
    | 'pie'
    | 'donut'
    | 'none';
  viewMode?: 'dashboard' | 'chart_only' | 'table_only' | 'kpi_only' | 'custom';
  /** Explicit subset of blocks to render (overrides viewMode when provided). */
  includeBlocks?: SurfaceBlock[];
}

/**
 * Deterministic A2UI Composer: guarantees a valid, crisp shadcn dashboard surface
 * even when a model emits invalid UI JSON or when running fast fallback mode.
 */
export function buildDeterministicSurface(input: DeterministicSurfaceInput): {
  components: A2uiComponent[];
  dataModel: Record<string, unknown>;
  messages: A2uiServerMessage[];
} {
  let components: A2uiComponent[] = [];
  const rootChildren: string[] = [];

  const viewMode = input.viewMode ?? 'custom';
  const resolveDefaultBlocks = (): SurfaceBlock[] => {
    if (input.includeBlocks && input.includeBlocks.length > 0) {
      return input.includeBlocks;
    }
    switch (viewMode) {
      case 'dashboard':
        return ['sql', 'kpi', 'chart', 'table', 'followUps'];
      case 'chart_only':
        return ['chart'];
      case 'table_only':
        return ['table'];
      case 'kpi_only':
        return ['kpi'];
      case 'custom':
        if (input.rows.length === 1) return ['kpi'];
        if (input.columns.some((c) => c.semanticType === 'date')) return ['chart'];
        return ['table'];
    }
  };
  const enabledBlocks = new Set<SurfaceBlock>(resolveDefaultBlocks());

  // 1. SQL Inspector
  if (enabledBlocks.has('sql')) {
    components.push({
      id: 'sql_inspector',
      component: 'SqlInspector',
      title: 'SQL Query',
      sql: input.sql,
      executionMs: input.executionMs,
      rowCount: input.rowCount,
      truncated: input.truncated,
      tables: input.tables,
      defaultOpen: false,
    });
    rootChildren.push('sql_inspector');
  }

  const numericCols = input.columns.filter(
    (c) => c.semanticType === 'number' && !/^id$|_id$/i.test(c.name),
  );
  const dateCols = input.columns.filter((c) => c.semanticType === 'date');
  const stringCols = input.columns.filter(
    (c) => c.semanticType === 'string' && !/_number$|email/i.test(c.name),
  );

  // 2. KPI Summary Cards
  const kpiIds: string[] = [];
  if (enabledBlocks.has('kpi') && input.rows.length === 1 && numericCols.length > 0) {
    numericCols.slice(0, 4).forEach((col, i) => {
      const id = `kpi_${i}`;
      kpiIds.push(id);
      components.push({
        id,
        component: 'KpiCard',
        label: humanizeColumnName(col.name),
        value: { '@path': `/query/rows/0/${col.name}` },
        format: col.format,
      });
    });
  } else if (enabledBlocks.has('kpi') && input.rows.length > 1 && numericCols.length > 0) {
    const additive = numericCols.filter((c) => canSumMeasure(c.name, c.format));
    for (const [index, column] of additive.slice(0, 2).entries()) {
      const id = index === 0 ? 'kpi_sum' : 'kpi_second';
      const dateKey = index === 0 ? dateCols[0]?.name : undefined;
      kpiIds.push(id);
      components.push({
        id,
        component: 'KpiCard',
        label: `Total ${humanizeColumnName(column.name)}`,
        value: '—',
        metric: { operation: 'sum', column: column.name, dateKey },
        format: column.format,
        sparklinePath: dateKey ? '/query/rows' : undefined,
        sparklineKey: dateKey ? column.name : undefined,
      });
      if (index === 0) {
        kpiIds.push('kpi_avg');
        components.push({
          id: 'kpi_avg',
          component: 'KpiCard',
          label: `Avg ${humanizeColumnName(column.name)} per row`,
          value: '—',
          metric: { operation: 'average', column: column.name },
          format: column.format,
        });
      }
    }
    kpiIds.push('kpi_rows');
    components.push({
      id: 'kpi_rows',
      component: 'KpiCard',
      label: 'Rows Returned',
      metric: { operation: 'count' },
      value: input.rowCount,
      format: 'number',
      hint: input.truncated ? 'Capped at max row limit' : undefined,
    });
  }

  if (kpiIds.length > 0) {
    let kpiColumns: 2 | 3 | 4 = 2;
    if (kpiIds.length >= 4) kpiColumns = 4;
    else if (kpiIds.length === 3) kpiColumns = 3;
    components.push({
      id: 'kpi_grid',
      component: 'KpiGrid',
      children: kpiIds,
      columns: kpiColumns,
    });
    rootChildren.push('kpi_grid');
  }

  // 3. Best-fit Chart (supports up to 1,000 rows, auto-aggregating & pivoting long-form series)
  const dimensionCol = dateCols[0] ?? stringCols[0];
  const explicitChartRequested =
    Boolean(input.chartHint && input.chartHint !== 'none') || enabledBlocks.has('chart');
  const shouldRenderChart =
    enabledBlocks.has('chart') &&
    input.chartHint !== 'none' &&
    input.rows.length >= 2 &&
    (explicitChartRequested || input.rows.length <= 1000) &&
    dimensionCol !== undefined &&
    numericCols.length >= 1;

  let chartRows: Record<string, unknown>[] | null = null;
  let chartSource: ChartSourceMeta | null = null;

  if (shouldRenderChart && dimensionCol) {
    const isTimeSeries = dimensionCol.semanticType === 'date';
    const pickedMetrics = numericCols.slice(0, 3);
    const metricKeys = pickedMetrics.map((m) => m.name);
    const explicitHint =
      input.chartHint && input.chartHint !== 'none' ? input.chartHint : undefined;
    const isStackedHint =
      explicitHint === 'stacked_bar' ||
      explicitHint === 'stacked_area' ||
      explicitHint === 'stacked_horizontal_bar';

    const splitCol = stringCols.find(
      (c) => c.name !== dimensionCol.name && c.distinctCount >= 2 && c.distinctCount <= 12,
    );
    const hasDuplicateX =
      new Set(input.rows.map((r) => String(r[dimensionCol.name] ?? ''))).size < input.rows.length;

    let seriesMeta = pickedMetrics.map((m) => ({
      key: m.name,
      label: humanizeColumnName(m.name),
      format: m.format,
    }));
    let pivotedLabel: string | null = null;

    if (
      splitCol &&
      canSumMeasure(pickedMetrics[0]!.name, pickedMetrics[0]!.format) &&
      (hasDuplicateX || isStackedHint) &&
      (isStackedHint || pickedMetrics.length === 1)
    ) {
      const pivoted = pivotRowsForStackedChart(
        input.rows,
        dimensionCol.name,
        splitCol.name,
        pickedMetrics[0]!.name,
        isTimeSeries,
      );
      if (pivoted && pivoted.series.length >= 2) {
        chartRows = pivoted.rows;
        chartSource = {
          mode: 'pivoted',
          xKey: dimensionCol.name,
          splitKey: splitCol.name,
          metricKey: pickedMetrics[0]!.name,
          isTimeSeries,
        };
        seriesMeta = pivoted.series.map((s) => ({
          key: s.key,
          label: s.label,
          format: pickedMetrics[0]!.format,
        }));
        pivotedLabel = humanizeColumnName(splitCol.name);
      }
    }

    if (!chartRows && pickedMetrics.every((c) => canSumMeasure(c.name, c.format))) {
      const grouped = aggregateRowsForChart(input.rows, dimensionCol.name, metricKeys);
      if (grouped.length !== input.rows.length) {
        if (isTimeSeries) {
          grouped.sort((a, b) =>
            String(a[dimensionCol.name] ?? '').localeCompare(String(b[dimensionCol.name] ?? '')),
          );
        }
        chartRows = grouped;
        chartSource = {
          mode: 'aggregated',
          xKey: dimensionCol.name,
          metricKeys,
          isTimeSeries,
        };
      }
    }

    const pointCount = (chartRows ?? input.rows).length;
    const inferChartType = (): Exclude<
      NonNullable<DeterministicSurfaceInput['chartHint']>,
      'none'
    > => {
      if (explicitHint) return explicitHint;
      if (isTimeSeries) {
        if (seriesMeta.length === 1) return 'area';
        if (pivotedLabel) return 'stacked_area';
        return 'line';
      }
      if (
        pointCount <= 6 &&
        seriesMeta.length === 1 &&
        canSumMeasure(pickedMetrics[0]!.name, pickedMetrics[0]!.format)
      )
        return 'donut';
      if (pointCount > 10) return 'horizontal_bar';
      return 'bar';
    };
    const autoChartType = inferChartType();

    components.push({
      id: 'main_chart',
      component: 'Chart',
      chartType: autoChartType,
      title: input.title,
      subtitle: `${humanizeColumnName(dimensionCol.name)}${pivotedLabel ? ` · stacked by ${pivotedLabel}` : ''} · ${pointCount} data points${chartRows && !pivotedLabel ? ` (summed from ${input.rows.length} rows)` : ''}`,
      dataPath: chartRows ? '/query/chartRows' : '/query/rows',
      xKey: dimensionCol.name,
      xFormat: dimensionCol.format,
      yFormat: pickedMetrics[0]!.format,
      height: !enabledBlocks.has('table') && !enabledBlocks.has('kpi') ? 380 : 300,
      showLegend: seriesMeta.length > 1 || autoChartType === 'donut' || autoChartType === 'pie',
      showGrid: true,
      series: seriesMeta,
      clickAction: {
        name: 'drill_down',
        label: 'Filter & explore',
        context: { dimension: dimensionCol.name },
      },
    });
    rootChildren.push('main_chart');
  }

  // 4. DataTable
  const fallbackToTable =
    !shouldRenderChart &&
    enabledBlocks.size === 1 &&
    (enabledBlocks.has('chart') ||
      (enabledBlocks.has('kpi') && kpiIds.every((id) => id === 'kpi_rows')));
  const shouldRenderTable =
    (enabledBlocks.has('table') || fallbackToTable) &&
    input.rows.length > 0 &&
    input.columns.length > 0;
  if (shouldRenderTable) {
    const tableCols: TableColumn[] = input.columns.map((c) => ({
      key: c.name,
      label: humanizeColumnName(c.name),
      format: c.format,
      align: c.semanticType === 'number' ? 'right' : 'left',
    }));
    components.push({
      id: 'data_table',
      component: 'DataTable',
      title: shouldRenderChart ? 'Underlying Data' : input.title,
      subtitle: `${input.rowCount} row${input.rowCount === 1 ? '' : 's'}${input.truncated ? ' (truncated)' : ''}`,
      dataPath: '/query/rows',
      columns: tableCols,
      pageSize: input.rows.length > 12 ? 12 : 10,
      searchable: input.rows.length > 5,
      exportable: true,
    });
    rootChildren.push('data_table');
  } else if (input.rows.length === 0) {
    components.push({
      id: 'empty_state',
      component: 'EmptyState',
      title: 'No matching rows',
      description:
        'The query ran successfully and returned 0 rows. Try broadening the filters or date range.',
    });
    rootChildren.push('empty_state');
  }

  // 4b. Rich shadcn CardGrid
  if (enabledBlocks.has('cards') && input.rows.length > 0) {
    const dimCol = stringCols[0] ?? dateCols[0] ?? input.columns[0];
    const subCol = stringCols.find((c) => c.name !== dimCol?.name);
    const valCol = numericCols[0];
    const pctCol = numericCols.find((c) => c.format === 'percent' || c.format === 'percent_ratio');
    if (dimCol) {
      components.push({
        id: 'card_grid',
        component: 'CardGrid',
        title: input.title,
        columns: input.rows.length <= 2 ? 2 : 3,
        dataPath: '/query/rows',
        titleKey: dimCol.name,
        subtitleKey: subCol?.name,
        valueKey: valCol?.name,
        valueFormat: valCol?.format,
        progressKey: pctCol?.name,
      });
      rootChildren.push('card_grid');
    }
  }

  // 4c. Collapsible shadcn Accordion
  if (enabledBlocks.has('accordion') && input.rows.length > 0) {
    const dimCol = stringCols[0] ?? dateCols[0] ?? input.columns[0];
    const valCol = numericCols[0];
    const items = input.rows.slice(0, 12).map((row, idx) => {
      const title = String(dimCol ? (row[dimCol.name] ?? `Row ${idx + 1}`) : `Row ${idx + 1}`);
      const subtitle =
        valCol && row[valCol.name] !== undefined && row[valCol.name] !== null
          ? `${humanizeColumnName(valCol.name)}: ${row[valCol.name]}`
          : undefined;
      const details = input.columns
        .filter((c) => c.name !== dimCol?.name)
        .map((c) => `**${humanizeColumnName(c.name)}:** ${row[c.name] ?? '—'}`)
        .join('  \n');
      return { id: `acc_${idx}`, title, subtitle, content: details };
    });
    components.push({
      id: 'accordion_list',
      component: 'Accordion',
      type: 'multiple',
      defaultOpenIds: items[0] ? [items[0].id] : undefined,
      items,
    });
    rootChildren.push('accordion_list');
  }

  // 4d. Progress breakdown bars
  if (enabledBlocks.has('progress') && input.rows.length > 0 && numericCols.length > 0) {
    const dimCol = stringCols[0] ?? dateCols[0] ?? input.columns[0];
    const valCol = numericCols[0]!;
    const maxVal = Math.max(1, ...input.rows.map((r) => Math.abs(Number(r[valCol.name]) || 0)));
    const barIds: string[] = [];
    input.rows.slice(0, 8).forEach((row, idx) => {
      const id = `prog_${idx}`;
      barIds.push(id);
      components.push({
        id,
        component: 'Progress',
        label: String(dimCol ? (row[dimCol.name] ?? `Item ${idx + 1}`) : `Item ${idx + 1}`),
        value: Number(row[valCol.name]) || 0,
        max: maxVal,
        format: valCol.format,
        showPercent: valCol.format === 'percent',
      });
    });
    components.push({
      id: 'progress_card',
      component: 'Card',
      title: input.title,
      children: barIds,
    });
    rootChildren.push('progress_card');
  }

  // 4e. Interactive Threshold Slider
  if (enabledBlocks.has('slider') && numericCols.length > 0) {
    const valCol = numericCols[0]!;
    const vals = input.rows.map((r) => Number(r[valCol.name])).filter((n) => Number.isFinite(n));
    const min = vals.length ? Math.floor(Math.min(...vals)) : 0;
    const max = vals.length ? Math.ceil(Math.max(...vals)) : 100;
    const span = max - min;
    let step = 0.1;
    if (span > 1000) step = 10;
    else if (span > 100) step = 1;
    components.push({
      id: 'threshold_slider',
      component: 'Slider',
      label: `Minimum ${humanizeColumnName(valCol.name)}`,
      valuePath: '/filters/minThreshold',
      min,
      max: max === min ? min + 1 : max,
      step,
      format: valCol.format,
      description: 'Drag to filter or inspect rows dynamically',
    });
    rootChildren.push('threshold_slider');
  }

  // 4f. Advanced analytical components (Heatmap, Funnel, PivotTable, Treemap, Histogram, MetricComparison)
  if (
    enabledBlocks.has('heatmap') &&
    input.rows.length > 0 &&
    numericCols.length > 0 &&
    stringCols.length + dateCols.length >= 2
  ) {
    const dims = [...dateCols, ...stringCols];
    components.push({
      id: 'heatmap_matrix',
      component: 'Heatmap',
      title: input.title,
      dataPath: '/query/rows',
      rowKey: dims[0]!.name,
      colKey: dims[1]!.name,
      valueKey: numericCols[0]!.name,
      valueFormat: numericCols[0]!.format,
    });
    rootChildren.push('heatmap_matrix');
  }

  if (enabledBlocks.has('funnel') && input.rows.length >= 2 && numericCols.length > 0) {
    const dimCol = stringCols[0] ?? dateCols[0] ?? input.columns[0];
    if (dimCol) {
      components.push({
        id: 'funnel_view',
        component: 'Funnel',
        title: input.title,
        dataPath: '/query/rows',
        stageKey: dimCol.name,
        valueKey: numericCols[0]!.name,
        valueFormat: numericCols[0]!.format,
        showConversion: true,
      });
      rootChildren.push('funnel_view');
    }
  }

  if (
    enabledBlocks.has('pivot') &&
    input.rows.length > 0 &&
    numericCols.length > 0 &&
    stringCols.length + dateCols.length >= 2
  ) {
    const dims = [...stringCols, ...dateCols];
    components.push({
      id: 'pivot_matrix',
      component: 'PivotTable',
      title: input.title,
      dataPath: '/query/rows',
      rowKey: dims[0]!.name,
      colKey: dims[1]!.name,
      valueKey: numericCols[0]!.name,
      agg: 'sum',
      valueFormat: numericCols[0]!.format,
      showTotals: true,
    });
    rootChildren.push('pivot_matrix');
  }

  if (enabledBlocks.has('treemap') && input.rows.length >= 2 && numericCols.length > 0) {
    const dimCol = stringCols[0] ?? dateCols[0] ?? input.columns[0];
    if (dimCol) {
      components.push({
        id: 'treemap_view',
        component: 'Treemap',
        title: input.title,
        dataPath: '/query/rows',
        labelKey: dimCol.name,
        valueKey: numericCols[0]!.name,
        valueFormat: numericCols[0]!.format,
        height: 300,
      });
      rootChildren.push('treemap_view');
    }
  }

  if (enabledBlocks.has('histogram') && input.rows.length >= 4 && numericCols.length > 0) {
    components.push({
      id: 'histogram_view',
      component: 'Histogram',
      title: `${humanizeColumnName(numericCols[0]!.name)} Distribution`,
      dataPath: '/query/rows',
      valueKey: numericCols[0]!.name,
      bins: 10,
      valueFormat: numericCols[0]!.format,
      height: 280,
    });
    rootChildren.push('histogram_view');
  }

  if (enabledBlocks.has('comparison') && input.rows.length >= 2 && numericCols.length > 0) {
    const metric = numericCols[0]!;
    const lastRow = input.rows[input.rows.length - 1]!;
    const prevRow = input.rows[input.rows.length - 2]!;
    const dimCol = dateCols[0] ?? stringCols[0];
    components.push({
      id: 'metric_comparison',
      component: 'MetricComparison',
      label: humanizeColumnName(metric.name),
      currentLabel: dimCol ? String(lastRow[dimCol.name] ?? 'Current') : 'Current',
      currentValue: Number(lastRow[metric.name]) || 0,
      previousLabel: dimCol ? String(prevRow[dimCol.name] ?? 'Previous') : 'Previous',
      previousValue: Number(prevRow[metric.name]) || 0,
      format: metric.format,
    });
    rootChildren.push('metric_comparison');
  }

  // 5. Follow-up chips
  if (enabledBlocks.has('followUps') && input.followUps && input.followUps.length > 0) {
    components.push({
      id: 'follow_ups',
      component: 'FollowUpChips',
      title: 'Explore further',
      items: input.followUps.slice(0, 4),
    });
    rootChildren.push('follow_ups');
  }

  components.unshift({
    id: 'root',
    component: 'Column',
    gap: 'md',
    children: rootChildren,
  });

  const dataModel: Record<string, unknown> = {
    query: {
      rows: input.rows,
      ...(chartRows ? { chartRows } : {}),
      ...(chartSource ? { chartSource } : {}),
      rowCount: input.rowCount,
      executionMs: input.executionMs,
      truncated: input.truncated,
      ...(input.stats ? { stats: input.stats } : {}),
    },
    meta: { title: input.title, tables: input.tables },
  };

  components = deriveResultComponents(components, { ...input, chartRows: chartRows ?? undefined });
  const messages: A2uiServerMessage[] = [
    {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId: input.surfaceId,
        catalogId: ANALYTICS_CATALOG_ID,
        title: input.title,
      },
    },
    {
      version: A2UI_PROTOCOL_VERSION,
      updateComponents: { surfaceId: input.surfaceId, rootId: 'root', components },
    },
    {
      version: A2UI_PROTOCOL_VERSION,
      updateDataModel: { surfaceId: input.surfaceId, dataModel },
    },
  ];

  return { components, dataModel, messages };
}
