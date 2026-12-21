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

const CLICKHOUSE_FORBIDDEN_KEYWORDS = new Set([
  'insert',
  'update',
  'delete',
  'alter',
  'drop',
  'create',
  'truncate',
  'rename',
  'attach',
  'detach',
  'exchange',
  'optimize',
  'system',
  'grant',
  'revoke',
  'set',
  'settings',
  'kill',
  'undrop',
  'move',
  'check',
  'backup',
  'restore',
  'use',
]);

const CLICKHOUSE_FORBIDDEN_FUNCTIONS = new Set([
  'file',
  'url',
  's3',
  's3cluster',
  'hdfs',
  'jdbc',
  'odbc',
  'mysql',
  'postgresql',
  'sqlite',
  'mongodb',
  'mongo',
  'redis',
  'azureblobstorage',
  'gcs',
  'iceberg',
  'deltalake',
  'hudi',
  'remote',
  'remotesecure',
  'input',
  'executable',
  'executablepool',
  'sleep',
  'sleepeachrow',
]);

interface SqlToken {
  type: 'word' | 'ident' | 'punct';
  value: string;
}

function tokenizeClickHouseSql(sql: string): { tokens: SqlToken[]; hasSemicolon: boolean } {
  const tokens: SqlToken[] = [];
  let hasSemicolon = false;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i]!;
    const next = sql[i + 1];

    // Whitespace
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    // Line comments (-- or #)
    if ((ch === '-' && next === '-') || ch === '#') {
      i += 2;
      while (i < sql.length && sql[i] !== '\n') i += 1;
      continue;
    }
    // Block comments /* ... */
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < sql.length && !(sql[i] === '*' && sql[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    // Single-quoted string literal (skip contents)
    if (ch === "'") {
      i += 1;
      while (i < sql.length) {
        if (sql[i] === '\\' && i + 1 < sql.length) {
          i += 2;
          continue;
        }
        if (sql[i] === "'" && sql[i + 1] === "'") {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    // Backtick or double-quoted identifier
    if (ch === '`' || ch === '"') {
      const quote = ch;
      i += 1;
      let ident = '';
      while (i < sql.length) {
        if (sql[i] === quote && sql[i + 1] === quote) {
          ident += quote;
          i += 2;
          continue;
        }
        if (sql[i] === quote) {
          i += 1;
          break;
        }
        ident += sql[i];
        i += 1;
      }
      tokens.push({ type: 'ident', value: ident });
      continue;
    }
    if (ch === ';') {
      hasSemicolon = true;
      i += 1;
      continue;
    }
    // Bare word / keyword / identifier
    if (/[a-zA-Z_]/.test(ch)) {
      let word = ch;
      i += 1;
      while (i < sql.length && /[a-zA-Z0-9_]/.test(sql[i]!)) {
        word += sql[i];
        i += 1;
      }
      tokens.push({ type: 'word', value: word.toLowerCase() });
      continue;
    }
    tokens.push({ type: 'punct', value: ch });
    i += 1;
  }

  return { tokens, hasSemicolon };
}

/**
 * Fail-closed ClickHouse read-only validator (comments & literals stripped safely).
 * Combined at runtime with ClickHouse HTTP `readonly=1`, `max_execution_time`, and `max_result_rows`.
 */
export function validateReadOnlyClickHouseSql(rawSql: string, maxRows = 1000): SqlValidationResult {
  const trimmed = rawSql.trim().replace(/;\s*$/, '').trim();
  if (!trimmed) {
    return { valid: false, tables: [], reason: 'Query is empty.' };
  }

  const { tokens, hasSemicolon } = tokenizeClickHouseSql(trimmed);
  if (hasSemicolon) {
    return {
      valid: false,
      tables: [],
      reason: 'Only a single SQL statement is allowed (semicolons are blocked).',
    };
  }
  if (tokens.length === 0) {
    return { valid: false, tables: [], reason: 'Query is empty.' };
  }

  const root = tokens[0]!;
  if (root.type !== 'word' || (root.value !== 'select' && root.value !== 'with')) {
    return {
      valid: false,
      tables: [],
      reason: `Statement type "${root.value}" is blocked. Only read-only SELECT/WITH queries are allowed.`,
    };
  }

  const tables = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i]!;
    const prev = tokens[i - 1];
    const next = tokens[i + 1];

    if (tok.type === 'word') {
      if (
        CLICKHOUSE_FORBIDDEN_KEYWORDS.has(tok.value) &&
        prev?.value !== '.' &&
        prev?.value !== 'as'
      ) {
        return {
          valid: false,
          tables: Array.from(tables),
          reason: `Disallowed keyword "${tok.value.toUpperCase()}" found in query.`,
        };
      }
      if (
        tok.value === 'replace' &&
        next?.type === 'word' &&
        (next.value === 'table' ||
          next.value === 'view' ||
          next.value === 'dictionary' ||
          next.value === 'database')
      ) {
        return {
          valid: false,
          tables: Array.from(tables),
          reason: `Disallowed DDL statement "REPLACE ${next.value.toUpperCase()}" found in query.`,
        };
      }
      if (tok.value === 'into' && next?.type === 'word' && next.value === 'outfile') {
        return {
          valid: false,
          tables: Array.from(tables),
          reason: 'INTO OUTFILE is not allowed.',
        };
      }
      if (
        tok.value === 'format' &&
        next?.type === 'word' &&
        prev?.value !== '.' &&
        prev?.value !== 'as' &&
        prev?.value !== ',' &&
        prev?.value !== 'select'
      ) {
        return {
          valid: false,
          tables: Array.from(tables),
          reason: 'FORMAT clauses are blocked because the server enforces structured JSON output.',
        };
      }
      if (
        CLICKHOUSE_FORBIDDEN_FUNCTIONS.has(tok.value) &&
        next?.type === 'punct' &&
        next.value === '('
      ) {
        return {
          valid: false,
          tables: Array.from(tables),
          reason: `Function "${tok.value}()" is blocked for security reasons.`,
        };
      }

      if ((tok.value === 'from' || tok.value === 'join') && next) {
        if (next.type === 'word' || next.type === 'ident') {
          const maybeDot = tokens[i + 2];
          const maybeTbl = tokens[i + 3];
          if (
            maybeDot?.type === 'punct' &&
            maybeDot.value === '.' &&
            (maybeTbl?.type === 'word' || maybeTbl?.type === 'ident')
          ) {
            tables.add(`${next.value}.${maybeTbl.value}`);
          } else if (next.value !== 'select' && maybeDot?.value !== '(') {
            tables.add(next.value);
          }
        }
      }
    }
  }

  return {
    valid: true,
    sanitizedSql: `SELECT * FROM (\n${trimmed}\n) AS _chatdb_result LIMIT ${Math.max(1, Math.min(maxRows + 1, 5001))}`,
    statementType: root.value,
    tables: Array.from(tables),
  };
}
