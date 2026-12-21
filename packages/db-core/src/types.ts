export type DatabaseEngine = 'postgres' | 'clickhouse';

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
  engine?: DatabaseEngine;
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
  sslMode: 'disable' | 'require' | 'verify-full';
}

export type DatabaseConnectionConfig = PostgresConnectionConfig;

export interface SchemaDiff {
  addedObjects: string[];
  removedObjects: string[];
  addedColumns: Array<{ object: string; column: string; dataType: string }>;
  removedColumns: Array<{ object: string; column: string }>;
  changedColumns: Array<{ object: string; column: string; from: string; to: string }>;
}

export function quoteIdent(identifier: string, engine: DatabaseEngine = 'postgres'): string {
  if (engine === 'clickhouse') {
    return `\`${identifier.replace(/`/g, '``')}\``;
  }
  return `"${identifier.replace(/"/g, '""')}"`;
}

function parseSslMode(param: string | null, defaultMode: PostgresConnectionConfig['sslMode']) {
  switch (param) {
    case 'disable':
    case 'false':
    case '0':
      return 'disable';
    case 'require':
      return 'require';
    case 'verify-full':
    case 'true':
    case '1':
      return 'verify-full';
    default:
      return defaultMode;
  }
}

export function parsePostgresUri(uri: string): Partial<PostgresConnectionConfig> {
  const parsed = new URL(uri.trim());
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('Connection URI must start with postgres:// or postgresql://');
  }
  return {
    engine: 'postgres',
    host: parsed.hostname || 'localhost',
    port: parsed.port ? Number(parsed.port) : 5432,
    database: decodeURIComponent(parsed.pathname.replace(/^\//, '')),
    username: decodeURIComponent(parsed.username),
    password: decodeURIComponent(parsed.password),
    sslMode: parseSslMode(parsed.searchParams.get('sslmode'), 'disable'),
  };
}

export function parseConnectionUri(uri: string): Partial<DatabaseConnectionConfig> {
  const parsed = new URL(uri.trim());
  if (parsed.protocol === 'postgres:' || parsed.protocol === 'postgresql:') {
    return parsePostgresUri(uri);
  }
  if (
    parsed.protocol === 'clickhouse:' ||
    parsed.protocol === 'clickhouses:' ||
    parsed.protocol === 'http:' ||
    parsed.protocol === 'https:'
  ) {
    const isSecureProtocol = parsed.protocol === 'clickhouses:' || parsed.protocol === 'https:';
    const secureParam =
      parsed.searchParams.get('secure') ??
      parsed.searchParams.get('ssl') ??
      parsed.searchParams.get('sslmode');
    const sslMode = parseSslMode(secureParam, isSecureProtocol ? 'verify-full' : 'disable');
    const defaultPort = sslMode === 'disable' ? 8123 : 8443;
    return {
      engine: 'clickhouse',
      host: parsed.hostname || 'localhost',
      port: parsed.port ? Number(parsed.port) : defaultPort,
      database: decodeURIComponent(parsed.pathname.replace(/^\//, '')) || 'default',
      username: decodeURIComponent(parsed.username) || 'default',
      password: decodeURIComponent(parsed.password),
      sslMode,
    };
  }
  throw new Error(
    'Connection URI must start with postgres://, postgresql://, clickhouse://, clickhouses://, http://, or https://',
  );
}
