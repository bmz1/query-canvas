import type { StorageFailure } from '../db.js';
import type { ProviderService } from '../llm/providers.js';
import { Effect } from 'effect';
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
  chosenRepresentation?: string;
  hasExplicitOverride?: boolean;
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

const CHART_REPS = new Set<string>([
  'bar',
  'stacked_bar',
  'horizontal_bar',
  'stacked_horizontal_bar',
  'line',
  'area',
  'stacked_area',
  'pie',
  'donut',
]);

const SPECIAL_BLOCK_REPS = new Set<string>([
  'kpi',
  'table',
  'heatmap',
  'pivot',
  'funnel',
  'treemap',
  'histogram',
]);

const BEST_REPRESENTATION_OPTIONS = [
  'kpi',
  'stacked_bar',
  'bar',
  'horizontal_bar',
  'stacked_horizontal_bar',
  'line',
  'area',
  'stacked_area',
  'pie',
  'donut',
  'heatmap',
  'pivot',
  'funnel',
  'treemap',
  'histogram',
  'table',
] as const;

const BEST_REPRESENTATION_DESCRIPTIONS: Record<string, string> = {
  kpi: 'Single summary row (rowCount === 1) or single headline metric/aggregate scalar.',
  stacked_bar:
    'Categorical comparison across TWO low-cardinality dimensions (e.g. region x segment, plan x status) with duplicate x-values, or breaking totals down into stacked parts.',
  bar: 'Single categorical dimension (<=10 distinct values) compared against numeric metric(s).',
  horizontal_bar: 'Ranked categorical list (>8-10 items or long text labels) comparing one metric.',
  stacked_horizontal_bar: 'Ranked categories (>8 items) broken down by a second dimension.',
  line: 'Time-series trend over dates with multiple metrics or continuous change over time.',
  area: 'Single-metric time-series trend emphasizing magnitude/volume over dates.',
  stacked_area: 'Time-series trend broken down across a second categorical dimension over dates.',
  pie: 'Simple share-of-total composition across 2-6 mutually exclusive categories.',
  donut: 'Modern share-of-total composition across 2-6 categories summing to a meaningful whole.',
  heatmap:
    '2D matrix intensity grid (two dimensions + one metric, e.g. cohort retention or hour x day).',
  pivot:
    'Cross-tab matrix table with exact row and column totals when exact numbers in both axes matter most.',
  funnel: 'Ordered sequential conversion stages showing stage-by-stage drop-off.',
  treemap: 'Part-to-whole proportional composition with >6 hierarchical or categorical items.',
  histogram: 'Distribution of a single numeric column across many rows (rowCount >= 12).',
  table:
    'Raw record lookups, lists of entities (names/emails/IDs), or high-cardinality text rows where plotting adds noise.',
};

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
      'Did the user explicitly ask for KPI, stat, or summary cards (or did the query return a single summary row with rowCount === 1)?',
  },
  show_chart: {
    type: 'noul',
    instructions:
      'Did the user explicitly ask for a chart, graph, or plot (respecting negations like "no chart" or "instead of a chart")?',
  },
  show_table: {
    type: 'noul',
    instructions:
      'Did the user explicitly ask for a data table, list, or raw rows (respecting negations like "no table" or "instead of a table")?',
  },
  show_cards: {
    type: 'noul',
    instructions:
      'Did the user explicitly ask for records rendered as a card grid / cards view (distinct from KPI headline metrics)?',
  },
  show_accordion: {
    type: 'noul',
    instructions:
      'Did the user explicitly ask for a collapsible accordion, expandable list, or FAQ-style layout?',
  },
  show_progress: {
    type: 'noul',
    instructions:
      'Did the user explicitly ask for progress bars, utilization bars, or goal completion bars?',
  },
  show_slider: {
    type: 'noul',
    instructions:
      'Did the user explicitly ask for an interactive slider, range slider, or threshold filter?',
  },
  show_heatmap: {
    type: 'noul',
    instructions:
      'Did the user explicitly ask for a heatmap, cohort matrix, or color-shaded 2D grid visualization?',
  },
  show_funnel: {
    type: 'noul',
    instructions:
      'Did the user explicitly ask for a funnel chart, conversion funnel, or stage-by-stage drop-off view?',
  },
  show_pivot: {
    type: 'noul',
    instructions:
      'Did the user explicitly ask for a pivot table, cross-tab, or matrix table with totals?',
  },
  show_treemap: {
    type: 'noul',
    instructions: 'Did the user explicitly ask for a treemap visualization?',
  },
  show_histogram: {
    type: 'noul',
    instructions:
      'Did the user explicitly ask for a histogram or numeric distribution buckets chart?',
  },
  show_comparison: {
    type: 'noul',
    instructions:
      'Did the user explicitly ask for a side-by-side period comparison card (current vs previous)?',
  },
  chart_type: {
    type: 'choice',
    instructions:
      'ONLY if the user explicitly named a chart type, select it (respecting negations like "instead of a pie chart, show a bar chart" -> "bar"). Pick "auto" if the user did not explicitly name a chart type.',
    options: [...CHART_CHOICES],
    optionDescriptions: {
      bar: 'User explicitly asked for a bar chart.',
      stacked_bar: 'User explicitly asked for a stacked bar chart.',
      horizontal_bar: 'User explicitly asked for a horizontal bar chart.',
      stacked_horizontal_bar: 'User explicitly asked for a stacked horizontal bar chart.',
      line: 'User explicitly asked for a line chart.',
      area: 'User explicitly asked for an area chart.',
      stacked_area: 'User explicitly asked for a stacked area chart.',
      pie: 'User explicitly asked for a pie chart.',
      donut: 'User explicitly asked for a donut/doughnut chart.',
      auto: 'User did not explicitly specify a chart type.',
    },
  },
  best_representation: {
    type: 'choice',
    instructions:
      'As an expert data visualization designer, pick the SINGLE best visualization or component to represent the asked metric(s) given the userPrompt, rowCount, and columns metadata (semanticType, format, distinctCount). Prefer visual comparisons (stacked_bar for 2 categorical dimensions + metric, bar for 1 dimension + metric, line/area/stacked_area for dates, donut for <=6 shares) over plain tables unless the user is asking for raw record lookups or entity lists.',
    options: [...BEST_REPRESENTATION_OPTIONS],
    optionDescriptions: BEST_REPRESENTATION_DESCRIPTIONS,
  },
};

