import type { AgentInput, TurnContext } from '../workflows/chat.js';
import crypto from 'node:crypto';
import { Effect, Match } from 'effect';
import { AgentFailure, type AgentStepEvent } from './events.js';
import {
  normalizeRowsAndStats,
  serializeSchemaForLlm,
  type QueryExecutionResult,
} from '@chat-with-db/db-core';
import { serializeMetricsForLlm } from '../db.js';
import { createTextAdapter } from '../llm/providers.js';
import { resolveSurfacePresentation } from './block-resolver.js';
import {
  TOOL_LABELS,
  buildAgentSystemPrompt,
  buildSchemaAwareStarters,
  extractMentions,
} from './prompts.js';
import { modelSchema } from './privacy.js';
import { routeIncomingQuery, type QueryRoute } from './query-router.js';
import { streamTanStackChat } from './tanstack-bridge.js';
import {
  buildAndEmitDeterministicSurface,
  createAgentTools,
  type AgentToolState,
} from './tools.js';

export { buildSchemaAwareStarters };

function unwrapNarrativeText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') || !trimmed.includes('"narrative"')) return raw;
  try {
    const parsed = JSON.parse(trimmed) as { narrative?: unknown };
    if (typeof parsed.narrative === 'string' && parsed.narrative.trim()) {
      return parsed.narrative.trim();
    }
  } catch {
    // Keep original text if not valid JSON
  }
  return raw;
}

function getPreviousSurfaceRows(surface: TurnContext['lastSurface']): Record<string, unknown>[] {
  if (!surface) return [];
  const query = surface.data_model_json?.query as { rows?: unknown } | undefined;
  return Array.isArray(query?.rows) ? (query.rows as Record<string, unknown>[]) : [];
}

function getPreviousSurfaceColumns(rows: Record<string, unknown>[]): string[] {
  return rows.length > 0 ? Object.keys(rows[0] ?? {}) : [];
}

function buildRouteLabel(route: QueryRoute): string {
  switch (route) {
    case 'greeting':
      return 'Routed directly (greeting)';
    case 'schema_question':
      return 'Routed to schema answer';
    case 'restyle_last_surface':
      return 'Restyling previous result';
    case 'off_topic':
      return 'Blocked (off-topic)';
    case 'sql_analytics':
      return 'Routed to SQL agent';
  }
}

/**
 * Main conversational analytics turn powered by TanStack AI's `chat()` agent loop.
 */
