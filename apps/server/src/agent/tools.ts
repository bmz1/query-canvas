import crypto from 'node:crypto';
import { toolDefinition } from '@tanstack/ai';
import {
  A2UI_PROTOCOL_VERSION,
  ANALYTICS_CATALOG_ID,
  A2uiComponentSchema,
  buildDeterministicSurface,
  validateSurfaceGraph,
  type A2uiComponent,
  type A2uiServerMessage,
  type SurfaceBlock,
} from '@chat-with-db/a2ui-catalog';
import type {
  ConnectionPoolManager,
  DiscoveredObject,
  QueryExecutionResult,
} from '@chat-with-db/db-core';
import { z } from 'zod';
import { appDb, toPoolConfig, type StoredConnectionRow } from '../db.js';
import { env } from '../env.js';
import { resolveSurfacePresentation } from './block-resolver.js';
import { buildSchemaAwareStarters } from './prompts.js';

export interface RenderedSurfaceState {
  surfaceId: string;
  title: string;
  components: A2uiComponent[];
  dataModel: Record<string, unknown>;
  messages: A2uiServerMessage[];
  sqlText: string | null;
}

export interface AgentToolState {
  queryStore: Map<string, QueryExecutionResult>;
  lastQueryId: string | null;
  renderedSurface: RenderedSurfaceState | null;
}

export function buildAndEmitDeterministicSurface(params: {
  surfaceId: string;
  title: string;
  result: QueryExecutionResult;
  privacyMode: 'schema_only' | 'sample_rows';
  runtimeLabel: string;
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
  includeBlocks?: SurfaceBlock[];
  followUps?: Array<{ label: string; prompt: string }>;
  emit: (event: string, data: unknown) => void;
}): RenderedSurfaceState {
  const { surfaceId, title, result, privacyMode, runtimeLabel, emit } = params;
  const det = buildDeterministicSurface({
    surfaceId,
    title,
    sql: result.sql,
    executionMs: result.executionMs,
    rowCount: result.rowCount,
    truncated: result.truncated,
    stats: result.stats,
    tables: result.tables,
    columns: result.columns,
    rows: result.rows,
    chartHint: params.chartHint,
    viewMode: params.viewMode,
    includeBlocks: params.includeBlocks,
    followUps: params.followUps,
  });

  const enrichedDataModel = {
    ...det.dataModel,
    meta: {
      ...(det.dataModel.meta as Record<string, unknown>),
      sql: result.sql,
      privacyMode,
      runtime: runtimeLabel,
    },
  };

  const msgs: A2uiServerMessage[] = [
    det.messages[0]!,
    det.messages[1]!,
    {
      version: A2UI_PROTOCOL_VERSION,
      updateDataModel: { surfaceId, dataModel: enrichedDataModel },
    },
  ];

  const state: RenderedSurfaceState = {
    surfaceId,
    title,
    components: det.components,
    dataModel: enrichedDataModel,
    messages: msgs,
    sqlText: result.sql,
  };

  for (const m of msgs) emit('a2ui', m);
  return state;
}