const BLOCK_THRESHOLD = 0.6;
const BEST_REP_MIN_CONFIDENCE = 0.4;

function isChartHint(val: string | undefined): val is Exclude<ChartHint, 'none'> {
  return Boolean(val && CHART_REPS.has(val));
}

/**
 * Resolve the best A2UI component(s) and chart type using a single-pass decision model
 * (Gemini Decision 2 or OpenRouter TypeSafe Jev).
 *
 * Only non-sensitive query metadata (column names, types, formats, distinctCount, rowCount)
 * is passed — zero raw database rows ever leave the server.
 */
export const resolveSurfacePresentation = Effect.fn('Presentation.resolve')(function* (params: {
  userPrompt: string;
  rowCount: number;
  columns?: Array<{ name: string; semanticType: string; format: string; distinctCount?: number }>;
  modelChartHint?: ChartHint;
  modelViewMode?: ViewMode;
  modelComponents?: SurfaceBlock[];
}): Effect.fn.Return<SurfacePresentationPlan, StorageFailure, ProviderService> {
  const { userPrompt, rowCount, columns, modelChartHint, modelViewMode, modelComponents } = params;

  const decision = yield* runDecisionModel({
    state: {
      userPrompt,
      rowCount,
      columns: columns ?? [],
    },
    questions: PRESENTATION_QUESTIONS,
  });

  if (decision) {
    const a = decision.answers;
    const decidedBy = `${decision.provider}:${decision.model}`;
    const wantsFullDashboard = getNoulProbability(a, 'wants_dashboard') >= BLOCK_THRESHOLD;
    const explicitChartRaw = getChoiceValue(a, 'chart_type', 0.5);
    const explicitChart =
      explicitChartRaw && explicitChartRaw !== 'auto' && isChartHint(explicitChartRaw)
        ? explicitChartRaw
        : undefined;

    const bestRepRaw = getChoiceValue(a, 'best_representation', BEST_REP_MIN_CONFIDENCE);
    const bestChart = isChartHint(bestRepRaw) ? bestRepRaw : undefined;
    const decidedChartHint = explicitChart ?? bestChart ?? modelChartHint;

    if (wantsFullDashboard) {
      return {
        wantsFullDashboard: true,
        includeBlocks: ['sql', 'kpi', 'chart', 'table', 'followUps'],
        chartHint: decidedChartHint,
        viewMode: 'dashboard',
        decidedBy,
        chosenRepresentation: `dashboard (${decidedChartHint ?? 'auto'})`,
        hasExplicitOverride: true,
      };
    }

    const explicitBlocks: SurfaceBlock[] = [];
    if (getNoulProbability(a, 'show_sql') >= BLOCK_THRESHOLD) explicitBlocks.push('sql');
    if (getNoulProbability(a, 'show_slider') >= BLOCK_THRESHOLD) explicitBlocks.push('slider');
    if (getNoulProbability(a, 'show_kpi') >= BLOCK_THRESHOLD) explicitBlocks.push('kpi');
    if (getNoulProbability(a, 'show_cards') >= BLOCK_THRESHOLD) explicitBlocks.push('cards');
    if (getNoulProbability(a, 'show_accordion') >= BLOCK_THRESHOLD)
      explicitBlocks.push('accordion');
    if (getNoulProbability(a, 'show_progress') >= BLOCK_THRESHOLD) explicitBlocks.push('progress');
    if (getNoulProbability(a, 'show_heatmap') >= BLOCK_THRESHOLD) explicitBlocks.push('heatmap');
    if (getNoulProbability(a, 'show_funnel') >= BLOCK_THRESHOLD) explicitBlocks.push('funnel');
    if (getNoulProbability(a, 'show_pivot') >= BLOCK_THRESHOLD) explicitBlocks.push('pivot');
    if (getNoulProbability(a, 'show_treemap') >= BLOCK_THRESHOLD) explicitBlocks.push('treemap');
    if (getNoulProbability(a, 'show_histogram') >= BLOCK_THRESHOLD)
      explicitBlocks.push('histogram');
    if (getNoulProbability(a, 'show_comparison') >= BLOCK_THRESHOLD)
      explicitBlocks.push('comparison');
    if (getNoulProbability(a, 'show_chart') >= BLOCK_THRESHOLD || explicitChart) {
      if (!explicitBlocks.includes('chart')) explicitBlocks.push('chart');
    }
    if (getNoulProbability(a, 'show_table') >= BLOCK_THRESHOLD) explicitBlocks.push('table');

    if (explicitBlocks.length > 0) {
      return {
        wantsFullDashboard: false,
        includeBlocks: explicitBlocks,
        chartHint: decidedChartHint,
        viewMode: modelViewMode && modelViewMode !== 'dashboard' ? modelViewMode : 'custom',
        decidedBy,
        chosenRepresentation: explicitChart ?? explicitBlocks.join(' + '),
        hasExplicitOverride: true,
      };
    }

    // No explicit block requested — let the decision model's best_representation choose!
    if (bestChart) {
      return {
        wantsFullDashboard: false,
        includeBlocks: ['chart'],
        chartHint: bestChart,
        viewMode: 'chart_only',
        decidedBy,
        chosenRepresentation: bestChart,
        hasExplicitOverride: false,
      };
    }
    if (bestRepRaw && SPECIAL_BLOCK_REPS.has(bestRepRaw)) {
      const block = bestRepRaw as SurfaceBlock;
      return {
        wantsFullDashboard: false,
        includeBlocks: [block],
        chartHint: undefined,
        viewMode: 'custom',
        decidedBy,
        chosenRepresentation: block,
        hasExplicitOverride: false,
      };
    }

    return {
      wantsFullDashboard: false,
      includeBlocks: modelComponents,
      chartHint: decidedChartHint,
      viewMode: modelViewMode && modelViewMode !== 'dashboard' ? modelViewMode : 'custom',
      decidedBy,
      chosenRepresentation: modelComponents?.join(' + ') ?? 'default',
      hasExplicitOverride: false,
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
    chosenRepresentation: modelChartHint ?? fallbackBlocks?.join(' + ') ?? 'default',
    hasExplicitOverride: Boolean(wantsFullDashboard || modelChartHint || fallbackBlocks?.length),
  };
});
