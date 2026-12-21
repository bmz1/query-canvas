import type {
  ConnectionSummary,
  ConversationSummary,
  DatabaseEngine,
  DecisionProviderSelection,
  DiscoveredSchema,
  GalleryLayout,
  LlmModelOption,
  LlmProviderId,
  PrivilegeAudit,
  QueryPreviewResult,
  SchemaDiff,
  SemanticMetricRecord,
  SettingsResponse,
  SurfaceRecord,
} from './types';
import type { A2uiClientAction } from '@chat-with-db/a2ui-catalog';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export const api = {
  health: () => request<{ status: string }>('/api/health'),

  getSettings: () => request<SettingsResponse>('/api/settings'),
  updateSettings: (payload: {
    geminiApiKey?: string;
    openRouterApiKey?: string;
    openaiApiKey?: string;
    anthropicApiKey?: string;
    clearGeminiKey?: boolean;
    clearOpenRouterKey?: boolean;
    clearOpenaiKey?: boolean;
    clearAnthropicKey?: boolean;
    defaultProvider?: LlmProviderId;
    defaultGeminiModel?: string;
    defaultOpenRouterModel?: string;
    defaultOpenaiModel?: string;
    defaultAnthropicModel?: string;
    decisionProvider?: DecisionProviderSelection;
    decisionGeminiModel?: string;
    decisionOpenRouterModel?: string;
  }) =>
    request<Partial<SettingsResponse> & { ok: boolean }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testLlm: (provider: LlmProviderId, model: string) =>
    request<{ ok: boolean; latencyMs: number; reply: string }>('/api/settings/test-llm', {
      method: 'POST',
      body: JSON.stringify({ provider, model }),
    }),
  listOpenRouterModels: (refresh = false) =>
    request<{ models: LlmModelOption[]; cached: boolean; fetchedAt: number }>(
      refresh ? '/api/models/openrouter?refresh=1' : '/api/models/openrouter',
    ),
  listGeminiModels: (refresh = false) =>
    request<{
      models: LlmModelOption[];
      cached: boolean;
      source: 'api' | 'fallback';
      reason?: string;
    }>(refresh ? '/api/models/gemini?refresh=1' : '/api/models/gemini'),
  listOpenaiModels: (refresh = false) =>
    request<{
      models: LlmModelOption[];
      cached: boolean;
      source: 'api' | 'fallback';
      reason?: string;
    }>(refresh ? '/api/models/openai?refresh=1' : '/api/models/openai'),
  listAnthropicModels: (refresh = false) =>
    request<{
      models: LlmModelOption[];
      cached: boolean;
      source: 'api' | 'fallback';
      reason?: string;
    }>(refresh ? '/api/models/anthropic?refresh=1' : '/api/models/anthropic'),

  listConnections: () => request<{ connections: ConnectionSummary[] }>('/api/connections'),
  parseUri: (uri: string) =>
    request<{
      ok: boolean;
      config: {
        engine?: DatabaseEngine;
        host: string;
        port: number;
        database: string;
        username: string;
        password: string;
        sslMode: 'disable' | 'require' | 'verify-full';
      };
    }>('/api/connections/parse-uri', { method: 'POST', body: JSON.stringify({ uri }) }),
  testConnection: (payload: {
    connectionId?: string;
    engine?: DatabaseEngine;
    host?: string;
    port?: number;
    database?: string;
    username?: string;
    password?: string;
    sslMode?: 'disable' | 'require' | 'verify-full';
  }) =>
    request<{ ok: boolean; latencyMs: number; audit?: PrivilegeAudit; error?: string }>(
      '/api/connections/test',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  createConnection: (payload: {
    name: string;
    engine?: DatabaseEngine;
    color: string;
    host: string;
    port: number;
    database: string;
    username: string;
    password: string;
    sslMode: 'disable' | 'require' | 'verify-full';
    privacyMode: 'schema_only' | 'sample_rows';
    profileSamples: boolean;
  }) =>
    request<{ connection: ConnectionSummary; schema: DiscoveredSchema; audit: PrivilegeAudit }>(
      '/api/connections',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  connectSample: () =>
    request<{ connection: ConnectionSummary; schema: DiscoveredSchema; alreadyExists?: boolean }>(
      '/api/connections/sample',
      {
        method: 'POST',
      },
    ),
  updateConnection: (
    id: string,
    payload: { name?: string; color?: string; privacyMode?: 'schema_only' | 'sample_rows' },
  ) =>
    request<{ connection: ConnectionSummary }>(`/api/connections/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteConnection: (id: string) =>
    request<{ ok: boolean }>(`/api/connections/${id}`, { method: 'DELETE' }),

  getSchema: (connectionId: string) =>
    request<DiscoveredSchema>(`/api/connections/${connectionId}/schema`),
  saveSchemaCuration: (
    connectionId: string,
    objects: Array<{
      schemaName: string;
      tableName: string;
      isIncluded: boolean;
      description?: string | null;
      columns?: Array<{ columnName: string; isIncluded?: boolean; description?: string | null }>;
    }>,
  ) =>
    request<{ ok: boolean }>(`/api/connections/${connectionId}/schema/curation`, {
      method: 'PUT',
      body: JSON.stringify({ objects }),
    }),
  syncSchema: (connectionId: string) =>
    request<{ diff: SchemaDiff; schema: DiscoveredSchema; audit: PrivilegeAudit }>(
      `/api/connections/${connectionId}/sync`,
      { method: 'POST' },
    ),
  previewTable: (connectionId: string, schemaName: string, tableName: string) =>
    request<QueryPreviewResult>(`/api/connections/${connectionId}/preview`, {
      method: 'POST',
      body: JSON.stringify({ schemaName, tableName, limit: 25 }),
    }),
  getStarters: (connectionId: string) =>
    request<{ starters: Array<{ label: string; prompt: string }> }>(
      `/api/connections/${connectionId}/starters`,
    ),

  executeSql: (connectionId: string, sql: string) =>
    request<QueryPreviewResult>('/api/query/execute', {
      method: 'POST',
      body: JSON.stringify({ connectionId, sql }),
    }),

  listConversations: (connectionId?: string) =>
    request<{ conversations: ConversationSummary[] }>(
      connectionId
        ? `/api/conversations?connectionId=${encodeURIComponent(connectionId)}`
        : '/api/conversations',
    ),
  createConversation: (
    payload: {
      connectionId: string;
      title?: string;
      modelProvider?: LlmProviderId;
      modelName?: string;
    },
    signal?: AbortSignal,
  ) =>
    request<{ conversation: ConversationSummary }>('/api/conversations', {
      signal,
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getConversation: (id: string, signal?: AbortSignal) =>
    request<{
      conversation: ConversationSummary;
      messages: Array<{
        id: string;
        role: 'user' | 'assistant' | 'system';
        contentMarkdown: string;
        agentSteps: [];
        createdAt: string;
      }>;
      surfaces: SurfaceRecord[];
    }>(`/api/conversations/${id}`, { signal }),
  updateConversation: (
    id: string,
    payload: { title?: string; modelProvider?: LlmProviderId; modelName?: string },
  ) =>
    request<{ ok: boolean }>(`/api/conversations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteConversation: (id: string) =>
    request<{ ok: boolean }>(`/api/conversations/${id}`, { method: 'DELETE' }),

  listArtifacts: () => request<{ artifacts: SurfaceRecord[] }>('/api/artifacts'),
  pinSurface: (surfaceId: string, isPinned: boolean) =>
    request<{ ok: boolean }>(`/api/surfaces/${surfaceId}/pin`, {
      method: 'PATCH',
      body: JSON.stringify({ isPinned }),
    }),
  refreshSurface: (surfaceId: string) =>
    request<{
      ok: boolean;
      surfaceId: string;
      components?: SurfaceRecord['components'];
      messages?: SurfaceRecord['messages'];
      dataModel: Record<string, unknown>;
      updatedAt?: string;
    }>(`/api/surfaces/${surfaceId}/refresh`, { method: 'POST' }),

  callSurfaceRpc: (surfaceId: string, functionName: string, args: Record<string, unknown>) =>
    request<{
      ok: boolean;
      surfaceId: string;
      title?: string;
      components?: SurfaceRecord['components'];
      dataModel?: Record<string, unknown>;
      updatedAt?: string;
    }>(`/api/surfaces/${surfaceId}/rpc`, {
      method: 'POST',
      body: JSON.stringify({ version: '1.0', functionName, args, caller: 'renderer' }),
    }),

  getGalleryLayout: () => request<{ layout: GalleryLayout }>('/api/gallery/layout'),
  saveGalleryLayout: (layout: GalleryLayout) =>
    request<{ ok: boolean; layout: GalleryLayout }>('/api/gallery/layout', {
      method: 'PUT',
      body: JSON.stringify(layout),
    }),

  listMetrics: (connectionId: string) =>
    request<{ metrics: SemanticMetricRecord[] }>(`/api/connections/${connectionId}/metrics`),
  createMetric: (
    connectionId: string,
    payload: {
      name: string;
      displayName: string;
      sqlExpression: string;
      tableName?: string | null;
      filterClause?: string | null;
      defaultDateColumn?: string | null;
      format?: SemanticMetricRecord['format'];
      synonyms?: string[];
      description?: string | null;
    },
  ) =>
    request<{ ok: boolean; metrics: SemanticMetricRecord[] }>(
      `/api/connections/${connectionId}/metrics`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  deleteMetric: (connectionId: string, metricId: string) =>
    request<{ ok: boolean; metrics: SemanticMetricRecord[] }>(
      `/api/connections/${connectionId}/metrics/${metricId}`,
      { method: 'DELETE' },
    ),
  seedSampleMetrics: (connectionId: string) =>
    request<{ ok: boolean; metrics: SemanticMetricRecord[] }>(
      `/api/connections/${connectionId}/metrics/seed-sample`,
      { method: 'POST' },
    ),
};

export interface SseCallbacks {
  onEvent: (event: string, data: unknown) => void;
  signal?: AbortSignal;
}

export async function consumeSsePost(
  url: string,
  body: unknown,
  { onEvent, signal }: SseCallbacks,
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok || !res.body) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error || `Stream failed (${res.status})`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    const chunks = buffer.split('\n\n');
    buffer = chunks.pop() ?? '';

    for (const chunk of chunks) {
      if (!chunk.trim()) continue;
      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length > 0) {
        try {
          onEvent(eventName, JSON.parse(dataLines.join('\n')));
        } catch {
          // Skip malformed chunk cleanly
        }
      }
    }
  }
}

export function sendA2uiActionStream(
  conversationId: string,
  action: A2uiClientAction,
  callbacks: SseCallbacks,
) {
  return consumeSsePost(`/api/chat/${conversationId}/action`, action, callbacks);
}
