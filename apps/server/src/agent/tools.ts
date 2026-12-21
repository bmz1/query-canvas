import crypto from 'node:crypto';
import { toolDefinition } from '@tanstack/ai';
import {
  A2UI_PROTOCOL_VERSION,
  buildDeterministicSurface,
  type A2uiComponent,
  type A2uiServerMessage,
  type SurfaceBlock,
} from '@chat-with-db/a2ui-catalog';
import type { DiscoveredObject, QueryExecutionResult } from '@chat-with-db/db-core';
import { z } from 'zod';
import { Effect, Result } from 'effect';
import type { MetadataDb, StoredConnectionRow } from '../db.js';
import type { ProviderService } from '../llm/providers.js';
import { QueryExecutor, QueryTimeout } from '../workflows/query.js';
import { recordQuery } from '../repositories/query-logs.js';
import type { Emit } from './events.js';
import { resolveSurfacePresentation } from './block-resolver.js';
import { modelQueryResult } from './privacy.js';
import { buildSchemaAwareStarters } from './prompts.js';
import { makeToolBridge } from './tanstack-bridge.js';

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

export const buildAndEmitDeterministicSurface = Effect.fn('Visualization.compose')(
  function* (params: {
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
    emit: Emit;
  }) {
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

    for (const data of msgs) yield* emit({ event: 'a2ui', data });
    return state;
  },
);

export const createAgentTools = Effect.fn('Chat.tools')(function* (params: {
  conversationId: string;
  connection: StoredConnectionRow;
  userPrompt: string;
  objects: DiscoveredObject[];
  surfaceId: string;
  signal: AbortSignal;
  state: AgentToolState;
  emit: Emit;
}) {
  const { conversationId, connection, userPrompt, objects, surfaceId, signal, state, emit } =
    params;

  const executor = yield* QueryExecutor;
  // TanStack requires a Promise callback. Reuse this run's services and cancellation.
  const runTool = yield* makeToolBridge<MetadataDb | ProviderService>(signal);
  const isClickHouse = connection.engine === 'clickhouse';
  const engineLabel = isClickHouse ? 'ClickHouse' : 'PostgreSQL';
  const sqlDescription = isClickHouse
    ? 'Single valid ClickHouse SELECT or WITH query without trailing semicolon, FORMAT, or SETTINGS clauses.'
    : 'Single valid PostgreSQL SELECT or WITH query without trailing semicolon.';

  const inspectSchemaTool = toolDefinition({
    name: 'inspect_schema',
    description: `Inspect detailed columns, types, primary/foreign keys, enum values, and descriptions for one or more ${engineLabel} tables or views.`,
    inputSchema: z.object({
      tables: z
        .array(z.string())
        .optional()
        .describe('Table names (or schema.table) to inspect. Omit to list all available tables.'),
    }),
  }).server(({ tables }) => {
    const requested = new Set((tables ?? []).map((t) => t.toLowerCase()));
    const matches =
      requested.size === 0
        ? objects.filter((o) => o.isIncluded)
        : objects.filter(
            (o) =>
              o.isIncluded &&
              (requested.has(o.tableName.toLowerCase()) ||
                requested.has(`${o.schemaName}.${o.tableName}`.toLowerCase())),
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
  }).server(({ sql, title, chartHint, viewMode, components }) =>
    runTool(
      Effect.gen(function* () {
        const queryId = `q_${crypto.randomUUID().slice(0, 8)}`;
        const log = { id: queryId, connectionId: connection.id, conversationId, sql };
        const outcome = yield* Effect.result(executor.execute(connection, sql));
        if (Result.isFailure(outcome)) {
          yield* recordQuery({ ...log, error: outcome.failure.message });
          return {
            ok: false,
            error:
              connection.privacy_mode === 'sample_rows' || outcome.failure instanceof QueryTimeout
                ? outcome.failure.message
                : 'Query execution failed.',
            hint: 'Check the SQL syntax, table and column names, or narrow the date range before retrying.',
          };
        }
        const result = outcome.success;
        yield* recordQuery({
          ...log,
          sql: result.sql,
          executionMs: result.executionMs,
          rowCount: result.rowCount,
        });
        const vizStart = performance.now();
        const plan = yield* resolveSurfacePresentation({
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

        yield* emit({
          event: 'agent_step',
          data: {
            id: 'viz_decision',
            label: `Chose ${plan.chosenRepresentation ?? plan.viewMode}`,
            status: 'done',
            detail: plan.decidedBy,
            durationMs: Math.round(performance.now() - vizStart),
          },
        });

        const surface = yield* buildAndEmitDeterministicSurface({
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

        state.queryStore.set(queryId, result);
        state.lastQueryId = queryId;
        state.renderedSurface = surface;
        return { ok: true, queryId, ...modelQueryResult(result, connection.privacy_mode) };
      }),
    ),
  );

  return { inspectSchemaTool, executeSqlTool };
});
