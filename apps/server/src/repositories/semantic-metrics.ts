import { Effect } from 'effect';
import { query } from '../infrastructure/metadata-db.js';
export interface SemanticMetricRecord {
  id: string;
  connectionId: string;
  name: string;
  displayName: string;
  sqlExpression: string;
  tableName: string | null;
  filterClause: string | null;
  defaultDateColumn: string | null;
  format: string;
  synonyms: string[];
  description: string | null;
  updatedAt: string;
}

export interface SemanticMetricInput {
  name: string;
  displayName: string;
  sqlExpression: string;
  tableName?: string | null;
  filterClause?: string | null;
  defaultDateColumn?: string | null;
  format: string;
  synonyms: string[];
  description?: string | null;
}

export type SemanticMetricPatch = Partial<SemanticMetricInput>;

export const loadSemanticMetrics = Effect.fn('Metrics.list')(function* (connectionId: string) {
  const res = yield* query<SemanticMetricRecord>(
    `SELECT id, connection_id AS "connectionId", name, display_name AS "displayName",
            sql_expression AS "sqlExpression", table_name AS "tableName",
            filter_clause AS "filterClause", default_date_column AS "defaultDateColumn",
            format, synonyms, description, updated_at AS "updatedAt"
     FROM semantic_metrics
     WHERE connection_id = $1
     ORDER BY display_name ASC`,
    [connectionId],
  );
  return res.rows;
});

export const insertSemanticMetric = Effect.fn('Metrics.insert')(function* (
  id: string,
  connectionId: string,
  input: SemanticMetricInput,
) {
  yield* query(
    `INSERT INTO semantic_metrics (
       id, connection_id, name, display_name, sql_expression, table_name,
       filter_clause, default_date_column, format, synonyms, description
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)`,
    [
      id,
      connectionId,
      input.name,
      input.displayName,
      input.sqlExpression,
      input.tableName ?? null,
      input.filterClause ?? null,
      input.defaultDateColumn ?? null,
      input.format,
      JSON.stringify(input.synonyms),
      input.description ?? null,
    ],
  );
});

export const updateSemanticMetric = Effect.fn('Metrics.update')(function* (
  connectionId: string,
  metricId: string,
  patch: SemanticMetricPatch,
) {
  const res = yield* query(
    `UPDATE semantic_metrics
     SET name = COALESCE($3, name),
         display_name = COALESCE($4, display_name),
         sql_expression = COALESCE($5, sql_expression),
         table_name = CASE WHEN $6::boolean THEN $7 ELSE table_name END,
         filter_clause = CASE WHEN $8::boolean THEN $9 ELSE filter_clause END,
         default_date_column = CASE WHEN $10::boolean THEN $11 ELSE default_date_column END,
         format = COALESCE($12, format),
         synonyms = COALESCE($13::jsonb, synonyms),
         description = CASE WHEN $14::boolean THEN $15 ELSE description END,
         updated_at = NOW()
     WHERE connection_id = $1 AND id = $2`,
    [
      connectionId,
      metricId,
      patch.name ?? null,
      patch.displayName ?? null,
      patch.sqlExpression ?? null,
      patch.tableName !== undefined,
      patch.tableName ?? null,
      patch.filterClause !== undefined,
      patch.filterClause ?? null,
      patch.defaultDateColumn !== undefined,
      patch.defaultDateColumn ?? null,
      patch.format ?? null,
      patch.synonyms !== undefined ? JSON.stringify(patch.synonyms) : null,
      patch.description !== undefined,
      patch.description ?? null,
    ],
  );
  return (res.rowCount ?? 0) > 0;
});

export const deleteSemanticMetric = Effect.fn('Metrics.delete')(function* (
  connectionId: string,
  metricId: string,
) {
  yield* query(`DELETE FROM semantic_metrics WHERE connection_id = $1 AND id = $2`, [
    connectionId,
    metricId,
  ]);
});

export const insertSampleSemanticMetrics = Effect.fn('Metrics.seed')(function* (
  connectionId: string,
  starters: Array<SemanticMetricInput & { id: string }>,
) {
  for (const s of starters) {
    yield* query(
      `INSERT INTO semantic_metrics (
         id, connection_id, name, display_name, sql_expression, table_name,
         filter_clause, default_date_column, format, synonyms, description
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11)
       ON CONFLICT (connection_id, name) DO NOTHING`,
      [
        s.id,
        connectionId,
        s.name,
        s.displayName,
        s.sqlExpression,
        s.tableName ?? null,
        s.filterClause ?? null,
        s.defaultDateColumn ?? null,
        s.format,
        JSON.stringify(s.synonyms),
        s.description ?? null,
      ],
    );
  }
});

export function serializeMetricsForLlm(metrics: SemanticMetricRecord[]): string {
  if (metrics.length === 0) return '';
  return metrics
    .map((m) => {
      const parts = [`- **${m.displayName}** (\`${m.name}\`): \`${m.sqlExpression}\``];
      if (m.tableName) parts.push(`on \`${m.tableName}\``);
      if (m.filterClause) parts.push(`WHERE \`${m.filterClause}\``);
      if (m.defaultDateColumn) parts.push(`(date: \`${m.defaultDateColumn}\`)`);
      if (m.synonyms.length > 0) parts.push(`aliases: ${m.synonyms.join(', ')}`);
      if (m.description) parts.push(`— ${m.description}`);
      return parts.join(' ');
    })
    .join('\n');
}
