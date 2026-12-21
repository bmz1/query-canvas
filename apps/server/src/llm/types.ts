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
  {
    provider: 'openai',
    id: 'gpt-5.2',
    label: 'GPT-5.2',
    description: 'Fast flagship OpenAI model with tool calling & reasoning',
    badge: 'Recommended',
    supportsTools: true,
  },
  {
    provider: 'openai',
    id: 'gpt-6.2-sol',
    label: 'GPT-6.2 Sol',
    description: 'Next-gen OpenAI model for complex SQL & analytics',
    supportsTools: true,
  },
  {
    provider: 'openai',
    id: 'gpt-6.3-astra',
    label: 'GPT-6.3 Astra',
    description: 'Deep reasoning OpenAI flagship',
    badge: 'Pro',
    supportsTools: true,
  },
  {
    provider: 'openai',
    id: 'gpt-5-mini',
    label: 'GPT-5 Mini',
    description: 'Low-latency, cost-efficient SQL agent model',
    supportsTools: true,
  },
  {
    provider: 'anthropic',
    id: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    description: 'Fast, accurate SQL & tool calling',
    badge: 'Recommended',
    supportsTools: true,
  },
  {
    provider: 'anthropic',
    id: 'claude-opus-5-5',
    label: 'Claude Opus 5.5',
    description: 'Frontier Anthropic model for complex multi-join analytics',
    badge: 'Pro',
    supportsTools: true,
  },
  {
    provider: 'anthropic',
    id: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5',
    description: 'Ultra-fast lightweight Anthropic model',
    supportsTools: true,
  },
  {
    provider: 'anthropic',
    id: 'claude-sonnet-4-6',
    label: 'Claude Sonnet 4.6',
    description: 'Balanced Anthropic model with reliable tool use',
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
  encryptedOpenaiKey?: string;
  encryptedAnthropicKey?: string;
  defaultProvider?: LlmProviderId;
  defaultGeminiModel?: string;
  defaultOpenRouterModel?: string;
  defaultOpenaiModel?: string;
  defaultAnthropicModel?: string;
  decisionProvider?: DecisionProviderSelection;
  decisionGeminiModel?: string;
  decisionOpenRouterModel?: string;
}
