'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
  recordOp,
  applyDelta,
  listConflicts,
  resolveConflict
} = require('../src');
const { createTestDatabase } = require('./helpers/test-db');

test('Sync Conflict Resolution Suite (§Wave 5, Item 50)', async (t) => {
  await t.test('1. a non-conflicting delta applies cleanly', async () => {
    const db = await createTestDatabase();

    const ops = [
      {
        seq: 1,
        entity: 'customer',
        entity_id: 101,
        op: 'INSERT',
        base_seq: null,
        device_id: 'DEV-A',
        payload: { name: 'Customer Concord', gstin: '27AAAAA0000A1Z5' }
      }
    ];

    const result = applyDelta(db, 1, ops);
    assert.strictEqual(result.appliedCount, 1);
    assert.strictEqual(result.parkedCount, 0);

    const cust = db.prepare('SELECT * FROM customers WHERE id = 101').get();
    assert.ok(cust, 'Customer must be applied');
    assert.strictEqual(cust.name, 'Customer Concord');
  });

  await t.test('2. a conflicting delta is parked, not applied', async () => {
    const db = await createTestDatabase();

    // 1. Initial base state: sequence number generated
    const s1 = recordOp(db, 1, 'customer', 202, 'INSERT', { name: 'Original Name' }, '', null, 'DEV-A');

    // 2. Local device (DEV-B) updates the customer at s2
    const s2 = recordOp(db, 1, 'customer', 202, 'UPDATE', { name: 'Local Name B' }, '', s1, 'DEV-B');

    // 3. Incoming delta from DEV-C was branched off s1 (base_seq = s1)
    const incomingConflictingOp = {
      seq: s2 + 5,
      entity: 'customer',
      entity_id: 202,
      op: 'UPDATE',
      base_seq: s1, // branched from s1, but local DB already has op s2 from DEV-B!
      device_id: 'DEV-C',
      payload: { name: 'Remote Name C' }
    };

    const result = applyDelta(db, 1, [incomingConflictingOp]);

    // Must be parked in conflicts table rather than applied
    assert.strictEqual(result.appliedCount, 0, 'Conflicting op must not be applied');
    assert.strictEqual(result.parkedCount, 1, 'Conflicting op must be parked');

    // Verify record in conflicts table
    const pendingConflicts = listConflicts(db, 1, 'PENDING');
    assert.strictEqual(pendingConflicts.length, 1);
    assert.strictEqual(pendingConflicts[0].entity, 'customer');
    assert.strictEqual(pendingConflicts[0].entity_id, 202);
    assert.strictEqual(pendingConflicts[0].local.name, 'Local Name B');
    assert.strictEqual(pendingConflicts[0].remote.name, 'Remote Name C');

    // 4. Resolve the conflict
    const resolution = resolveConflict(db, pendingConflicts[0].id, { resolution: 'REMOTE' });
    assert.strictEqual(resolution.status, 'RESOLVED');
    assert.strictEqual(resolution.appliedPayload.name, 'Remote Name C');
  });
});
