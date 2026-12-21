import { Effect } from 'effect';
import { query } from './metadata-db.js';
export const runMigrations = Effect.fn('Metadata.migrate')(function* () {
  yield* query(`
    CREATE TABLE IF NOT EXISTS connections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      engine TEXT NOT NULL DEFAULT 'postgres',
      color TEXT NOT NULL DEFAULT '#6366f1',
      host TEXT NOT NULL,
      port INTEGER NOT NULL DEFAULT 5432,
      database_name TEXT NOT NULL,
      username TEXT NOT NULL,
      encrypted_password TEXT NOT NULL,
      ssl_mode TEXT NOT NULL DEFAULT 'disable',
      privacy_mode TEXT NOT NULL DEFAULT 'schema_only',
      is_sample BOOLEAN NOT NULL DEFAULT false,
      is_read_only_role BOOLEAN NOT NULL DEFAULT false,
      postgres_version TEXT,
      status TEXT NOT NULL DEFAULT 'connected',
      last_synced_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE connections ADD COLUMN IF NOT EXISTS engine TEXT NOT NULL DEFAULT 'postgres';

    CREATE TABLE IF NOT EXISTS schema_objects (
      id TEXT PRIMARY KEY,
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      schema_name TEXT NOT NULL,
      table_name TEXT NOT NULL,
      object_type TEXT NOT NULL DEFAULT 'table',
      estimated_rows BIGINT NOT NULL DEFAULT 0,
      comment TEXT,
      description TEXT,
      is_included BOOLEAN NOT NULL DEFAULT true,
      UNIQUE (connection_id, schema_name, table_name)
    );

    CREATE TABLE IF NOT EXISTS schema_columns (
      id TEXT PRIMARY KEY,
      object_id TEXT NOT NULL REFERENCES schema_objects(id) ON DELETE CASCADE,
      column_name TEXT NOT NULL,
      ordinal_position INTEGER NOT NULL DEFAULT 0,
      data_type TEXT NOT NULL,
      udt_name TEXT NOT NULL DEFAULT '',
      is_nullable BOOLEAN NOT NULL DEFAULT true,
      is_primary_key BOOLEAN NOT NULL DEFAULT false,
      is_foreign_key BOOLEAN NOT NULL DEFAULT false,
      fk_target TEXT,
      enum_values JSONB,
      sample_values JSONB,
      comment TEXT,
      description TEXT,
      is_included BOOLEAN NOT NULL DEFAULT true,
      UNIQUE (object_id, column_name)
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      model_provider TEXT NOT NULL DEFAULT 'openrouter',
      model_name TEXT NOT NULL DEFAULT 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content_markdown TEXT NOT NULL DEFAULT '',
      agent_steps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    -- Legacy messages have unknown provenance and stay out of provider history.
    ALTER TABLE messages ADD COLUMN IF NOT EXISTS privacy_mode TEXT;

    CREATE TABLE IF NOT EXISTS a2ui_surfaces (
      id TEXT PRIMARY KEY,
      surface_id TEXT NOT NULL UNIQUE,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      message_id TEXT REFERENCES messages(id) ON DELETE SET NULL,
      catalog_id TEXT NOT NULL,
      root_id TEXT NOT NULL DEFAULT 'root',
      title TEXT,
      components_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      data_model_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      messages_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      sql_text TEXT,
      is_pinned BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS query_logs (
      id TEXT PRIMARY KEY,
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      conversation_id TEXT,
      sql_text TEXT NOT NULL,
      execution_ms INTEGER NOT NULL DEFAULT 0,
      row_count INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ok',
      error_text TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value_json JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS semantic_metrics (
      id TEXT PRIMARY KEY,
      connection_id TEXT NOT NULL REFERENCES connections(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      display_name TEXT NOT NULL,
      sql_expression TEXT NOT NULL,
      table_name TEXT,
      filter_clause TEXT,
      default_date_column TEXT,
      format TEXT NOT NULL DEFAULT 'number',
      synonyms JSONB NOT NULL DEFAULT '[]'::jsonb,
      description TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (connection_id, name)
    );

    CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages (conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_surfaces_conv ON a2ui_surfaces (conversation_id);
    CREATE INDEX IF NOT EXISTS idx_surfaces_pinned ON a2ui_surfaces (is_pinned) WHERE is_pinned = true;
    CREATE INDEX IF NOT EXISTS idx_schema_objects_conn ON schema_objects (connection_id);
    CREATE INDEX IF NOT EXISTS idx_semantic_metrics_conn ON semantic_metrics (connection_id);
  `);
});
