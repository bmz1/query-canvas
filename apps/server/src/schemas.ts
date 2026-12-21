import { z } from 'zod';
import type { StoredConnectionRow } from './db.js';

// ── Shared Params & Queries ──────────────────────────────────────────────────

export const IdParamSchema = z.object({ id: z.string().min(1) });
export const ConversationIdParamSchema = z.object({ conversationId: z.string().min(1) });
export const SurfaceIdParamSchema = z.object({ surfaceId: z.string().min(1) });
export const RefreshQuerySchema = z.object({ refresh: z.string().optional() });
export const ConnectionFilterQuerySchema = z.object({ connectionId: z.string().optional() });

// ── Settings & LLM Providers ─────────────────────────────────────────────────

export const ProviderSchema = z.enum(['gemini', 'openrouter', 'openai', 'anthropic']);
export const DecisionProviderSchema = z.enum(['auto', 'gemini', 'openrouter', 'none']);

export const UpdateSettingsSchema = z.object({
  geminiApiKey: z.string().optional(),
  openRouterApiKey: z.string().optional(),
  openaiApiKey: z.string().optional(),
  anthropicApiKey: z.string().optional(),
  clearGeminiKey: z.boolean().optional(),
  clearOpenRouterKey: z.boolean().optional(),
  clearOpenaiKey: z.boolean().optional(),
  clearAnthropicKey: z.boolean().optional(),
  defaultProvider: ProviderSchema.optional(),
  defaultGeminiModel: z.string().optional(),
  defaultOpenRouterModel: z.string().optional(),
  defaultOpenaiModel: z.string().optional(),
  defaultAnthropicModel: z.string().optional(),
  decisionProvider: DecisionProviderSchema.optional(),
  decisionGeminiModel: z.string().optional(),
  decisionOpenRouterModel: z.string().optional(),
});

export const TestLlmSchema = z.object({
  provider: ProviderSchema,
  model: z.string().min(1),
});

// ── Connections & Schema Discovery ───────────────────────────────────────────

export const DatabaseEngineSchema = z.enum(['postgres', 'clickhouse']);
export const SslModeSchema = z.enum(['disable', 'require', 'verify-full']);
export const PrivacyModeSchema = z.enum(['schema_only', 'sample_rows']);

export const ParseUriSchema = z.object({
  uri: z.string().min(1),
});

export const ConnectionInputSchema = z.object({
  name: z.string().min(1).max(80),
  engine: DatabaseEngineSchema.default('postgres'),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#6366f1'),
  host: z.string().min(1),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  database: z.string().min(1),
  username: z.string().min(1),
  password: z.string().default(''),
  sslMode: SslModeSchema.default('disable'),
  privacyMode: PrivacyModeSchema.default('schema_only'),
  profileSamples: z.boolean().default(true),
});

export const TestConnectionSchema = z.object({
  connectionId: z.string().optional(),
  engine: DatabaseEngineSchema.optional(),
  host: z.string().optional(),
  port: z.coerce.number().int().optional(),
  database: z.string().optional(),
  username: z.string().optional(),
  password: z.string().optional(),
  sslMode: SslModeSchema.optional(),
});

export const UpdateConnectionSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  privacyMode: PrivacyModeSchema.optional(),
});

export const SchemaCurationSchema = z.object({
  objects: z.array(
    z.object({
      schemaName: z.string(),
      tableName: z.string(),
      isIncluded: z.boolean(),
      description: z.string().nullable().optional(),
      columns: z
        .array(
          z.object({
            columnName: z.string(),
            isIncluded: z.boolean().optional(),
            description: z.string().nullable().optional(),
          }),
        )
        .optional(),
    }),
  ),
});

export const PreviewTableSchema = z.object({
  schemaName: z.string().min(1),
  tableName: z.string().min(1),
  limit: z.number().int().min(1).max(100).default(25),
});

export const ExecuteQuerySchema = z.object({
  connectionId: z.string().min(1),
  sql: z.string().min(1),
});

// ── Conversations, Chat & Surfaces ───────────────────────────────────────────

export const CreateConversationSchema = z.object({
  connectionId: z.string().min(1),
  title: z.string().optional(),
  modelProvider: ProviderSchema.optional(),
  modelName: z.string().optional(),
});

export const UpdateConversationSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  modelProvider: ProviderSchema.optional(),
  modelName: z.string().min(1).optional(),
});

export const ChatStreamSchema = z.object({
  prompt: z.string().min(1),
  provider: ProviderSchema.optional(),
  model: z.string().optional(),
  targetSurfaceId: z.string().optional(),
});

export const PinSurfaceSchema = z.object({
  isPinned: z.boolean(),
});

// ── Response Serializers ─────────────────────────────────────────────────────

export function sanitizeConnection(row: StoredConnectionRow, tableCount?: number) {
  return {
    id: row.id,
    name: row.name,
    engine: row.engine ?? 'postgres',
    color: row.color,
    host: row.host,
    port: row.port,
    database: row.database_name,
    username: row.username,
    sslMode: row.ssl_mode,
    privacyMode: row.privacy_mode,
    isSample: row.is_sample,
    isReadOnlyRole: row.is_read_only_role,
    postgresVersion: row.postgres_version,
    status: row.status,
    lastSyncedAt: row.last_synced_at,
    createdAt: row.created_at,
    tableCount: tableCount ?? 0,
  };
}
