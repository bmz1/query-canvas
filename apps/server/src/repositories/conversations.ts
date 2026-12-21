import { Effect } from 'effect';
import { query } from '../infrastructure/metadata-db.js';
import type { LlmProviderId } from '../llm/types.js';

export interface ConversationSummaryRow {
  id: string;
  connectionId: string;
  title: string;
  modelProvider: LlmProviderId;
  modelName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConversationBasicRow {
  id: string;
  connection_id: string;
  model_provider: LlmProviderId;
  model_name: string;
}

const SUMMARY_COLUMNS = `id, connection_id AS "connectionId", title, model_provider AS "modelProvider",
       model_name AS "modelName", created_at AS "createdAt", updated_at AS "updatedAt"`;

export const listConversations = Effect.fn('Conversations.list')(function* (connectionId?: string) {
  const res = connectionId
    ? yield* query<ConversationSummaryRow>(
        `SELECT ${SUMMARY_COLUMNS} FROM conversations WHERE connection_id = $1 ORDER BY updated_at DESC`,
        [connectionId],
      )
    : yield* query<ConversationSummaryRow>(
        `SELECT ${SUMMARY_COLUMNS} FROM conversations ORDER BY updated_at DESC`,
      );
  return res.rows;
});

export const getConversationById = Effect.fn('Conversations.get')(function* (id: string) {
  const res = yield* query<ConversationSummaryRow>(
    `SELECT ${SUMMARY_COLUMNS} FROM conversations WHERE id = $1`,
    [id],
  );
  return res.rows[0] ?? null;
});

export const getConversationRow = Effect.fn('Conversations.getRow')(function* (id: string) {
  const res = yield* query<ConversationBasicRow>(
    `SELECT id, connection_id, model_provider, model_name FROM conversations WHERE id = $1`,
    [id],
  );
  return res.rows[0] ?? null;
});

export const insertConversation = Effect.fn('Conversations.create')(function* (params: {
  id: string;
  connectionId: string;
  title: string;
  modelProvider: LlmProviderId;
  modelName: string;
}) {
  const res = yield* query<ConversationSummaryRow>(
    `INSERT INTO conversations (id, connection_id, title, model_provider, model_name)
     VALUES ($1,$2,$3,$4,$5)
     RETURNING ${SUMMARY_COLUMNS}`,
    [params.id, params.connectionId, params.title, params.modelProvider, params.modelName],
  );
  return res.rows[0]!;
});

export const updateConversation = Effect.fn('Conversations.update')(function* (
  id: string,
  patch: { title?: string; modelProvider?: LlmProviderId; modelName?: string },
) {
  yield* query(
    `UPDATE conversations
     SET title = COALESCE($2, title),
         model_provider = COALESCE($3, model_provider),
         model_name = COALESCE($4, model_name),
         updated_at = NOW()
     WHERE id = $1`,
    [id, patch.title ?? null, patch.modelProvider ?? null, patch.modelName ?? null],
  );
});

export const deleteConversation = Effect.fn('Conversations.delete')(function* (id: string) {
  yield* query(`DELETE FROM conversations WHERE id = $1`, [id]);
});

export const touchConversationAfterTurn = Effect.fn('Conversations.touch')(function* (
  conversationId: string,
  fallbackTitle: string,
) {
  yield* query(
    `UPDATE conversations SET updated_at = NOW(),
       title = CASE WHEN title = 'New chat' OR title = '' THEN $1 ELSE title END
     WHERE id = $2`,
    [fallbackTitle, conversationId],
  );
});
