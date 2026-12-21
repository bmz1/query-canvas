import type { DecisionProvider, DecisionQuestion } from './types.js';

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

  request({ state, questions, keys, model }) {
    return {
      url: OPENROUTER_DECISIONS_URL,
      init: {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${keys.openRouterKey}`,
        },
        body: JSON.stringify({
          model,
          state,
          questions: toOpenRouterQuestions(questions),
        }),
      },
    };
  },
};
