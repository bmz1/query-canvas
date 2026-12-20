import crypto from 'node:crypto';
import {
  chat,
  maxIterations,
  toolDefinition,
  type ModelMessage,
} from '@tanstack/ai';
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
import {
  serializeSchemaForLlm,
  type ConnectionPoolManager,
  type DiscoveredObject,
  type QueryExecutionResult,
} from '@chat-with-db/db-core';
import { z } from 'zod';
import { appDb, loadStoredSchema, toPoolConfig, type StoredConnectionRow } from '../db.js';
import { env } from '../env.js';
import { createTextAdapter } from '../llm/providers.js';
import type { LlmProviderId } from '../llm/types.js';

export interface AgentStepEvent {
  id: string;
  label: string;
  status: 'running' | 'done' | 'error';
  detail?: string;
  durationMs?: number;
}

export interface StreamEmitter {
  send: (event: string, data: unknown) => void;
}

function extractMentions(text: string): string[] {
  const matches = text.match(/@([a-zA-Z0-9_.]+)/g) ?? [];
  return matches.map((m) => m.slice(1));
}

function buildAgentSystemPrompt(schemaText: string, privacyMode: 'schema_only' | 'sample_rows'): string {
  return `You are QueryCanvas, a fast PostgreSQL analytics agent running on TanStack AI.

RULES:
- For greetings (like "hi") or questions about what tables exist, answer directly in 1-2 friendly sentences without calling tools.
- For any data question, call \`execute_readonly_sql\` immediately with a single valid PostgreSQL 17 SELECT/WITH query.
  - On SQL error, fix the query and retry immediately.
  - Divide \`*_cents\` money columns by 100.0 and alias as \`*_usd\`.
  - Order time series ascending; order rankings descending with a sensible LIMIT (10-50).
  - Never emit INSERT, UPDATE, DELETE, DROP, ALTER, or multiple statements.
  - Choose the best \`chartHint\` ("bar", "stacked_bar", "horizontal_bar", "stacked_horizontal_bar", "line", "area", "stacked_area", "pie", "donut", "none") and a short 3-6 word \`title\`. Use "pie" when the user asks for a pie chart, "donut" for a donut chart, and "stacked_bar" / "stacked_area" / "stacked_horizontal_bar" for stacked charts (returning either \`(dimension, breakdown_category, metric)\` rows or multiple additive metric columns).
  - When querying views like \`daily_revenue_metrics\` (multiple rows per date across regions), ALWAYS \`GROUP BY metric_date\` unless breaking down by region.
  - Use \`components\` to compose **only what the user actually asked for**:
    - Default (focused answer, NO unsolicited KPI cards or SQL box):
      - Single-number / aggregate question (1 row): \`["kpi"]\`
      - Trend / comparison / chart question: \`["chart"]\`
      - List / records / lookup question: \`["table"]\`
    - Explicitly asked for combos (e.g. "chart and table", "with KPI cards", "as cards", "as an accordion", "progress bars", "with slider", "show SQL"): include only those requested blocks from \`"sql" | "kpi" | "chart" | "table" | "cards" | "accordion" | "progress" | "slider" | "followUps"\`.
    - ONLY use the full dashboard \`["sql", "kpi", "chart", "table", "followUps"]\` when the user asks for a **dashboard, overview, scaffold, report, or full breakdown**.
  - Set \`viewMode\` to match (\`"dashboard"\`, \`"chart_only"\`, \`"table_only"\`, \`"kpi_only"\`, or \`"custom"\`).
- The app AUTOMATICALLY builds and streams the interactive A2UI v1.0 dashboard (KPI cards, chart, SQL inspector, DataTable, and follow-ups) the instant \`execute_readonly_sql\` returns.
- Do NOT write JSON, SQL code blocks, or giant tables in your final answer — just write a crisp 2-3 sentence executive summary citing the key numbers/takeaways.

PRIVACY MODE: ${privacyMode === 'schema_only' ? 'SCHEMA-ONLY — raw rows stay local and are never sent to you. Never invent row numbers not in the summary stats.' : 'SAMPLE-ROWS — up to 5 sample rows are returned to enrich your takeaway.'}

SCHEMA:
${schemaText || '(No tables included yet)'}`;
}

