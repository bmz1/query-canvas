import type { FastifyInstance } from 'fastify';
import {
  A2UI_PROTOCOL_VERSION,
  A2uiComponentSchema,
  A2uiRpcRequestSchema,
  recomputeChartRows,
  type A2uiAllowedCaller,
  type A2uiComponent,
  type A2uiServerMessage,
} from '@chat-with-db/a2ui-catalog';
import { quoteIdent, type ConnectionPoolManager } from '@chat-with-db/db-core';
import { appDb, getConnectionById, toPoolConfig } from '../db.js';
import { env } from '../env.js';
import { SurfaceIdParamSchema } from '../schemas.js';

interface SurfaceDbRow {
  surface_id: string;
  title: string | null;
  sql_text: string | null;
  components_json: A2uiComponent[];
  data_model_json: Record<string, unknown>;
  connection_id: string;
}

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

export async function registerRpcRoutes(app: FastifyInstance, poolManager: ConnectionPoolManager) {
  // A2UI v1.0 Bidirectional RPC ("callAgentFunction" / "agentFunctionResponse")
  app.post('/api/surfaces/:surfaceId/rpc', async (req, reply) => {
    const { surfaceId } = SurfaceIdParamSchema.parse(req.params);
    const rpc = A2uiRpcRequestSchema.parse(req.body);

    const policy = ALLOWED_CALLERS[rpc.functionName];
    if (!policy || !isCallerAllowed(policy, rpc.caller)) {
      return reply.code(403).send({
        ok: false,
        errorCode: 'INVALID_FUNCTION_CALL',
        error: `Function "${rpc.functionName}" is not permitted for caller "${rpc.caller}".`,
      });
    }

    const res = await appDb.query<SurfaceDbRow>(
      `SELECT s.surface_id, s.title, s.sql_text, s.components_json, s.data_model_json, c.connection_id
       FROM a2ui_surfaces s
       JOIN conversations c ON c.id = s.conversation_id
       WHERE s.surface_id = $1`,
      [surfaceId],
    );
    const row = res.rows[0];
    if (!row) {
      return reply.code(404).send({ ok: false, error: 'Surface not found.' });
    }

    switch (rpc.functionName) {
      case 'rename_surface': {
        const title = String(rpc.args.title ?? '')
          .trim()
          .slice(0, 120);
        if (!title) return reply.code(400).send({ ok: false, error: 'Title is required.' });
        const updated = await appDb.query<{ updatedAt: string }>(
          `UPDATE a2ui_surfaces SET title = $2, updated_at = NOW() WHERE surface_id = $1 RETURNING updated_at AS "updatedAt"`,
          [surfaceId, title],
        );
        return {
          ok: true,
          surfaceId,
          title,
          updatedAt: updated.rows[0]?.updatedAt ?? new Date().toISOString(),
        };
      }

      case 'update_chart_spec': {
        const componentId = String(rpc.args.componentId ?? '').trim();
        const nextComponents = [...row.components_json];
        const idx = nextComponents.findIndex(
          (c) => c.id === componentId && c.component === 'Chart',
        );
        if (idx < 0) {
          return reply.code(404).send({ ok: false, error: 'Chart component not found.' });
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
          return reply.code(400).send({ ok: false, error: 'Invalid chart specification update.' });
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
          componentId === 'main_chart' &&
          typeof rpc.args.title === 'string' &&
          rpc.args.title.trim()
            ? rpc.args.title.trim().slice(0, 120)
            : row.title;

        const updated = await appDb.query<{ updatedAt: string }>(
          `UPDATE a2ui_surfaces
           SET title = $2, components_json = $3::jsonb, data_model_json = $4::jsonb, updated_at = NOW()
           WHERE surface_id = $1
           RETURNING updated_at AS "updatedAt"`,
          [surfaceId, nextTitle, JSON.stringify(nextComponents), JSON.stringify(nextDataModel)],
        );

        const messages: A2uiServerMessage[] = [
          {
            version: A2UI_PROTOCOL_VERSION,
            updateComponents: { surfaceId, rootId: 'root', components: nextComponents },
          },
          {
            version: A2UI_PROTOCOL_VERSION,
            updateDataModel: { surfaceId, dataModel: nextDataModel },
          },
        ];
        return {
          ok: true,
          surfaceId,
          title: nextTitle,
          components: nextComponents,
          dataModel: nextDataModel,
          updatedAt: updated.rows[0]?.updatedAt ?? new Date().toISOString(),
          messages,
        };
      }

      case 'paginate_surface': {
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

      case 'change_time_grain': {
        const grain = String(rpc.args.grain ?? 'month');
        const query = (row.data_model_json.query ?? {}) as { rows?: Record<string, unknown>[] };
        const rows = Array.isArray(query.rows) ? query.rows : [];
        const chart = row.components_json.find(
          (c): c is Extract<A2uiComponent, { component: 'Chart' }> => c.component === 'Chart',
        );
        if (!chart || rows.length === 0) {
          return reply.code(400).send({ ok: false, error: 'No chart or rows available.' });
        }
        const dateKey = String(rpc.args.dateKey ?? chart.xKey);
        const metricKeys = chart.series.map((s) => s.key);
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
        const updated = await appDb.query<{ updatedAt: string }>(
          `UPDATE a2ui_surfaces SET data_model_json = $2::jsonb, updated_at = NOW() WHERE surface_id = $1 RETURNING updated_at AS "updatedAt"`,
          [surfaceId, JSON.stringify(nextDataModel)],
        );
        return {
          ok: true,
          surfaceId,
          grain,
          dataModel: nextDataModel,
          updatedAt: updated.rows[0]?.updatedAt ?? new Date().toISOString(),
        };
      }

      case 'sort_surface':
      case 'filter_surface': {
        if (!row.sql_text) {
          return reply.code(404).send({ ok: false, error: 'Saved SQL not found for surface.' });
        }
        const conn = await getConnectionById(row.connection_id);
        if (!conn) return reply.code(404).send({ ok: false, error: 'Connection not found.' });
        const engine = conn.engine ?? 'postgres';

        const prevQuery = (row.data_model_json.query ?? {}) as { rows?: Record<string, unknown>[] };
        const knownCols = new Set(Object.keys(prevQuery.rows?.[0] ?? {}));
        const column = String(rpc.args.column ?? '').trim();
        if (!column || (knownCols.size > 0 && !knownCols.has(column))) {
          return reply.code(400).send({ ok: false, error: `Unknown column "${column}".` });
        }

        const baseSql = row.sql_text.trim().replace(/;\s*$/, '');
        let wrappedSql = '';
        if (rpc.functionName === 'sort_surface') {
          const dir = String(rpc.args.direction ?? 'desc').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
          wrappedSql = `SELECT * FROM (\n${baseSql}\n) AS _rpc_src ORDER BY ${quoteIdent(column, engine)} ${dir} LIMIT ${env.sqlMaxRows}`;
        } else {
          const rawValue = String(rpc.args.value ?? '');
          const lit = escapeSqlLiteral(rawValue, engine);
          const colExpr =
            engine === 'clickhouse'
              ? `toString(${quoteIdent(column, engine)})`
              : `CAST(${quoteIdent(column, engine)} AS text)`;
          wrappedSql = `SELECT * FROM (\n${baseSql}\n) AS _rpc_src WHERE ${colExpr} = '${lit}' LIMIT ${env.sqlMaxRows}`;
        }

        try {
          const exec = await poolManager.executeReadOnlyQuery(
            conn.id,
            toPoolConfig(conn),
            wrappedSql,
            { maxRows: env.sqlMaxRows, timeoutMs: env.sqlStatementTimeoutMs },
          );
          const recomputed = recomputeChartRows(
            row.components_json,
            row.data_model_json,
            exec.rows,
          );
          const nextDataModel: Record<string, unknown> = {
            ...row.data_model_json,
            query: {
              rows: exec.rows,
              ...(recomputed ? { chartRows: recomputed.chartRows } : {}),
              ...(recomputed?.chartSource ? { chartSource: recomputed.chartSource } : {}),
              rowCount: exec.rowCount,
              executionMs: exec.executionMs,
              truncated: exec.truncated,
              ...(exec.stats ? { stats: exec.stats } : {}),
            },
          };
          const updated = await appDb.query<{ updatedAt: string }>(
            `UPDATE a2ui_surfaces SET data_model_json = $2::jsonb, updated_at = NOW() WHERE surface_id = $1 RETURNING updated_at AS "updatedAt"`,
            [surfaceId, JSON.stringify(nextDataModel)],
          );
          return {
            ok: true,
            surfaceId,
            dataModel: nextDataModel,
            updatedAt: updated.rows[0]?.updatedAt ?? new Date().toISOString(),
          };
        } catch (err) {
          return reply
            .code(400)
            .send({ ok: false, error: err instanceof Error ? err.message : String(err) });
        }
      }

      default:
        return reply.code(400).send({
          ok: false,
          errorCode: 'INVALID_FUNCTION_CALL',
          error: `Unsupported RPC function "${rpc.functionName}".`,
        });
    }
  });
}
