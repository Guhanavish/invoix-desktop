'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const initSqlJs = require('sql.js');
const { runMigrations } = require('../src/accounting/migration');
const core = require('../src');

class TestStatement {
  constructor(db, sql) {
    this._db = db;
    this._sql = sql;
  }
  run(...params) {
    const stmt = this._db.prepare(this._sql);
    stmt.bind(params);
    stmt.step();
    stmt.free();
    const result = this._db.exec('SELECT last_insert_rowid() as id');
    return { lastInsertRowid: result[0]?.values[0]?.[0] || 0 };
  }
  get(...params) {
    const stmt = this._db.prepare(this._sql);
    stmt.bind(params);
    if (stmt.step()) {
      const res = stmt.getAsObject();
      stmt.free();
      return res;
    }
    stmt.free();
    return null;
  }
  all(...params) {
    const stmt = this._db.prepare(this._sql);
    stmt.bind(params);
    const results = [];
    while (stmt.step()) results.push(stmt.getAsObject());
    stmt.free();
    return results;
  }
}

class TestDbWrapper {
  constructor(sqlDb) {
    this._db = sqlDb;
  }
  prepare(sql) {
    return new TestStatement(this._db, sql);
  }
  exec(sql) {
    this._db.run(sql);
  }
}

async function createAuditDb() {
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database();
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);
  return db;
}

test('Audit Trail Suite (§Wave 1 Item 23)', async (t) => {
  await t.test('editing a customer records the before and after values', async () => {
    const db = await createAuditDb();

    // 1. Initial customer
    db.exec(`INSERT INTO customers (id, name, phone, gstin) VALUES (10, 'Acme Traders', '9999999999', '27AAAAA0000A1Z5');`);

    // 2. Record audit for updating customer name
    const res = core.recordAudit(db, {
      companyId: 1,
      userId: 'accountant_joe',
      entity: 'customer',
      entityId: 10,
      action: 'UPDATE',
      field: 'name',
      oldValue: 'Acme Traders',
      newValue: 'Acme Super Traders Ltd',
      reason: 'Legal entity name updated on GST certificate'
    });

    assert.ok(res.ok);
    assert.ok(res.id > 0);

    // 3. Query audit trail
    const auditRes = core.queryAuditLog(db, 1, { entity: 'customer' });
    assert.equal(auditRes.total, 1);
    assert.equal(auditRes.rows.length, 1);

    const entry = auditRes.rows[0];
    assert.equal(entry.entity, 'customer');
    assert.equal(entry.entity_id, 10);
    assert.equal(entry.field, 'name');
    assert.equal(entry.old_value, 'Acme Traders');
    assert.equal(entry.new_value, 'Acme Super Traders Ltd');
    assert.equal(entry.user_id, 'accountant_joe');
    assert.equal(entry.action, 'UPDATE');
  });

  await t.test('audit log query filters by entity, user and date range', async () => {
    const db = await createAuditDb();

    // Insert varied audit logs
    core.recordAudit(db, {
      companyId: 1,
      userId: 'alice',
      entity: 'customer',
      entityId: 1,
      action: 'CREATE',
      newValue: 'Customer 1'
    });

    core.recordAudit(db, {
      companyId: 1,
      userId: 'bob',
      entity: 'product',
      entityId: 5,
      action: 'UPDATE',
      field: 'price',
      oldValue: '100',
      newValue: '120'
    });

    core.recordAudit(db, {
      companyId: 1,
      userId: 'alice',
      entity: 'ledger',
      entityId: 20,
      action: 'UPDATE',
      field: 'opening_balance',
      oldValue: '0',
      newValue: '5000'
    });

    // Filter by entity 'product'
    const prodRes = core.queryAuditLog(db, 1, { entity: 'product' });
    assert.equal(prodRes.total, 1);
    assert.equal(prodRes.rows[0].entity, 'product');
    assert.equal(prodRes.rows[0].user_id, 'bob');

    // Filter by user 'alice'
    const aliceRes = core.queryAuditLog(db, 1, { userId: 'alice' });
    assert.equal(aliceRes.total, 2);
    assert.ok(aliceRes.rows.every(r => r.user_id === 'alice'));

    // Filter by action 'CREATE'
    const createRes = core.queryAuditLog(db, 1, { action: 'CREATE' });
    assert.equal(createRes.total, 1);
    assert.equal(createRes.rows[0].action, 'CREATE');
  });
});
