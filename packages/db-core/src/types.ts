export interface DiscoveredColumn {
  columnName: string;
  dataType: string;
  udtName: string;
  isNullable: boolean;
  isPrimaryKey: boolean;
  isForeignKey: boolean;
  fkTarget: string | null;
  enumValues: string[] | null;
  sampleValues: string[] | null;
  comment: string | null;
  description: string | null;
  isIncluded: boolean;
  ordinalPosition: number;
}

export interface DiscoveredObject {
  schemaName: string;
  tableName: string;
  objectType: 'table' | 'view' | 'matview';
  estimatedRows: number;
  comment: string | null;
  description: string | null;
  isIncluded: boolean;
  columns: DiscoveredColumn[];
}

export interface DiscoveredSchema {
  schemas: string[];
  objects: DiscoveredObject[];
  relationshipCount: number;
}

export interface PrivilegeAudit {
  isReadOnlyRole: boolean;
  isSuperuser: boolean;
  hasWritePrivileges: boolean;
  writePrivilegeDetails: string[];
  postgresVersion: string;
}

export interface PostgresConnectionConfig {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  sslMode: 'disable' | 'require' | 'verify-full';
}

export interface SchemaDiff {
  addedObjects: string[];
  removedObjects: string[];
  addedColumns: Array<{ object: string; column: string; dataType: string }>;
  removedColumns: Array<{ object: string; column: string }>;
  changedColumns: Array<{ object: string; column: string; from: string; to: string }>;
}

export function quoteIdent(identifier: string): string {
  return `"${identifier.replace(/"/g, '""')}"`;
}

export function parsePostgresUri(uri: string): Partial<PostgresConnectionConfig> {
  const parsed = new URL(uri.trim());
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('Connection URI must start with postgres:// or postgresql://');
  }
  const sslParam = parsed.searchParams.get('sslmode');
  let sslMode: PostgresConnectionConfig['sslMode'] = 'disable';
  switch (sslParam) {
    case 'require':
      sslMode = 'require';
      break;
    case 'verify-full':
      sslMode = 'verify-full';
      break;
  }
  return {
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number(parsed.port) : 5432,
    database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
    username: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    sslMode,
  };
}
