import { Effect } from 'effect';
import { query } from '../db.js';

export const recordQuery = Effect.fn('QueryLog.record')(function* (entry: {
  id: string;
  connectionId: string;
  conversationId?: string;
  sql: string;
  executionMs?: number;
  rowCount?: number;
  error?: string;
}) {
  yield* query(
    `INSERT INTO query_logs (id, connection_id, conversation_id, sql_text, execution_ms, row_count, status, error_text)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [
      entry.id,
      entry.connectionId,
      entry.conversationId ?? null,
      entry.sql,
      entry.executionMs ?? 0,
      entry.rowCount ?? 0,
      entry.error === undefined ? 'ok' : 'error',
      entry.error ?? null,
    ],
  );
});
