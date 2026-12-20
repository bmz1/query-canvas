import {
  A2UI_PROTOCOL_VERSION,
  ANALYTICS_CATALOG_ID,
  type A2uiComponent,
  type A2uiServerMessage,
  type TableColumn,
  type ValueFormat,
} from './schema.js';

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

export type SurfaceBlock = 'sql' | 'kpi' | 'chart' | 'table' | 'cards' | 'accordion' | 'progress' | 'slider' | 'followUps';

export interface DeterministicSurfaceInput {
  surfaceId: string;
  title: string;
  sql: string;
  executionMs: number;
  rowCount: number;
  truncated: boolean;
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

/** When a query returns duplicate x-axis keys (e.g. daily rows split by region), aggregate sums cleanly for charting. */
function aggregateRowsForChart(
  rows: Record<string, unknown>[],
  xKey: string,
  metricKeys: string[]
): Record<string, unknown>[] {
  const seen = new Map<string, Record<string, unknown>>();
  let hasDuplicates = false;
  for (const row of rows) {
    const rawKey = row[xKey];
    const k = rawKey === null || rawKey === undefined ? '' : String(rawKey);
    const existing = seen.get(k);
    if (!existing) {
      const copy: Record<string, unknown> = { [xKey]: rawKey };
      for (const mk of metricKeys) {
        const n = Number(row[mk]);
        copy[mk] = Number.isFinite(n) ? n : 0;
      }
      seen.set(k, copy);
    } else {
      hasDuplicates = true;
      for (const mk of metricKeys) {
        const n = Number(row[mk]);
        if (Number.isFinite(n)) {
          existing[mk] = Number(existing[mk] ?? 0) + n;
        }
      }
    }
  }
  if (!hasDuplicates) return rows;
  return Array.from(seen.values()).map((r) => {
    for (const mk of metricKeys) {
      r[mk] = Number(Number(r[mk] ?? 0).toFixed(2));
    }
    return r;
  });
}

/**
 * Pivot long-form categorical rows (e.g. month, region, revenue_usd) into wide-form
 * rows suitable for multi-series stacked bar/area charts: [{ month, EMEA, APAC, NA, ... }].
 */
function pivotRowsForStackedChart(
  rows: Record<string, unknown>[],
  xKey: string,
  splitKey: string,
  metricKey: string,
  isTimeSeries: boolean,
  maxCategories = 8
): { rows: Record<string, unknown>[]; series: Array<{ key: string; label: string }> } | null {
  const totalsByCategory = new Map<string, number>();
  for (const row of rows) {
    const rawCat = row[splitKey];
    if (rawCat === null || rawCat === undefined || String(rawCat).trim() === '') continue;
    const cat = String(rawCat);
    const val = Number(row[metricKey]);
    totalsByCategory.set(cat, (totalsByCategory.get(cat) ?? 0) + (Number.isFinite(val) ? val : 0));
  }
  if (totalsByCategory.size < 2) return null;

  const ranked = Array.from(totalsByCategory.entries()).sort((a, b) => b[1] - a[1]);
  const keepSet = new Set(ranked.slice(0, maxCategories).map(([k]) => k));
  const hasOther = ranked.length > maxCategories;
  const seriesLabels = hasOther
    ? [...ranked.slice(0, maxCategories).map(([k]) => k), 'Other']
    : ranked.map(([k]) => k);

  // Sanitize dots to avoid lodash path resolution issues inside Recharts
  const keyFor = (label: string) => label.replace(/\./g, '_');
  const byX = new Map<string, Record<string, unknown>>();

  for (const row of rows) {
    const rawX = row[xKey];
    const xId = rawX === null || rawX === undefined ? '' : String(rawX);
    let bucket = byX.get(xId);
    if (!bucket) {
      bucket = { [xKey]: rawX };
      for (const lbl of seriesLabels) bucket[keyFor(lbl)] = 0;
      byX.set(xId, bucket);
    }
    const rawCat = row[splitKey];
    if (rawCat === null || rawCat === undefined || String(rawCat).trim() === '') continue;
    const cat = String(rawCat);
    const targetLabel = keepSet.has(cat) ? cat : 'Other';
    const prop = keyFor(targetLabel);
    const val = Number(row[metricKey]);
    if (Number.isFinite(val)) {
      bucket[prop] = Number(((Number(bucket[prop] ?? 0)) + val).toFixed(2));
    }
  }

  const pivoted = Array.from(byX.values());
  if (isTimeSeries) {
    pivoted.sort((a, b) => String(a[xKey] ?? '').localeCompare(String(b[xKey] ?? '')));
  }
  return {
    rows: pivoted,
    series: seriesLabels.map((label) => ({ key: keyFor(label), label })),
  };
}

export function humanizeColumnName(name: string): string {
  return name
    .replace(/_cents$/i, '')
    .replace(/_usd$/i, ' ($)')
    .replace(/_pct$/i, ' (%)')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function inferColumnFormat(name: string, semanticType: 'number' | 'date' | 'boolean' | 'string'): ValueFormat {
  const lower = name.toLowerCase();
  if (semanticType === 'boolean') return 'boolean';
  if (semanticType === 'date') {
    return lower.includes('_at') || lower.includes('timestamp') ? 'datetime' : 'date';
  }
  if (semanticType === 'number') {
    if (lower.endsWith('_cents') || lower.includes('amount_cents') || lower.includes('mrr_cents')) {
      return 'currency_cents';
    }
    if (
      lower.includes('revenue') ||
      lower.includes('price') ||
      lower.includes('usd') ||
      lower.includes('mrr') ||
      lower.includes('arr') ||
      lower.includes('gmv') ||
      lower.includes('refunded_usd')
    ) {
      return 'currency';
    }
    if (lower.endsWith('_pct') || lower.includes('percent') || lower.includes('margin') || lower.includes('rate')) {
      return 'percent';
    }
    return 'number';
  }
  if (lower === 'status' || lower === 'segment' || lower === 'region' || lower === 'role' || lower === 'reason') {
    return 'badge';
  }
  if (lower === 'id' || lower.endsWith('_id') || lower.includes('number') || lower === 'sku') {
    return 'mono';
  }
  return 'text';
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
  const components: A2uiComponent[] = [];
  const rootChildren: string[] = [];

  const viewMode = input.viewMode ?? 'custom';
  const enabledBlocks = new Set<SurfaceBlock>(
    input.includeBlocks && input.includeBlocks.length > 0
      ? input.includeBlocks
      : viewMode === 'dashboard'
        ? ['sql', 'kpi', 'chart', 'table', 'followUps']
        : viewMode === 'chart_only'
          ? ['chart']
          : viewMode === 'table_only'
            ? ['table']
            : viewMode === 'kpi_only'
              ? ['kpi']
              : // Default composable mode: single-row aggregate -> KPI; multi-row -> chart or table (no unsolicited KPI cards!)
                input.rows.length === 1
                ? ['kpi']
                : input.columns.some((c) => c.semanticType === 'date')
                  ? ['chart']
                  : ['table']
  );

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

  const numericCols = input.columns.filter((c) => c.semanticType === 'number' && !/^id$|_id$/i.test(c.name));
  const dateCols = input.columns.filter((c) => c.semanticType === 'date');
  const stringCols = input.columns.filter((c) => c.semanticType === 'string' && !/_number$|email/i.test(c.name));

  // 2. KPI Summary Cards
  const kpiIds: string[] = [];
  if (enabledBlocks.has('kpi') && input.rows.length === 1 && numericCols.length > 0) {
    // Single-row aggregate query -> showcase each metric prominently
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
    const primary = numericCols[0]!;
    if (primary.sum !== undefined) {
      kpiIds.push('kpi_sum');
      components.push({
        id: 'kpi_sum',
        component: 'KpiCard',
        label: `Total ${humanizeColumnName(primary.name)}`,
        value: primary.sum,
        format: primary.format,
        sparklinePath: dateCols.length > 0 ? '/query/rows' : undefined,
        sparklineKey: dateCols.length > 0 ? primary.name : undefined,
      });
    }
    if (primary.avg !== undefined) {
      kpiIds.push('kpi_avg');
      components.push({
        id: 'kpi_avg',
        component: 'KpiCard',
        label: `Avg ${humanizeColumnName(primary.name)}`,
        value: primary.avg,
        format: primary.format,
      });
    }
    if (numericCols.length > 1) {
      const second = numericCols[1];
      if (second && second.sum !== undefined) {
        kpiIds.push('kpi_second');
        components.push({
          id: 'kpi_second',
          component: 'KpiCard',
          label: `Total ${humanizeColumnName(second.name)}`,
          value: second.sum,
          format: second.format,
        });
      }
    }
    kpiIds.push('kpi_rows');
    components.push({
      id: 'kpi_rows',
      component: 'KpiCard',
      label: 'Rows Returned',
      value: input.rowCount,
      format: 'number',
      hint: input.truncated ? 'Capped at max row limit' : undefined,
    });
  }

  if (kpiIds.length > 0) {
    components.push({
      id: 'kpi_grid',
      component: 'KpiGrid',
      children: kpiIds,
      columns: kpiIds.length >= 4 ? 4 : kpiIds.length === 3 ? 3 : 2,
    });
    rootChildren.push('kpi_grid');
  }

  // 3. Best-fit Chart (supports up to 1,000 rows, auto-aggregating duplicate x-axis keys!)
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

  if (shouldRenderChart && dimensionCol) {
    const isTimeSeries = dimensionCol.semanticType === 'date';
    const pickedMetrics = numericCols.slice(0, 3);
    const metricKeys = pickedMetrics.map((m) => m.name);

    const explicitHint = input.chartHint && input.chartHint !== 'none' ? input.chartHint : undefined;
    const isStackedHint =
      explicitHint === 'stacked_bar' ||
      explicitHint === 'stacked_area' ||
      explicitHint === 'stacked_horizontal_bar';

    // Pivot long-form (x, category, metric) rows when stacking or when a breakdown column splits duplicate x keys
    const splitCol = stringCols.find(
      (c) =>
        c.name !== dimensionCol.name &&
        c.distinctCount >= 2 &&
        c.distinctCount <= 12
    );
    const hasDuplicateX = new Set(input.rows.map((r) => String(r[dimensionCol.name] ?? ''))).size < input.rows.length;

    let seriesMeta = pickedMetrics.map((m) => ({
      key: m.name,
      label: humanizeColumnName(m.name),
      format: m.format,
    }));
    let pivotedLabel: string | null = null;

    if (splitCol && (hasDuplicateX || isStackedHint) && (isStackedHint || pickedMetrics.length === 1)) {
      const pivoted = pivotRowsForStackedChart(
        input.rows,
        dimensionCol.name,
        splitCol.name,
        pickedMetrics[0]!.name,
        isTimeSeries
      );
      if (pivoted && pivoted.series.length >= 2) {
        chartRows = pivoted.rows;
        seriesMeta = pivoted.series.map((s) => ({
          key: s.key,
          label: s.label,
          format: pickedMetrics[0]!.format,
        }));
        pivotedLabel = humanizeColumnName(splitCol.name);
      }
    }

    if (!chartRows) {
      // Aggregate duplicate x-axis keys (e.g. ungrouped daily_revenue_metrics rows split across regions)
      const grouped = aggregateRowsForChart(input.rows, dimensionCol.name, metricKeys);
      if (grouped.length !== input.rows.length) {
        if (isTimeSeries) {
          grouped.sort((a, b) => String(a[dimensionCol.name] ?? '').localeCompare(String(b[dimensionCol.name] ?? '')));
        }
        chartRows = grouped;
      }
    }

    const pointCount = (chartRows ?? input.rows).length;
    const autoChartType =
      explicitHint ??
      (isTimeSeries
        ? seriesMeta.length === 1
          ? 'area'
          : pivotedLabel
            ? 'stacked_area'
            : 'line'
        : pointCount <= 6 && seriesMeta.length === 1
          ? 'donut'
          : pointCount > 10
            ? 'horizontal_bar'
            : 'bar');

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

  // 4. DataTable (rendered when enabled, or as graceful fallback if chart-only had <2 rows)
  const fallbackToTable = !shouldRenderChart && enabledBlocks.size === 1 && enabledBlocks.has('chart');
  const shouldRenderTable = (enabledBlocks.has('table') || fallbackToTable) && input.rows.length > 0 && input.columns.length > 0;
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
      description: 'The query ran successfully and returned 0 rows. Try broadening the filters or date range.',
    });
    rootChildren.push('empty_state');
  }

