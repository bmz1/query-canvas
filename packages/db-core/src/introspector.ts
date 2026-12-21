import type pg from 'pg';
import {
  quoteIdent,
  type DiscoveredColumn,
  type DiscoveredObject,
  type DiscoveredSchema,
  type PrivilegeAudit,
  type SchemaDiff,
} from './types.js';

const SYSTEM_SCHEMAS = `('pg_catalog', 'information_schema', 'pg_toast')`;

export async function auditPrivileges(client: pg.PoolClient): Promise<PrivilegeAudit> {
  const versionRes = await client.query<{ server_version: string }>('SHOW server_version');
  const roRes = await client.query<{ default_transaction_read_only: string }>(
    'SHOW default_transaction_read_only',
  );
  const roleRes = await client.query<{
    rolsuper: boolean;
    rolcreatedb: boolean;
    rolcreaterole: boolean;
  }>(`SELECT rolsuper, rolcreatedb, rolcreaterole FROM pg_roles WHERE rolname = current_user`);
  const privRes = await client.query<{ privilege_type: string; table_count: string }>(`
    SELECT privilege_type, COUNT(*)::text AS table_count
    FROM information_schema.role_table_grants
    WHERE grantee = current_user
      AND table_schema NOT IN ${SYSTEM_SCHEMAS}
      AND privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
    GROUP BY privilege_type
    ORDER BY privilege_type
  `);

  const role = roleRes.rows[0];
  const isSuperuser = Boolean(role?.rolsuper);
  const defaultReadOnly = roRes.rows[0]?.default_transaction_read_only === 'on';
  const details = privRes.rows.map((r) => `${r.privilege_type} on ${r.table_count} table(s)`);
  if (role?.rolcreatedb) details.push('CREATEDB');
  if (role?.rolcreaterole) details.push('CREATEROLE');
  if (isSuperuser) details.push('SUPERUSER');

  const hasWritePrivileges = details.length > 0 && !defaultReadOnly;

  return {
    isReadOnlyRole: defaultReadOnly || (!isSuperuser && privRes.rows.length === 0),
    isSuperuser,
    hasWritePrivileges,
    writePrivilegeDetails: details,
    postgresVersion: versionRes.rows[0]?.server_version ?? 'unknown',
  };
}

