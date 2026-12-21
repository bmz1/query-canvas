import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { validateReadOnlySql, parsePostgresUri } from './index.js';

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
