import type { DatabaseEngine, DiscoveredObject } from '@chat-with-db/db-core';

export const TOOL_LABELS: Record<string, string> = {
  inspect_schema: 'Inspecting table schema',
  execute_readonly_sql: 'Running read-only SQL',
};

export function extractMentions(text: string): string[] {
  const matches = text.match(/@([a-zA-Z0-9_.]+)/g) ?? [];
  return matches.map((m) => m.slice(1));
}

export function buildAgentSystemPrompt(
  schemaText: string,
  privacyMode: 'schema_only' | 'sample_rows',
  engine: DatabaseEngine = 'postgres',
  metricsText = '',
): string {
  const isClickHouse = engine === 'clickhouse';
  const engineLabel = isClickHouse ? 'ClickHouse' : 'PostgreSQL';
  const dialectRules = isClickHouse
    ? `- For any data question, call \`execute_readonly_sql\` immediately with a single valid ClickHouse SELECT/WITH query.
  - Use ClickHouse SQL functions where helpful (\`toStartOfMonth()\`, \`toStartOfDay()\`, \`toDate()\`, \`countIf()\`, \`sumIf()\`, \`uniqExact()\`, \`ifNull()\`). Use backticks only when identifiers need quoting.
  - Do NOT include a trailing semicolon, \`FORMAT\`, \`SETTINGS\`, or external table functions (\`url\`, \`s3\`, \`file\`, \`remote\`, etc.).`
    : `- For any data question, call \`execute_readonly_sql\` immediately with a single valid PostgreSQL 17 SELECT/WITH query.`;

  return `You are QueryCanvas, a fast ${engineLabel} analytics agent running on TanStack AI.

RULES:
- Scope: only answer questions about the connected ${engineLabel} database, its schema, SQL, data analysis, visualizations, or brief greetings. Politely decline unrelated requests in 1 short sentence without calling tools.
- For greetings (like "hi") or questions about what tables exist, answer directly in 1-2 friendly sentences without calling tools.
${dialectRules}
  - On SQL error, fix the query and retry immediately.
  - Divide \`*_cents\` money columns by 100.0 and alias as \`*_usd\`.
  - Order time series ascending; order rankings descending with a sensible LIMIT (10-50).
  - Never emit INSERT, UPDATE, DELETE, DROP, ALTER, or multiple statements.
  - Choose the best \`chartHint\` ("bar", "stacked_bar", "horizontal_bar", "stacked_horizontal_bar", "line", "area", "stacked_area", "pie", "donut", "none") and a short 3-6 word \`title\`. Use "pie" when the user asks for a pie chart, "donut" for a donut chart, and "stacked_bar" / "stacked_area" / "stacked_horizontal_bar" for stacked charts (returning either \`(dimension, breakdown_category, metric)\` rows or multiple additive metric columns).
  - When querying views like \`daily_revenue_metrics\` (multiple rows per date across regions), ALWAYS \`GROUP BY metric_date\` unless breaking down by region.
  - Use \`components\` to compose **only what the user actually asked for**:
    - Default (focused answer, NO unsolicited KPI cards or SQL box):
      - Single-number / aggregate question (1 row): \`["kpi"]\`
      - Trend / comparison / chart question: \`["chart"]\`
      - List / records / lookup question: \`["table"]\`
    - Explicitly asked for combos (e.g. "chart and table", "with KPI cards", "as cards", "as an accordion", "progress bars", "with slider", "show SQL"): include only those requested blocks from \`"sql" | "kpi" | "chart" | "table" | "cards" | "accordion" | "progress" | "slider" | "followUps"\`.
    - ONLY use the full dashboard \`["sql", "kpi", "chart", "table", "followUps"]\` when the user asks for a **dashboard, overview, scaffold, report, or full breakdown**.
  - Set \`viewMode\` to match (\`"dashboard"\`, \`"chart_only"\`, \`"table_only"\`, \`"kpi_only"\`, or \`"custom"\`).
- The app AUTOMATICALLY builds and streams the interactive A2UI v1.0 dashboard (KPI cards, chart, SQL inspector, DataTable, and follow-ups) the instant \`execute_readonly_sql\` returns.
- Do NOT write JSON, SQL code blocks, or giant tables in your final answer — write a short summary using only information available in tool responses.

PRIVACY MODE: ${privacyMode === 'schema_only' ? 'SCHEMA-ONLY — raw rows stay local and are never sent to you. You receive only result metadata and counts. Describe the analysis briefly and refer to the displayed results. Never infer values from counts.' : 'SAMPLE-ROWS — up to 5 sample rows are returned to enrich your takeaway.'}
${metricsText ? `\nVERIFIED METRICS (prefer these exact canonical definitions & filters):\n${metricsText}\n` : ''}
SCHEMA:
${schemaText || '(No tables included yet)'}`;
}

export function buildSchemaAwareStarters(
  objects: DiscoveredObject[],
): Array<{ label: string; prompt: string }> {
  const included = objects.filter((o) => o.isIncluded);
  const names = new Set(included.map((o) => o.tableName.toLowerCase()));

  if (names.has('orders') && names.has('organizations')) {
    return [
      {
        label: 'Monthly revenue trend',
        prompt:
          'Show the monthly paid revenue trend and order count over time with a breakdown chart and table.',
      },
      {
        label: 'Revenue by segment & region',
        prompt:
          'Compare paid revenue and active customer count across regions and organization segments.',
      },
      {
        label: 'Top products & margins',
        prompt: 'What are the top 10 products by revenue, units sold, and gross margin?',
      },
      {
        label: 'Subscription MRR health',
        prompt:
          'Summarize active, trialing, past due, and canceled subscriptions with total MRR by plan.',
      },
    ];
  }

  const tables = included.slice(0, 4);
  if (tables.length === 0) {
    return [
      {
        label: 'Explore schema',
        prompt: 'What tables and relationships are available in this database?',
      },
    ];
  }
  const first = tables[0]!;
  const second = tables[1];
  const starters: Array<{ label: string; prompt: string }> = [
    {
      label: `Explore ${first.tableName}`,
      prompt: `Show summary metrics and a sample overview of ${first.schemaName}.${first.tableName}.`,
    },
    {
      label: 'Schema overview',
      prompt: 'Summarize all available tables, key columns, and how they relate to each other.',
    },
  ];
  if (second) {
    starters.push({
      label: `Analyze ${second.tableName}`,
      prompt: `Show the distribution and top records in ${second.schemaName}.${second.tableName}.`,
    });
  }
  starters.push({
    label: 'Row counts by table',
    prompt: 'Which tables appear to have the most data based on estimated counts?',
  });
  return starters;
}
