import type { DeterministicSurfaceInput, SurfaceBlock } from '@chat-with-db/a2ui-catalog';
import {
  getChoiceValue,
  getNoulProbability,
  runDecisionModel,
  type DecisionQuestion,
} from './decisions/index.js';

export type ChartHint = NonNullable<DeterministicSurfaceInput['chartHint']>;
export type ViewMode = NonNullable<DeterministicSurfaceInput['viewMode']>;

export interface SurfacePresentationPlan {
  wantsFullDashboard: boolean;
  includeBlocks?: SurfaceBlock[];
  chartHint?: ChartHint;
  viewMode: ViewMode;
  decidedBy: string;
}

const CHART_CHOICES = [
  'bar',
  'stacked_bar',
  'horizontal_bar',
  'stacked_horizontal_bar',
  'line',
  'area',
  'stacked_area',
  'pie',
  'donut',
  'auto',
] as const;

const PRESENTATION_QUESTIONS: Record<string, DecisionQuestion> = {
  wants_dashboard: {
    type: 'noul',
    instructions:
      'Did the user explicitly request a full multi-panel dashboard, scaffold, executive report, or complete overview (not just a single chart, table, or metric)?',
  },
  show_sql: {
    type: 'noul',
    instructions: 'Did the user explicitly ask to show, display, or include the SQL query?',
  },
  show_kpi: {
    type: 'noul',
    instructions:
      'Should headline KPI summary cards be rendered? Answer yes only if the user asked for KPI/stat/summary cards or if the query returned a single summary row (rowCount === 1).',
  },
  show_chart: {
    type: 'noul',
    instructions:
      'Should a chart or plot be rendered for this request? Respect negations like "no chart", "without a chart", or "instead of a chart".',
  },
  show_table: {
    type: 'noul',
    instructions:
      'Should a data table be rendered for this request? Respect negations like "no table", "without a table", or "instead of a table".',
  },
  show_cards: {
    type: 'noul',
    instructions:
      'Did the user ask for records rendered as a card grid / cards view (distinct from KPI headline metrics)?',
  },
  show_accordion: {
    type: 'noul',
    instructions:
      'Did the user ask for a collapsible accordion, expandable list, or FAQ-style layout?',
  },
  show_progress: {
    type: 'noul',
    instructions: 'Did the user ask for progress bars, utilization bars, or goal completion bars?',
  },
  show_slider: {
    type: 'noul',
    instructions: 'Did the user ask for an interactive slider, range slider, or threshold filter?',
  },
  chart_type: {
    type: 'choice',
    instructions:
      'Select the exact chart type requested by the user. Respect negations (e.g. "instead of a pie chart, show a bar chart" -> "bar"). Pick "auto" if the user did not specify a chart type.',
    options: [...CHART_CHOICES],
  },
};

const BLOCK_THRESHOLD = 0.6;

/**
 * Resolve which composable A2UI blocks and chart type to render using a single-pass
 * decision model (Gemini Decision 2 or OpenRouter TypeSafe Jev).
 *
 * Only non-sensitive query metadata (column names/types and rowCount) is passed —
 * zero raw database rows ever leave the server.
 * If no decision API is configured or reachable, trusts the main model's structured
 * tool arguments + deterministic data-shape defaults (no regex heuristics).
 */
export async function resolveSurfacePresentation(params: {
  userPrompt: string;
  rowCount: number;
  columns?: Array<{ name: string; semanticType: string; format: string }>;
  modelChartHint?: ChartHint;
  modelViewMode?: ViewMode;
  modelComponents?: SurfaceBlock[];
  signal?: AbortSignal;
}): Promise<SurfacePresentationPlan> {
  const { userPrompt, rowCount, columns, modelChartHint, modelViewMode, modelComponents, signal } =
    params;

  const decision = await runDecisionModel({
    state: {
      userPrompt,
      rowCount,
      columns: columns ?? [],
    },
    questions: PRESENTATION_QUESTIONS,
    signal,
  });

  if (decision) {
    const a = decision.answers;
    const wantsFullDashboard = getNoulProbability(a, 'wants_dashboard') >= BLOCK_THRESHOLD;
    const pickedChart = getChoiceValue(a, 'chart_type', 0.5);
    const decidedChartHint =
      pickedChart &&
      pickedChart !== 'auto' &&
      (CHART_CHOICES as readonly string[]).includes(pickedChart)
        ? (pickedChart as ChartHint)
        : modelChartHint;

    if (wantsFullDashboard) {
      return {
        wantsFullDashboard: true,
        includeBlocks: ['sql', 'kpi', 'chart', 'table', 'followUps'],
        chartHint: decidedChartHint,
        viewMode: 'dashboard',
        decidedBy: `${decision.provider}:${decision.model}`,
      };
    }

    const blocks: SurfaceBlock[] = [];
    if (getNoulProbability(a, 'show_sql') >= BLOCK_THRESHOLD) blocks.push('sql');
    if (getNoulProbability(a, 'show_slider') >= BLOCK_THRESHOLD) blocks.push('slider');
    if (getNoulProbability(a, 'show_kpi') >= BLOCK_THRESHOLD) blocks.push('kpi');
    if (getNoulProbability(a, 'show_cards') >= BLOCK_THRESHOLD) blocks.push('cards');
    if (getNoulProbability(a, 'show_accordion') >= BLOCK_THRESHOLD) blocks.push('accordion');
    if (getNoulProbability(a, 'show_progress') >= BLOCK_THRESHOLD) blocks.push('progress');
    if (getNoulProbability(a, 'show_chart') >= BLOCK_THRESHOLD) blocks.push('chart');
    if (getNoulProbability(a, 'show_table') >= BLOCK_THRESHOLD) blocks.push('table');

    return {
      wantsFullDashboard: false,
      includeBlocks: blocks.length > 0 ? blocks : modelComponents,
      chartHint: decidedChartHint,
      viewMode: modelViewMode && modelViewMode !== 'dashboard' ? modelViewMode : 'custom',
      decidedBy: `${decision.provider}:${decision.model}`,
    };
  }

  // Clean fallback: trust the main LLM's structured tool arguments + composer data-shape defaults
  const wantsFullDashboard = modelViewMode === 'dashboard';
  let fallbackBlocks: SurfaceBlock[] | undefined;
  if (wantsFullDashboard) {
    fallbackBlocks = ['sql', 'kpi', 'chart', 'table', 'followUps'];
  } else if (modelComponents && modelComponents.length > 0) {
    fallbackBlocks = modelComponents;
  }
  return {
    wantsFullDashboard,
    includeBlocks: fallbackBlocks,
    chartHint: modelChartHint,
    viewMode: wantsFullDashboard ? 'dashboard' : (modelViewMode ?? 'custom'),
    decidedBy: 'tool_args',
  };
}
