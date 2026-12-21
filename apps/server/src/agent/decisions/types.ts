import { z } from 'zod';

export type DecisionProviderId = 'gemini' | 'openrouter';
export type DecisionProviderSelection = 'auto' | DecisionProviderId | 'none';

export const NoulAnswerSchema = z.object({
  type: z.literal('noul'),
  noul: z.number().min(0).max(1),
  confidence: z.number().min(0).max(1).optional(),
});

export const ChoiceAnswerSchema = z.object({
  type: z.literal('choice'),
  choice: z.string(),
  probabilities: z.record(z.string(), z.number()).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

export const DecisionResponseSchema = z.object({
  answers: z.record(z.string(), z.union([NoulAnswerSchema, ChoiceAnswerSchema])),
});

export type DecisionQuestion =
  | { type: 'noul'; instructions: string }
  | {
      type: 'choice';
      instructions: string;
      options: string[];
      optionDescriptions?: Record<string, string>;
    };

export type DecisionAnswers = z.infer<typeof DecisionResponseSchema>['answers'];

export interface DecisionProviderKeys {
  geminiKey: string;
  openRouterKey: string;
}

export interface DecisionResult {
  provider: DecisionProviderId;
  model: string;
  answers: DecisionAnswers;
}

export interface DecisionRequestParams {
  state: Record<string, unknown>;
  questions: Record<string, DecisionQuestion>;
  keys: DecisionProviderKeys;
  model: string;
}

/**
 * Provider-agnostic contract for single-pass System One decision models
 * (e.g. Google Gemini Decisions API, OpenRouter TypeSafe Jev).
 */
export interface DecisionProvider {
  readonly id: DecisionProviderId;
  readonly label: string;
  isAvailable(keys: DecisionProviderKeys): boolean;
  request(params: DecisionRequestParams): { url: string; init: RequestInit };
}

export function getNoulProbability(answers: DecisionAnswers, id: string): number {
  const ans = answers[id];
  return ans?.type === 'noul' ? ans.noul : 0;
}

export function getChoiceValue(
  answers: DecisionAnswers,
  id: string,
  minConfidence = 0.5,
): string | undefined {
  const ans = answers[id];
  if (ans?.type !== 'choice') return undefined;
  if (ans.confidence !== undefined && ans.confidence < minConfidence) return undefined;
  return ans.choice;
}

// Only retry explicit transient gateway responses without a provider-directed delay.
export class TransientGatewayError extends Error {}
export function checkDecisionResponse(response: Response) {
  if (
    (response.status === 502 || response.status === 503) &&
    !response.headers.has('retry-after')
  ) {
    throw new TransientGatewayError('Decision provider temporarily unavailable');
  }
  return response.ok;
}
