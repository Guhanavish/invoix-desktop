'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const initSqlJs = require('sql.js');
const { runMigrations } = require('../src/accounting/migration');
const {
  createPaymentLink,
  getPaymentLink,
  recordPayment,
  getClientStatementData
} = require('../src/accounting/payment-links');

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
    const changes = typeof this._db.getRowsModified === 'function' ? this._db.getRowsModified() : 1;
    const result = this._db.exec('SELECT last_insert_rowid() as id');
    return { changes, lastInsertRowid: result[0]?.values[0]?.[0] || 0 };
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

async function createInMemoryDb() {
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database();
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);

  // Seed sample customer and invoice
  const custRes = db.prepare(`
    INSERT INTO customers (name, email, phone, gstin, state_code)
    VALUES ('Acme Buyer Corp', 'billing@acmebuyer.com', '9876543210', '27AABCU9603R1ZM', 27)
  `).run();
  const custId = custRes.lastInsertRowid;

  const invRes = db.prepare(`
    INSERT INTO invoices (
      company_id, customer_id, invoice_no, invoice_date, due_date,
      sub_total, grand_total, paid_amount
    ) VALUES (1, ?, 'INV-2026-901', '2026-06-01', '2026-06-15', 10000, 11800, 0)
  `).run(custId);
  const invId = invRes.lastInsertRowid;

  return { db, custId, invId };
}

test('Client Payment Portal Suite (§Wave 4, Item 35 & 42)', async (t) => {
  await t.test('a paid link creates a settlement and closes the link', async () => {
    const { db, custId, invId } = await createInMemoryDb();

    // 1. Create a payment link
    const link = createPaymentLink(db, {
      companyId: 1,
      invoiceId: invId,
      amount: 11800
    });

    assert.ok(link.token, 'Generated link must carry a token');
    assert.equal(link.amount, 11800);
    assert.equal(link.status, 'OPEN');

    // 2. Fetch public link details
    const fetched = getPaymentLink(db, link.token);
    assert.ok(fetched, 'Public link must resolve');
    assert.equal(fetched.invoice.invoice_no, 'INV-2026-901');
    assert.equal(fetched.company.name, 'My Company');
    assert.equal(fetched.link.is_expired, false);

    // 3. Record customer payment
    const result = recordPayment(db, {
      token: link.token,
      paymentRef: 'UPI-RAZORPAY-12345',
      paymentMode: 'UPI',
      paidAt: '2026-06-10T14:30:00.000Z'
    });

    assert.equal(result.success, true);
    assert.equal(result.amount, 11800);

    // 4. Assert link is closed
    const updatedLink = db.prepare('SELECT status, paid_at, payment_ref FROM payment_links WHERE token = ?').get(link.token);
    assert.equal(updatedLink.status, 'PAID');
    assert.equal(updatedLink.payment_ref, 'UPI-RAZORPAY-12345');

    // 5. Assert settlement was created in the books (§17)
    const settlements = db.prepare('SELECT * FROM settlements WHERE invoice_id = ?').all(invId);
    assert.equal(settlements.length, 1, 'Payment must record an accounting settlement');
    assert.equal(settlements[0].amount, 11800);
    assert.equal(settlements[0].party_id, custId);

    // 6. Assert invoice balance reflects payment
    const updatedInvoice = db.prepare('SELECT paid_amount FROM invoices WHERE id = ?').get(invId);
    assert.equal(updatedInvoice.paid_amount, 11800);
  });

  await t.test('an expired link cannot be paid', async () => {
    const { db, invId } = await createInMemoryDb();

    // Create an already-expired link (due yesterday)
    const link = createPaymentLink(db, {
      companyId: 1,
      invoiceId: invId,
      amount: 5000,
      expiresAt: '2020-01-01'
    });

    const fetched = getPaymentLink(db, link.token);
    assert.equal(fetched.link.is_expired, true);

    // Attempting payment must throw error
    assert.throws(
      () => {
        recordPayment(db, {
          token: link.token,
          paymentRef: 'TXN-999'
        });
      },
      /Link has expired/,
      'Payment against an expired link must be rejected'
    );
  });

  await t.test('a statement link returns client ledger and ageing (§42)', async () => {
    const { db, custId, invId } = await createInMemoryDb();

    const statementData = getClientStatementData(db, 1, custId);
    assert.ok(statementData.customer, 'Statement must include customer info');
    assert.equal(statementData.customer.name, 'Acme Buyer Corp');
    assert.equal(statementData.invoices.length, 1);
    assert.equal(statementData.outstandingInvoices.length, 1);
    assert.equal(statementData.ageing.totalOutstanding, 11800);
  });
});