export async function discoverSchema(
  client: pg.PoolClient,
  options: { signal?: AbortSignal; profileSamples?: boolean; maxProfileTables?: number } = {},
): Promise<DiscoveredSchema> {
  const objectsRes = await client.query<{
    schema_name: string;
    table_name: string;
    relkind: string;
    estimated_rows: string;
    table_comment: string | null;
  }>(`
    SELECT
      n.nspname AS schema_name,
      c.relname AS table_name,
      c.relkind::text AS relkind,
      GREATEST(c.reltuples::bigint, 0)::text AS estimated_rows,
      obj_description(c.oid, 'pg_class') AS table_comment
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname NOT IN ${SYSTEM_SCHEMAS}
      AND n.nspname NOT LIKE 'pg_temp_%'
      AND n.nspname NOT LIKE 'pg_toast_temp_%'
      AND c.relkind IN ('r', 'v', 'm', 'p')
    ORDER BY n.nspname, c.relname
  `);

  const columnsRes = await client.query<{
    schema_name: string;
    table_name: string;
    column_name: string;
    ordinal_position: number;
    data_type: string;
    udt_name: string;
    is_nullable: string;
    column_comment: string | null;
  }>(`
    SELECT
      c.table_schema AS schema_name,
      c.table_name,
      c.column_name,
      c.ordinal_position,
      c.data_type,
      c.udt_name,
      c.is_nullable,
      col_description(pgc.oid, c.ordinal_position) AS column_comment
    FROM information_schema.columns c
    JOIN pg_namespace n ON n.nspname = c.table_schema
    JOIN pg_class pgc ON pgc.relnamespace = n.oid AND pgc.relname = c.table_name
    WHERE c.table_schema NOT IN ${SYSTEM_SCHEMAS}
      AND c.table_schema NOT LIKE 'pg_temp_%'
    ORDER BY c.table_schema, c.table_name, c.ordinal_position
  `);

  const pkRes = await client.query<{
    schema_name: string;
    table_name: string;
    column_name: string;
  }>(`
    SELECT
      kcu.table_schema AS schema_name,
      kcu.table_name,
      kcu.column_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name
      AND tc.table_schema = kcu.table_schema
    WHERE tc.constraint_type = 'PRIMARY KEY'
      AND tc.table_schema NOT IN ${SYSTEM_SCHEMAS}
  `);

  const fkRes = await client.query<{
    schema_name: string;
    table_name: string;
    column_name: string;
    ref_schema: string;
    ref_table: string;
    ref_column: string;
  }>(`
    SELECT
      n.nspname AS schema_name,
      c.relname AS table_name,
      a.attname AS column_name,
      rn.nspname AS ref_schema,
      rc.relname AS ref_table,
      ra.attname AS ref_column
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_class rc ON rc.oid = con.confrelid
    JOIN pg_namespace rn ON rn.oid = rc.relnamespace
    JOIN unnest(con.conkey, con.confkey) AS cols(attnum, ref_attnum) ON true
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = cols.attnum
    JOIN pg_attribute ra ON ra.attrelid = rc.oid AND ra.attnum = cols.ref_attnum
    WHERE con.contype = 'f'
      AND n.nspname NOT IN ${SYSTEM_SCHEMAS}
  `);

  const enumRes = await client.query<{
    type_name: string;
    enumlabel: string;
  }>(`
    SELECT t.typname AS type_name, e.enumlabel
    FROM pg_type t
    JOIN pg_enum e ON e.enumtypid = t.oid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname NOT IN ${SYSTEM_SCHEMAS}
    ORDER BY t.typname, e.enumsortorder
  `);

  const pkSet = new Set(pkRes.rows.map((r) => `${r.schema_name}.${r.table_name}.${r.column_name}`));
  const fkMap = new Map<string, string>();
  for (const r of fkRes.rows) {
    fkMap.set(
      `${r.schema_name}.${r.table_name}.${r.column_name}`,
      `${r.ref_schema}.${r.ref_table}.${r.ref_column}`,
    );
  }

  const enumMap = new Map<string, string[]>();
  for (const r of enumRes.rows) {
    const arr = enumMap.get(r.type_name) ?? [];
    arr.push(r.enumlabel);
    enumMap.set(r.type_name, arr);
  }

  const objectMap = new Map<string, DiscoveredObject>();
  const schemasSet = new Set<string>();

  for (const row of objectsRes.rows) {
    schemasSet.add(row.schema_name);
    const key = `${row.schema_name}.${row.table_name}`;
    let objectType: DiscoveredObject['objectType'] = 'table';
    switch (row.relkind) {
      case 'v':
        objectType = 'view';
        break;
      case 'm':
        objectType = 'matview';
        break;
    }
    objectMap.set(key, {
      schemaName: row.schema_name,
      tableName: row.table_name,
      objectType,
      estimatedRows: Number(row.estimated_rows) || 0,
      comment: row.table_comment,
      description: null,
      isIncluded: true,
      columns: [],
    });
  }

  for (const col of columnsRes.rows) {
    const objKey = `${col.schema_name}.${col.table_name}`;
    const obj = objectMap.get(objKey);
    if (!obj) continue;
    const colKey = `${objKey}.${col.column_name}`;
    const fkTarget = fkMap.get(colKey) ?? null;
    const enums = col.data_type === 'USER-DEFINED' ? (enumMap.get(col.udt_name) ?? null) : null;
    const discCol: DiscoveredColumn = {
      columnName: col.column_name,
      dataType: col.data_type === 'USER-DEFINED' ? col.udt_name : col.data_type,
      udtName: col.udt_name,
      isNullable: col.is_nullable === 'YES',
      isPrimaryKey: pkSet.has(colKey),
      isForeignKey: fkTarget !== null,
      fkTarget,
      enumValues: enums,
      sampleValues: enums ? enums.slice(0, 12) : null,
      comment: col.column_comment,
      description: null,
      isIncluded: true,
      ordinalPosition: col.ordinal_position,
    };
    obj.columns.push(discCol);
  }

  const objects = Array.from(objectMap.values());

  // Optionally profile low-cardinality text columns (safe read-only sampling)
  if (options.profileSamples) {
    const maxTables = options.maxProfileTables ?? 15;
    const candidates = objects
      .filter((o) => o.objectType === 'table' && o.estimatedRows <= 50_000)
      .slice(0, maxTables);
    for (const obj of candidates) {
      const textCols = obj.columns.filter(
        (c) =>
          !c.enumValues &&
          (c.dataType === 'text' || c.dataType === 'character varying') &&
          !/(email|name|description|comment|token|password|secret|hash|address|phone|url|number)/i.test(
            c.columnName,
          ),
      );
      for (const col of textCols.slice(0, 4)) {
        try {
          await client.query('SAVEPOINT profile_column');
          const sampleRes = await client.query<{ val: string }>(
            `SELECT DISTINCT ${quoteIdent(col.columnName)}::text AS val
             FROM ${quoteIdent(obj.schemaName)}.${quoteIdent(obj.tableName)}
             WHERE ${quoteIdent(col.columnName)} IS NOT NULL
             LIMIT 13`,
          );
          if (sampleRes.rows.length > 0 && sampleRes.rows.length <= 12) {
            col.sampleValues = sampleRes.rows.map((r) => r.val);
          }
        } catch {
          options.signal?.throwIfAborted();
          // A denied sample must not leave the discovery transaction aborted.
          await client.query('ROLLBACK TO SAVEPOINT profile_column');
        }
        await client.query('RELEASE SAVEPOINT profile_column');
      }
    }
  }

  return {
    schemas: Array.from(schemasSet).sort(),
    objects,
    relationshipCount: fkRes.rows.length,
  };
}

