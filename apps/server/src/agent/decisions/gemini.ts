import { env } from '../../env.js';
import { DecisionResponseSchema, type DecisionProvider, type DecisionQuestion } from './types.js';

const GEMINI_DECISIONS_URL = 'https://generativelanguage.googleapis.com/v1beta/decisions';

function toGeminiQuestions(questions: Record<string, DecisionQuestion>) {
  return Object.fromEntries(
    Object.entries(questions).map(([id, q]) => {
      switch (q.type) {
        case 'noul':
          return [id, { type: 'noul', instructions: q.instructions }];
        case 'choice':
          return [id, { type: 'choice', instructions: q.instructions, options: q.options }];
      }
    }),
  );
}

/** Google Gemini Decisions API adapter (`gemini-decision-2` / `gemini-decision-1`). */
export const geminiDecisionProvider: DecisionProvider = {
  id: 'gemini',
  label: 'Gemini Decisions API',

  isAvailable(keys) {
    return Boolean(keys.geminiKey);
  },

  async evaluate({ state, questions, keys, model, signal }) {
    const resolvedModel = model || env.decisionGeminiModel;
    const res = await fetch(GEMINI_DECISIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': keys.geminiKey,
      },
      body: JSON.stringify({
        model: resolvedModel,
        input: [{ type: 'text', text: JSON.stringify(state) }],
        questions: toGeminiQuestions(questions),
      }),
      signal,
    });
    if (!res.ok) return null;

    const parsed = DecisionResponseSchema.safeParse(await res.json());
    if (!parsed.success) return null;

    return {
      provider: 'gemini',
      model: resolvedModel,
      answers: parsed.data.answers,
    };
  },
};
