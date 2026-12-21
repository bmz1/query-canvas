import { parse, astVisitor, type Statement } from 'pgsql-ast-parser';

const FORBIDDEN_FUNCTIONS = new Set([
  'pg_read_file',
  'pg_read_binary_file',
  'pg_ls_dir',
  'pg_stat_file',
  'pg_terminate_backend',
  'pg_cancel_backend',
  'pg_reload_conf',
  'pg_rotate_logfile',
  'pg_sleep',
  'pg_sleep_for',
  'pg_sleep_until',
  'pg_execute_server_program',
  'pg_advisory_lock',
  'set_config',
  'dblink',
  'dblink_exec',
  'dblink_connect',
  'lo_import',
  'lo_export',
  'lo_unlink',
  'query_to_xml',
  'table_to_xml',
  'database_to_xml',
  'copy',
]);

export interface SqlValidationResult {
  valid: boolean;
  sanitizedSql?: string;
  statementType?: string;
  tables: string[];
  reason?: string;
}

const WRITE_KEYWORDS = new Set([
  'insert',
  'update',
  'delete',
  'create table',
  'create index',
  'create view',
  'create materialized view',
  'create function',
  'create schema',
  'create role',
  'create type',
  'create extension',
  'alter table',
  'alter index',
  'alter view',
  'alter role',
  'alter schema',
  'drop table',
  'drop index',
  'drop view',
  'drop schema',
  'drop role',
  'truncate table',
  'grant',
  'revoke',
  'comment',
  'set',
  'begin',
  'commit',
  'rollback',
  'deallocate',
  'prepare',
  'raise',
  'do',
  'refresh materialized view',
]);

/**
 * Multi-layer AST validator ensuring only a single, pure read-only SQL query can run.
 * Combined at runtime with Postgres `BEGIN READ ONLY` + `statement_timeout`.
 */
export function validateReadOnlySql(rawSql: string, maxRows = 1000): SqlValidationResult {
  const trimmed = rawSql.trim().replace(/;\s*$/, '').trim();
  if (!trimmed) {
    return { valid: false, tables: [], reason: 'Query is empty.' };
  }

  let statements: Statement[];
  try {
    statements = parse(trimmed);
  } catch (err) {
    // Provide a readable error while staying fail-closed
    const message = err instanceof Error ? err.message : String(err);
    return {
      valid: false,
      tables: [],
      reason: `SQL parse failed: ${message.split('\n')[0]}`,
    };
  }

  if (statements.length !== 1) {
    return {
      valid: false,
      tables: [],
      reason: `Only a single SQL statement is allowed (received ${statements.length}).`,
    };
  }

  const root = statements[0]!;
  const allowedRoots = new Set([
    'select',
    'with',
    'union',
    'union all',
    'values',
    'with recursive',
  ]);
  if (!allowedRoots.has(root.type)) {
    return {
      valid: false,
      tables: [],
      reason: `Statement type "${root.type}" is blocked. Only read-only SELECT/WITH queries are allowed.`,
    };
  }

  const tables = new Set<string>();
  const violations: string[] = [];

  const visitor = astVisitor((map) => ({
    statement: (s) => {
      if (WRITE_KEYWORDS.has(s.type)) {
        violations.push(`Disallowed statement "${s.type}" found inside query.`);
      }
      if (s.type === 'select') {
        if ('into' in s && s.into) {
          violations.push('SELECT ... INTO is not allowed.');
        }
        if (s.for) {
          violations.push('Row-locking clauses (FOR UPDATE / FOR SHARE) are not allowed.');
        }
      }
      map.super().statement(s);
    },
    call: (c) => {
      const fnName = (c.function?.name ?? '').toLowerCase();
      if (FORBIDDEN_FUNCTIONS.has(fnName)) {
        violations.push(`Function "${fnName}()" is blocked for security reasons.`);
      }
      map.super().call(c);
    },
    tableRef: (t) => {
      if (t.name) {
        tables.add(t.schema ? `${t.schema}.${t.name}` : t.name);
      }
      map.super().tableRef(t);
    },
  }));

  visitor.statement(root);

  if (violations.length > 0) {
    return { valid: false, tables: Array.from(tables), reason: violations[0] };
  }

  // Wrap query with a safety LIMIT if needed while preserving inner ordering
  // Only add outer wrapper for safe upper bounding without mutating CTE/UNION syntax
  const sanitizedSql = trimmed;
  return {
    valid: true,
    sanitizedSql: `SELECT * FROM (\n${sanitizedSql}\n) AS _chatdb_result LIMIT ${Math.max(1, Math.min(maxRows + 1, 5001))}`,
    statementType: root.type,
    tables: Array.from(tables),
  };
}
