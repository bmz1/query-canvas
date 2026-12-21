import crypto from 'node:crypto';
import { chat, maxIterations, type ModelMessage } from '@tanstack/ai';
import { ANALYTICS_CATALOG_ID } from '@chat-with-db/a2ui-catalog';
import {
  normalizeRowsAndStats,
  serializeSchemaForLlm,
  type ConnectionPoolManager,
  type QueryExecutionResult,
} from '@chat-with-db/db-core';
import {
  appDb,
  loadSemanticMetrics,
  loadStoredSchema,
  serializeMetricsForLlm,
  type StoredConnectionRow,
} from '../db.js';
import { createTextAdapter } from '../llm/providers.js';
import type { LlmProviderId } from '../llm/types.js';
import { resolveSurfacePresentation } from './block-resolver.js';
import {
  TOOL_LABELS,
  buildAgentSystemPrompt,
  buildSchemaAwareStarters,
  extractMentions,
} from './prompts.js';
import { routeIncomingQuery, type QueryRoute } from './query-router.js';
import {
  buildAndEmitDeterministicSurface,
  createAgentTools,
  type AgentToolState,
} from './tools.js';

export { buildSchemaAwareStarters };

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

interface StoredSurfaceRow {
  surface_id: string;
  title: string | null;
  sql_text: string | null;
  data_model_json: Record<string, unknown>;
}

