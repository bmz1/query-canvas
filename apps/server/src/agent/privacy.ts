import type { DiscoveredObject, QueryExecutionResult } from '@chat-with-db/db-core';
import type { StoredConnectionRow } from '../db.js';

type PrivacyMode = StoredConnectionRow['privacy_mode'];

// Use one curated projection for both the system prompt and explicit inspect_schema calls.
// Even in sample mode only executed query results, never discovery profiles, are sampled.
export function modelSchema(objects: DiscoveredObject[]): DiscoveredObject[] {
  const included = objects.filter((o) => o.isIncluded);
  const visible = new Set(
    included.flatMap((o) =>
      o.columns
        .filter((c) => c.isIncluded)
        .map((c) => `${o.schemaName}.${o.tableName}.${c.columnName}`),
    ),
  );
  return included.map((o) => ({
    ...o,
    columns: o.columns
      .filter((c) => c.isIncluded)
      .map((c) => ({
        ...c,
        sampleValues: null,
        fkTarget: c.fkTarget && visible.has(c.fkTarget) ? c.fkTarget : null,
      })),
  }));
}

export function modelQueryResult(result: QueryExecutionResult, privacyMode: PrivacyMode) {
  const { rowCount, truncated, executionMs, tables, columns } = result;
  const metadata = { rowCount, truncated, executionMs, tables, privacyMode };
  if (privacyMode === 'sample_rows') {
    return { ...metadata, columns, sampleRows: result.rows.slice(0, 5) };
  }
  // Even an aggregate (e.g. MIN, MAX or the sum of a single row) can be a raw value.
  return {
    ...metadata,
    columns: columns.map(({ name, semanticType, format, nullCount, distinctCount }) => ({
      name,
      semanticType,
      format,
      nullCount,
      distinctCount,
    })),
  };
}

// A selected chart value or arbitrary UI action context may contain raw result cells.
export function actionPrompt(
  privacyMode: PrivacyMode,
  name: string,
  context: Record<string, unknown>,
): string | null {
  if (name === 'follow_up' && typeof context.prompt === 'string') return context.prompt;
  if (privacyMode !== 'sample_rows') return null;
  if (name === 'drill_down') {
    const dim = typeof context.dimension === 'string' ? context.dimension : 'category';
    const val = context.value !== undefined ? String(context.value) : '';
    return val
      ? `Drill down into records where ${dim} = "${val}". Show key KPIs, trend or breakdown, and top rows.`
      : `Break down the previous result further by ${dim}.`;
  }
  return `User triggered UI action "${name}" with context ${JSON.stringify(context)}. Update the view accordingly.`;
}
