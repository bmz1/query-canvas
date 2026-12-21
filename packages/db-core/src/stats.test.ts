import { it } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeClickHouseRowsAndStats, normalizeRowsAndStats } from './stats.js';

it('preserves exact identifiers and decimals through normalization and serialization', () => {
  const rows = [
    { order_id: '9007199254740992', amount: '123456789012345.67' },
    { order_id: '9007199254740993', amount: '0.1234567890123456789' },
  ];
  for (const result of [
    normalizeClickHouseRowsAndStats(
      [
        { name: 'order_id', type: 'UInt64' },
        { name: 'amount', type: 'Decimal(30, 20)' },
      ],
      rows,
    ),
    normalizeRowsAndStats([], rows),
    normalizeRowsAndStats(
      [],
      rows.map((r) => ({ ...r, order_id: BigInt(r.order_id) })),
    ),
  ]) {
    assert.deepEqual(JSON.parse(JSON.stringify(result.rows)), rows);
    assert.equal(result.columns[0]?.distinctCount, 2);
    assert.equal(result.columns[1]?.sum, undefined);
  }
});
