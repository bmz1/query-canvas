import {
  mergeComponents,
  resolvePointer,
  type A2uiServerMessage,
} from '@chat-with-db/a2ui-catalog';
import type { SurfaceRecord } from '@/lib/types';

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

/** Merge server dataModel with local two-way "@path" edits and live Slider threshold filtering. */
export function deriveEffectiveDataModel(
  baseDataModel: Record<string, unknown>,
  localPatch: Record<string, unknown>,
): Record<string, unknown> {
  const merged =
    Object.keys(localPatch).length === 0 ? baseDataModel : { ...baseDataModel, ...localPatch };
  const threshold = resolvePointer(merged, '/filters/minThreshold');
  if (typeof threshold !== 'number' || !Number.isFinite(threshold)) return merged;

  const queryObj = (merged.query as Record<string, unknown> | undefined) ?? {};
  const rawRows = queryObj.rows as Record<string, unknown>[] | undefined;
  if (!Array.isArray(rawRows) || rawRows.length === 0) return merged;

  const firstRow = rawRows[0] ?? {};
  const metricKey = Object.keys(firstRow).find(
    (k) => !/^id$|_id$/i.test(k) && typeof firstRow[k] === 'number',
  );
  if (!metricKey) return merged;

  const filteredRows = rawRows.filter((r) => Number(r[metricKey]) >= threshold);
  const rawChartRows = queryObj.chartRows as Record<string, unknown>[] | undefined;
  const filteredChartRows = Array.isArray(rawChartRows)
    ? rawChartRows.filter((r) => Number(r[metricKey]) >= threshold)
    : undefined;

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