export function buildSchemaAwareStarters(objects: DiscoveredObject[]): Array<{ label: string; prompt: string }> {
  const included = objects.filter((o) => o.isIncluded);
  const names = new Set(included.map((o) => o.tableName.toLowerCase()));

  if (names.has('orders') && names.has('organizations')) {
    return [
      {
        label: 'Monthly revenue trend',
        prompt: 'Show the monthly paid revenue trend and order count over time with a breakdown chart and table.',
      },
      {
        label: 'Revenue by segment & region',
        prompt: 'Compare paid revenue and active customer count across regions and organization segments.',
      },
      {
        label: 'Top products & margins',
        prompt: 'What are the top 10 products by revenue, units sold, and gross margin?',
      },
      {
        label: 'Subscription MRR health',
        prompt: 'Summarize active, trialing, past due, and canceled subscriptions with total MRR by plan.',
      },
    ];
  }

  const tables = included.slice(0, 4);
  if (tables.length === 0) {
    return [{ label: 'Explore schema', prompt: 'What tables and relationships are available in this database?' }];
  }
  const first = tables[0]!;
  const second = tables[1];
  const starters: Array<{ label: string; prompt: string }> = [
    {
      label: `Explore ${first.tableName}`,
      prompt: `Show summary metrics and a sample overview of ${first.schemaName}.${first.tableName}.`,
    },
    {
      label: 'Schema overview',
      prompt: 'Summarize all available tables, key columns, and how they relate to each other.',
    },
  ];
  if (second) {
    starters.push({
      label: `Analyze ${second.tableName}`,
      prompt: `Show the distribution and top records in ${second.schemaName}.${second.tableName}.`,
    });
  }
  starters.push({
    label: 'Row counts by table',
    prompt: 'Which tables appear to have the most data based on estimated counts?',
  });
  return starters;
}

const TOOL_LABELS: Record<string, string> = {
  inspect_schema: 'Inspecting table schema',
  execute_readonly_sql: 'Running read-only SQL',
  render_a2ui_surface: 'Composing A2UI surface',
};

/**
 * Main conversational analytics turn powered by TanStack AI's `chat()` agent loop
 * (`toolDefinition().server()`, `maxIterations()`, real AG-UI `StreamChunk` streaming).
 */
