import { Effect, Schedule } from 'effect';
import { TransientGatewayError, checkDecisionResponse, DecisionResponseSchema } from './types.js';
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
export const runDecisionModel = Effect.fn('Decision.run')(function* (params: {
  state: Record<string, unknown>;
  questions: Record<string, DecisionQuestion>;
  provider?: DecisionProviderSelection;
  model?: string;
}) {
  const keys = yield* resolveProviderKeys();
  const provider = selectDecisionProvider(params.provider ?? keys.decisionProvider, keys);
  if (!provider) return null;

  const configuredModel =
    provider.id === 'gemini' ? keys.decisionGeminiModel : keys.decisionOpenRouterModel;

  const model = params.model?.trim() || configuredModel;
  const { url, init } = provider.request({
    state: params.state,
    questions: params.questions,
    keys,
    model,
  });
  return yield* evaluateDecision(async (signal) => {
    const response = await fetch(url, { ...init, signal });
    if (!checkDecisionResponse(response)) return null;
    const parsed = DecisionResponseSchema.safeParse(await response.json());
    if (!parsed.success) return null;
    return { provider: provider.id, model, answers: parsed.data.answers };
  });
});

export function evaluateDecision(
  evaluate: (signal: AbortSignal) => Promise<DecisionResult | null>,
) {
  return Effect.tryPromise({ try: evaluate, catch: (cause) => cause }).pipe(
    Effect.retry({
      times: 1,
      while: (error) => error instanceof TransientGatewayError,
      schedule: Schedule.spaced(200),
    }),
    Effect.timeout(DECISION_TIMEOUT_MS),
    Effect.catch(() => Effect.succeed(null)),
    Effect.withSpan('Agent.decision'),
  );
}
