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

async function createSearchDb() {
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database();
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);

  db.exec(`
    INSERT INTO customers (id, name, phone, gstin) VALUES (1, 'Bharat Petroleum Corp', '9822001122', '27AABCB1234A1Z9');
    INSERT INTO products (id, name, description, hsn_code, price) VALUES (1, 'Diesel High Speed Grade A', 'DIESEL-HSD fuel for generators', '2710', 92.50);
    INSERT INTO ledgers (id, company_id, name, group_id, is_group, kind) VALUES (55, 1, 'Fuel Expense Account', 1, 0, 'EXPENSE');
    INSERT INTO vouchers (id, company_id, voucher_type_id, voucher_no, voucher_date, grand_total, narration)
    VALUES (77, 1, 1, 'VCH-FUEL-2026', '2026-06-01', 45000, 'Monthly generator diesel replenishment');
  `);

  return db;
}

test('Universal Global Search Suite (§Wave 1 Item 22)', async (t) => {
  await t.test('typing a party name, invoice number, product or ledger finds the record', async () => {
    const db = await createSearchDb();

    // 1. Search party name
    const partyRes = core.searchGlobal(db, 1, 'Bharat');
    assert.ok(partyRes.customers.length >= 1);
    assert.equal(partyRes.customers[0].name, 'Bharat Petroleum Corp');

    // 2. Search voucher number
    const vchRes = core.searchGlobal(db, 1, 'FUEL-2026');
    assert.ok(vchRes.vouchers.length >= 1);
    assert.equal(vchRes.vouchers[0].voucher_no, 'VCH-FUEL-2026');

    // 3. Search product by description / name
    const prodRes = core.searchGlobal(db, 1, 'DIESEL-HSD');
    assert.ok(prodRes.products.length >= 1);
    assert.equal(prodRes.products[0].name, 'Diesel High Speed Grade A');

    // 4. Search ledger by name
    const ledgerRes = core.searchGlobal(db, 1, 'Expense Account');
    assert.ok(ledgerRes.ledgers.length >= 1);
    assert.equal(ledgerRes.ledgers[0].name, 'Fuel Expense Account');

    // 5. Search report by keyword
    const repRes = core.searchGlobal(db, 1, 'profit');
    assert.ok(repRes.reports.length >= 1);
    assert.ok(repRes.reports.some((r) => r.id === 'profit-and-loss'));
  });
});
