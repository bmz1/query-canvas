import { formatValue, isPathRef, resolvePointer } from './pointer.js';
import type { PathRef, ValueFormat } from './schema.js';

export interface CallRef {
  '@call': string;
  args?: Record<string, unknown> | unknown[];
}

export function isCallRef(value: unknown): value is CallRef {
  return (
    typeof value === 'object' &&
    value !== null &&
    '@call' in value &&
    typeof (value as Record<string, unknown>)['@call'] === 'string'
  );
}

export function resolveExpr(value: unknown, dataModel: Record<string, unknown>): unknown {
  if (isPathRef(value)) return resolvePointer(dataModel, value['@path']);
  if (isCallRef(value)) return evaluateCall(value, dataModel);
  return value;
}

function argsAsArray(args: CallRef['args'], dataModel: Record<string, unknown>): unknown[] {
  if (Array.isArray(args)) return args.map((item) => resolveExpr(item, dataModel));
  return [];
}

function argsAsObject(
  args: CallRef['args'],
  dataModel: Record<string, unknown>,
): Record<string, unknown> {
  if (!args || Array.isArray(args)) return {};
  const resolved: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args)) {
    resolved[k] = resolveExpr(v, dataModel);
  }
  return resolved;
}

function toNumber(val: unknown): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function asRows(val: unknown): Record<string, unknown>[] {
  return Array.isArray(val) ? (val as Record<string, unknown>[]) : [];
}

/**
 * Pure-TS client-side evaluator for A2UI v1.0 `@call` functions.
 * Strictly allowlisted (no eval/Function execution) so surfaces stay safe and local.
 */
export function evaluateCall(expr: CallRef, dataModel: Record<string, unknown>): unknown {
  const fn = expr['@call'];
  const list = argsAsArray(expr.args, dataModel);
  const obj = argsAsObject(expr.args, dataModel);

  switch (fn) {
    // ── Comparisons & logic ──────────────────────────────────────────────────
    case 'eq':
      return list[0] === list[1];
    case 'neq':
      return list[0] !== list[1];
    case 'gt':
      return toNumber(list[0]) > toNumber(list[1]);
    case 'gte':
      return toNumber(list[0]) >= toNumber(list[1]);
    case 'lt':
      return toNumber(list[0]) < toNumber(list[1]);
    case 'lte':
      return toNumber(list[0]) <= toNumber(list[1]);
    case 'in':
      return Array.isArray(list[1]) ? list[1].includes(list[0]) : false;
    case 'and':
      return list.every(Boolean);
    case 'or':
      return list.some(Boolean);
    case 'not':
      return !list[0];
    case 'isEmpty': {
      const target = list[0];
      if (target === null || target === undefined || target === '') return true;
      if (Array.isArray(target)) return target.length === 0;
      if (typeof target === 'object') return Object.keys(target).length === 0;
      return false;
    }
    case 'coalesce':
      return list.find((item) => item !== null && item !== undefined && item !== '');

    // ── Data transforms ──────────────────────────────────────────────────────
    case 'filter': {
      const rows = asRows(obj.rows ?? list[0]);
      const key = String(obj.key ?? list[1] ?? '');
      const op = String(obj.op ?? 'eq');
      const expected = obj.value ?? list[2];
      if (!key) return rows;
      return rows.filter((row) => {
        const val = row[key];
        switch (op) {
          case 'eq':
            return String(val ?? '') === String(expected ?? '');
          case 'neq':
            return String(val ?? '') !== String(expected ?? '');
          case 'gt':
            return toNumber(val) > toNumber(expected);
          case 'gte':
            return toNumber(val) >= toNumber(expected);
          case 'lt':
            return toNumber(val) < toNumber(expected);
          case 'lte':
            return toNumber(val) <= toNumber(expected);
          case 'contains':
            return String(val ?? '')
              .toLowerCase()
              .includes(String(expected ?? '').toLowerCase());
          case 'in':
            return Array.isArray(expected)
              ? expected.map(String).includes(String(val ?? ''))
              : false;
          default:
            return true;
        }
      });
    }
    case 'sort': {
      const rows = [...asRows(obj.rows ?? list[0])];
      const key = String(obj.key ?? list[1] ?? '');
      const dir = String(obj.dir ?? list[2] ?? 'desc') === 'asc' ? 1 : -1;
      if (!key) return rows;
      return rows.sort((a, b) => {
        const av = a[key];
        const bv = b[key];
        const an = Number(av);
        const bn = Number(bv);
        if (Number.isFinite(an) && Number.isFinite(bn)) return (an - bn) * dir;
        return String(av ?? '').localeCompare(String(bv ?? '')) * dir;
      });
    }
    case 'topN': {
      const rows = asRows(obj.rows ?? list[0]);
      const n = Math.max(1, Math.min(Number(obj.n ?? list[1] ?? 10) || 10, 500));
      const key = obj.key ? String(obj.key) : undefined;
      if (!key) return rows.slice(0, n);
      return [...rows].sort((a, b) => toNumber(b[key]) - toNumber(a[key])).slice(0, n);
    }
    case 'groupBy': {
      const rows = asRows(obj.rows ?? list[0]);
      const groupKey = String(obj.groupKey ?? list[1] ?? '');
      const valueKey = String(obj.valueKey ?? list[2] ?? '');
      const agg = String(obj.agg ?? 'sum');
      if (!groupKey) return rows;
      const buckets = new Map<string, { raw: unknown; sum: number; count: number }>();
      for (const row of rows) {
        const k = String(row[groupKey] ?? '');
        const bucket = buckets.get(k) ?? { raw: row[groupKey], sum: 0, count: 0 };
        bucket.sum += valueKey ? toNumber(row[valueKey]) : 1;
        bucket.count += 1;
        buckets.set(k, bucket);
      }
      const outKey = valueKey || 'count';
      return Array.from(buckets.values()).map((b) => {
        let computed = b.sum;
        if (agg === 'count') computed = b.count;
        else if (agg === 'avg') computed = b.count > 0 ? b.sum / b.count : 0;
        return { [groupKey]: b.raw, [outKey]: Number(computed.toFixed(2)) };
      });
    }

    // ── Scalar aggregations & formatting ─────────────────────────────────────
    case 'count':
      return Array.isArray(list[0]) ? list[0].length : 0;
    case 'sum': {
      const rows = asRows(obj.rows ?? list[0]);
      const key = String(obj.key ?? list[1] ?? '');
      if (!key) return 0;
      const total = rows.reduce((acc, r) => acc + toNumber(r[key]), 0);
      return Number(total.toFixed(2));
    }
    case 'avg': {
      const rows = asRows(obj.rows ?? list[0]);
      const key = String(obj.key ?? list[1] ?? '');
      if (!key || rows.length === 0) return 0;
      const nums = rows.map((r) => Number(r[key])).filter((n) => Number.isFinite(n));
      if (nums.length === 0) return 0;
      return Number((nums.reduce((acc, n) => acc + n, 0) / nums.length).toFixed(2));
    }
    case 'min': {
      const rows = asRows(obj.rows ?? list[0]);
      const key = String(obj.key ?? list[1] ?? '');
      const nums = rows.map((r) => Number(r[key])).filter((n) => Number.isFinite(n));
      return nums.length > 0 ? Math.min(...nums) : 0;
    }
    case 'max': {
      const rows = asRows(obj.rows ?? list[0]);
      const key = String(obj.key ?? list[1] ?? '');
      const nums = rows.map((r) => Number(r[key])).filter((n) => Number.isFinite(n));
      return nums.length > 0 ? Math.max(...nums) : 0;
    }
    case 'format': {
      const fmt = (obj.format ?? list[1] ?? 'number') as ValueFormat;
      return formatValue(obj.value ?? list[0], fmt);
    }
    default:
      return undefined;
  }
}