function getPreviousSurfaceRows(surface: StoredSurfaceRow | null): Record<string, unknown>[] {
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

async function persistAndFinishTurn(params: {
  conversationId: string;
  userPrompt: string;
  userMessageId: string;
  assistantNarrative: string;
  steps: AgentStepEvent[];
  renderedSurface: AgentToolState['renderedSurface'];
  emitter: StreamEmitter;
}) {
  const {
    conversationId,
    userPrompt,
    userMessageId,
    assistantNarrative,
    steps,
    renderedSurface,
    emitter,
  } = params;

  const assistantMsgId = `msg_${crypto.randomUUID()}`;
  await appDb.query(
    `INSERT INTO messages (id, conversation_id, role, content_markdown, agent_steps_json)
     VALUES ($1, $2, 'assistant', $3, $4::jsonb)`,
    [assistantMsgId, conversationId, assistantNarrative, JSON.stringify(steps)],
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
      ],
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

/**
 * Main conversational analytics turn powered by TanStack AI's `chat()` agent loop.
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
    [userMessageId, conversationId, userPrompt],
  );

  // Load recent conversation history as TanStack AI ModelMessage[]
  const historyRes = await appDb.query<{ role: string; content_markdown: string }>(
    `SELECT role, content_markdown FROM messages
     WHERE conversation_id = $1
     ORDER BY created_at DESC LIMIT 10`,
    [conversationId],
  );
  const modelMessages: ModelMessage[] = historyRes.rows.reverse().map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: m.content_markdown,
  }));

  // Step 1: Hydrate discovered schema for the system prompt & tools
  const s1Start = performance.now();
  pushStep({ id: 'schema', label: 'Loading discovered schema', status: 'running' });
  const objects = await loadStoredSchema(connection.id);
  const semanticMetrics = await loadSemanticMetrics(connection.id);
  const metricsText = serializeMetricsForLlm(semanticMetrics);
  const { text: schemaText, selectedTables } = serializeSchemaForLlm(
    objects,
    userPrompt,
    extractMentions(userPrompt),
  );
  pushStep({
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
  const lastSurfaceRes = await appDb.query<StoredSurfaceRow>(
    `SELECT surface_id, title, sql_text, data_model_json
     FROM a2ui_surfaces
     WHERE conversation_id = $1
     ORDER BY created_at DESC LIMIT 1`,
    [conversationId],
  );
  const lastSurface = lastSurfaceRes.rows[0] ?? null;
  const previousRows = getPreviousSurfaceRows(lastSurface);
  const previousColumns = getPreviousSurfaceColumns(previousRows);
  const routeStart = performance.now();
  const routing = await routeIncomingQuery({
    userPrompt,
    hasPreviousSurface: Boolean(lastSurface?.sql_text && previousRows.length > 0),
    previousSurfaceTitle: lastSurface?.title,
    previousColumns,
    signal,
  });

  if (routing.decidedBy !== 'fallback') {
    pushStep({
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
    emitter.send('text_delta', { delta: refusal });
    await persistAndFinishTurn({
      conversationId,
      userPrompt,
      userMessageId,
      assistantNarrative: refusal,
      steps,
      renderedSurface: null,
      emitter,
    });
    return;
  }

  // Fast-path: restyle previous surface locally (zero SQL re-run, zero main LLM call)
  if (
    routing.route === 'restyle_last_surface' &&
    lastSurface?.sql_text &&
    previousRows.length > 0
  ) {
    const { columns, rows } = normalizeRowsAndStats([], previousRows);
    const plan = await resolveSurfacePresentation({
      userPrompt,
      rowCount: rows.length,
      columns: columns.map((c) => ({
        name: c.name,
        semanticType: c.semanticType,
        format: c.format,
        distinctCount: c.distinctCount,
      })),
      signal,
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
      const restyledTitle = lastSurface.title || 'Query Results';
      toolState.renderedSurface = buildAndEmitDeterministicSurface({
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
        emit: emitter.send,
      });
      const summary = `Updated **${restyledTitle}** using the existing **${cachedResult.rowCount.toLocaleString('en-US')} row${cachedResult.rowCount === 1 ? '' : 's'}** (no SQL re-run).`;
      emitter.send('text_delta', { delta: summary });
      await persistAndFinishTurn({
        conversationId,
        userPrompt,
        userMessageId,
        assistantNarrative: summary,
        steps,
        renderedSurface: toolState.renderedSurface,
        emitter,
      });
      return;
    }
  }

  // Fast-path: lightweight tool-less response for greetings & schema overview questions
  if (routing.route === 'greeting' || routing.route === 'schema_question') {
    const { adapter } = await createTextAdapter(provider, model);
    const abortController = new AbortController();
    if (signal) {
      if (signal.aborted) abortController.abort();
      else signal.addEventListener('abort', () => abortController.abort(), { once: true });
    }
    const engineLabel = connection.engine === 'clickhouse' ? 'ClickHouse' : 'PostgreSQL';
    const systemPrompt =
      routing.route === 'greeting'
        ? `You are QueryCanvas, a friendly ${engineLabel} analytics assistant. Reply briefly in 1-2 sentences without inventing data.`
        : `You are QueryCanvas, a ${engineLabel} analytics assistant. Answer the user's schema question concisely using ONLY the schema below.\n\nSCHEMA:\n${schemaText || '(No tables included yet)'}`;
    const lightMessages = routing.route === 'greeting' ? modelMessages.slice(-2) : modelMessages;
    let replyText = '';
    const lightStream = chat({
      adapter,
      systemPrompts: [systemPrompt],
      messages: lightMessages,
      tools: [],
      agentLoopStrategy: maxIterations(1),
      threadId: conversationId,
      runId: `run_${crypto.randomUUID().slice(0, 12)}`,
      abortController,
    });
    for await (const chunk of lightStream) {
      if (abortController.signal.aborted) break;
      if (chunk.type === 'TEXT_MESSAGE_CONTENT' && chunk.delta) {
        replyText += chunk.delta;
        emitter.send('text_delta', { delta: chunk.delta });
      }
    }
    const finalReply =
      unwrapNarrativeText(replyText).trim() || 'How can I help with your database?';
    if (!replyText.trim()) emitter.send('text_delta', { delta: finalReply });
    await persistAndFinishTurn({
      conversationId,
      userPrompt,
      userMessageId,
      assistantNarrative: finalReply,
      steps,
      renderedSurface: null,
      emitter,
    });
    return;
  }

  const { inspectSchemaTool, executeSqlTool } = createAgentTools({
    conversationId,
    connection,
    userPrompt,
    objects,
    surfaceId,
    poolManager,
    state: toolState,
    emit: emitter.send,
  });

  const { adapter } = await createTextAdapter(provider, model);
  const abortController = new AbortController();
  if (signal) {
    if (signal.aborted) abortController.abort();
    else signal.addEventListener('abort', () => abortController.abort(), { once: true });
  }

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
    systemPrompts: [
      buildAgentSystemPrompt(schemaText, connection.privacy_mode, connection.engine, metricsText),
    ],
    messages: modelMessages,
    tools: [inspectSchemaTool, executeSqlTool],
    agentLoopStrategy: maxIterations(5),
    threadId: conversationId,
    runId: `run_${crypto.randomUUID().slice(0, 12)}`,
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
          const parsed =
            typeof chunk.content === 'string' ? JSON.parse(chunk.content) : chunk.content;
          if (parsed && typeof parsed === 'object') {
            const p = parsed as Record<string, unknown>;
            if (p.ok === false) {
              failed = true;
              detail =
                typeof p.error === 'string' ? p.error.slice(0, 90) : 'Validation failed (retrying)';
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

  if (runError && !toolState.lastQueryId && !assistantNarrative) {
    throw new Error(runError);
  }

  // Deterministic fallback if SQL succeeded without emitting a surface
  if (!toolState.renderedSurface && toolState.lastQueryId) {
    const lastResult = toolState.queryStore.get(toolState.lastQueryId)!;
    toolState.renderedSurface = buildAndEmitDeterministicSurface({
      surfaceId,
      title: 'Query Results',
      result: lastResult,
      privacyMode: connection.privacy_mode,
      runtimeLabel: 'tanstack-ai (deterministic fallback)',
      emit: emitter.send,
    });
    pushStep({
      id: 'fallback_a2ui',
      label: 'Composed A2UI surface',
      status: 'done',
      detail: `${toolState.renderedSurface.components.length} components (deterministic fallback)`,
    });
  }

  assistantNarrative = unwrapNarrativeText(assistantNarrative);

  if (!assistantNarrative.trim()) {
    if (toolState.renderedSurface && toolState.lastQueryId) {
      const r = toolState.queryStore.get(toolState.lastQueryId)!;
      assistantNarrative = `Executed read-only query across **${r.tables.join(', ') || 'selected tables'}** returning **${r.rowCount.toLocaleString('en-US')} row${r.rowCount === 1 ? '' : 's'}** in **${r.executionMs}ms**.`;
    } else if (runError) {
      assistantNarrative = `Agent error: \`${runError}\``;
    } else {
      assistantNarrative = 'Completed.';
    }
    emitter.send('text_delta', { delta: assistantNarrative });
  }

  await persistAndFinishTurn({
    conversationId,
    userPrompt,
    userMessageId,
    assistantNarrative,
    steps,
    renderedSurface: toolState.renderedSurface,
    emitter,
  });
}

async function touchConversationTitle(
  conversationId: string,
  userPrompt: string,
  suggestedTitle?: string,
) {
  const res = await appDb.query<{ title: string }>(
    `SELECT title FROM conversations WHERE id = $1`,
    [conversationId],
  );
  const current = res.rows[0]?.title;
  const shouldRename = !current || current === 'New chat';
  const nextTitle = shouldRename ? (suggestedTitle || userPrompt.slice(0, 48)).trim() : current;
  await appDb.query(`UPDATE conversations SET title = $1, updated_at = NOW() WHERE id = $2`, [
    nextTitle,
    conversationId,
  ]);
}