export function createAgentTools(params: {
  conversationId: string;
  connection: StoredConnectionRow;
  userPrompt: string;
  objects: DiscoveredObject[];
  surfaceId: string;
  poolManager: ConnectionPoolManager;
  state: AgentToolState;
  emit: (event: string, data: unknown) => void;
}) {
  const { conversationId, connection, userPrompt, objects, surfaceId, poolManager, state, emit } =
    params;
  const cfg = toPoolConfig(connection);
  const allowSampleRows = connection.privacy_mode === 'sample_rows';
  const isClickHouse = connection.engine === 'clickhouse';
  const engineLabel = isClickHouse ? 'ClickHouse' : 'PostgreSQL';
  const sqlDescription = isClickHouse
    ? 'Single valid ClickHouse SELECT or WITH query without trailing semicolon, FORMAT, or SETTINGS clauses.'
    : 'Single valid PostgreSQL SELECT or WITH query without trailing semicolon.';

  const inspectSchemaTool = toolDefinition({
    name: 'inspect_schema',
    description: `Inspect detailed columns, types, primary/foreign keys, enum values, low-cardinality sample values, and descriptions for one or more ${engineLabel} tables or views.`,
    inputSchema: z.object({
      tables: z
        .array(z.string())
        .optional()
        .describe('Table names (or schema.table) to inspect. Omit to list all available tables.'),
    }),
  }).server(async ({ tables }) => {
    const requested = new Set((tables ?? []).map((t) => t.toLowerCase()));
    const matches =
      requested.size === 0
        ? objects.filter((o) => o.isIncluded)
        : objects.filter(
            (o) =>
              requested.has(o.tableName.toLowerCase()) ||
              requested.has(`${o.schemaName}.${o.tableName}`.toLowerCase()),
          );
    return {
      count: matches.length,
      tables: matches.map((o) => ({
        name: `${o.schemaName}.${o.tableName}`,
        type: o.objectType,
        estimatedRows: o.estimatedRows,
        description: o.description || o.comment || undefined,
        columns: o.columns
          .filter((c) => c.isIncluded)
          .map((c) => ({
            name: c.columnName,
            type: c.dataType,
            nullable: c.isNullable,
            pk: c.isPrimaryKey || undefined,
            fk: c.fkTarget || undefined,
            enumValues: c.enumValues || undefined,
            sampleValues: c.sampleValues?.slice(0, 8) || undefined,
            description: c.description || c.comment || undefined,
          })),
      })),
    };
  });

  const executeSqlTool = toolDefinition({
    name: 'execute_readonly_sql',
    description: `Validate and execute a single read-only ${engineLabel} SELECT/WITH query. Automatically renders an interactive A2UI v1.0 dashboard with KPI cards, chart, SQL inspector, and DataTable directly in the UI.`,
    inputSchema: z.object({
      sql: z.string().min(1).describe(sqlDescription),
      title: z.string().optional().describe('Short 3-6 word dashboard title.'),
      chartHint: z
        .enum([
          'bar',
          'stacked_bar',
          'horizontal_bar',
          'stacked_horizontal_bar',
          'line',
          'area',
          'stacked_area',
          'pie',
          'donut',
          'none',
        ])
        .optional()
        .describe('Best chart type for the result.'),
      viewMode: z
        .enum(['dashboard', 'chart_only', 'table_only', 'kpi_only', 'custom'])
        .optional()
        .describe(
          'Dashboard for full overview, or chart_only / table_only / kpi_only / custom for individual components.',
        ),
      components: z
        .array(
          z.enum([
            'sql',
            'kpi',
            'chart',
            'table',
            'cards',
            'accordion',
            'progress',
            'slider',
            'heatmap',
            'funnel',
            'pivot',
            'treemap',
            'histogram',
            'comparison',
            'followUps',
          ]),
        )
        .optional()
        .describe(
          'Exact subset of shadcn A2UI blocks to render (e.g. ["chart"], ["heatmap"], ["funnel"], ["pivot"], ["treemap"], ["histogram"], ["comparison"], ["cards"], ["accordion"], ["progress"], ["slider","table"], ["kpi","chart"], or full dashboard).',
        ),
    }),
  }).server(async ({ sql, title, chartHint, viewMode, components }) => {
    const queryId = `q_${crypto.randomUUID().slice(0, 8)}`;
    try {
      const result = await poolManager.executeReadOnlyQuery(connection.id, cfg, sql, {
        maxRows: env.sqlMaxRows,
        timeoutMs: env.sqlStatementTimeoutMs,
      });
      state.queryStore.set(queryId, result);
      state.lastQueryId = queryId;

      await appDb.query(
        `INSERT INTO query_logs (id, connection_id, conversation_id, sql_text, execution_ms, row_count, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'ok')`,
        [queryId, connection.id, conversationId, result.sql, result.executionMs, result.rowCount],
      );

      const vizStart = performance.now();
      const plan = await resolveSurfacePresentation({
        userPrompt,
        rowCount: result.rows.length,
        columns: result.columns.map((c) => ({
          name: c.name,
          semanticType: c.semanticType,
          format: c.format,
          distinctCount: c.distinctCount,
        })),
        modelChartHint: chartHint,
        modelViewMode: viewMode,
        modelComponents: components,
      });

      emit('agent_step', {
        id: 'viz_decision',
        label: `Chose ${plan.chosenRepresentation ?? plan.viewMode}`,
        status: 'done',
        detail: plan.decidedBy,
        durationMs: Math.round(performance.now() - vizStart),
      });

      state.renderedSurface = buildAndEmitDeterministicSurface({
        surfaceId,
        title: title?.trim() || 'Query Results',
        result,
        privacyMode: connection.privacy_mode,
        runtimeLabel: `tanstack-ai (${plan.decidedBy})`,
        chartHint: plan.chartHint,
        viewMode: plan.viewMode,
        includeBlocks: plan.includeBlocks,
        followUps: plan.wantsFullDashboard
          ? buildSchemaAwareStarters(objects).slice(0, 3)
          : undefined,
        emit,
      });

      // Privacy boundary: in schema_only mode, zero raw row values enter the LLM context
      return {
        ok: true,
        queryId,
        rowCount: result.rowCount,
        truncated: result.truncated,
        executionMs: result.executionMs,
        tables: result.tables,
        privacyMode: connection.privacy_mode,
        columns: result.columns,
        ...(allowSampleRows ? { sampleRows: result.rows.slice(0, 5) } : {}),
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await appDb.query(
        `INSERT INTO query_logs (id, connection_id, conversation_id, sql_text, status, error_text)
         VALUES ($1, $2, $3, $4, 'error', $5)`,
        [queryId, connection.id, conversationId, sql, message],
      );
      return {
        ok: false,
        error: message,
        hint: 'Fix the SQL syntax, table/column names, or read-only violation and call execute_readonly_sql again.',
      };
    }
  });

  // Kept available for opt-in agent-authored A2UI surfaces
  const renderA2uiSurfaceTool = toolDefinition({
    name: 'render_a2ui_surface',
    description: `Emit a validated Google A2UI v1.0 generative dashboard surface rendered with native shadcn/ui components. Bind charts/tables to dataPath "/query/rows"; the server injects real ${engineLabel} rows for queryId directly into updateDataModel.`,
    inputSchema: z.object({
      title: z.string().min(1).max(120).describe('Short 3-7 word dashboard title.'),
      queryId: z.string().optional().describe('queryId returned by execute_readonly_sql.'),
      componentsJson: z
        .string()
        .min(2)
        .describe(
          'JSON string representing a flat array of A2UI v1.0 component objects, starting with a component whose id is "root".',
        ),
      followUps: z
        .array(z.object({ label: z.string().min(1), prompt: z.string().min(1) }))
        .max(4)
        .optional()
        .describe('Optional follow-up exploration chips.'),
    }),
  }).server(async ({ title, queryId, componentsJson, followUps }) => {
    let rawComponents: unknown;
    try {
      rawComponents = JSON.parse(componentsJson);
    } catch (err) {
      return {
        ok: false,
        errors: [
          `componentsJson is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
        ],
        hint: 'Pass a valid JSON array string of A2UI components.',
      };
    }
    if (!Array.isArray(rawComponents) || rawComponents.length === 0) {
      return { ok: false, errors: ['componentsJson must be a non-empty JSON array.'] };
    }

    const validatedComponents: A2uiComponent[] = [];
    const schemaErrors: string[] = [];
    for (let i = 0; i < rawComponents.length; i++) {
      const parsed = A2uiComponentSchema.safeParse(rawComponents[i]);
      if (!parsed.success) {
        schemaErrors.push(
          `components[${i}]: ${parsed.error.issues
            .slice(0, 3)
            .map((e) => `${e.path.join('.')}: ${e.message}`)
            .join(', ')}`,
        );
      } else {
        validatedComponents.push(parsed.data);
      }
    }
    if (schemaErrors.length > 0) {
      return {
        ok: false,
        errors: schemaErrors,
        hint: 'Fix component schemas and call render_a2ui_surface again.',
      };
    }

    const graph = validateSurfaceGraph(validatedComponents, 'root');
    if (!graph.ok) {
      return {
        ok: false,
        errors: graph.errors,
        hint: 'Ensure a valid "root" node exists with no missing children or cycles.',
      };
    }

    let finalComponents = validatedComponents;
    if (
      followUps &&
      followUps.length > 0 &&
      !finalComponents.some((c) => c.component === 'FollowUpChips')
    ) {
      const root = finalComponents.find((c) => c.id === 'root' && c.component === 'Column');
      if (root && root.component === 'Column') {
        finalComponents = finalComponents.map((c) =>
          c.id === 'root' && c.component === 'Column'
            ? { ...c, children: [...c.children, 'follow_ups_auto'] }
            : c,
        );
        finalComponents.push({
          id: 'follow_ups_auto',
          component: 'FollowUpChips',
          title: 'Explore further',
          items: followUps.slice(0, 4),
        });
      }
    }

    const boundQuery =
      (queryId ? state.queryStore.get(queryId) : undefined) ??
      (state.lastQueryId ? state.queryStore.get(state.lastQueryId) : undefined);

    const dataModel: Record<string, unknown> = {
      query: {
        rows: boundQuery?.rows ?? [],
        rowCount: boundQuery?.rowCount ?? 0,
        executionMs: boundQuery?.executionMs ?? 0,
        truncated: boundQuery?.truncated ?? false,
      },
      meta: {
        sql: boundQuery?.sql ?? '',
        title,
        tables: boundQuery?.tables ?? [],
        privacyMode: connection.privacy_mode,
        runtime: 'tanstack-ai',
      },
    };

    const messages: A2uiServerMessage[] = [
      {
        version: A2UI_PROTOCOL_VERSION,
        createSurface: { surfaceId, catalogId: ANALYTICS_CATALOG_ID, title },
      },
      {
        version: A2UI_PROTOCOL_VERSION,
        updateComponents: { surfaceId, rootId: 'root', components: finalComponents },
      },
      { version: A2UI_PROTOCOL_VERSION, updateDataModel: { surfaceId, dataModel } },
    ];
    state.renderedSurface = {
      surfaceId,
      title,
      components: finalComponents,
      dataModel,
      messages,
      sqlText: boundQuery?.sql ?? null,
    };
    for (const m of messages) emit('a2ui', m);

    return {
      ok: true,
      surfaceId,
      componentCount: finalComponents.length,
      boundRowCount: boundQuery?.rowCount ?? 0,
    };
  });

  return { inspectSchemaTool, executeSqlTool, renderA2uiSurfaceTool };
}
