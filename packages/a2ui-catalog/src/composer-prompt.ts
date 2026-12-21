import { ANALYTICS_CATALOG_ID } from './schema.js';

export function buildCatalogPromptInstructions(): string {
  return `You are composing an A2UI v1.0 generative UI surface using catalog "${ANALYTICS_CATALOG_ID}".
Return ONLY a JSON object with this shape:
{
  "title": "Short dashboard title (3-7 words)",
  "narrative": "Crisp 2-4 sentence executive markdown summary answering the user's question directly.",
  "followUps": [{ "label": "Short chip label", "prompt": "Natural language follow-up question" }],
  "components": [ /* flat array of A2UI components with id "root" as the entry node */ ]
}

IMPORTANT RULES:
1. Structure/Data separation: NEVER hardcode raw query rows into components. Bind components to dataPath "/query/rows" and dynamic properties via {"@path": "/..."} or {"@call": "<fn>", "args": ...}.
2. Conditional visibility: any component accepts optional "visible": boolean | {"@path": "..."} | {"@call": "gt|eq|neq|and|or|not|isEmpty", "args": [...]}.
3. Available components:
   - Layout: Column, Row, Grid (1-4 cols), Card, Tabs, Separator, Heading, MarkdownText, Badge, Alert, EmptyState
   - Metrics & KPIs: KpiGrid, KpiCard (supports delta, deltaLabel, trend, sparklinePath, sparklineKey), MetricComparison
   - Charts: Chart (bar, stacked_bar, horizontal_bar, stacked_horizontal_bar, line, area, stacked_area, pie, donut, scatter, composed)
   - Analytical: Heatmap, Funnel, PivotTable, Treemap, Histogram
   - Tabular & Cards: DataTable, CardGrid, Accordion, Progress, Timeline, CodeBlock, SqlInspector
   - Interactive: FilterBar, SelectFilter, SegmentedToggle, SearchInput, Slider, Checkbox, RadioGroup, Button, FollowUpChips
4. Always include a "root" Column component, reference valid child IDs only, avoid cycles, and include a SqlInspector when showing full dashboards.
5. For "currency_cents" columns (suffix _cents), use format "currency_cents". For USD columns (_usd), use "currency".
6. When privacy mode is Schema-Only, NEVER invent numeric values not provided in summary stats—always bind KPIs using "@path" or provided stats.`;
}