export function diffSchemas(previous: DiscoveredObject[], next: DiscoveredObject[]): SchemaDiff {
  const prevMap = new Map(previous.map((o) => [`${o.schemaName}.${o.tableName}`, o]));
  const nextMap = new Map(next.map((o) => [`${o.schemaName}.${o.tableName}`, o]));

  const addedObjects: string[] = [];
  const removedObjects: string[] = [];
  const addedColumns: SchemaDiff['addedColumns'] = [];
  const removedColumns: SchemaDiff['removedColumns'] = [];
  const changedColumns: SchemaDiff['changedColumns'] = [];

  for (const [key, obj] of nextMap) {
    const prev = prevMap.get(key);
    if (!prev) {
      addedObjects.push(key);
      continue;
    }
    const prevCols = new Map(prev.columns.map((c) => [c.columnName, c]));
    const nextCols = new Map(obj.columns.map((c) => [c.columnName, c]));
    for (const [colName, col] of nextCols) {
      const oldCol = prevCols.get(colName);
      if (!oldCol) {
        addedColumns.push({ object: key, column: colName, dataType: col.dataType });
      } else if (oldCol.dataType !== col.dataType) {
        changedColumns.push({
          object: key,
          column: colName,
          from: oldCol.dataType,
          to: col.dataType,
        });
      }
    }
    for (const [colName] of prevCols) {
      if (!nextCols.has(colName)) {
        removedColumns.push({ object: key, column: colName });
      }
    }
  }

  for (const [key] of prevMap) {
    if (!nextMap.has(key)) {
      removedObjects.push(key);
    }
  }

  return { addedObjects, removedObjects, addedColumns, removedColumns, changedColumns };
}

/**
 * Serialize included schema objects compactly for LLM Text-to-SQL prompts.
 * Automatically prunes large schemas (>25 tables) by keyword relevance + 1-hop FK neighbors.
 */
export function serializeSchemaForLlm(
  objects: DiscoveredObject[],
  userPrompt = '',
  mentionedTables: string[] = [],
  maxTables = 25,
): { text: string; selectedTables: string[] } {
  const included = objects.filter((o) => o.isIncluded);
  let selected = included;

  if (included.length > maxTables) {
    const tokens = userPrompt
      .toLowerCase()
      .split(/[^a-z0-9_]+/)
      .filter((t) => t.length >= 3);
    const mentions = new Set(mentionedTables.map((m) => m.toLowerCase()));

    const scored = included.map((o) => {
      let score = 0;
      const full = `${o.schemaName}.${o.tableName}`.toLowerCase();
      if (mentions.has(o.tableName.toLowerCase()) || mentions.has(full)) score += 100;
      for (const t of tokens) {
        if (o.tableName.toLowerCase().includes(t)) score += 10;
        if ((o.description ?? o.comment ?? '').toLowerCase().includes(t)) score += 5;
        for (const c of o.columns) {
          if (c.isIncluded && c.columnName.toLowerCase().includes(t)) score += 3;
        }
      }
      return { obj: o, score };
    });

    scored.sort((a, b) => b.score - a.score);
    const pickedKeys = new Set(
      scored.slice(0, Math.min(18, maxTables)).map((s) => `${s.obj.schemaName}.${s.obj.tableName}`),
    );

    // Add 1-hop FK neighbors up to maxTables
    for (const obj of included) {
      if (pickedKeys.size >= maxTables) break;
      const objKey = `${obj.schemaName}.${obj.tableName}`;
      if (!pickedKeys.has(objKey)) continue;
      for (const col of obj.columns) {
        if (col.fkTarget) {
          const targetObj = col.fkTarget.split('.').slice(0, 2).join('.');
          pickedKeys.add(targetObj);
        }
      }
    }

    selected = included.filter((o) => pickedKeys.has(`${o.schemaName}.${o.tableName}`));
  }

  const lines: string[] = [];
  for (const obj of selected) {
    const label = `${obj.schemaName}.${obj.tableName}`;
    const metaParts: string[] = [obj.objectType];
    if (obj.estimatedRows > 0) metaParts.push(`~${obj.estimatedRows.toLocaleString('en-US')} rows`);
    const desc = obj.description || obj.comment;
    lines.push(`### ${label} (${metaParts.join(', ')})`);
    if (desc) lines.push(`Description: ${desc}`);
    const cols = obj.columns.filter((c) => c.isIncluded);
    for (const c of cols) {
      const flags: string[] = [];
      if (c.isPrimaryKey) flags.push('PK');
      if (c.fkTarget) flags.push(`FK -> ${c.fkTarget}`);
      if (!c.isNullable) flags.push('NOT NULL');
      if (c.enumValues?.length) flags.push(`enum[${c.enumValues.join(', ')}]`);
      const cDesc = c.description || c.comment;
      lines.push(
        `- ${c.columnName}: ${c.dataType}${flags.length ? ` (${flags.join(', ')})` : ''}${cDesc ? ` — ${cDesc}` : ''}`,
      );
    }
    lines.push('');
  }

  return {
    text: lines.join('\n').trim(),
    selectedTables: selected.map((o) => `${o.schemaName}.${o.tableName}`),
  };
}
