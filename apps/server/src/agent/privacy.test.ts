import { describe, expect, it } from 'vitest';
import {
  serializeSchemaForLlm,
  type DiscoveredObject,
  type QueryExecutionResult,
} from '@chat-with-db/db-core';
import { actionPrompt, modelQueryResult, modelSchema } from './privacy.js';

describe('model context', () => {
  it('curates the schema before prompt serialization and named tool lookup', () => {
    const table: DiscoveredObject = {
      schemaName: 'public',
      tableName: 'orders',
      isIncluded: true,
      objectType: 'table',
      estimatedRows: 100,
      comment: null,
      description: null,
      columns: [
        {
          columnName: 'status',
          dataType: 'text',
          udtName: 'text',
          isNullable: true,
          isPrimaryKey: false,
          isForeignKey: true,
          fkTarget: 'public.hidden.id',
          enumValues: null,
          sampleValues: ['sensitive'],
          comment: null,
          description: null,
          isIncluded: true,
          ordinalPosition: 1,
        },
      ],
    };
    table.columns.push({ ...table.columns[0]!, columnName: 'secret', isIncluded: false });
    const projected = modelSchema([table, { ...table, tableName: 'hidden', isIncluded: false }]);
    expect(serializeSchemaForLlm(projected).text).toContain('status');
    expect(serializeSchemaForLlm([table]).text).not.toContain('sensitive');
    expect(JSON.stringify(projected)).not.toMatch(/sensitive|secret|hidden/);
    expect(table.columns[0]?.sampleValues).toEqual(['sensitive']);
  });

  const result: QueryExecutionResult = {
    sql: 'SELECT salary FROM users',
    columns: [
      {
        name: 'salary',
        semanticType: 'number',
        format: 'number',
        distinctCount: 1,
        nullCount: 0,
        min: 98765,
        max: 98765,
        avg: 98765,
        sum: 98765,
      },
    ],
    rowCount: 1,
    rows: [{ salary: 98765 }],
    truncated: false,
    executionMs: 1,
    tables: ['users'],
  };

  it('keeps individual values out of the model even for a single row', () => {
    const projected = modelQueryResult(result, 'schema_only');
    expect(JSON.stringify(projected)).not.toContain('98765');
    expect(projected.columns[0]?.name).toBe('salary');
    expect(projected).not.toHaveProperty('sampleRows');
  });

  it('limits explicitly opted-in sampling to five result rows', () => {
    const projected = modelQueryResult(
      { ...result, rows: Array(6).fill(result.rows[0]), rowCount: 6 },
      'sample_rows',
    );
    expect(projected).toHaveProperty('sampleRows.length', 5);
  });

  it('keeps chart selection and custom action payloads local in schema-only mode', () => {
    const context = { dimension: 'status', value: 'sensitive' };
    expect(actionPrompt('schema_only', 'drill_down', context)).toBeNull();
    expect(actionPrompt('schema_only', 'custom', context)).toBeNull();
    expect(actionPrompt('sample_rows', 'drill_down', context)).toContain('sensitive');
    expect(actionPrompt('schema_only', 'follow_up', { ...context, prompt: 'Show trends' })).toBe(
      'Show trends',
    );
  });
});
