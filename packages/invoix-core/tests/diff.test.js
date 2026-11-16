'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
  diffDatabases,
  hasChanges,
  formatDiffSummary,
  getTableList,
  getTableSchema,
} = require('../src');
const { createTestDatabase } = require('./helpers/test-db');

test('Database Diff Engine Suite (§Phase 5c)', async (t) => {
  await t.test('1. returns zero changes for identical databases', async () => {
    const baseDb = await createTestDatabase();
    const targetDb = await createTestDatabase();

    const diff = diffDatabases(baseDb, targetDb);
    assert.strictEqual(hasChanges(diff), false);
    assert.strictEqual(diff.summary.totalChanges, 0);
    assert.strictEqual(formatDiffSummary(diff), 'No changes detected');
  });

  await t.test('2. detects inserted rows accurately', async () => {
    const baseDb = await createTestDatabase();
    const targetDb = await createTestDatabase();

    targetDb.prepare(`
      INSERT INTO customers (id, name, phone, gstin)
      VALUES (999, 'Acme Industries', '9876543210', '27ABCDE1234F1Z5')
    `).run();

    const diff = diffDatabases(baseDb, targetDb);
    assert.strictEqual(hasChanges(diff), true);
    assert.strictEqual(diff.summary.totalChanges, 1);
    assert.strictEqual(diff.summary.tables.customers.inserted, 1);
    assert.strictEqual(diff.tables.customers.inserted.length, 1);
    assert.strictEqual(diff.tables.customers.inserted[0].id, 999);
    assert.strictEqual(diff.tables.customers.inserted[0].name, 'Acme Industries');

    const summaryStr = formatDiffSummary(diff);
    assert.ok(summaryStr.includes('customers (1 added)'));
  });

  await t.test('3. detects updated rows and isolates changed fields', async () => {
    const baseDb = await createTestDatabase();
    const targetDb = await createTestDatabase();

    // Insert same record into both
    baseDb.prepare(`
      INSERT INTO customers (id, name, phone, gstin)
      VALUES (888, 'Beta Corp', '1111111111', '29ABCDE1234F1Z1')
    `).run();

    targetDb.prepare(`
      INSERT INTO customers (id, name, phone, gstin)
      VALUES (888, 'Beta Corporation Limited', '1111111111', '29ABCDE1234F1Z1')
    `).run();

    const diff = diffDatabases(baseDb, targetDb);
    assert.strictEqual(hasChanges(diff), true);
    assert.strictEqual(diff.summary.totalChanges, 1);
    assert.strictEqual(diff.summary.tables.customers.updated, 1);
    assert.strictEqual(diff.tables.customers.updated.length, 1);

    const upd = diff.tables.customers.updated[0];
    assert.deepStrictEqual(upd.changedFields, ['name']);
    assert.strictEqual(upd.before.name, 'Beta Corp');
    assert.strictEqual(upd.after.name, 'Beta Corporation Limited');
    assert.strictEqual(upd.before.phone, '1111111111');
  });

  await t.test('4. detects deleted rows', async () => {
    const baseDb = await createTestDatabase();
    const targetDb = await createTestDatabase();

    // Insert record in base only
    baseDb.prepare(`
      INSERT INTO customers (id, name, phone, gstin)
      VALUES (777, 'Gamma Logistics', '2222222222', '33ABCDE1234F1Z2')
    `).run();

    const diff = diffDatabases(baseDb, targetDb);
    assert.strictEqual(hasChanges(diff), true);
    assert.strictEqual(diff.summary.tables.customers.deleted, 1);
    assert.strictEqual(diff.tables.customers.deleted.length, 1);
    assert.strictEqual(diff.tables.customers.deleted[0].id, 777);
    assert.strictEqual(diff.tables.customers.deleted[0].name, 'Gamma Logistics');
  });

  await t.test('5. handles tables with composite primary keys', async () => {
    const baseDb = await createTestDatabase();
    const targetDb = await createTestDatabase();

    baseDb.prepare(`
      CREATE TABLE IF NOT EXISTS test_composite (
        tenant_id INTEGER,
        item_id INTEGER,
        val TEXT,
        PRIMARY KEY (tenant_id, item_id)
      )
    `).run();

    targetDb.prepare(`
      CREATE TABLE IF NOT EXISTS test_composite (
        tenant_id INTEGER,
        item_id INTEGER,
        val TEXT,
        PRIMARY KEY (tenant_id, item_id)
      )
    `).run();

    baseDb.prepare(`INSERT INTO test_composite VALUES (1, 10, 'initial')`).run();
    targetDb.prepare(`INSERT INTO test_composite VALUES (1, 10, 'updated')`).run();
    targetDb.prepare(`INSERT INTO test_composite VALUES (1, 20, 'new')`).run();

    const diff = diffDatabases(baseDb, targetDb);
    assert.strictEqual(diff.summary.tables.test_composite.updated, 1);
    assert.strictEqual(diff.summary.tables.test_composite.inserted, 1);
    assert.deepStrictEqual(diff.tables.test_composite.pkColumns, ['tenant_id', 'item_id']);
  });

  await t.test('6. skips internal / ignored tables by default', async () => {
    const baseDb = await createTestDatabase();
    const targetDb = await createTestDatabase();

    // Modify op_log in targetDb
    targetDb.prepare(`
      INSERT INTO op_log (company_id, entity, entity_id, op, payload_json)
      VALUES (1, 'invoice', 1, 'INSERT', '{}')
    `).run();

    const diff = diffDatabases(baseDb, targetDb);
    // op_log should be ignored by default
    assert.strictEqual(diff.summary.tables.op_log, undefined);
    assert.strictEqual(hasChanges(diff), false);
  });

  await t.test('7. normalizes populated records and binary values without global Buffer (browser compatibility)', async () => {
    const baseDb = await createTestDatabase();
    const targetDb = await createTestDatabase();

    baseDb.prepare(`
      CREATE TABLE IF NOT EXISTS test_blob (
        id INTEGER PRIMARY KEY,
        label TEXT,
        data BLOB
      )
    `).run();

    targetDb.prepare(`
      CREATE TABLE IF NOT EXISTS test_blob (
        id INTEGER PRIMARY KEY,
        label TEXT,
        data BLOB
      )
    `).run();

    const bytes1 = new Uint8Array([0xde, 0xad, 0xbe, 0xef]);
    const bytes2 = new Uint8Array([0xca, 0xfe, 0xba, 0xbe]);

    baseDb.prepare(`INSERT INTO test_blob (id, label, data) VALUES (1, 'firmware', ?)`).run(bytes1);
    targetDb.prepare(`INSERT INTO test_blob (id, label, data) VALUES (1, 'firmware', ?)`).run(bytes2);
    targetDb.prepare(`INSERT INTO test_blob (id, label, data) VALUES (2, 'new_blob', ?)`).run(bytes1);

    // Simulate browser runtime where Buffer is undefined
    const originalBuffer = global.Buffer;
    try {
      delete global.Buffer;

      const diff = diffDatabases(baseDb, targetDb);
      assert.strictEqual(hasChanges(diff), true);
      assert.strictEqual(diff.summary.tables.test_blob.updated, 1);
      assert.strictEqual(diff.summary.tables.test_blob.inserted, 1);

      const upd = diff.tables.test_blob.updated[0];
      assert.deepStrictEqual(upd.changedFields, ['data']);
      assert.strictEqual(upd.pk.id, 1);
    } finally {
      global.Buffer = originalBuffer;
    }
  });
});
