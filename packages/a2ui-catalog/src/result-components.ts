import { aggregateRowsForChart, humanizeColumnName } from './composer-utils.js';
import { computePeriodDelta } from './expressions.js';
import type { A2uiComponent } from './schema.js';

// Unknown measures (especially averages, ratios and snapshots) are not additive by default.
export function canSumMeasure(name: string, format?: string): boolean {
  const tokens = name
    .replace(/([a-z])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .split(/[^a-z0-9]+/);
  if (
    format === 'percent' ||
    format === 'percent_ratio' ||
    tokens.some((t) =>
      /^(avg|average|mean|median|min|max|p\d+|pct|percent|percentage|margin|rate|ratio|per|conversion|distinct|unique|active|balance|snapshot|mrr|arr|running|cumulative|rolling|price|id)$/.test(
        t,
      ),
    )
  )
    return false;
  return tokens.some((t) =>
    /^(revenue|sales|amount|orders|units|quantity|expenses|cost|costs|gmv|sum|payments|transactions)$/.test(
      t,
    ),
  );
}

type Kpi = Extract<A2uiComponent, { component: 'KpiCard' }>;
type Row = Record<string, unknown>;

// Earlier saved dashboards had literal cards with stable IDs but no metric binding.
function legacyMetric(card: Kpi, rows: Row[]): Kpi['metric'] {
  if (card.id === 'kpi_rows') return { operation: 'count' };
  if (!['kpi_sum', 'kpi_second', 'kpi_avg'].includes(card.id)) return;
  const column =
    card.sparklineKey ??
    Object.keys(rows[0] ?? {}).find(
      (key) => card.label === (card.id === 'kpi_avg' ? 'Avg ' : 'Total ') + humanizeColumnName(key),
    );
  return { operation: card.id === 'kpi_avg' ? 'average' : 'sum', column };
}

function deriveCard(card: Kpi, rows: Row[], truncated: boolean): Kpi {
  const metric = card.metric ?? legacyMetric(card, rows);
  if (!metric) return card;
  const base = {
    ...card,
    hint: truncated ? 'Partial result · row limit reached' : undefined,
    delta: undefined,
    deltaLabel: undefined,
    trend: undefined,
  };
  if (metric.operation === 'count') return { ...base, value: rows.length };
  const key = metric.column;
  if (!key || !canSumMeasure(key, card.format)) {
    return { ...base, value: '—', hint: 'Aggregation unavailable' };
  }
  const values = rows.map((row) => row[key]).filter((value) => value != null);
  if (
    !values.length ||
    !values.every((n): n is number => typeof n === 'number' && Number.isFinite(n))
  ) {
    return { ...base, value: '—' };
  }
  const sum = values.reduce((a, b) => a + b, 0);
  if (!Number.isFinite(sum) || Math.abs(sum) > Number.MAX_SAFE_INTEGER) {
    return { ...base, value: '—', hint: 'Outside safe numeric range' };
  }
  const value = metric.operation === 'average' ? sum / values.length : sum;
  const delta =
    metric.dateKey && !truncated
      ? computePeriodDelta(aggregateRowsForChart(rows, metric.dateKey, [key]), metric.dateKey, key)
      : null;
  return { ...base, value, ...delta };
}

export function deriveResultComponents(
  components: A2uiComponent[],
  query: { rows: Row[]; truncated: boolean; executionMs: number; chartRows?: Row[] },
): A2uiComponent[] {
  const { rows, truncated, executionMs } = query;
  const suffix = truncated ? ' (truncated)' : '';
  return components.map((node): A2uiComponent => {
    if (node.component === 'KpiCard') return deriveCard(node, rows, truncated);
    if (node.component === 'DataTable' && node.id === 'data_table') {
      return { ...node, subtitle: `${rows.length} row${rows.length === 1 ? '' : 's'}${suffix}` };
    }
    if (node.component === 'SqlInspector' && node.id === 'sql_inspector') {
      return { ...node, rowCount: rows.length, truncated, executionMs };
    }
    if (
      node.component === 'Chart' &&
      node.id === 'main_chart' &&
      typeof node.subtitle === 'string'
    ) {
      const points = query.chartRows?.length ?? rows.length;
      return {
        ...node,
        subtitle: node.subtitle.replace(/\d+ data points.*/, `${points} data points${suffix}`),
      };
    }
    return node;
  });
}
