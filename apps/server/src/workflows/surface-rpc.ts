import { Effect } from 'effect';
import {
  A2uiComponentSchema,
  canSumMeasure,
  type A2uiAllowedCaller,
  type A2uiComponent,
  type A2uiRpcRequest,
} from '@chat-with-db/a2ui-catalog';
import { quoteIdent } from '@chat-with-db/db-core';
import { HttpFailure } from '../errors.js';
import {
  AnalysisStore,
  type SavedAnalysis,
  MissingAnalysis,
  refreshAnalysis,
  saveSnapshot,
  surfaceSnapshot,
} from './refresh.js';

const ALLOWED_CALLERS: Record<string, A2uiAllowedCaller> = {
  update_chart_spec: 'rendererOrAgent',
  rename_surface: 'rendererOnly',
  sort_surface: 'rendererOrAgent',
  filter_surface: 'rendererOrAgent',
  paginate_surface: 'rendererOrAgent',
  change_time_grain: 'rendererOrAgent',
};

const VALID_CHART_TYPES = new Set([
  'bar',
  'stacked_bar',
  'horizontal_bar',
  'stacked_horizontal_bar',
  'line',
  'area',
  'stacked_area',
  'pie',
  'donut',
  'scatter',
  'composed',
]);

function bucketDateString(raw: string, grain: string): string {
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) return raw;
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  switch (grain) {
    case 'year':
      return `${y}-01-01`;
    case 'quarter': {
      const qMonth = String(Math.floor(date.getUTCMonth() / 3) * 3 + 1).padStart(2, '0');
      return `${y}-${qMonth}-01`;
    }
    case 'month':
      return `${y}-${m}-01`;
    case 'week': {
      const copy = new Date(date);
      const day = copy.getUTCDay();
      const diff = day === 0 ? -6 : 1 - day;
      copy.setUTCDate(copy.getUTCDate() + diff);
      return `${copy.getUTCFullYear()}-${String(copy.getUTCMonth() + 1).padStart(2, '0')}-${String(copy.getUTCDate()).padStart(2, '0')}`;
    }
    default:
      return `${y}-${m}-${d}`;
  }
}

