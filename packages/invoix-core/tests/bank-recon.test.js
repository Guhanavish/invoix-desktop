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

async function createBankReconDb() {
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database();
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);

  // Setup bank account with opening balance 50,000
  db.exec(`
    UPDATE company SET state_code = '27' WHERE id = 1;
    INSERT INTO ledgers (id, company_id, name, group_id, is_group, kind, opening_balance)
    VALUES (301, 1, 'HDFC Bank A/c', 1, 0, 'BANK', 50000);
    INSERT INTO bank_accounts (id, company_id, ledger_id, name, bank_name, account_no, ifsc, opening_balance, opening_date)
    VALUES (1, 1, 301, 'HDFC Bank Current', 'HDFC Bank', '50200012345678', 'HDFC0001234', 50000, '2026-06-01');
    INSERT INTO customers (id, name, phone, gstin)
    VALUES (1, 'Om Traders', '9898989898', '27AABCT1234A1Z1');
  `);

  return db;
}

test('Bank Reconciliation Assistant Suite (§Wave 1 Item 18)', async (t) => {
  await t.test('statement lines auto-match settlements', async () => {
    const db = await createBankReconDb();

    // 1. Seed settlements in books
    db.exec(`
      INSERT INTO settlements (id, company_id, voucher_id, party_id, invoice_id, amount, mode, cheque_date, reconciled)
      VALUES (1, 1, 10, 1, 101, 15000, 'BANK', '2026-06-05', 0);
      INSERT INTO settlements (id, company_id, voucher_id, party_id, invoice_id, amount, mode, cheque_date, reconciled)
      VALUES (2, 1, 11, 1, 102, 8500, 'BANK', '2026-06-08', 0);
    `);

    // 2. Import bank statement lines
    core.importBankStatement(db, 1, 1, [
      { statement_date: '2026-06-06', description: 'NEFT CR FROM OM TRADERS', credit: 15000, debit: 0, balance: 65000 },
      { statement_date: '2026-06-09', description: 'RTGS CR FROM OM TRADERS', credit: 8500, debit: 0, balance: 73500 },
    ]);

    // 3. Run reconciliation assistant
    const res = core.reconcileBank(db, 1, { bankAccountId: 1 });

    assert.equal(res.matched_count, 2, 'Both statement lines should auto-match settlements');
    assert.equal(res.unmatched_statement_lines.length, 0);

    // Verify settlements.reconciled is updated to 1
    const s1 = db.prepare('SELECT reconciled FROM settlements WHERE id = 1').get();
    const s2 = db.prepare('SELECT reconciled FROM settlements WHERE id = 2').get();
    assert.equal(s1.reconciled, 1);
    assert.equal(s2.reconciled, 1);

    // Verify bank_reconciliations table record
    const recons = db.prepare('SELECT * FROM bank_reconciliations WHERE bank_account_id = 1').all();
    assert.ok(recons.length >= 1);
  });

  await t.test('an unmatched line becomes a reconciling item', async () => {
    const db = await createBankReconDb();

    // Import statement lines: one matching settlement, one bank charge with no book entry
    db.exec(`
      INSERT INTO settlements (id, company_id, voucher_id, party_id, invoice_id, amount, mode, cheque_date, reconciled)
      VALUES (1, 1, 10, 1, 101, 20000, 'BANK', '2026-06-10', 0);
    `);

    core.importBankStatement(db, 1, 1, [
      { statement_date: '2026-06-11', description: 'TRANSFER FROM PARTY', credit: 20000, debit: 0, balance: 70000 },
      { statement_date: '2026-06-12', description: 'SMS ALERT CHARGES', credit: 0, debit: 118, balance: 69882 },
    ]);

    const res = core.reconcileBank(db, 1, { bankAccountId: 1 });

    assert.equal(res.matched_count, 1);
    assert.equal(res.unmatched_statement_lines.length, 1);
    assert.equal(res.unmatched_statement_lines[0].description, 'SMS ALERT CHARGES');
    assert.equal(res.unmatched_statement_lines[0].debit, 118);
  });

  await t.test('the difference report equals statement minus book', async () => {
    const db = await createBankReconDb();

    // Book entries on bank ledger:
    // Opening balance 50,000 + 10,000 Dr = 60,000 Book Balance
    db.exec(`
      INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, party_id, entry_date, debit, credit)
      VALUES (1, 10, 301, 1, '2026-06-01', 10000, 0);
    `);

    // Statement balance is 62,500 (Bank credited ₹2,500 interest not yet in books)
    core.importBankStatement(db, 1, 1, [
      { statement_date: '2026-06-01', description: 'DEPOSIT', credit: 10000, debit: 0, balance: 60000 },
      { statement_date: '2026-06-02', description: 'INTEREST CREDITED', credit: 2500, debit: 0, balance: 62500 },
    ]);

    const res = core.reconcileBank(db, 1, { bankAccountId: 1 });

    assert.equal(res.statement_balance, 62500);
    assert.equal(res.book_balance, 60000);
    assert.equal(res.difference, 2500, 'Difference must equal statement minus book');
    assert.equal(res.status, 'OPEN');
  });
});
