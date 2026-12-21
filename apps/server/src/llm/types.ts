export type LlmProviderId = 'gemini' | 'openrouter';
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

export const CURATED_MODELS: LlmModelOption[] = [
  {
    provider: 'openrouter',
    id: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    label: 'NVIDIA: Nemotron 3 Nano Omni (free)',
    description: 'Fast verified free model with tool calling & reasoning',
    badge: 'Free',
    isFree: true,
    supportsTools: true,
  },
  {
    provider: 'openrouter',
    id: 'openrouter/free',
    label: 'Auto Free Router',
    description: 'Automatically picks an available zero-cost OpenRouter model',
    badge: 'Free',
    isFree: true,
    supportsTools: true,
  },
  {
    provider: 'gemini',
    id: 'gemini-3-flash-preview',
    label: 'Gemini 3 Flash Preview',
    description: 'Fast current Gemini model with tool calling & structured output',
    badge: 'Recommended',
    supportsTools: true,
  },
  {
    provider: 'gemini',
    id: 'gemini-3.1-pro-preview',
    label: 'Gemini 3.1 Pro Preview',
    description: 'Deep reasoning for complex SQL joins & analytics',
    badge: 'Pro',
    supportsTools: true,
  },
  {
    provider: 'gemini',
    id: 'gemini-3.5-flash',
    label: 'Gemini 3.5 Flash',
    description: 'Balanced speed & reasoning',
    supportsTools: true,
  },
];

export interface LlmRequest {
  provider: LlmProviderId;
  model: string;
  systemPrompt: string;
  userPrompt: string;
  jsonMode?: boolean;
  temperature?: number;
  signal?: AbortSignal;
}

export interface StoredProviderSettings {
  encryptedGeminiKey?: string;
  encryptedOpenRouterKey?: string;
  defaultProvider?: LlmProviderId;
  defaultGeminiModel?: string;
  defaultOpenRouterModel?: string;
  decisionProvider?: DecisionProviderSelection;
  decisionGeminiModel?: string;
  decisionOpenRouterModel?: string;
}
