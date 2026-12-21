import { resolveProviderKeys } from '../../llm/providers.js';
import { geminiDecisionProvider } from './gemini.js';
import { jevDecisionProvider } from './jev.js';
import type {
  DecisionProvider,
  DecisionProviderId,
  DecisionProviderKeys,
  DecisionProviderSelection,
  DecisionQuestion,
  DecisionResult,
} from './types.js';

export { getChoiceValue, getNoulProbability } from './types.js';
export type {
  DecisionAnswers,
  DecisionProvider,
  DecisionProviderId,
  DecisionProviderKeys,
  DecisionProviderSelection,
  DecisionQuestion,
  DecisionResult,
} from './types.js';

const DECISION_TIMEOUT_MS = 3500;

export const DECISION_PROVIDERS: Record<DecisionProviderId, DecisionProvider> = {
  gemini: geminiDecisionProvider,
  openrouter: jevDecisionProvider,
};

const AUTO_PRIORITY: DecisionProviderId[] = ['gemini', 'openrouter'];

export function selectDecisionProvider(
  selection: DecisionProviderSelection,
  keys: DecisionProviderKeys,
): DecisionProvider | null {
  switch (selection) {
    case 'gemini':
      return DECISION_PROVIDERS.gemini.isAvailable(keys) ? DECISION_PROVIDERS.gemini : null;
    case 'openrouter':
      return DECISION_PROVIDERS.openrouter.isAvailable(keys) ? DECISION_PROVIDERS.openrouter : null;
    case 'auto':
      return (
        AUTO_PRIORITY.map((id) => DECISION_PROVIDERS[id]).find((p) => p.isAvailable(keys)) ?? null
      );
    case 'none':
      return null;
  }
}

/**
 * Evaluate typed `noul` / `choice` questions via the selected `DecisionProvider`
 * (Gemini Decisions API or OpenRouter TypeSafe Jev). Returns `null` on missing keys,
 * timeout, or upstream errors so callers can degrade cleanly.
 */
export async function runDecisionModel(params: {
  state: Record<string, unknown>;
  questions: Record<string, DecisionQuestion>;
  provider?: DecisionProviderSelection;
  model?: string;
  signal?: AbortSignal;
}): Promise<DecisionResult | null> {
  const keys = await resolveProviderKeys();
  const provider = selectDecisionProvider(params.provider ?? keys.decisionProvider, keys);
  if (!provider) return null;

  const configuredModel =
    provider.id === 'gemini' ? keys.decisionGeminiModel : keys.decisionOpenRouterModel;

  const timeoutController = new AbortController();
  const timer = setTimeout(() => timeoutController.abort(), DECISION_TIMEOUT_MS);
  const combinedSignal = params.signal
    ? AbortSignal.any([params.signal, timeoutController.signal])
    : timeoutController.signal;

  try {
    return await provider.evaluate({
      state: params.state,
      questions: params.questions,
      keys,
      model: params.model ?? configuredModel,
      signal: combinedSignal,
    });
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
