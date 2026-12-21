import type { A2uiComponent, A2uiServerMessage } from '@chat-with-db/a2ui-catalog';

export type DatabaseEngine = 'postgres' | 'clickhouse';
export type LlmProviderId = 'gemini' | 'openrouter' | 'openai' | 'anthropic';
export type DecisionProviderSelection = 'auto' | 'gemini' | 'openrouter' | 'none';

export interface LlmModelOption {
  provider: LlmProviderId;
  id: string;
  label: string;
  description: string;
  badge?: string;
  supportsTools?: boolean;
  isFree?: boolean;
  contextLength?: number;
  promptPricePer1M?: number;
}

export interface SettingsResponse {
  defaultProvider: LlmProviderId;
  defaultGeminiModel: string;
  defaultOpenRouterModel: string;
  defaultOpenaiModel: string;
  defaultAnthropicModel: string;
  decisionProvider: DecisionProviderSelection;
  decisionGeminiModel: string;
  decisionOpenRouterModel: string;
  hasGeminiKey: boolean;
  hasOpenRouterKey: boolean;
  hasOpenaiKey: boolean;
  hasAnthropicKey: boolean;
  geminiKeyHint: string;
  openRouterKeyHint: string;
  openaiKeyHint: string;
  anthropicKeyHint: string;
  models: LlmModelOption[];
  sqlMaxRows: number;
  sqlStatementTimeoutMs: number;
}

export interface ConnectionSummary {
  id: string;
  name: string;
  engine: DatabaseEngine;
  color: string;
  host: string;
  port: number;
  database: string;
  username: string;
  sslMode: 'disable' | 'require' | 'verify-full';
  privacyMode: 'schema_only' | 'sample_rows';
  isSample: boolean;
  isReadOnlyRole: boolean;
  postgresVersion: string | null;
  status: string;
  lastSyncedAt: string | null;
  createdAt: string;
  tableCount: number;
}

export interface DiscoveredColumn {
  columnName: string;
  dataType: string;
  udtName: string;
  isNullable: boolean;
  isPrimaryKey: boolean;
  isForeignKey: boolean;
  fkTarget: string | null;
  enumValues: string[] | null;
  sampleValues: string[] | null;
  comment: string | null;
  description: string | null;
  isIncluded: boolean;
  ordinalPosition: number;
}

export interface DiscoveredObject {
  schemaName: string;
  tableName: string;
  objectType: 'table' | 'view' | 'matview';
  estimatedRows: number;
  comment: string | null;
  description: string | null;
  isIncluded: boolean;
  columns: DiscoveredColumn[];
}

export interface DiscoveredSchema {
  schemas: string[];
  objects: DiscoveredObject[];
  relationshipCount: number;
}

export interface PrivilegeAudit {
  isReadOnlyRole: boolean;
  isSuperuser: boolean;
  hasWritePrivileges: boolean;
  writePrivilegeDetails: string[];
  postgresVersion: string;
}

export interface SchemaDiff {
  addedObjects: string[];
  removedObjects: string[];
  addedColumns: Array<{ object: string; column: string; dataType: string }>;
  removedColumns: Array<{ object: string; column: string }>;
  changedColumns: Array<{ object: string; column: string; from: string; to: string }>;
}

export interface ConversationSummary {
  id: string;
  connectionId: string;
  title: string;
  modelProvider: LlmProviderId;
  modelName: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentStep {
  id: string;
  label: string;
  status: 'running' | 'done' | 'error';
  detail?: string;
  durationMs?: number;
}

export interface ChatMessage {
  id: string;
  clientKey?: string;
  role: 'user' | 'assistant' | 'system';
  contentMarkdown: string;
  agentSteps: AgentStep[];
  createdAt: string;
}

export interface SurfaceRecord {
  surfaceId: string;
  messageId: string | null;
  catalogId: string;
  rootId: string;
  title?: string;
  components: A2uiComponent[];
  dataModel: Record<string, unknown>;
  messages: A2uiServerMessage[];
  sqlText?: string | null;
  isPinned: boolean;
  updatedAt?: string;
  connectionId?: string;
  connectionName?: string;
  connectionColor?: string;
  conversationId?: string;
}

export interface QueryPreviewResult {
  sql: string;
  columns: Array<{ name: string; semanticType: string; format: string }>;
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  executionMs: number;
  tables: string[];
  stats?: {
    rowsRead?: number;
    bytesRead?: number;
    elapsedSec?: number;
  };
}

export interface SemanticMetricRecord {
  id: string;
  connectionId: string;
  name: string;
  displayName: string;
  sqlExpression: string;
  tableName: string | null;
  filterClause: string | null;
  defaultDateColumn: string | null;
  format: 'currency' | 'currency_cents' | 'number' | 'compact' | 'percent' | 'percent_ratio';
  synonyms: string[];
  description: string | null;
  updatedAt: string;
}

export interface GalleryLayout {
  viewMode: 'grid' | 'canvas';
  order: string[];
  spans: Record<string, 1 | 2>;
  dateRange: 'all' | '30d' | '90d' | '12m' | 'ytd';
}
