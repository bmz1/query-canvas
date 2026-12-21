import type { FieldDef } from 'pg';
import type { QueryColumnMeta } from '@chat-with-db/a2ui-catalog';

// Common Postgres OIDs
const NUMERIC_OIDS = new Set([20, 21, 23, 700, 701, 1700]); // int8, int2, int4, float4, float8, numeric
const DATE_OIDS = new Set([1082, 1083, 1114, 1184, 1266]); // date, time, timestamp, timestamptz, timetz
const BOOL_OIDS = new Set([16]);

function inferSemanticType(
  name: string,
  field?: FieldDef,
  sampleValues: unknown[] = [],
): QueryColumnMeta['semanticType'] {
  if (field) {
    if (BOOL_OIDS.has(field.dataTypeID)) return 'boolean';
    if (DATE_OIDS.has(field.dataTypeID)) return 'date';
    if (NUMERIC_OIDS.has(field.dataTypeID)) return 'number';
  }
  const nonNull = sampleValues.filter((v) => v !== null && v !== undefined);
  if (nonNull.length === 0) return 'string';
  if (nonNull.every((v) => typeof v === 'boolean')) return 'boolean';
  if (nonNull.every((v) => typeof v === 'number')) return 'number';
  if (
    nonNull.every(
      (v) => v instanceof Date || (typeof v === 'string' && /^\d{4}-\d{2}(-\d{2})?/.test(v)),
    ) &&
    /(date|month|week|day|year|_at$|time|period)/i.test(name)
  ) {
    return 'date';
  }
  // Postgres returns numeric/bigint columns as strings in node-pg by default
  if (nonNull.every((v) => typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v.trim()))) {
    return 'number';
  }
  return 'string';
}

function guessFormat(
  name: string,
  semanticType: QueryColumnMeta['semanticType'],
): QueryColumnMeta['format'] {
  const lower = name.toLowerCase();
  if (semanticType === 'boolean') return 'boolean';
  if (semanticType === 'date') {
    return lower.includes('_at') || lower.includes('timestamp') ? 'datetime' : 'date';
  }
  if (semanticType === 'number') {
    if (lower.endsWith('_cents') || lower.includes('mrr_cents') || lower.includes('amount_cents')) {
      return 'currency_cents';
    }
    if (
      lower.includes('revenue') ||
      lower.includes('price') ||
      lower.includes('usd') ||
      lower.includes('mrr') ||
      lower.includes('arr') ||
      lower.includes('gmv') ||
      lower.includes('amount')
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

/** Unwrap ClickHouse Nullable(...) and LowCardinality(...) wrappers to inspect base type. */
export function unwrapClickHouseType(rawType: string): {
  baseType: string;
  isNullable: boolean;
} {
  let baseType = rawType.trim();
  let isNullable = false;
  while (true) {
    const lowCard = baseType.match(/^LowCardinality\(([\s\S]+)\)$/i);
    if (lowCard) {
      baseType = lowCard[1]!.trim();
      continue;
    }
    const nullable = baseType.match(/^Nullable\(([\s\S]+)\)$/i);
    if (nullable) {
      isNullable = true;
      baseType = nullable[1]!.trim();
      continue;
    }
    break;
  }
  return { baseType, isNullable };
}

function inferClickHouseSemanticType(
  rawType: string,
  name: string,
  sampleValues: unknown[],
): QueryColumnMeta['semanticType'] {
  const { baseType } = unwrapClickHouseType(rawType);
  if (/^Bool$/i.test(baseType)) return 'boolean';
  if (/^(Date|Date32|DateTime|DateTime64)\b/i.test(baseType)) return 'date';
  if (/^(U?Int(8|16|32|64|128|256)|Float(32|64)|Decimal)/i.test(baseType)) return 'number';
  return inferSemanticType(name, undefined, sampleValues);
}

function buildColumnsAndNormalizeRows(
  colNames: string[],
  semanticByCol: Map<string, QueryColumnMeta['semanticType']>,
  rawRows: Record<string, unknown>[],
): { columns: QueryColumnMeta[]; rows: Record<string, unknown>[] } {
  // Keep the entire column textual when any value cannot round-trip. Mixing
  // numbers and strings would silently omit the exact values from summary stats.
  for (const key of colNames) {
    if (semanticByCol.get(key) !== 'number') continue;
    if (
      rawRows.some((row) => {
        const value = row[key];
        if (typeof value !== 'string' && typeof value !== 'bigint') return false;
        const text = String(value).trim();
        const parsed = Number(text);
        if (!Number.isFinite(parsed) || Math.abs(parsed) > Number.MAX_SAFE_INTEGER) return true;
        const canonical = text.includes('.') ? text.replace(/0+$/, '').replace(/\.$/, '') : text;
        return parsed.toString() !== canonical;
      })
    )
      semanticByCol.set(key, 'string');
  }

  const normalizedRows = rawRows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const col of colNames) {
      const val = row[col];
      const sem = semanticByCol.get(col);
      if (val === null || val === undefined) {
        out[col] = null;
      } else if (val instanceof Date) {
        out[col] = val.toISOString();
      } else if (sem === 'number' && typeof val === 'string') {
        const parsed = Number(val);
        out[col] = Number.isNaN(parsed) ? val : parsed;
      } else if (typeof val === 'bigint') {
        out[col] = sem === 'number' ? Number(val) : val.toString();
      } else {
        out[col] = val;
      }
    }
    return out;
  });

  // Compute Schema-Only summary stats (safe: NO raw text values included!)
  const columns: QueryColumnMeta[] = colNames.map((name) => {
    const semanticType = semanticByCol.get(name) ?? 'string';
    const format = guessFormat(name, semanticType);
    let nullCount = 0;
    const distinct = new Set<string>();
    const nums: number[] = [];
    const dates: string[] = [];

    for (const row of normalizedRows) {
      const v = row[name];
      if (v === null || v === undefined) {
        nullCount++;
        continue;
      }
      distinct.add(String(v));
      if (semanticType === 'number' && typeof v === 'number' && Number.isFinite(v)) {
        nums.push(v);
      } else if (semanticType === 'date') {
        dates.push(String(v));
      }
    }

    const meta: QueryColumnMeta = {
      name,
      semanticType,
      format,
      nullCount,
      distinctCount: distinct.size,
    };

    if (nums.length > 0) {
      const sum = nums.reduce((acc, n) => acc + n, 0);
      meta.min = Math.min(...nums);
      meta.max = Math.max(...nums);
      if (Number.isFinite(sum) && Math.abs(sum) <= Number.MAX_SAFE_INTEGER) {
        meta.sum = Number(sum.toFixed(2));
        meta.avg = Number((sum / nums.length).toFixed(2));
      }
    } else if (dates.length > 0) {
      dates.sort();
      meta.min = dates[0];
      meta.max = dates[dates.length - 1];
    }

    return meta;
  });

  return { columns, rows: normalizedRows };
}

