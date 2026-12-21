import crypto from 'node:crypto';
import { chat, maxIterations, type ModelMessage } from '@tanstack/ai';
import { ANALYTICS_CATALOG_ID } from '@chat-with-db/a2ui-catalog';
import { serializeSchemaForLlm, type ConnectionPoolManager } from '@chat-with-db/db-core';
import { appDb, loadStoredSchema, type StoredConnectionRow } from '../db.js';
import { createTextAdapter } from '../llm/providers.js';
import type { LlmProviderId } from '../llm/types.js';
import {
  TOOL_LABELS,
  buildAgentSystemPrompt,
  buildSchemaAwareStarters,
  extractMentions,
} from './prompts.js';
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
    systemPrompts: [buildAgentSystemPrompt(schemaText, connection.privacy_mode)],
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

  const assistantMsgId = `msg_${crypto.randomUUID()}`;
  await appDb.query(
    `INSERT INTO messages (id, conversation_id, role, content_markdown, agent_steps_json)
     VALUES ($1, $2, 'assistant', $3, $4::jsonb)`,
    [assistantMsgId, conversationId, assistantNarrative, JSON.stringify(steps)],
  );

  if (toolState.renderedSurface) {
    const surf = toolState.renderedSurface;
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
        surf.surfaceId,
        conversationId,
        assistantMsgId,
        ANALYTICS_CATALOG_ID,
        surf.title,
        JSON.stringify(surf.components),
        JSON.stringify(surf.dataModel),
        JSON.stringify(surf.messages),
        surf.sqlText,
      ],
    );
  }

  await touchConversationTitle(conversationId, userPrompt, toolState.renderedSurface?.title);
  emitter.send('done', {
    messageId: assistantMsgId,
    userMessageId,
    surfaceId: toolState.renderedSurface?.surfaceId,
    contentMarkdown: assistantNarrative,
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
