import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeClickHouseRowsAndStats,
  parseConnectionUri,
  parsePostgresUri,
  quoteIdent,
  validateReadOnlyClickHouseSql,
  validateReadOnlySql,
} from './index.js';

describe('validateReadOnlySql security guardrails', () => {
  it('allows simple SELECT and WITH queries and extracts table names', () => {
    const res = validateReadOnlySql(
      'SELECT o.id, org.name FROM public.orders o JOIN organizations org ON o.organization_id = org.id',
    );
    assert.equal(res.valid, true);
    assert.ok(res.tables.includes('public.orders'));
    assert.ok(res.tables.includes('organizations'));
    assert.ok(res.sanitizedSql?.includes('LIMIT 1001'));
  });

  it('blocks DML and DDL statements', () => {
    for (const sql of [
      'DELETE FROM orders WHERE id = 1',
      'DROP TABLE orders',
      "UPDATE orders SET status = 'paid'",
      'INSERT INTO orders (id) VALUES (99)',
      'TRUNCATE TABLE users',
      'ALTER TABLE users ADD COLUMN x int',
    ]) {
      const res = validateReadOnlySql(sql);
      assert.equal(res.valid, false, `Expected blocked: ${sql}`);
    }
  });

  it('blocks multi-statement injection', () => {
    const res = validateReadOnlySql('SELECT * FROM orders; DROP TABLE orders;');
    assert.equal(res.valid, false);
  });

  it('blocks write CTEs', () => {
    const res = validateReadOnlySql(
      'WITH deleted AS (DELETE FROM refunds RETURNING *) SELECT * FROM deleted',
    );
    assert.equal(res.valid, false);
  });

  it('blocks dangerous Postgres functions', () => {
    assert.equal(validateReadOnlySql("SELECT pg_read_file('/etc/passwd')").valid, false);
    assert.equal(validateReadOnlySql('SELECT pg_sleep(100)').valid, false);
    assert.equal(validateReadOnlySql("SELECT dblink('host=evil', 'SELECT 1')").valid, false);
  });

  it('blocks SELECT INTO and FOR UPDATE', () => {
    assert.equal(validateReadOnlySql('SELECT * INTO evil_copy FROM orders').valid, false);
    assert.equal(validateReadOnlySql('SELECT * FROM orders FOR UPDATE').valid, false);
  });
});

describe('parsePostgresUri', () => {
  it('parses postgres:// URIs accurately', () => {
    const cfg = parsePostgresUri(
      'postgres://sample_ro:secret@localhost:5453/northstar_analytics?sslmode=require',
    );
    assert.equal(cfg.host, 'localhost');
    assert.equal(cfg.port, 5453);
    assert.equal(cfg.database, 'northstar_analytics');
    assert.equal(cfg.username, 'sample_ro');
    assert.equal(cfg.password, 'secret');
    assert.equal(cfg.sslMode, 'require');
  });
});

describe('ClickHouse support utilities', () => {
  it('allows valid read-only ClickHouse SELECT/WITH queries and extracts tables', () => {
    const res = validateReadOnlyClickHouseSql(`
      -- DROP TABLE events (comment should be ignored)
      WITH monthly AS (
        SELECT toStartOfMonth(event_time) AS month, countIf(status = 'paid; DROP TABLE x') AS paid_orders,
               replace(region, 'US', 'NA') AS norm_region
        FROM \`analytics\`.\`orders\`
        GROUP BY 1, 3
      )
      SELECT month, norm_region, paid_orders FROM monthly ORDER BY month ASC;
    `);
    assert.equal(res.valid, true, res.reason);
    assert.ok(res.tables.includes('analytics.orders'));
    assert.ok(res.tables.includes('monthly'));
    assert.ok(res.sanitizedSql?.includes('LIMIT 1001'));
  });

  it('blocks ClickHouse write/admin statements, FORMAT, SETTINGS, OUTFILE, and table functions', () => {
    for (const sql of [
      'INSERT INTO events VALUES (1)',
      'ALTER TABLE events DELETE WHERE id = 1',
      'DROP TABLE events',
      'CREATE TABLE x (id UInt64) ENGINE = Memory',
      'OPTIMIZE TABLE events FINAL',
      'SYSTEM FLUSH LOGS',
      'REPLACE TABLE a AS b',
      'SELECT * FROM events; DROP TABLE events',
      'SELECT * FROM events FORMAT CSV',
      'SELECT * FROM events SETTINGS readonly = 0',
      "SELECT * FROM events INTO OUTFILE '/tmp/x'",
      "SELECT * FROM url('https://evil.example/data', 'CSV')",
      "SELECT * FROM s3('s3://bucket/key', 'CSV')",
      "SELECT * FROM file('/etc/passwd', 'LineAsString')",
      "SELECT * FROM remote('other-host', 'default', 'events')",
      'SELECT sleep(5)',
    ]) {
      const res = validateReadOnlyClickHouseSql(sql);
      assert.equal(res.valid, false, `Expected blocked: ${sql}`);
    }
  });

  it('parses ClickHouse and Postgres connection URIs and quotes identifiers per engine', () => {
    const chLocal = parseConnectionUri('clickhouse://analyst:pw@localhost/telemetry');
    assert.equal(chLocal.engine, 'clickhouse');
    assert.equal(chLocal.host, 'localhost');
    assert.equal(chLocal.port, 8123);
    assert.equal(chLocal.database, 'telemetry');
    assert.equal(chLocal.username, 'analyst');
    assert.equal(chLocal.password, 'pw');
    assert.equal(chLocal.sslMode, 'disable');

    const chCloud = parseConnectionUri('clickhouses://default:secret@abc.clickhouse.cloud/prod');
    assert.equal(chCloud.engine, 'clickhouse');
    assert.equal(chCloud.port, 8443);
    assert.equal(chCloud.sslMode, 'verify-full');

    const pgCfg = parseConnectionUri('postgresql://u:p@db.internal/app');
    assert.equal(pgCfg.engine, 'postgres');
    assert.equal(pgCfg.port, 5432);

    assert.equal(quoteIdent('my"table', 'postgres'), '"my""table"');
    assert.equal(quoteIdent('my`table', 'clickhouse'), '`my``table`');
  });

  it('normalizes ClickHouse Int64/Decimal string values and Nullable/LowCardinality types', () => {
    const result = normalizeClickHouseRowsAndStats(
      [
        { name: 'metric_date', type: 'Date' },
        { name: 'region', type: 'LowCardinality(String)' },
        { name: 'orders', type: 'UInt64' },
        { name: 'revenue_usd', type: 'Nullable(Decimal(12, 2))' },
      ],
      [
        { metric_date: '2026-11-01', region: 'EMEA', orders: '120', revenue_usd: '4500.50' },
        { metric_date: '2026-11-02', region: 'NA', orders: '80', revenue_usd: '2500.25' },
      ],
    );
    assert.equal(result.rows[0]!.orders, 120);
    assert.equal(result.rows[0]!.revenue_usd, 4500.5);
    assert.equal(result.columns[0]!.semanticType, 'date');
    assert.equal(result.columns[2]!.semanticType, 'number');
    assert.equal(result.columns[2]!.sum, 200);
    assert.equal(result.columns[3]!.format, 'currency');
    assert.equal(result.columns[3]!.sum, 7000.75);
  });
});
