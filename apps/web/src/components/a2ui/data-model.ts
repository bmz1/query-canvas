import {
  mergeComponents,
  resolvePointer,
  type A2uiServerMessage,
} from '@chat-with-db/a2ui-catalog';
import type { SurfaceRecord } from '@/lib/types';

export type GalleryDateRange = 'all' | '30d' | '90d' | '12m' | 'ytd';

export interface CrossFilterSelection {
  column: string;
  value: string;
}

/** Apply an incoming A2UI v1.0 wire frame to a surface snapshot. */
export function applyA2uiMessage(
  current: SurfaceRecord | null,
  msg: A2uiServerMessage,
): SurfaceRecord | null {
  if ('createSurface' in msg) {
    return {
      surfaceId: msg.createSurface.surfaceId,
      messageId: null,
      catalogId: msg.createSurface.catalogId,
      rootId: 'root',
      title: msg.createSurface.title,
      components: [],
      dataModel: {},
      messages: [msg],
      isPinned: false,
    };
  }
  if (!current) return null;
  if ('updateComponents' in msg) {
    return {
      ...current,
      rootId: msg.updateComponents.rootId || current.rootId,
      components: mergeComponents(current.components, msg.updateComponents.components),
      messages: [...current.messages, msg],
    };
  }
  if ('updateDataModel' in msg) {
    return {
      ...current,
      dataModel: { ...current.dataModel, ...msg.updateDataModel.dataModel },
      sqlText:
        typeof (msg.updateDataModel.dataModel.meta as Record<string, unknown> | undefined)?.sql ===
        'string'
          ? ((msg.updateDataModel.dataModel.meta as Record<string, unknown>).sql as string)
          : current.sqlText,
      messages: [...current.messages, msg],
    };
  }
  return current;
}

function detectDateKey(rows: Record<string, unknown>[]): string | undefined {
  const sample = rows[0];
  if (!sample) return undefined;
  return Object.keys(sample).find((k) => {
    const v = sample[k];
    if (typeof v !== 'string') return false;
    return (
      /^\d{4}-\d{2}(-\d{2})?/.test(v) && /(date|month|week|day|year|_at$|period|time)/i.test(k)
    );
  });
}

function getCutoffTime(range: GalleryDateRange): number | null {
  if (range === 'all') return null;
  const now = new Date();
  const dayMs = 86_400_000;
  switch (range) {
    case '30d':
      return now.getTime() - 30 * dayMs;
    case '90d':
      return now.getTime() - 90 * dayMs;
    case '12m':
      return now.getTime() - 365 * dayMs;
    case 'ytd':
      return Date.UTC(now.getUTCFullYear(), 0, 1);
  }
}

function filterRowsByDateRange(
  rows: Record<string, unknown>[],
  range: GalleryDateRange,
): Record<string, unknown>[] {
  const cutoff = getCutoffTime(range);
  if (cutoff === null || rows.length === 0) return rows;
  const dateKey = detectDateKey(rows);
  if (!dateKey) return rows;
  return rows.filter((r) => {
    const raw = String(r[dateKey] ?? '');
    const normalized = /^\d{4}-\d{2}$/.test(raw) ? `${raw}-01T00:00:00Z` : raw;
    const t = new Date(normalized).getTime();
    return Number.isFinite(t) ? t >= cutoff : true;
  });
}

function filterRowsBySelection(
  rows: Record<string, unknown>[],
  selection: CrossFilterSelection,
): Record<string, unknown>[] {
  if (rows.length === 0) return rows;
  if (!(selection.column in rows[0]!)) return rows;
  return rows.filter((r) => String(r[selection.column] ?? '') === selection.value);
}

/**
 * Merge server dataModel with local two-way "@path" edits, cross-filter selection,
 * search text, Slider threshold filtering, and optional global gallery date-range slicing.
 */
export function deriveEffectiveDataModel(
  baseDataModel: Record<string, unknown>,
  localPatch: Record<string, unknown>,
  globalDateRange: GalleryDateRange = 'all',
): Record<string, unknown> {
  const merged =
    Object.keys(localPatch).length === 0 ? baseDataModel : { ...baseDataModel, ...localPatch };

  const queryObj = (merged.query as Record<string, unknown> | undefined) ?? {};
  const rawRows = queryObj.rows as Record<string, unknown>[] | undefined;
  if (!Array.isArray(rawRows) || rawRows.length === 0) return merged;

  const threshold = resolvePointer(merged, '/filters/minThreshold');
  const selection = resolvePointer(merged, '/filters/selection') as
    | CrossFilterSelection
    | null
    | undefined;
  const searchVal = resolvePointer(merged, '/filters/search');
  const searchStr = typeof searchVal === 'string' ? searchVal.trim().toLowerCase() : '';

  const hasThreshold = typeof threshold === 'number' && Number.isFinite(threshold);
  const hasSelection = Boolean(selection && selection.column && selection.value !== undefined);
  const hasDateRange = globalDateRange !== 'all';
  const hasSearch = searchStr.length > 0;

  if (!hasThreshold && !hasSelection && !hasDateRange && !hasSearch) return merged;

  let filteredRows = rawRows;
  const rawChartRows = queryObj.chartRows as Record<string, unknown>[] | undefined;
  let filteredChartRows = Array.isArray(rawChartRows) ? rawChartRows : undefined;

  if (hasDateRange) {
    filteredRows = filterRowsByDateRange(filteredRows, globalDateRange);
    if (filteredChartRows) {
      filteredChartRows = filterRowsByDateRange(filteredChartRows, globalDateRange);
    }
  }

  if (hasSelection && selection) {
    filteredRows = filterRowsBySelection(filteredRows, selection);
    if (filteredChartRows) {
      filteredChartRows = filterRowsBySelection(filteredChartRows, selection);
    }
  }

  if (hasSearch) {
    filteredRows = filteredRows.filter((r) =>
      Object.values(r).some((v) =>
        String(v ?? '')
          .toLowerCase()
          .includes(searchStr),
      ),
    );
  }

  if (hasThreshold && typeof threshold === 'number') {
    const firstRow = rawRows[0] ?? {};
    const metricKey = Object.keys(firstRow).find(
      (k) => !/^id$|_id$/i.test(k) && typeof firstRow[k] === 'number',
    );
    if (metricKey) {
      filteredRows = filteredRows.filter((r) => Number(r[metricKey]) >= threshold);
      if (filteredChartRows && filteredChartRows[0] && metricKey in filteredChartRows[0]) {
        filteredChartRows = filteredChartRows.filter((r) => Number(r[metricKey]) >= threshold);
      }
    }
  }

  return {
    ...merged,
    query: {
      ...queryObj,
      rows: filteredRows,
      ...(filteredChartRows ? { chartRows: filteredChartRows } : {}),
      rowCount: filteredRows.length,
    },
  };
}
