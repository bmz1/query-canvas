import type { StorageFailure } from '../db.js';
import type { ProviderService } from '../llm/providers.js';
import { Effect } from 'effect';
import {
  getChoiceValue,
  getNoulProbability,
  runDecisionModel,
  type DecisionQuestion,
} from './decisions/index.js';

export type QueryRoute =
  | 'greeting'
  | 'schema_question'
  | 'sql_analytics'
  | 'restyle_last_surface'
  | 'off_topic';

export interface QueryRoutingDecision {
  route: QueryRoute;
  decidedBy: string;
}

const ROUTE_CHOICES: QueryRoute[] = [
  'greeting',
  'schema_question',
  'sql_analytics',
  'restyle_last_surface',
  'off_topic',
];

const ROUTING_QUESTIONS: Record<string, DecisionQuestion> = {
  route: {
    type: 'choice',
    instructions:
      'Classify the user message into exactly one route based on userPrompt and hasPreviousSurface.',
    options: ROUTE_CHOICES,
    optionDescriptions: {
      greeting: 'Casual greeting, thanks, or small talk requiring no database lookup.',
      schema_question:
        'Asks what tables, columns, views, or relationships exist (no SQL data query needed).',
      restyle_last_surface:
        'Asks only to change the chart type, layout, or UI blocks of the immediately preceding query result (e.g. "make it a pie chart", "show as table instead", "add KPI cards", "show SQL") without requesting new data, filters, groupings, or time ranges. Only pick when hasPreviousSurface is true.',
      sql_analytics:
        'Requires querying the connected database for new, filtered, aggregated, or different data.',
      off_topic:
        'Clearly unrelated to the connected database, schema, SQL, analytics, charts/tables/dashboards, greetings, or QueryCanvas (e.g. weather, recipes, poems, trivia, unrelated coding help).',
    },
  },
  needs_sql: {
    type: 'noul',
    instructions:
      'Does answering this message require executing a new or modified SQL query against the connected database?',
  },
  is_off_topic: {
    type: 'noul',
    instructions:
      'Is this message clearly unrelated to databases, SQL, data analysis, changing/restyling charts/tables/KPIs/dashboards, greetings, or using QueryCanvas?',
  },
};

const MIN_ROUTE_CONFIDENCE = 0.65;

/**
 * Single-pass front-door classifier using the configured DecisionProvider
 * (Gemini Decisions API or OpenRouter TypeSafe Jev).
 *
 * Metadata only — zero raw database rows leave the server.
 * Falls back conservatively to `sql_analytics` (full TanStack AI agent loop) whenever
 * no decision model is configured, reachable, or confident.
 */
export const routeIncomingQuery = Effect.fn('Agent.classifyIntent')(function* (params: {
  userPrompt: string;
  hasPreviousSurface: boolean;
  previousSurfaceTitle?: string | null;
  previousColumns?: string[];
}): Effect.fn.Return<QueryRoutingDecision, StorageFailure, ProviderService> {
  const decision = yield* runDecisionModel({
    state: {
      userPrompt: params.userPrompt,
      hasPreviousSurface: params.hasPreviousSurface,
      previousSurfaceTitle: params.previousSurfaceTitle ?? null,
      previousColumns: params.previousColumns ?? [],
    },
    questions: ROUTING_QUESTIONS,
  });

  if (!decision) {
    return { route: 'sql_analytics', decidedBy: 'fallback' };
  }

  const chosen = getChoiceValue(decision.answers, 'route', MIN_ROUTE_CONFIDENCE);
  const needsSql = getNoulProbability(decision.answers, 'needs_sql');
  const isOffTopic = getNoulProbability(decision.answers, 'is_off_topic');
  const decidedBy = `${decision.provider}:${decision.model}`;

  // High-precision off-topic guardrail: only block when route agrees and SQL is not needed
  if (chosen === 'off_topic' && needsSql < 0.25 && isOffTopic >= 0.75) {
    return { route: 'off_topic', decidedBy };
  }

  switch (chosen) {
    case 'off_topic':
      return { route: 'sql_analytics', decidedBy };
    case 'restyle_last_surface':
      if (params.hasPreviousSurface && needsSql < 0.4) {
        return { route: 'restyle_last_surface', decidedBy };
      }
      return { route: 'sql_analytics', decidedBy };
    case 'greeting':
      if (needsSql < 0.35) {
        return { route: 'greeting', decidedBy };
      }
      return { route: 'sql_analytics', decidedBy };
    case 'schema_question':
      if (needsSql < 0.35) {
        return { route: 'schema_question', decidedBy };
      }
      return { route: 'sql_analytics', decidedBy };
    default:
      return { route: 'sql_analytics', decidedBy };
  }
});
