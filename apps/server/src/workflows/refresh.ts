import { type StorageFailure } from './metadata.js';
import { Context, Data, Effect } from 'effect';
import {
  A2UI_PROTOCOL_VERSION,
  ANALYTICS_CATALOG_ID,
  deriveResultComponents,
  recomputeChartRows,
  type A2uiComponent,
  type A2uiServerMessage,
} from '@chat-with-db/a2ui-catalog';
import type { QueryExecutionResult } from '@chat-with-db/db-core';
import { type StoredConnectionRow } from '../db.js';
import { QueryExecutor } from './query.js';

export interface SavedAnalysis {
  surface_id: string;
  connection_id: string;
  title: string | null;
  sql_text: string | null;
  components_json: A2uiComponent[];
  data_model_json: Record<string, unknown>;
  revision: string;
}

export class MissingAnalysis extends Data.TaggedError('MissingAnalysis')<{ message: string }> {}
export class ConcurrentEdit extends Data.TaggedError('ConcurrentEdit')<{ message: string }> {}
export function projectResult(row: SavedAnalysis, result: QueryExecutionResult) {
  const { rows, executionMs, rowCount, truncated, stats } = result;
  const chart = recomputeChartRows(row.components_json, row.data_model_json, rows);
  const query = { rows, executionMs, rowCount, truncated, ...(stats ? { stats } : {}), ...chart };
  const dataModel = { ...row.data_model_json, query };
  const components = deriveResultComponents(row.components_json, query);
  return surfaceSnapshot(row, components, dataModel);
}

export function surfaceSnapshot<Model extends Record<string, unknown>>(
  row: SavedAnalysis,
  components: A2uiComponent[],
  dataModel: Model,
) {
  const surfaceId = row.surface_id;
  const version = A2UI_PROTOCOL_VERSION;
  const message: A2uiServerMessage = { version, updateDataModel: { surfaceId, dataModel } };
  const messages: A2uiServerMessage[] = [
    {
      version,
      createSurface: { surfaceId, catalogId: ANALYTICS_CATALOG_ID, title: row.title ?? undefined },
    },
    { version, updateComponents: { surfaceId, rootId: 'root', components } },
    message,
  ];
  return { surfaceId, title: row.title, components, dataModel, message, messages };
}

export class AnalysisStore extends Context.Service<
  AnalysisStore,
  {
    load: (id: string) => Effect.Effect<SavedAnalysis | undefined, StorageFailure>;
    connection: (id: string) => Effect.Effect<StoredConnectionRow | null, StorageFailure>;
    save: (
      snapshot: ReturnType<typeof surfaceSnapshot>,
      revision: string,
    ) => Effect.Effect<string | undefined, StorageFailure>;
  }
>()('AnalysisStore') {}

export const saveSnapshot = Effect.fn('Analysis.save')(function* (
  snapshot: ReturnType<typeof surfaceSnapshot>,
  revision: string,
) {
  const store = yield* AnalysisStore;
  const updatedAt = yield* store.save(snapshot, revision);
  if (!updatedAt)
    return yield* new ConcurrentEdit({ message: 'Analysis changed while saving. Refresh again.' });
  return updatedAt;
});

export const refreshAnalysis = Effect.fn('Analysis.refresh')(function* (
  id: string,
  override?: { row: SavedAnalysis; sql: string },
) {
  const store = yield* AnalysisStore;
  const executor = yield* QueryExecutor;
  const row = override?.row ?? (yield* store.load(id));
  if (!row?.sql_text) return yield* new MissingAnalysis({ message: 'Saved SQL not found.' });
  const conn = yield* store.connection(row.connection_id);
  if (!conn) return yield* new MissingAnalysis({ message: 'Connection not found.' });
  const result = yield* executor.execute(conn, override?.sql ?? row.sql_text);
  const snapshot = projectResult(row, result);
  const updatedAt = yield* saveSnapshot(snapshot, row.revision);
  return { ok: true, ...snapshot, updatedAt };
});