function escapeSqlLiteral(val: string, engine: 'postgres' | 'clickhouse'): string {
  if (engine === 'clickhouse') {
    return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  }
  return val.replace(/'/g, "''");
}

function isCallerAllowed(policy: A2uiAllowedCaller, caller: 'renderer' | 'agent'): boolean {
  if (policy === 'rendererOrAgent') return true;
  if (policy === 'rendererOnly') return caller === 'renderer';
  return caller === 'agent';
}

export const renameSurface = Effect.fn('Surface.renameSurface')(function* (
  row: SavedAnalysis,
  rpc: A2uiRpcRequest,
) {
  const surfaceId = row.surface_id;

  const title = String(rpc.args.title ?? '')
    .trim()
    .slice(0, 120);
  if (!title)
    return yield* new HttpFailure({
      status: 400,
      body: { ok: false, error: 'Title is required.' },
    });
  const snapshot = surfaceSnapshot({ ...row, title }, row.components_json, row.data_model_json);
  const updatedAt = yield* saveSnapshot(snapshot, row.revision);
  return {
    ok: true,
    surfaceId,
    title,
    updatedAt,
  };
});
export const updateChart = Effect.fn('Surface.updateChart')(function* (
  row: SavedAnalysis,
  rpc: A2uiRpcRequest,
) {
  const surfaceId = row.surface_id;

  const componentId = String(rpc.args.componentId ?? '').trim();
  const nextComponents = [...row.components_json];
  const idx = nextComponents.findIndex((c) => c.id === componentId && c.component === 'Chart');
  if (idx < 0) {
    return yield* new HttpFailure({
      status: 404,
      body: { ok: false, error: 'Chart component not found.' },
    });
  }
  const current = nextComponents[idx] as Extract<A2uiComponent, { component: 'Chart' }>;
  const patch: Record<string, unknown> = { ...current };
  if (typeof rpc.args.chartType === 'string' && VALID_CHART_TYPES.has(rpc.args.chartType)) {
    patch.chartType = rpc.args.chartType;
  }
  if (typeof rpc.args.title === 'string') {
    patch.title = rpc.args.title.trim().slice(0, 120);
  }
  if (typeof rpc.args.showLegend === 'boolean') {
    patch.showLegend = rpc.args.showLegend;
  }
  const parsed = A2uiComponentSchema.safeParse(patch);
  if (!parsed.success) {
    return yield* new HttpFailure({
      status: 400,
      body: { ok: false, error: 'Invalid chart specification update.' },
    });
  }
  nextComponents[idx] = parsed.data;

  const prevMeta = (row.data_model_json.meta ?? {}) as Record<string, unknown>;
  const prevControls = (prevMeta.chartControls ?? {}) as Record<string, unknown>;
  const existingControl = (prevControls[componentId] ?? {}) as Record<string, unknown>;
  const nextControl: Record<string, unknown> = { ...existingControl };
  if (typeof rpc.args.agg === 'string') nextControl.agg = rpc.args.agg;
  if (rpc.args.topN === null || typeof rpc.args.topN === 'number') {
    nextControl.topN = rpc.args.topN;
  }
  if (typeof rpc.args.asTable === 'boolean') nextControl.asTable = rpc.args.asTable;

  const nextDataModel: Record<string, unknown> = {
    ...row.data_model_json,
    meta: {
      ...prevMeta,
      chartControls: { ...prevControls, [componentId]: nextControl },
    },
  };
  const nextTitle =
    componentId === 'main_chart' && typeof rpc.args.title === 'string' && rpc.args.title.trim()
      ? rpc.args.title.trim().slice(0, 120)
      : row.title;

  const snapshot = surfaceSnapshot({ ...row, title: nextTitle }, nextComponents, nextDataModel);
  const updatedAt = yield* saveSnapshot(snapshot, row.revision);
  const messages = snapshot.messages.slice(1);
  return {
    ok: true,
    surfaceId,
    title: nextTitle,
    components: nextComponents,
    dataModel: nextDataModel,
    updatedAt,
    messages,
  };
});
export function paginate(row: SavedAnalysis, rpc: A2uiRpcRequest) {
  const surfaceId = row.surface_id;
  const query = (row.data_model_json.query ?? {}) as { rows?: Record<string, unknown>[] };
  const allRows = Array.isArray(query.rows) ? query.rows : [];
  const page = Math.max(1, Math.floor(Number(rpc.args.page ?? 1)));
  const pageSize = Math.max(1, Math.min(200, Math.floor(Number(rpc.args.pageSize ?? 25))));
  const start = (page - 1) * pageSize;
  return {
    ok: true,
    surfaceId,
    page,
    pageSize,
    totalRows: allRows.length,
    rows: allRows.slice(start, start + pageSize),
  };
}
export const changeGrain = Effect.fn('Surface.changeGrain')(function* (
  row: SavedAnalysis,
  rpc: A2uiRpcRequest,
) {
  const surfaceId = row.surface_id;

  const grain = String(rpc.args.grain ?? 'month');
  const query = (row.data_model_json.query ?? {}) as { rows?: Record<string, unknown>[] };
  const rows = Array.isArray(query.rows) ? query.rows : [];
  const chart = row.components_json.find(
    (c): c is Extract<A2uiComponent, { component: 'Chart' }> => c.component === 'Chart',
  );
  if (!chart || rows.length === 0) {
    return yield* new HttpFailure({
      status: 400,
      body: { ok: false, error: 'No chart or rows available.' },
    });
  }
  const dateKey = String(rpc.args.dateKey ?? chart.xKey);
  const metricKeys = chart.series.map((s) => s.key);
  if (
    metricKeys.some((key) => !canSumMeasure(key) || !rows.some((r) => typeof r[key] === 'number'))
  ) {
    return yield* new HttpFailure({
      status: 400,
      body: {
        ok: false,
        error: 'This measure requires a new query at the requested time grain.',
      },
    });
  }
  const buckets = new Map<string, Record<string, unknown>>();
  for (const r of rows) {
    const bucketKey = bucketDateString(String(r[dateKey] ?? ''), grain);
    const existing = buckets.get(bucketKey) ?? { [dateKey]: bucketKey };
    for (const mk of metricKeys) {
      existing[mk] = Number(existing[mk] ?? 0) + (Number(r[mk]) || 0);
    }
    buckets.set(bucketKey, existing);
  }
  const chartRows = Array.from(buckets.values()).sort((a, b) =>
    String(a[dateKey] ?? '').localeCompare(String(b[dateKey] ?? '')),
  );
  const nextDataModel: Record<string, unknown> = {
    ...row.data_model_json,
    query: {
      ...((row.data_model_json.query as Record<string, unknown>) ?? {}),
      chartRows,
    },
  };
  const snapshot = surfaceSnapshot(row, row.components_json, nextDataModel);
  const updatedAt = yield* saveSnapshot(snapshot, row.revision);
  return {
    ok: true,
    surfaceId,
    grain,
    dataModel: nextDataModel,
    updatedAt,
  };
});
export const runTransformedSql = Effect.fn('Surface.runTransformedSql')(function* (
  row: SavedAnalysis,
  rpc: A2uiRpcRequest,
) {
  const surfaceId = row.surface_id;
  const store = yield* AnalysisStore;
  if (!row.sql_text) {
    return yield* new HttpFailure({
      status: 404,
      body: { ok: false, error: 'Saved SQL not found for surface.' },
    });
  }
  const conn = yield* store.connection(row.connection_id);
  if (!conn)
    return yield* new HttpFailure({
      status: 404,
      body: { ok: false, error: 'Connection not found.' },
    });
  const engine = conn.engine ?? 'postgres';

  const prevQuery = (row.data_model_json.query ?? {}) as { rows?: Record<string, unknown>[] };
  const knownCols = new Set(Object.keys(prevQuery.rows?.[0] ?? {}));
  const column = String(rpc.args.column ?? '').trim();
  if (!column || (knownCols.size > 0 && !knownCols.has(column))) {
    return yield* new HttpFailure({
      status: 400,
      body: { ok: false, error: `Unknown column "${column}".` },
    });
  }

  const baseSql = row.sql_text.trim().replace(/;\s*$/, '');
  let wrappedSql = '';
  if (rpc.functionName === 'sort_surface') {
    const dir = String(rpc.args.direction ?? 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    wrappedSql = `SELECT * FROM (\n${baseSql}\n) AS _rpc_src ORDER BY ${quoteIdent(column, engine)} ${dir}`;
  } else {
    const rawValue = String(rpc.args.value ?? '');
    const lit = escapeSqlLiteral(rawValue, engine);
    const colExpr =
      engine === 'clickhouse'
        ? `toString(${quoteIdent(column, engine)})`
        : `CAST(${quoteIdent(column, engine)} AS text)`;
    wrappedSql = `SELECT * FROM (\n${baseSql}\n) AS _rpc_src WHERE ${colExpr} = '${lit}'`;
  }

  return yield* refreshAnalysis(surfaceId, { row, sql: wrappedSql });
});
export const executeRpc = Effect.fn('Surface.rpc')(function* (
  surfaceId: string,
  rpc: A2uiRpcRequest,
) {
  const policy = ALLOWED_CALLERS[rpc.functionName];
  if (!policy || !isCallerAllowed(policy, rpc.caller)) {
    return yield* new HttpFailure({
      status: 403,
      body: {
        ok: false,
        errorCode: 'INVALID_FUNCTION_CALL',
        error: `Function "${rpc.functionName}" is not permitted for caller "${rpc.caller}".`,
      },
    });
  }

  const store = yield* AnalysisStore;
  const row = yield* store.load(surfaceId);
  if (!row) return yield* new MissingAnalysis({ message: 'Surface not found.' });
  switch (rpc.functionName) {
    case 'rename_surface':
      return yield* renameSurface(row, rpc);
    case 'update_chart_spec':
      return yield* updateChart(row, rpc);
    case 'paginate_surface':
      return paginate(row, rpc);
    case 'change_time_grain':
      return yield* changeGrain(row, rpc);
    case 'sort_surface':
    case 'filter_surface':
      return yield* runTransformedSql(row, rpc);
    default:
      return yield* new HttpFailure({
        status: 400,
        body: {
          ok: false,
          errorCode: 'INVALID_FUNCTION_CALL',
          error: `Unsupported RPC function "${rpc.functionName}".`,
        },
      });
  }
});