  // 4b. Rich shadcn CardGrid (when "cards" requested)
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

  // 4c. Collapsible shadcn Accordion (when "accordion" requested)
  if (enabledBlocks.has('accordion') && input.rows.length > 0) {
    const dimCol = stringCols[0] ?? dateCols[0] ?? input.columns[0];
    const valCol = numericCols[0];
    const items = input.rows.slice(0, 12).map((row, idx) => {
      const title = String(dimCol ? row[dimCol.name] ?? `Row ${idx + 1}` : `Row ${idx + 1}`);
      const subtitle =
        valCol && row[valCol.name] !== undefined && row[valCol.name] !== null
          ? `${humanizeColumnName(valCol.name)}: ${row[valCol.name]}`
          : undefined;
      const details = input.columns
        .filter((c) => c.name !== dimCol?.name)
        .map((c) => `**${humanizeColumnName(c.name)}:** ${row[c.name] ?? '—'}`)
        .join('  \n');
      return {
        id: `acc_${idx}`,
        title,
        subtitle,
        content: details,
      };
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

  // 4d. Progress breakdown bars (when "progress" requested)
  if (enabledBlocks.has('progress') && input.rows.length > 0 && numericCols.length > 0) {
    const dimCol = stringCols[0] ?? dateCols[0] ?? input.columns[0];
    const valCol = numericCols[0]!;
    const maxVal = Math.max(
      1,
      ...input.rows.map((r) => Math.abs(Number(r[valCol.name]) || 0))
    );
    const barIds: string[] = [];
    input.rows.slice(0, 8).forEach((row, idx) => {
      const id = `prog_${idx}`;
      barIds.push(id);
      const rawVal = Number(row[valCol.name]) || 0;
      components.push({
        id,
        component: 'Progress',
        label: String(dimCol ? row[dimCol.name] ?? `Item ${idx + 1}` : `Item ${idx + 1}`),
        value: rawVal,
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

  // 4e. Interactive Threshold Slider (when "slider" requested, e.g. live client-side filtering!)
  if (enabledBlocks.has('slider') && numericCols.length > 0) {
    const valCol = numericCols[0]!;
    const vals = input.rows.map((r) => Number(r[valCol.name])).filter((n) => Number.isFinite(n));
    const min = vals.length ? Math.floor(Math.min(...vals)) : 0;
    const max = vals.length ? Math.ceil(Math.max(...vals)) : 100;
    const step = max - min > 1000 ? 10 : max - min > 100 ? 1 : 0.1;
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
      rowCount: input.rowCount,
      executionMs: input.executionMs,
      truncated: input.truncated,
    },
    meta: {
      title: input.title,
      tables: input.tables,
    },
  };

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
      updateComponents: {
        surfaceId: input.surfaceId,
        rootId: 'root',
        components,
      },
    },
    {
      version: A2UI_PROTOCOL_VERSION,
      updateDataModel: {
        surfaceId: input.surfaceId,
        dataModel,
      },
    },
  ];

  return { components, dataModel, messages };
}

export function buildCatalogPromptInstructions(): string {
  return `You are composing an A2UI v1.0 generative UI surface using catalog "${ANALYTICS_CATALOG_ID}".
Return ONLY a JSON object with this shape:
{
  "title": "Short dashboard title (3-7 words)",
  "narrative": "Crisp 2-4 sentence executive markdown summary answering the user's question directly.",
  "followUps": [{ "label": "Short chip label", "prompt": "Natural language follow-up question" }],
  "components": [ /* flat array of A2UI components with id "root" as the entry node */ ]
}

IMPORTANT RULES:
1. Structure/Data separation: NEVER hardcode raw query rows into components. Always bind charts and tables to dataPath "/query/rows" and single-row KPIs to {"@path": "/query/rows/0/<col>"}.
2. Available components:
   - Column: { id, component: "Column", children: string[], gap?: "sm"|"md"|"lg" }
   - Row: { id, component: "Row", children: string[], gap?: "sm"|"md", justify?: "start"|"between" }
   - Grid: { id, component: "Grid", children: string[], columns: 1|2|3|4, gap?: "sm"|"md" }
   - Card: { id, component: "Card", title?, subtitle?, badge?, children: string[] }
   - Tabs: { id, component: "Tabs", defaultTabId?, tabs: [{ id, label, childId }] }
   - KpiGrid: { id, component: "KpiGrid", children: string[], columns?: 2|3|4 }
   - KpiCard: { id, component: "KpiCard", label, value: number|string|{"@path":...}, format?: "currency"|"currency_cents"|"number"|"compact"|"percent"|"text", hint?, sparklinePath?, sparklineKey? }
   - Chart: { id, component: "Chart", chartType: "bar"|"stacked_bar"|"horizontal_bar"|"stacked_horizontal_bar"|"line"|"area"|"stacked_area"|"pie"|"donut"|"scatter"|"composed", title?, subtitle?, dataPath: "/query/rows", xKey, series: [{ key, label, type?, format? }], xFormat?, yFormat?, height?: 280, showLegend?, showGrid?, clickAction?: { name: "drill_down", context: { dimension: "<xKey>" } } }
   - DataTable: { id, component: "DataTable", title?, subtitle?, dataPath: "/query/rows", columns: [{ key, label, format?, align?: "left"|"right" }], pageSize?: 10, searchable?: true, exportable?: true }
   - SqlInspector: { id, component: "SqlInspector", title?: "SQL Query", sql: {"@path": "/meta/sql"}, executionMs: {"@path": "/query/executionMs"}, rowCount: {"@path": "/query/rowCount"}, truncated: {"@path": "/query/truncated"}, defaultOpen: false }
   - FollowUpChips: { id, component: "FollowUpChips", title?: "Explore further", items: [{ label, prompt }] }
   - Alert: { id, component: "Alert", title, message, variant?: "info"|"warning"|"success" }
   - EmptyState: { id, component: "EmptyState", title, description? }
3. Always include a "root" Column component, reference valid child IDs only, avoid cycles, and include a SqlInspector component.
4. For multi-metric time series use Chart ("line" or "area"); for ranked categories use "horizontal_bar" or "bar"; for <=6 share-of-total slices use "pie" or "donut"; for detailed records include a DataTable.
5. For "currency_cents" columns (suffix _cents), use format "currency_cents" so values display in USD cleanly. For USD columns (_usd), use "currency".
6. When privacy mode is Schema-Only, NEVER invent numeric values not provided in summary stats—always bind KPIs using "@path" or provided stats.`;
}