/** Evaluate optional component `visible` rule (`boolean | @path | @call`). */
export function evaluateCondition(
  visible: boolean | PathRef | CallRef | undefined,
  dataModel: Record<string, unknown>,
): boolean {
  if (visible === undefined) return true;
  return Boolean(resolveExpr(visible, dataModel));
}

export interface PeriodDelta {
  delta: string;
  deltaLabel: string;
  trend: 'up' | 'down' | 'neutral';
}

/** Compute a local period-over-period delta for time-series KPI cards (zero raw rows sent to LLM). */
export function computePeriodDelta(
  rows: Record<string, unknown>[],
  dateKey: string,
  metricKey: string,
): PeriodDelta | null {
  if (rows.length < 2) return null;
  const sorted = [...rows]
    .map((r) => ({ d: String(r[dateKey] ?? ''), v: Number(r[metricKey]) }))
    .filter((p) => p.d && Number.isFinite(p.v))
    .sort((a, b) => a.d.localeCompare(b.d));
  if (sorted.length < 2) return null;

  let prev = 0;
  let curr = 0;
  let deltaLabel = 'vs prior period';

  if (sorted.length >= 6) {
    const mid = Math.floor(sorted.length / 2);
    prev = sorted.slice(0, mid).reduce((acc, p) => acc + p.v, 0);
    curr = sorted.slice(mid).reduce((acc, p) => acc + p.v, 0);
    deltaLabel = 'vs prior half';
  } else {
    prev = sorted[sorted.length - 2]!.v;
    curr = sorted[sorted.length - 1]!.v;
    deltaLabel = 'vs previous point';
  }

  if (prev === 0) return null;
  const pct = ((curr - prev) / Math.abs(prev)) * 100;
  const sign = pct > 0 ? '+' : '';
  let trend: PeriodDelta['trend'] = 'neutral';
  if (pct > 0.5) trend = 'up';
  else if (pct < -0.5) trend = 'down';

  return {
    delta: `${sign}${pct.toFixed(1)}%`,
    deltaLabel,
    trend,
  };
}
