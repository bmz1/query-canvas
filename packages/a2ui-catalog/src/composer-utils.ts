import type { ValueFormat } from './schema.js';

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
