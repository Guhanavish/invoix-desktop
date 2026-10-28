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

async function createPdcDb() {
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database();
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);

  db.exec(`
    UPDATE company SET state_code = '27' WHERE id = 1;
    INSERT INTO customers (id, name, phone) VALUES (1, 'Shree Ganesh Traders', '9811122233');
    INSERT INTO settlements (
      id, company_id, voucher_id, party_id, invoice_id, amount, mode,
      cheque_no, cheque_date, bank_name, is_pdc, pdc_due_date, pdc_status
    ) VALUES (
      1, 1, 10, 1, 101, 25000, 'CHEQUE',
      'CHQ-889900', '2026-04-01', 'State Bank of India', 1, '2026-04-10', 'PENDING'
    );
  `);

  return db;
}

test('Cheque Printing & PDC Register Suite (§Wave 1 Item 19)', async (t) => {
  await t.test('an uncleared cheque past its due date reports OVERDUE', async () => {
    const db = await createPdcDb();

    // Injected clock or check today > 2026-04-10
    core.resetClock();
    core.setClock('2026-05-01');

    const cheques = core.listPdcCheques(db, 1);
    assert.equal(cheques.length, 1);
    assert.equal(cheques[0].effective_status, 'OVERDUE');
    assert.equal(cheques[0].party_name, 'Shree Ganesh Traders');
    assert.equal(cheques[0].cheque_no, 'CHQ-889900');

    core.resetClock();
  });

  await t.test('marking a cheque cleared updates settlement and pdc status', async () => {
    const db = await createPdcDb();

    core.setClock('2026-05-01');

    const res = core.updateChequeStatus(db, 1, 1, 'CLEARED', '2026-04-11');
    assert.equal(res.ok, true);
    assert.equal(res.status, 'CLEARED');
    assert.equal(res.cleared_date, '2026-04-11');

    const s = db.prepare('SELECT pdc_status, pdc_cleared_date FROM settlements WHERE id = 1').get();
    assert.equal(s.pdc_status, 'CLEARED');
    assert.equal(s.pdc_cleared_date, '2026-04-11');

    const clearedCheques = core.listPdcCheques(db, 1, { status: 'CLEARED' });
    assert.equal(clearedCheques.length, 1);
    assert.equal(clearedCheques[0].effective_status, 'CLEARED');

    core.resetClock();
  });
});