export const runChatTurn = Effect.fn('Chat.agent')(function* (params: AgentInput) {
  const {
    conversationId,
    connection,
    userPrompt,
    provider,
    model,
    emit,
    targetSurfaceId,
    modelMessages,
    schema,
    semanticMetrics,
    lastSurface,
  } = params;

  const steps: AgentStepEvent[] = [];
  const stepStart = new Map<string, number>();

  const pushStep = (step: AgentStepEvent) => {
    const idx = steps.findIndex((s) => s.id === step.id);
    if (idx >= 0) steps[idx] = step;
    else steps.push(step);
    return emit({ event: 'agent_step', data: step });
  };

  const s1Start = performance.now();
  const objects = modelSchema(schema);
  const metricsText = serializeMetricsForLlm(semanticMetrics);
  const { text: schemaText, selectedTables } = serializeSchemaForLlm(
    objects,
    userPrompt,
    extractMentions(userPrompt),
  );
  yield* pushStep({
    id: 'schema',
    label: 'Loaded discovered schema',
    status: 'done',
    detail: `${selectedTables.length} table${selectedTables.length === 1 ? '' : 's'} in context`,
    durationMs: Math.round(performance.now() - s1Start),
  });

  const surfaceId = targetSurfaceId || `surf_${crypto.randomUUID().slice(0, 12)}`;
  const toolState: AgentToolState = {
    queryStore: new Map(),
    lastQueryId: null,
    renderedSurface: null,
  };

  // Front-door query router (Gemini Decision / TypeSafe Jev) with conservative fallback to full SQL loop
  const previousRows = getPreviousSurfaceRows(lastSurface);
  const previousColumns = getPreviousSurfaceColumns(previousRows);
  const routeStart = performance.now();
  const routing = yield* routeIncomingQuery({
    userPrompt,
    hasPreviousSurface: Boolean(lastSurface?.sql_text && previousRows.length > 0),
    previousSurfaceTitle:
      connection.privacy_mode === 'sample_rows' ? lastSurface?.title : undefined,
    previousColumns,
  });

  if (routing.decidedBy !== 'fallback') {
    yield* pushStep({
      id: 'route',
      label: buildRouteLabel(routing.route),
      status: 'done',
      detail: routing.decidedBy,
      durationMs: Math.round(performance.now() - routeStart),
    });
  }

  // Guardrail: politely decline clearly off-topic prompts (zero SQL, zero main LLM call)
  if (routing.route === 'off_topic') {
    const refusal = `I can only help with questions about your connected **${connection.name}** database — try asking about its tables, metrics, trends, or visualizations.`;
    yield* emit({ event: 'text_delta', data: { delta: refusal } });
    return { assistantNarrative: refusal, steps, renderedSurface: null };
  }

  // Fast-path: restyle previous surface locally (zero SQL re-run, zero main LLM call)
  if (
    routing.route === 'restyle_last_surface' &&
    lastSurface?.sql_text &&
    previousRows.length > 0
  ) {
    const { columns, rows } = normalizeRowsAndStats([], previousRows);
    const plan = yield* resolveSurfacePresentation({
      userPrompt,
      rowCount: rows.length,
      columns: columns.map((c) => ({
        name: c.name,
        semanticType: c.semanticType,
        format: c.format,
        distinctCount: c.distinctCount,
      })),
    });
    const hasExplicitChange = Boolean(plan.hasExplicitOverride);

    if (plan.decidedBy !== 'tool_args' && hasExplicitChange) {
      const prevQuery = (lastSurface.data_model_json.query ?? {}) as Record<string, unknown>;
      const prevMeta = (lastSurface.data_model_json.meta ?? {}) as Record<string, unknown>;
      const cachedResult: QueryExecutionResult = {
        sql: lastSurface.sql_text,
        columns,
        rows,
        rowCount: typeof prevQuery.rowCount === 'number' ? prevQuery.rowCount : rows.length,
        truncated: Boolean(prevQuery.truncated),
        executionMs: typeof prevQuery.executionMs === 'number' ? prevQuery.executionMs : 0,
        tables: Array.isArray(prevMeta.tables) ? (prevMeta.tables as string[]) : [],
      };
      const restyledTitle =
        connection.privacy_mode === 'sample_rows'
          ? lastSurface.title || 'Query Results'
          : 'Query Results';
      toolState.renderedSurface = yield* buildAndEmitDeterministicSurface({
        surfaceId,
        title: restyledTitle,
        result: cachedResult,
        privacyMode: connection.privacy_mode,
        runtimeLabel: `decision-restyle (${plan.decidedBy})`,
        chartHint: plan.chartHint,
        viewMode: plan.viewMode,
        includeBlocks: plan.includeBlocks,
        followUps: plan.wantsFullDashboard
          ? buildSchemaAwareStarters(objects).slice(0, 3)
          : undefined,
        emit,
      });
      const summary = `Updated **${restyledTitle}** using the existing **${cachedResult.rowCount.toLocaleString('en-US')} row${cachedResult.rowCount === 1 ? '' : 's'}** (no SQL re-run).`;
      yield* emit({ event: 'text_delta', data: { delta: summary } });
      return { assistantNarrative: summary, steps, renderedSurface: toolState.renderedSurface };
    }
  }

  const lightweight = routing.route === 'greeting' || routing.route === 'schema_question';
  const engineLabel = connection.engine === 'clickhouse' ? 'ClickHouse' : 'PostgreSQL';
  const systemPrompt = Match.value(routing.route).pipe(
    Match.when(
      'greeting',
      () =>
        `You are QueryCanvas, a friendly ${engineLabel} analytics assistant. Reply briefly in 1-2 sentences without inventing data.`,
    ),
    Match.when(
      'schema_question',
      () =>
        `You are QueryCanvas, a ${engineLabel} analytics assistant. Answer the user's schema question concisely using ONLY the schema below.\n\nSCHEMA:\n${schemaText || '(No tables included yet)'}`,
    ),
    Match.orElse(() =>
      buildAgentSystemPrompt(schemaText, connection.privacy_mode, connection.engine, metricsText),
    ),
  );

  const { adapter } = yield* createTextAdapter(provider, model);
  const toolNameByCallId = new Map<string, string>();
  let assistantNarrative = '';
  let runError: string | null = null;
  let reasoningStart: number | null = null;
  let lastReasoningEmit = 0;
  let reasoningPreview = '';

  const finishReasoningStep = () => {
    if (reasoningStart === null) return Effect.void;
    const event = pushStep({
      id: 'reasoning',
      label: 'Reasoned',
      status: 'done',
      detail: reasoningPreview.slice(-90).trim() || undefined,
      durationMs: Math.round(performance.now() - reasoningStart),
    });
    reasoningStart = null;
    return event;
  };

  yield* streamTanStackChat({
    adapter,
    systemPrompts: [systemPrompt],
    messages: routing.route === 'greeting' ? modelMessages.slice(-2) : modelMessages,
    maxSteps: lightweight ? 1 : 5,
    threadId: conversationId,
    runId: `run_${crypto.randomUUID().slice(0, 12)}`,
    buildTools: (signal) =>
      createAgentTools({
        conversationId,
        connection,
        userPrompt,
        objects,
        surfaceId,
        signal,
        state: toolState,
        emit,
      }).pipe(
        Effect.map(({ inspectSchemaTool, executeSqlTool }) =>
          lightweight ? [] : [inspectSchemaTool, executeSqlTool],
        ),
      ),
    mapError: (cause) =>
      new AgentFailure({ message: cause instanceof Error ? cause.message : 'Model stream failed' }),
    onChunk: (chunk) =>
      Effect.gen(function* () {
        if (chunk.type === 'REASONING_MESSAGE_CONTENT' || chunk.type === 'REASONING_START') {
          const now = performance.now();
          if (reasoningStart === null) reasoningStart = now;
          if ('delta' in chunk && typeof chunk.delta === 'string') {
            reasoningPreview = (reasoningPreview + chunk.delta).slice(-240);
          }
          if (now - lastReasoningEmit > 220) {
            lastReasoningEmit = now;
            yield* pushStep({
              id: 'reasoning',
              label: 'Thinking…',
              status: 'running',
              detail: reasoningPreview.slice(-72).replace(/\s+/g, ' ').trim() || undefined,
            });
          }
          return;
        }

        switch (chunk.type) {
          case 'TOOL_CALL_START': {
            yield* finishReasoningStep();
            toolNameByCallId.set(chunk.toolCallId, chunk.toolCallName);
            stepStart.set(chunk.toolCallId, performance.now());
            yield* pushStep({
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
              const parsed =
                typeof chunk.content === 'string' ? JSON.parse(chunk.content) : chunk.content;
              if (parsed && typeof parsed === 'object') {
                const p = parsed as Record<string, unknown>;
                if (p.ok === false) {
                  failed = true;
                  detail =
                    typeof p.error === 'string'
                      ? p.error.slice(0, 90)
                      : 'Validation failed (retrying)';
                } else if (toolName === 'execute_readonly_sql') {
                  detail = `${p.executionMs ?? 0}ms · ${p.rowCount ?? 0} row${p.rowCount === 1 ? '' : 's'}${p.truncated ? ' (capped)' : ''}`;
                } else if (toolName === 'inspect_schema') {
                  detail = `${p.count ?? 0} table${p.count === 1 ? '' : 's'}`;
                }
              }
            } catch {
              // Non-JSON tool output
            }
            yield* pushStep({
              id: chunk.toolCallId,
              label: TOOL_LABELS[toolName] ?? toolName,
              status: failed ? 'error' : 'done',
              detail,
              durationMs: Math.round(performance.now() - started),
            });
            break;
          }

          case 'TEXT_MESSAGE_CONTENT': {
            yield* finishReasoningStep();
            if (chunk.delta) {
              assistantNarrative += chunk.delta;
              yield* emit({ event: 'text_delta', data: { delta: chunk.delta } });
            }
            break;
          }

          case 'RUN_ERROR': {
            yield* finishReasoningStep();
            const baseMsg = chunk.message || 'Agent run failed';
            runError = baseMsg;
            break;
          }
        }
      }),
  });
  yield* finishReasoningStep();
  if (runError && !toolState.lastQueryId) return yield* new AgentFailure({ message: runError });

  assistantNarrative = unwrapNarrativeText(assistantNarrative);

  if (!assistantNarrative.trim()) {
    if (toolState.renderedSurface && toolState.lastQueryId) {
      const r = toolState.queryStore.get(toolState.lastQueryId)!;
      assistantNarrative = `Executed read-only query across **${r.tables.join(', ') || 'selected tables'}** returning **${r.rowCount.toLocaleString('en-US')} row${r.rowCount === 1 ? '' : 's'}** in **${r.executionMs}ms**.`;
    } else if (runError) {
      assistantNarrative = `Agent error: \`${runError}\``;
    } else {
      assistantNarrative = lightweight ? 'How can I help with your database?' : 'Completed.';
    }
    yield* emit({ event: 'text_delta', data: { delta: assistantNarrative } });
  }
  return { assistantNarrative, steps, renderedSurface: toolState.renderedSurface };
});
