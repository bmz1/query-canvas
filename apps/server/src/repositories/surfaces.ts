import { Effect, Layer } from 'effect';
import { ANALYTICS_CATALOG_ID } from '@chat-with-db/a2ui-catalog';
import { getConnectionById, MetadataDb, query, StorageFailure } from '../db.js';
import type { RenderedSurfaceState } from '../agent/tools.js';
import { AnalysisStore, type SavedAnalysis } from '../workflows/refresh.js';

export interface LatestConversationSurface {
  title: string | null;
  sql_text: string | null;
  data_model_json: Record<string, unknown>;
}

export const analysisStoreLive = Layer.effect(
  AnalysisStore,
  Effect.gen(function* () {
    const db = yield* MetadataDb;
    const provide = Effect.provideService(MetadataDb, db);
    return AnalysisStore.of({
      load: (id) =>
        query<SavedAnalysis>(
          `SELECT s.surface_id, s.title, s.sql_text, s.components_json, s.data_model_json,
       s.updated_at::text AS revision, c.connection_id FROM a2ui_surfaces s
       JOIN conversations c ON c.id = s.conversation_id WHERE s.surface_id = $1`,
          [id],
        ).pipe(
          Effect.map((res) => res.rows[0]),
          provide,
        ),
      connection: (id) => getConnectionById(id).pipe(provide),
      save: ({ surfaceId, title, components, dataModel, messages }, revision) =>
        query<{ updatedAt: string }>(
          `UPDATE a2ui_surfaces SET components_json=$2::jsonb, data_model_json=$3::jsonb,
         messages_json=$4::jsonb, title=$6, updated_at=NOW() WHERE surface_id=$1 AND updated_at=$5::timestamptz
         RETURNING updated_at AS "updatedAt"`,
          [
            surfaceId,
            JSON.stringify(components),
            JSON.stringify(dataModel),
            JSON.stringify(messages),
            revision,
            title,
          ],
        ).pipe(
          Effect.map((res) => res.rows[0]?.updatedAt),
          provide,
        ),
    });
  }),
);

export const listArtifacts = Effect.fn('Gallery.list')(function* () {
  const res = yield* query(`
      SELECT s.surface_id AS "surfaceId", s.conversation_id AS "conversationId",
             s.message_id AS "messageId", s.title, s.catalog_id AS "catalogId",
             s.root_id AS "rootId", s.components_json AS "components",
             s.data_model_json AS "dataModel", s.messages_json AS "messages",
             s.sql_text AS "sqlText", s.is_pinned AS "isPinned", s.updated_at AS "updatedAt",
             c.connection_id AS "connectionId", conn.name AS "connectionName", conn.color AS "connectionColor"
      FROM a2ui_surfaces s
      JOIN conversations c ON c.id = s.conversation_id
      JOIN connections conn ON conn.id = c.connection_id
      WHERE s.is_pinned = true
      ORDER BY s.updated_at DESC
    `);
  return { artifacts: res.rows };
});

export const pinSurface = Effect.fn('Gallery.pin')(function* (
  surfaceId: string,
  isPinned: boolean,
) {
  yield* query('UPDATE a2ui_surfaces SET is_pinned=$2, updated_at=NOW() WHERE surface_id=$1', [
    surfaceId,
    isPinned,
  ]);
  return { ok: true, surfaceId, isPinned };
});

export const listConversationSurfaces = Effect.fn('Surfaces.listByConversation')(function* (
  conversationId: string,
) {
  const res = yield* query(
    `SELECT surface_id AS "surfaceId", message_id AS "messageId", catalog_id AS "catalogId",
            root_id AS "rootId", title, components_json AS "components",
            data_model_json AS "dataModel", messages_json AS "messages",
            sql_text AS "sqlText", is_pinned AS "isPinned", updated_at AS "updatedAt"
     FROM a2ui_surfaces WHERE conversation_id = $1 ORDER BY created_at ASC`,
    [conversationId],
  );
  return res.rows;
});

export const getLatestConversationSurface = Effect.fn('Surfaces.latestForConversation')(function* (
  conversationId: string,
) {
  const previous = yield* query<LatestConversationSurface>(
    `SELECT title, sql_text, data_model_json FROM a2ui_surfaces
     WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [conversationId],
  );
  return previous.rows[0] ?? null;
});

export const upsertRenderedSurface = Effect.fn('Surfaces.upsert')(function* (params: {
  rowId: string;
  conversationId: string;
  messageId: string;
  surface: RenderedSurfaceState;
}) {
  const saved = yield* query(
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
       updated_at = NOW()
     WHERE a2ui_surfaces.conversation_id = EXCLUDED.conversation_id`,
    [
      params.rowId,
      params.surface.surfaceId,
      params.conversationId,
      params.messageId,
      ANALYTICS_CATALOG_ID,
      params.surface.title,
      JSON.stringify(params.surface.components),
      JSON.stringify(params.surface.dataModel),
      JSON.stringify(params.surface.messages),
      params.surface.sqlText,
    ],
  );
  if (!saved.rowCount) {
    return yield* new StorageFailure({
      cause: new Error('Surface belongs to a different conversation.'),
    });
  }
});
