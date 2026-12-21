import type { ModelMessage } from '@tanstack/ai';
import { Effect } from 'effect';
import type { AgentStepEvent } from '../agent/events.js';
import { query } from '../infrastructure/metadata-db.js';
import type { StoredConnectionRow } from './schema.js';

export interface ConversationMessageRow {
  id: string;
  role: string;
  contentMarkdown: string;
  agentSteps: AgentStepEvent[];
  createdAt: string;
}

export const listConversationMessages = Effect.fn('Messages.list')(function* (
  conversationId: string,
) {
  const res = yield* query<ConversationMessageRow>(
    `SELECT id, role, content_markdown AS "contentMarkdown",
            agent_steps_json AS "agentSteps", created_at AS "createdAt"
     FROM messages WHERE conversation_id = $1 ORDER BY created_at ASC`,
    [conversationId],
  );
  return res.rows;
});

export const insertUserMessage = Effect.fn('Messages.insertUser')(function* (params: {
  id: string;
  conversationId: string;
  content: string;
  privacyMode: StoredConnectionRow['privacy_mode'];
}) {
  yield* query(
    `INSERT INTO messages (id, conversation_id, role, content_markdown, privacy_mode)
     VALUES ($1, $2, 'user', $3, $4)`,
    [params.id, params.conversationId, params.content, params.privacyMode],
  );
});

export const insertAssistantMessage = Effect.fn('Messages.insertAssistant')(function* (params: {
  id: string;
  conversationId: string;
  content: string;
  steps: AgentStepEvent[];
  privacyMode: StoredConnectionRow['privacy_mode'];
}) {
  yield* query(
    `INSERT INTO messages (id, conversation_id, role, content_markdown, agent_steps_json, privacy_mode)
     VALUES ($1, $2, 'assistant', $3, $4::jsonb, $5)`,
    [
      params.id,
      params.conversationId,
      params.content,
      JSON.stringify(params.steps),
      params.privacyMode,
    ],
  );
});

export const loadRecentHistory = Effect.fn('History.load')(function* (
  conversationId: string,
  privacyMode: StoredConnectionRow['privacy_mode'],
  beforeMessageId: string,
  limit = 9,
) {
  const history = yield* query<{ role: string; content_markdown: string }>(
    `SELECT role, content_markdown FROM messages
     WHERE conversation_id = $1 AND privacy_mode = $2
       AND created_at < (SELECT created_at FROM messages WHERE id = $3)
     ORDER BY created_at DESC LIMIT $4`,
    [conversationId, privacyMode, beforeMessageId, limit],
  );
  return history.rows.reverse().map<ModelMessage>((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: m.content_markdown,
  }));
});
