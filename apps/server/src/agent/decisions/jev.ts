import { env } from '../../env.js';
import { DecisionResponseSchema, type DecisionProvider, type DecisionQuestion } from './types.js';

const OPENROUTER_DECISIONS_URL = 'https://openrouter.ai/api/v1/decisions';

function toOpenRouterQuestions(questions: Record<string, DecisionQuestion>) {
  return Object.fromEntries(
    Object.entries(questions).map(([id, q]) => {
      switch (q.type) {
        case 'noul':
          return [id, { type: 'noul', instructions: q.instructions }];
        case 'choice': {
          // OpenRouter Decisions API requires `criteria` as a Record<optionId, description>
          const criteria = Object.fromEntries(
            q.options.map((opt) => [opt, q.optionDescriptions?.[opt] ?? opt]),
          );
          return [id, { type: 'choice', instructions: q.instructions, criteria }];
        }
      }
    }),
  );
}

/** OpenRouter Decisions API adapter for TypeSafe Jev (`typesafe/jev-latest`). */
export const jevDecisionProvider: DecisionProvider = {
  id: 'openrouter',
  label: 'TypeSafe Jev (OpenRouter)',

  isAvailable(keys) {
    return Boolean(keys.openRouterKey);
  },

  async evaluate({ state, questions, keys, model, signal }) {
    const resolvedModel = model || env.decisionOpenRouterModel;
    const res = await fetch(OPENROUTER_DECISIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${keys.openRouterKey}`,
      },
      body: JSON.stringify({
        model: resolvedModel,
        state,
        questions: toOpenRouterQuestions(questions),
      }),
      signal,
    });
    if (!res.ok) return null;

    const parsed = DecisionResponseSchema.safeParse(await res.json());
    if (!parsed.success) return null;

    return {
      provider: 'openrouter',
      model: resolvedModel,
      answers: parsed.data.answers,
    };
  },
};