export async function runChatTurn(params: {
  conversationId: string;
  connection: StoredConnectionRow;
  userPrompt: string;
  provider: LlmProviderId;
  model: string;
  poolManager: ConnectionPoolManager;
  emitter: StreamEmitter;
  targetSurfaceId?: string;
  signal?: AbortSignal;
}): Promise<void> {
  const {
    conversationId,
    connection,
    userPrompt,
    provider,
    model,
    poolManager,
    emitter,
    targetSurfaceId,
    signal,
  } = params;

  const steps: AgentStepEvent[] = [];
  const stepStart = new Map<string, number>();

  const pushStep = (step: AgentStepEvent) => {
    const idx = steps.findIndex((s) => s.id === step.id);
    if (idx >= 0) steps[idx] = step;
    else steps.push(step);
    emitter.send('agent_step', step);
  };

  // Persist user message immediately
  const userMessageId = `msg_${crypto.randomUUID()}`;
  await appDb.query(
    `INSERT INTO messages (id, conversation_id, role, content_markdown) VALUES ($1, $2, 'user', $3)`,
    [userMessageId, conversationId, userPrompt]
  );

  // Load recent conversation history as TanStack AI ModelMessage[]
  const historyRes = await appDb.query<{ role: string; content_markdown: string }>(
    `SELECT role, content_markdown FROM messages
     WHERE conversation_id = $1
     ORDER BY created_at DESC LIMIT 10`,
    [conversationId]
  );
  const modelMessages: ModelMessage[] = historyRes.rows
    .reverse()
    .map((m) => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: m.content_markdown,
    }));

  // Step 1: Hydrate discovered schema for the system prompt & tools
  const s1Start = performance.now();
  pushStep({ id: 'schema', label: 'Loading discovered schema', status: 'running' });
  const objects = await loadStoredSchema(connection.id);
  const mentions = extractMentions(userPrompt);
  const { text: schemaText, selectedTables } = serializeSchemaForLlm(objects, userPrompt, mentions);
  pushStep({
    id: 'schema',
    label: 'Loaded discovered schema',
    status: 'done',
    detail: `${selectedTables.length} table${selectedTables.length === 1 ? '' : 's'} in context`,
    durationMs: Math.round(performance.now() - s1Start),
  });

  // Per-turn server-side state (keeps real Postgres rows isolated from cloud LLMs in schema_only mode!)
  const queryStore = new Map<string, QueryExecutionResult>();
  let lastQueryId: string | null = null;
  let renderedSurface: {
    surfaceId: string;
    title: string;
    components: A2uiComponent[];
    dataModel: Record<string, unknown>;
    messages: A2uiServerMessage[];
    sqlText: string | null;
  } | null = null;

  const cfg = toPoolConfig(connection);
  const allowSampleRows = connection.privacy_mode === 'sample_rows';
  const surfaceId = targetSurfaceId || `surf_${crypto.randomUUID().slice(0, 12)}`;

  // ── TanStack AI Server Tools ───────────────────────────────────────────────

  const inspectSchemaTool = toolDefinition({
    name: 'inspect_schema',
    description:
      'Inspect detailed columns, types, primary/foreign keys, enum values, low-cardinality sample values, and descriptions for one or more PostgreSQL tables or views.',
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
              requested.has(`${o.schemaName}.${o.tableName}`.toLowerCase())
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
    description:
      'Validate and execute a single read-only PostgreSQL SELECT/WITH query inside a read-only transaction. Automatically renders an interactive A2UI v1.0 dashboard with KPI cards, chart, SQL inspector, and DataTable directly in the UI.',
    inputSchema: z.object({
      sql: z.string().min(1).describe('Single valid PostgreSQL SELECT or WITH query without trailing semicolon.'),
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
        .describe('Dashboard for full overview, or chart_only / table_only / kpi_only / custom for individual components.'),
      components: z
        .array(z.enum(['sql', 'kpi', 'chart', 'table', 'cards', 'accordion', 'progress', 'slider', 'followUps']))
        .optional()
        .describe('Exact subset of shadcn A2UI blocks to render (e.g. ["chart"], ["cards"], ["accordion"], ["progress"], ["slider","table"], ["kpi","chart"], or full dashboard).'),
    }),
  }).server(async ({ sql, title, chartHint, viewMode, components }) => {
    const queryId = `q_${crypto.randomUUID().slice(0, 8)}`;
    try {
      const result = await poolManager.executeReadOnlyQuery(connection.id, cfg, sql, {
        maxRows: env.sqlMaxRows,
        timeoutMs: env.sqlStatementTimeoutMs,
      });
      queryStore.set(queryId, result);
      lastQueryId = queryId;

      await appDb.query(
        `INSERT INTO query_logs (id, connection_id, conversation_id, sql_text, execution_ms, row_count, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'ok')`,
        [queryId, connection.id, conversationId, result.sql, result.executionMs, result.rowCount]
      );

      // Authoritative composable block resolution: only include KPI cards / SQL box / followUps when asked or for a dashboard!
      const p = userPrompt.toLowerCase();
      const wantsFullDashboard = /\b(dashboard|overview|scaffold|full\s+report|executive\s+summary|health|breakdown\s+chart\s+and\s+table)\b/.test(p);
      const asksForChart = /\b(chart|graph|plot|trend|over\s+time|compare|curve|line|bar|stacked|area|pie|donut|visualiz\w*)\b/.test(p);
      const asksForTable = /\b(table|rows|records|list|top\s+\d+|spreadsheet|raw\s+data)\b/.test(p);
      const asksForKpi = /\b(kpi|kpis|metric\s+card|stat\s+card|summary\s+card|headline)\b/.test(p);
      const asksForCards = /\b(cards|card\s+grid|as\s+cards|card\s+view)\b/.test(p) && !asksForKpi;
      const asksForAccordion = /\b(accordion|collapsible|expandable|faq)\b/.test(p);
      const asksForProgress = /\b(progress|progress\s+bars?|goal|utilization|percentage\s+bars?)\b/.test(p);
      const asksForSlider = /\b(slider|range\s+slider|threshold|what-if)\b/.test(p);
      const asksForSql = /\b(show|include|with)\s+(the\s+)?sql\b/.test(p);

      const excludeTable = /instead of\s+(a\s+|the\s+)?table|without\s+(a\s+|the\s+)?table|no\s+table/.test(p);
      const excludeChart = /instead of\s+(a\s+|the\s+)?chart|without\s+(a\s+|the\s+)?chart|no\s+chart/.test(p);
      const excludeKpi = /without\s+(the\s+)?(kpi|kpis|cards?)|no\s+(kpi|kpis|cards?)/.test(p);

      let resolvedBlocks: SurfaceBlock[] | undefined;

      if (wantsFullDashboard) {
        resolvedBlocks = ['sql', 'kpi', 'chart', 'table', 'followUps'];
      } else if (components && components.length > 0) {
        // Start from model selection, then honor explicit user exclusions/inclusions
        resolvedBlocks = [...components];
        if (!asksForKpi && result.rows.length > 1) {
          resolvedBlocks = resolvedBlocks.filter((b) => b !== 'kpi');
        }
        if (!asksForSql) {
          resolvedBlocks = resolvedBlocks.filter((b) => b !== 'sql');
        }
        if (!asksForTable && excludeTable) {
          resolvedBlocks = resolvedBlocks.filter((b) => b !== 'table');
        }
        if (asksForCards && !resolvedBlocks.includes('cards')) resolvedBlocks.push('cards');
        if (asksForAccordion && !resolvedBlocks.includes('accordion')) resolvedBlocks.push('accordion');
        if (asksForProgress && !resolvedBlocks.includes('progress')) resolvedBlocks.push('progress');
        if (asksForSlider && !resolvedBlocks.includes('slider')) resolvedBlocks.unshift('slider');
        if (resolvedBlocks.length === 0) resolvedBlocks = undefined;
      }

      if (!resolvedBlocks && !wantsFullDashboard) {
        const picked: SurfaceBlock[] = [];
        if (asksForSql) picked.push('sql');
        if (asksForSlider) picked.push('slider');
        if (asksForKpi) picked.push('kpi');
        if (asksForCards) picked.push('cards');
        if (asksForAccordion) picked.push('accordion');
        if (asksForProgress) picked.push('progress');
        if (asksForChart && !excludeChart) picked.push('chart');
        if (asksForTable && !excludeTable) picked.push('table');
        // Handle "instead of table, render the chart" cleanly
        if (picked.length === 0 && excludeTable) picked.push('chart');
        if (picked.length === 0 && excludeChart) picked.push('table');
        if (picked.length > 0) resolvedBlocks = picked;
      }

      if (resolvedBlocks) {
        if (excludeTable) resolvedBlocks = resolvedBlocks.filter((b) => b !== 'table');
        if (excludeChart) resolvedBlocks = resolvedBlocks.filter((b) => b !== 'chart');
        if (excludeKpi) resolvedBlocks = resolvedBlocks.filter((b) => b !== 'kpi');
        if (asksForSql && !resolvedBlocks.includes('sql')) resolvedBlocks.unshift('sql');
        if (resolvedBlocks.length === 0) resolvedBlocks = undefined;
      }

      const explicitChartFromPrompt:
        | 'bar'
        | 'stacked_bar'
        | 'horizontal_bar'
        | 'stacked_horizontal_bar'
        | 'line'
        | 'area'
        | 'stacked_area'
        | 'pie'
        | 'donut'
        | undefined =
        /\bstacked\s+horizontal\s+bar(\s+chart)?\b/i.test(userPrompt)
          ? 'stacked_horizontal_bar'
          : /\bstacked\s+area(\s+chart)?\b/i.test(userPrompt)
            ? 'stacked_area'
            : /\bstacked(\s+bar)?(\s+chart)?\b/i.test(userPrompt)
              ? 'stacked_bar'
              : /\bpie(\s+chart)?\b/i.test(userPrompt)
                ? 'pie'
                : /\b(donut|doughnut)(\s+chart)?\b/i.test(userPrompt)
                  ? 'donut'
                  : /\bhorizontal\s+bar(\s+chart)?\b/i.test(userPrompt)
                    ? 'horizontal_bar'
                    : /\bline\s+chart\b/i.test(userPrompt)
                      ? 'line'
                      : /\barea\s+chart\b/i.test(userPrompt)
                        ? 'area'
                        : /\bbar\s+chart\b/i.test(userPrompt)
                          ? 'bar'
                          : undefined;
      const inferredChartHint:
        | 'bar'
        | 'stacked_bar'
        | 'horizontal_bar'
        | 'stacked_horizontal_bar'
        | 'line'
        | 'area'
        | 'stacked_area'
        | 'pie'
        | 'donut'
        | 'none'
        | undefined = explicitChartFromPrompt ?? chartHint;
      const effectiveViewMode = wantsFullDashboard ? 'dashboard' : viewMode && viewMode !== 'dashboard' ? viewMode : 'custom';

      // Immediately stream a validated A2UI v1.0 surface with real Postgres rows injected locally!
      const dashTitle = title?.trim() || 'Query Results';
      const det = buildDeterministicSurface({
        surfaceId,
        title: dashTitle,
        sql: result.sql,
        executionMs: result.executionMs,
        rowCount: result.rowCount,
        truncated: result.truncated,
        tables: result.tables,
        columns: result.columns,
        rows: result.rows,
        chartHint: inferredChartHint,
        viewMode: effectiveViewMode,
        includeBlocks: resolvedBlocks,
        followUps: wantsFullDashboard ? buildSchemaAwareStarters(objects).slice(0, 3) : undefined,
      });
      const enrichedDataModel = {
        ...det.dataModel,
        meta: {
          ...(det.dataModel.meta as Record<string, unknown>),
          sql: result.sql,
          privacyMode: connection.privacy_mode,
          runtime: 'tanstack-ai',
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
      renderedSurface = {
        surfaceId,
        title: dashTitle,
        components: det.components,
        dataModel: enrichedDataModel,
        messages: msgs,
        sqlText: result.sql,
      };
      for (const m of msgs) emitter.send('a2ui', m);

      // Privacy boundary: in schema_only mode, zero raw row values enter the LLM context!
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
        [queryId, connection.id, conversationId, sql, message]
      );
      return {
        ok: false,
        error: message,
        hint: 'Fix the SQL syntax, table/column names, or read-only violation and call execute_readonly_sql again.',
      };
    }
  });

  const renderA2uiSurfaceTool = toolDefinition({
    name: 'render_a2ui_surface',
    description:
      'Emit a validated Google A2UI v1.0 generative dashboard surface rendered with native shadcn/ui components. Bind charts/tables to dataPath "/query/rows"; the server injects real PostgreSQL rows for queryId directly into updateDataModel.',
    inputSchema: z.object({
      title: z.string().min(1).max(120).describe('Short 3-7 word dashboard title.'),
      queryId: z.string().optional().describe('queryId returned by execute_readonly_sql.'),
      componentsJson: z
        .string()
        .min(2)
        .describe('JSON string representing a flat array of A2UI v1.0 component objects, starting with a component whose id is "root".'),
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
        errors: [`componentsJson is not valid JSON: ${err instanceof Error ? err.message : String(err)}`],
        hint: 'Pass a valid JSON array string of A2UI components.',
      };
    }
    if (!Array.isArray(rawComponents) || rawComponents.length === 0) {
      return {
        ok: false,
        errors: ['componentsJson must be a non-empty JSON array.'],
      };
    }

    const validatedComponents: A2uiComponent[] = [];
    const schemaErrors: string[] = [];

    for (let i = 0; i < rawComponents.length; i++) {
      const parsed = A2uiComponentSchema.safeParse(rawComponents[i]);
      if (!parsed.success) {
        schemaErrors.push(
          `components[${i}]: ${parsed.error.issues.slice(0, 3).map((e) => `${e.path.join('.')}: ${e.message}`).join(', ')}`
        );
      } else {
        validatedComponents.push(parsed.data);
      }
    }

    if (schemaErrors.length > 0) {
      return { ok: false, errors: schemaErrors, hint: 'Fix component schemas and call render_a2ui_surface again.' };
    }

    const graph = validateSurfaceGraph(validatedComponents, 'root');
    if (!graph.ok) {
      return { ok: false, errors: graph.errors, hint: 'Ensure a valid "root" node exists with no missing children or cycles.' };
    }

    // Ensure follow-up chips appear cleanly if provided
    let finalComponents = validatedComponents;
    if (followUps && followUps.length > 0 && !finalComponents.some((c) => c.component === 'FollowUpChips')) {
      const root = finalComponents.find((c) => c.id === 'root' && c.component === 'Column');
      if (root && root.component === 'Column') {
        finalComponents = finalComponents.map((c) =>
          c.id === 'root' && c.component === 'Column'
            ? { ...c, children: [...c.children, 'follow_ups_auto'] }
            : c
        );
        finalComponents.push({
          id: 'follow_ups_auto',
          component: 'FollowUpChips',
          title: 'Explore further',
          items: followUps.slice(0, 4),
        });
      }
    }

    const boundQuery = (queryId ? queryStore.get(queryId) : undefined) ?? (lastQueryId ? queryStore.get(lastQueryId) : undefined);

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

    const createMsg: A2uiServerMessage = {
      version: A2UI_PROTOCOL_VERSION,
      createSurface: {
        surfaceId,
        catalogId: ANALYTICS_CATALOG_ID,
        title,
      },
    };
    const componentsMsg: A2uiServerMessage = {
      version: A2UI_PROTOCOL_VERSION,
      updateComponents: {
        surfaceId,
        rootId: 'root',
        components: finalComponents,
      },
    };
    const dataMsg: A2uiServerMessage = {
      version: A2UI_PROTOCOL_VERSION,
      updateDataModel: {
        surfaceId,
        dataModel,
      },
    };

    const messages: A2uiServerMessage[] = [createMsg, componentsMsg, dataMsg];
    renderedSurface = {
      surfaceId,
      title,
      components: finalComponents,
      dataModel,
      messages,
      sqlText: boundQuery?.sql ?? null,
    };

    // Stream A2UI frames immediately to the React client
    emitter.send('a2ui', createMsg);
    emitter.send('a2ui', componentsMsg);
    emitter.send('a2ui', dataMsg);

    return {
      ok: true,
      surfaceId,
      componentCount: finalComponents.length,
      boundRowCount: boundQuery?.rowCount ?? 0,
    };
  });

  // ── Run the TanStack AI Agent Loop ─────────────────────────────────────────
  const { adapter } = await createTextAdapter(provider, model);
  const abortController = new AbortController();
  if (signal) {
    if (signal.aborted) abortController.abort();
    else signal.addEventListener('abort', () => abortController.abort(), { once: true });
  }

  const runId = `run_${crypto.randomUUID().slice(0, 12)}`;
  const toolNameByCallId = new Map<string, string>();
  let assistantNarrative = '';
  let runError: string | null = null;
  let reasoningStart: number | null = null;
  let lastReasoningEmit = 0;
  let reasoningPreview = '';

  const finishReasoningStep = () => {
    if (reasoningStart === null) return;
    pushStep({
      id: 'reasoning',
      label: 'Reasoned',
      status: 'done',
      detail: reasoningPreview.slice(-90).trim() || undefined,
      durationMs: Math.round(performance.now() - reasoningStart),
    });
    reasoningStart = null;
  };

  const stream = chat({
    adapter,
    systemPrompts: [buildAgentSystemPrompt(schemaText, connection.privacy_mode)],
    messages: modelMessages,
    tools: [inspectSchemaTool, executeSqlTool],
    agentLoopStrategy: maxIterations(5),
    threadId: conversationId,
    runId,
    abortController,
  });

  for await (const chunk of stream) {
    if (abortController.signal.aborted) break;

    if (chunk.type === 'REASONING_MESSAGE_CONTENT' || chunk.type === 'REASONING_START') {
      const now = performance.now();
      if (reasoningStart === null) reasoningStart = now;
      if ('delta' in chunk && typeof chunk.delta === 'string') {
        reasoningPreview = (reasoningPreview + chunk.delta).slice(-240);
      }
      if (now - lastReasoningEmit > 220) {
        lastReasoningEmit = now;
        pushStep({
          id: 'reasoning',
          label: 'Thinking…',
          status: 'running',
          detail: reasoningPreview.slice(-72).replace(/\s+/g, ' ').trim() || undefined,
        });
      }
      continue;
    }

    switch (chunk.type) {
      case 'TOOL_CALL_START': {
        finishReasoningStep();
        toolNameByCallId.set(chunk.toolCallId, chunk.toolCallName);
        stepStart.set(chunk.toolCallId, performance.now());
        pushStep({
          id: chunk.toolCallId,
          label: TOOL_LABELS[chunk.toolCallName] ?? `Calling ${chunk.toolCallName}`,
          status: 'running',
        });
        break;
      }

      case 'TOOL_CALL_RESULT': {
        const toolName = toolNameByCallId.get(chunk.toolCallId) ?? 'tool';
        const started = stepStart.get(chunk.toolCallId) ?? performance.now();
        let detail: string | undefined;
        let failed = false;
        try {
          const parsed = typeof chunk.content === 'string' ? JSON.parse(chunk.content) : chunk.content;
          if (parsed && typeof parsed === 'object') {
            const p = parsed as Record<string, unknown>;
            if (p.ok === false) {
              failed = true;
              detail = typeof p.error === 'string' ? p.error.slice(0, 90) : 'Validation failed (retrying)';
            } else if (toolName === 'execute_readonly_sql') {
              detail = `${p.executionMs ?? 0}ms · ${p.rowCount ?? 0} row${p.rowCount === 1 ? '' : 's'}${p.truncated ? ' (capped)' : ''}`;
            } else if (toolName === 'render_a2ui_surface') {
              detail = `${p.componentCount ?? 0} components · ${connection.privacy_mode === 'schema_only' ? 'rows kept local' : 'sample rows'}`;
            } else if (toolName === 'inspect_schema') {
              detail = `${p.count ?? 0} table${p.count === 1 ? '' : 's'}`;
            }
          }
        } catch {
          // Non-JSON tool output
        }
        pushStep({
          id: chunk.toolCallId,
          label: TOOL_LABELS[toolName] ?? toolName,
          status: failed ? 'error' : 'done',
          detail,
          durationMs: Math.round(performance.now() - started),
        });
        break;
      }

      case 'TEXT_MESSAGE_CONTENT': {
        finishReasoningStep();
        if (chunk.delta) {
          assistantNarrative += chunk.delta;
          emitter.send('text_delta', { delta: chunk.delta });
        }
        break;
      }

      case 'RUN_ERROR': {
        finishReasoningStep();
        const baseMsg = chunk.message || 'Agent run failed';
        runError =
          baseMsg === 'Provider returned error'
            ? 'Provider returned error (upstream free-tier endpoint is often rate-limited with HTTP 429). Try "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free" or another model.'
            : baseMsg;
        break;
      }
    }
  }
  finishReasoningStep();

  if (runError && !lastQueryId && !assistantNarrative) {
    throw new Error(runError);
  }

  // Deterministic fallback: if SQL ran successfully but the model ended without calling render_a2ui_surface
  if (!renderedSurface && lastQueryId) {
    const lastResult = queryStore.get(lastQueryId)!;
    const fallbackTitle = 'Query Results';
    const det = buildDeterministicSurface({
      surfaceId,
      title: fallbackTitle,
      sql: lastResult.sql,
      executionMs: lastResult.executionMs,
      rowCount: lastResult.rowCount,
      truncated: lastResult.truncated,
      tables: lastResult.tables,
      columns: lastResult.columns,
      rows: lastResult.rows,
    });
    const enrichedDataModel = {
      ...det.dataModel,
      meta: {
        ...(det.dataModel.meta as Record<string, unknown>),
        sql: lastResult.sql,
        privacyMode: connection.privacy_mode,
        runtime: 'tanstack-ai (deterministic fallback)',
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
    renderedSurface = {
      surfaceId,
      title: fallbackTitle,
      components: det.components,
      dataModel: enrichedDataModel,
      messages: msgs,
      sqlText: lastResult.sql,
    };
    for (const m of msgs) emitter.send('a2ui', m);
    pushStep({
      id: 'fallback_a2ui',
      label: 'Composed A2UI surface',
      status: 'done',
      detail: `${det.components.length} components (deterministic fallback)`,
    });
  }

  if (assistantNarrative.trim().startsWith('{') && assistantNarrative.includes('"narrative"')) {
    try {
      const parsed = JSON.parse(assistantNarrative.trim()) as { narrative?: unknown };
      if (typeof parsed.narrative === 'string' && parsed.narrative.trim()) {
        assistantNarrative = parsed.narrative.trim();
      }
    } catch {
      // Keep original text if not valid JSON
    }
  }

  if (!assistantNarrative.trim()) {
    if (renderedSurface && lastQueryId) {
      const r = queryStore.get(lastQueryId)!;
      assistantNarrative = `Executed read-only query across **${r.tables.join(', ') || 'selected tables'}** returning **${r.rowCount.toLocaleString('en-US')} row${r.rowCount === 1 ? '' : 's'}** in **${r.executionMs}ms**.`;
    } else if (runError) {
      assistantNarrative = `Agent error: \`${runError}\``;
    } else {
      assistantNarrative = 'Completed.';
    }
    emitter.send('text_delta', { delta: assistantNarrative });
  }

  const assistantMsgId = `msg_${crypto.randomUUID()}`;
  await appDb.query(
    `INSERT INTO messages (id, conversation_id, role, content_markdown, agent_steps_json)
     VALUES ($1, $2, 'assistant', $3, $4::jsonb)`,
    [assistantMsgId, conversationId, assistantNarrative, JSON.stringify(steps)]
  );

  if (renderedSurface) {
    await appDb.query(
      `INSERT INTO a2ui_surfaces (
         id, surface_id, conversation_id, message_id, catalog_id, root_id, title,
         components_json, data_model_json, messages_json, sql_text
       ) VALUES ($1,$2,$3,$4,$5,'root',$6,$7::jsonb,$8::jsonb,$9::jsonb,$10)
       ON CONFLICT (surface_id) DO UPDATE SET
         title = EXCLUDED.title,
         components_json = EXCLUDED.components_json,
         data_model_json = EXCLUDED.data_model_json,
         messages_json = EXCLUDED.messages_json,
         sql_text = EXCLUDED.sql_text,
         updated_at = NOW()`,
      [
        `srow_${crypto.randomUUID()}`,
        renderedSurface.surfaceId,
        conversationId,
        assistantMsgId,
        ANALYTICS_CATALOG_ID,
        renderedSurface.title,
        JSON.stringify(renderedSurface.components),
        JSON.stringify(renderedSurface.dataModel),
        JSON.stringify(renderedSurface.messages),
        renderedSurface.sqlText,
      ]
    );
  }

  await touchConversationTitle(conversationId, userPrompt, renderedSurface?.title);
  emitter.send('done', {
    messageId: assistantMsgId,
    userMessageId,
    surfaceId: renderedSurface?.surfaceId,
    contentMarkdown: assistantNarrative,
  });
}

async function touchConversationTitle(conversationId: string, userPrompt: string, suggestedTitle?: string) {
  const res = await appDb.query<{ title: string }>(`SELECT title FROM conversations WHERE id = $1`, [
    conversationId,
  ]);
  const current = res.rows[0]?.title;
  const shouldRename = !current || current === 'New chat';
  const nextTitle = shouldRename ? (suggestedTitle || userPrompt.slice(0, 48)).trim() : current;
  await appDb.query(`UPDATE conversations SET title = $1, updated_at = NOW() WHERE id = $2`, [
    nextTitle,
    conversationId,
  ]);
}
