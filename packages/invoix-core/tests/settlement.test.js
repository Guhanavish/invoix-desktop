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

async function createTestDb() {
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database();
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);

  // Seed sample customer and 3 invoices
  db.exec(`
    UPDATE company SET state_code = '27' WHERE id = 1;
    INSERT INTO customers (id, name, phone, gstin) VALUES (1, 'Acme Retail', '9876543210', '27AAACA1234A1Z5');
    INSERT INTO invoices (id, company_id, customer_id, invoice_no, invoice_date, grand_total, paid_amount)
    VALUES (101, 1, 1, 'INV-001', '2026-05-01', 3000, 0);
    INSERT INTO invoices (id, company_id, customer_id, invoice_no, invoice_date, grand_total, paid_amount)
    VALUES (102, 1, 1, 'INV-002', '2026-05-15', 5000, 0);
    INSERT INTO invoices (id, company_id, customer_id, invoice_no, invoice_date, grand_total, paid_amount)
    VALUES (103, 1, 1, 'INV-003', '2026-06-01', 2000, 0);
  `);

  return db;
}

test('Party Settlement Allocation Suite (§Wave 1 Item 17)', async (t) => {
  await t.test('one receipt allocates across three invoices', async () => {
    const db = await createTestDb();

    // Receipt of ₹9,000 allocated:
    // INV-001: ₹3,000 (fully paid)
    // INV-002: ₹5,000 (fully paid)
    // INV-003: ₹1,000 (partially paid)
    const allocRes = core.allocatePayment(db, 1, {
      paymentVoucherId: 50,
      partyId: 1,
      allocations: [
        { invoiceId: 101, amount: 3000 },
        { invoiceId: 102, amount: 5000 },
        { invoiceId: 103, amount: 1000 },
      ],
      mode: 'BANK',
      bankName: 'HDFC Bank',
    });

    assert.equal(allocRes.ok, true);
    assert.equal(allocRes.settlements.length, 3);

    // Verify settlements table rows
    const settlements = db.prepare('SELECT * FROM settlements WHERE company_id = 1 ORDER BY invoice_id ASC').all();
    assert.equal(settlements.length, 3);
    assert.equal(settlements[0].amount, 3000);
    assert.equal(settlements[1].amount, 5000);
    assert.equal(settlements[2].amount, 1000);

    // Verify invoice paid amounts
    const inv1 = db.prepare('SELECT paid_amount FROM invoices WHERE id = 101').get();
    const inv2 = db.prepare('SELECT paid_amount FROM invoices WHERE id = 102').get();
    const inv3 = db.prepare('SELECT paid_amount FROM invoices WHERE id = 103').get();

    assert.equal(inv1.paid_amount, 3000);
    assert.equal(inv2.paid_amount, 5000);
    assert.equal(inv3.paid_amount, 1000);
  });

  await t.test('a partial allocation leaves the remainder outstanding', async () => {
    const db = await createTestDb();

    // Allocate ₹1,200 against INV-001 (₹3,000 total)
    core.allocatePayment(db, 1, {
      partyId: 1,
      allocations: [{ invoiceId: 101, amount: 1200 }],
    });

    const open = core.getOpenInvoices(db, 1, 1);
    const openInv1 = open.find((i) => i.id === 101);

    assert.ok(openInv1, 'INV-001 should remain in open invoices');
    assert.equal(openInv1.settled_amount, 1200);
    assert.equal(openInv1.outstanding_amount, 1800);
  });

  await t.test('ageing excludes allocated amounts', async () => {
    const db = await createTestDb();

    // Settle INV-001 completely (₹3,000)
    core.allocatePayment(db, 1, {
      partyId: 1,
      allocations: [{ invoiceId: 101, amount: 3000 }],
    });

    const openInvoices = core.getOpenInvoices(db, 1, 1);
    assert.equal(openInvoices.length, 2, 'Fully settled invoice should not appear in open invoices');
    assert.ok(!openInvoices.some((i) => i.id === 101));
    assert.ok(openInvoices.some((i) => i.id === 102));
    assert.ok(openInvoices.some((i) => i.id === 103));
  });

  await t.test('over-allocation is rejected with a clear message', async () => {
    const db = await createTestDb();

    // Attempt to allocate ₹4,000 against INV-001 (total is only ₹3,000)
    assert.throws(
      () => {
        core.allocatePayment(db, 1, {
          partyId: 1,
          allocations: [{ invoiceId: 101, amount: 4000 }],
        });
      },
      (err) => {
        assert.ok(err.message.includes('Over-allocation rejected'));
        assert.ok(err.message.includes('exceeds invoice #101 outstanding balance'));
        return true;
      }
    );
  });
});