/** Normalize pg row values (convert numeric strings/Dates cleanly for charts & tables). */
export function normalizeRowsAndStats(
  fields: FieldDef[],
  rawRows: Record<string, unknown>[],
): { columns: QueryColumnMeta[]; rows: Record<string, unknown>[] } {
  const colNames = fields.length > 0 ? fields.map((f) => f.name) : Object.keys(rawRows[0] ?? {});
  const fieldByName = new Map(fields.map((f) => [f.name, f]));

  const semanticByCol = new Map<string, QueryColumnMeta['semanticType']>();
  for (const col of colNames) {
    const sample = rawRows.slice(0, 25).map((r) => r[col]);
    semanticByCol.set(col, inferSemanticType(col, fieldByName.get(col), sample));
  }

  return buildColumnsAndNormalizeRows(colNames, semanticByCol, rawRows);
}

/** Normalize ClickHouse JSON format rows (coerces Int64/UInt64/Decimal strings cleanly). */
export function normalizeClickHouseRowsAndStats(
  meta: Array<{ name: string; type: string }>,
  rawRows: Record<string, unknown>[],
): { columns: QueryColumnMeta[]; rows: Record<string, unknown>[] } {
  const colNames = meta.length > 0 ? meta.map((m) => m.name) : Object.keys(rawRows[0] ?? {});
  const typeByName = new Map(meta.map((m) => [m.name, m.type]));

  const semanticByCol = new Map<string, QueryColumnMeta['semanticType']>();
  for (const col of colNames) {
    const sample = rawRows.slice(0, 25).map((r) => r[col]);
    const chType = typeByName.get(col) ?? '';
    semanticByCol.set(col, inferClickHouseSemanticType(chType, col, sample));
  }

  return buildColumnsAndNormalizeRows(colNames, semanticByCol, rawRows);
}
