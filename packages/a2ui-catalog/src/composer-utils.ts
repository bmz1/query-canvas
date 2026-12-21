import type { A2uiComponent, ValueFormat } from './schema.js';

export type ChartSourceMeta =
  | {
      mode: 'aggregated';
      xKey: string;
      metricKeys: string[];
      isTimeSeries: boolean;
    }
  | {
      mode: 'pivoted';
      xKey: string;
      splitKey: string;
      metricKey: string;
      isTimeSeries: boolean;
    };

/** When a query returns duplicate x-axis keys (e.g. daily rows split by region), aggregate sums cleanly for charting. */
export function aggregateRowsForChart(
  rows: Record<string, unknown>[],
  xKey: string,
  metricKeys: string[],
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
export function pivotRowsForStackedChart(
  rows: Record<string, unknown>[],
  xKey: string,
  splitKey: string,
  metricKey: string,
  isTimeSeries: boolean,
  maxCategories = 8,
  minCategories = 2,
): { rows: Record<string, unknown>[]; series: Array<{ key: string; label: string }> } | null {
  const totalsByCategory = new Map<string, number>();
  for (const row of rows) {
    const rawCat = row[splitKey];
    if (rawCat === null || rawCat === undefined || String(rawCat).trim() === '') continue;
    const cat = String(rawCat);
    const val = Number(row[metricKey]);
    totalsByCategory.set(cat, (totalsByCategory.get(cat) ?? 0) + (Number.isFinite(val) ? val : 0));
  }
  if (totalsByCategory.size < minCategories) return null;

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
      bucket[prop] = Number((Number(bucket[prop] ?? 0) + val).toFixed(2));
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

export function inferColumnFormat(
  name: string,
  semanticType: 'number' | 'date' | 'boolean' | 'string',
): ValueFormat {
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
    if (
      lower.endsWith('_pct') ||
      lower.includes('percent') ||
      lower.includes('margin') ||
      lower.includes('rate')
    ) {
      return 'percent';
    }
    return 'number';
  }
  if (
    lower === 'status' ||
    lower === 'segment' ||
    lower === 'region' ||
    lower === 'role' ||
    lower === 'reason'
  ) {
    return 'badge';
  }
  if (lower === 'id' || lower.endsWith('_id') || lower.includes('number') || lower === 'sku') {
    return 'mono';
  }
  return 'text';
}

function isNumericSampleValue(val: unknown): boolean {
  if (typeof val === 'number') return Number.isFinite(val);
  if (typeof val === 'string' && val.trim() !== '') return Number.isFinite(Number(val));
  return false;
}

function inferPivotColumns(
  rows: Record<string, unknown>[],
  xKey: string,
  subtitle: unknown,
  seriesLabels: string[],
): { splitKey: string; metricKey: string } | null {
  const sample = rows[0];
  if (!sample) return null;
  const candidateKeys = Object.keys(sample).filter((k) => k !== xKey);
  const stackedMatch =
    typeof subtitle === 'string' ? subtitle.match(/· stacked by ([^·]+?)(?: ·|$)/) : null;
  const wantedSplitLabel = stackedMatch?.[1]?.trim().toLowerCase();

  let splitKey: string | undefined;
  if (wantedSplitLabel) {
    splitKey = candidateKeys.find((k) => humanizeColumnName(k).toLowerCase() === wantedSplitLabel);
  }
  if (!splitKey) {
    const labelSet = new Set(seriesLabels);
    let bestOverlap = 0;
    for (const key of candidateKeys) {
      let overlap = 0;
      const seen = new Set<string>();
      for (const row of rows) {
        const val = row[key];
        if (val === null || val === undefined) continue;
        const s = String(val);
        if (!seen.has(s)) {
          seen.add(s);
          if (labelSet.has(s)) overlap += 1;
        }
      }
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        splitKey = key;
      }
    }
  }
  if (!splitKey) return null;

  const metricKey = candidateKeys.find((k) => {
    if (k === splitKey || /^id$|_id$/i.test(k)) return false;
    return rows.slice(0, 20).some((r) => isNumericSampleValue(r[k]));
  });
  if (!metricKey) return null;
  return { splitKey, metricKey };
}

/**
 * Recompute `/query/chartRows` on a live SQL refresh so aggregated and pivoted
 * stacked charts stay populated instead of losing their derived series rows.
 */
export function recomputeChartRows(
  components: A2uiComponent[],
  prevDataModel: Record<string, unknown>,
  rows: Record<string, unknown>[],
): { chartRows: Record<string, unknown>[]; chartSource?: ChartSourceMeta } | null {
  const chart = components.find(
    (c): c is Extract<A2uiComponent, { component: 'Chart' }> =>
      c.component === 'Chart' && c.dataPath === '/query/chartRows',
  );
  if (!chart) return null;

  const prevQuery = prevDataModel.query as { chartSource?: ChartSourceMeta } | undefined;
  const savedSource = prevQuery?.chartSource;
  if (savedSource) {
    if (savedSource.mode === 'aggregated') {
      const grouped = aggregateRowsForChart(rows, savedSource.xKey, savedSource.metricKeys);
      if (savedSource.isTimeSeries) {
        grouped.sort((a, b) =>
          String(a[savedSource.xKey] ?? '').localeCompare(String(b[savedSource.xKey] ?? '')),
        );
      }
      return { chartRows: grouped, chartSource: savedSource };
    }
    const pivoted = pivotRowsForStackedChart(
      rows,
      savedSource.xKey,
      savedSource.splitKey,
      savedSource.metricKey,
      savedSource.isTimeSeries,
      8,
      1,
    );
    return { chartRows: pivoted?.rows ?? [], chartSource: savedSource };
  }

  if (rows.length === 0) return { chartRows: [] };

  const sample = rows[0]!;
  const isTimeSeries = chart.xFormat === 'date' || chart.xFormat === 'datetime';
  const allSeriesExist = chart.series.every((s) => Object.hasOwn(sample, s.key));

  if (allSeriesExist) {
    const metricKeys = chart.series.map((s) => s.key);
    const grouped = aggregateRowsForChart(rows, chart.xKey, metricKeys);
    if (isTimeSeries) {
      grouped.sort((a, b) =>
        String(a[chart.xKey] ?? '').localeCompare(String(b[chart.xKey] ?? '')),
      );
    }
    return {
      chartRows: grouped,
      chartSource: { mode: 'aggregated', xKey: chart.xKey, metricKeys, isTimeSeries },
    };
  }

  const inferred = inferPivotColumns(
    rows,
    chart.xKey,
    chart.subtitle,
    chart.series.map((s) => s.label),
  );
  if (!inferred) return { chartRows: [] };

  const pivoted = pivotRowsForStackedChart(
    rows,
    chart.xKey,
    inferred.splitKey,
    inferred.metricKey,
    isTimeSeries,
  );
  return {
    chartRows: pivoted?.rows ?? [],
    chartSource: {
      mode: 'pivoted',
      xKey: chart.xKey,
      splitKey: inferred.splitKey,
      metricKey: inferred.metricKey,
      isTimeSeries,
    },
  };
}
