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
1. Structure/Data separation: NEVER hardcode raw query rows into components. Always bind charts and tables to dataPath "/query/rows" and single-row KPIs to {"@path": "/query/rows/0/<col>"}.
2. Available components:
   - Column: { id, component: "Column", children: string[], gap?: "sm"|"md"|"lg" }
   - Row: { id, component: "Row", children: string[], gap?: "sm"|"md", justify?: "start"|"between" }
   - Grid: { id, component: "Grid", children: string[], columns: 1|2|3|4, gap?: "sm"|"md" }
   - Card: { id, component: "Card", title?, subtitle?, badge?, children: string[] }
   - Tabs: { id, component: "Tabs", defaultTabId?, tabs: [{ id, label, childId }] }
   - KpiGrid: { id, component: "KpiGrid", children: string[], columns?: 2|3|4 }
   - KpiCard: { id, component: "KpiCard", label, value: number|string|{"@path":...}, format?: "currency"|"currency_cents"|"number"|"compact"|"percent"|"text", hint?, sparklinePath?, sparklineKey? }
   - Chart: { id, component: "Chart", chartType: "bar"|"stacked_bar"|"horizontal_bar"|"stacked_horizontal_bar"|"line"|"area"|"stacked_area"|"pie"|"donut"|"scatter"|"composed", title?, subtitle?, dataPath: "/query/rows", xKey, series: [{ key, label, type?, format? }], xFormat?, yFormat?, height?: 280, showLegend?, showGrid?, clickAction?: { name: "drill_down", context: { dimension: "<xKey>" } } }
   - DataTable: { id, component: "DataTable", title?, subtitle?, dataPath: "/query/rows", columns: [{ key, label, format?, align?: "left"|"right" }], pageSize?: 10, searchable?: true, exportable?: true }
   - SqlInspector: { id, component: "SqlInspector", title?: "SQL Query", sql: {"@path": "/meta/sql"}, executionMs: {"@path": "/query/executionMs"}, rowCount: {"@path": "/query/rowCount"}, truncated: {"@path": "/query/truncated"}, defaultOpen: false }
   - FollowUpChips: { id, component: "FollowUpChips", title?: "Explore further", items: [{ label, prompt }] }
   - Alert: { id, component: "Alert", title, message, variant?: "info"|"warning"|"success" }
   - EmptyState: { id, component: "EmptyState", title, description? }
3. Always include a "root" Column component, reference valid child IDs only, avoid cycles, and include a SqlInspector component.
4. For multi-metric time series use Chart ("line" or "area"); for ranked categories use "horizontal_bar" or "bar"; for <=6 share-of-total slices use "pie" or "donut"; for detailed records include a DataTable.
5. For "currency_cents" columns (suffix _cents), use format "currency_cents" so values display in USD cleanly. For USD columns (_usd), use "currency".
6. When privacy mode is Schema-Only, NEVER invent numeric values not provided in summary stats—always bind KPIs using "@path" or provided stats.`;
}
