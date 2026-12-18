'use strict';

/**
 * Money-safety audit regression tests.
 *
 * 1. createVoucher is atomic: a late failure leaves no voucher rows and does
 *    not consume the voucher number.
 * 2. allocatePayment is atomic and enforces the payment voucher ceiling.
 * 3. A BOUNCED PDC stops counting towards the invoice paid amount (and a
 *    re-cleared cheque counts again).
 * 4. unallocate is company-scoped and refuses a CLEARED PDC without force.
 * 5. Statutory portal secrets are never persisted.
 * 6. pdcDue validates YYYY-MM-DD and compares real calendar dates.
 *
 * Uses an isolated temp profile and in-memory sql.js databases only. The live
 * database at %APPDATA%\invoix-app\einvoice.db is never opened.
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const initSqlJs = require('sql.js');

// Isolate the desktop service from the real user profile BEFORE requiring it.
const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-money-safety-'));
process.env.INVOIX_USER_DATA = tempUserData;
process.env.INVOIX_DB_KEY = 'test-invoix-db-key-money-safety';

const { initDatabase, getDatabase } = require('../src/main/database');
const accountingService = require('../src/main/services/accounting-service');
const { runMigrations } = require('../packages/invoix-core/src/accounting/migration');
const core = require('../packages/invoix-core/src');

after(() => {
  try {
    fs.rmSync(tempUserData, { recursive: true, force: true });
  } catch (_) {}
});

// --- Minimal adapter matching the desktop Database wrapper ---------------

class TestStatement {
  constructor(db, sql) {
    this._db = db;
    this._sql = sql;
  }
  run(...params) {
    const stmt = this._db.prepare(this._sql);
    try {
      stmt.bind(params);
      stmt.step();
      const idRes = this._db.exec('SELECT last_insert_rowid() AS id');
      return { lastInsertRowid: idRes[0]?.values[0]?.[0] || 0, changes: this._db.getRowsModified() };
    } finally {
      stmt.free();
    }
  }
  get(...params) {
    const stmt = this._db.prepare(this._sql);
    try {
      stmt.bind(params);
      return stmt.step() ? stmt.getAsObject() : null;
    } finally {
      stmt.free();
    }
  }
  all(...params) {
    const stmt = this._db.prepare(this._sql);
    try {
      stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally {
      stmt.free();
    }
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

async function createCoreDb() {
  const SQL = await initSqlJs();
  const db = new TestDbWrapper(new SQL.Database());
  runMigrations(db);
  return db;
}

// --- 1. createVoucher atomicity -------------------------------------------

test('createVoucher: a late stock failure persists nothing and keeps the number', async () => {
  await initDatabase();
  const db = getDatabase();

  db.prepare('UPDATE company SET allow_negative_stock = 0 WHERE id = 1').run();

  const vt = db.prepare(
    "SELECT * FROM voucher_types WHERE company_id = 1 AND internal_key = 'SALES'"
  ).get();
  assert.ok(vt, 'SALES voucher type must exist');

  const beforeNumber = Number(vt.next_number || 0);
  const beforeVouchers = db.prepare('SELECT COUNT(*) AS c FROM vouchers').get().c;
  const beforeEntries = db.prepare('SELECT COUNT(*) AS c FROM voucher_entries').get().c;
  const beforeStock = db.prepare('SELECT COUNT(*) AS c FROM stock_ledger').get().c;

  const customer = db.prepare(
    "INSERT INTO customers (name, phone, gstin) VALUES ('Money Safety Customer', '9000000000', '27AAACA1234A1Z5')"
  ).run();

  // product 999999 does not exist and has no stock: the stock check fails
  // after the voucher header, items and entries were already inserted.
  assert.throws(
    () => accountingService.createVoucher({
      company_id: 1,
      voucher_type_key: 'SALES',
      party_id: customer.lastInsertRowid,
      voucher_date: '2026-12-17',
      items: [{ product_id: 999999, description: 'No-stock item', quantity: 2, rate: 100, gst_rate: 18 }]
    }),
    /Negative stock not permitted/
  );

  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM vouchers').get().c, beforeVouchers, 'no voucher may survive');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM voucher_entries').get().c, beforeEntries, 'no ledger entries may survive');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM stock_ledger').get().c, beforeStock, 'no stock rows may survive');
  assert.equal(
    Number(db.prepare('SELECT next_number FROM voucher_types WHERE id = ?').get(vt.id).next_number),
    beforeNumber,
    'the voucher number must not be consumed'
  );
});

// --- 2. allocatePayment atomicity and voucher ceiling ----------------------

test('allocatePayment: a rejected batch leaves no settlement rows behind', async () => {
  const db = await createCoreDb();

  db.exec(`UPDATE company SET state_code = '27' WHERE id = 1;`);
  db.exec(`
    INSERT INTO invoices (id, company_id, customer_id, invoice_no, invoice_date, grand_total, paid_amount)
    VALUES (1001, 1, 1, 'INV-A', '2026-12-01', 1000, 0);
    INSERT INTO invoices (id, company_id, customer_id, invoice_no, invoice_date, grand_total, paid_amount)
    VALUES (1002, 1, 1, 'INV-B', '2026-12-02', 500, 0);
  `);

  // First allocation is valid, second exceeds INV-B's outstanding balance.
  assert.throws(
    () => core.allocatePayment(db, 1, {
      partyId: 1,
      allocations: [
        { invoiceId: 1001, amount: 1000 },
        { invoiceId: 1002, amount: 9999 }
      ]
    }),
    /Over-allocation rejected/
  );

  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM settlements').get().c, 0, 'no partial settlement rows');
  assert.equal(db.prepare('SELECT paid_amount FROM invoices WHERE id = 1001').get().paid_amount, 0, 'INV-A must stay untouched');
});

test('allocatePayment: allocations may not exceed the payment voucher amount', async () => {
  const db = await createCoreDb();

  db.exec(`
    INSERT INTO vouchers (id, company_id, voucher_type_id, voucher_no, voucher_date, grand_total)
    VALUES (900, 1, 1, 'REC-0900', '2026-12-10', 500);
    INSERT INTO invoices (id, company_id, customer_id, invoice_no, invoice_date, grand_total, paid_amount)
    VALUES (1101, 1, 1, 'INV-C', '2026-12-03', 1000, 0);
  `);

  assert.throws(
    () => core.allocatePayment(db, 1, {
      paymentVoucherId: 900,
      partyId: 1,
      allocations: [{ invoiceId: 1101, amount: 600 }]
    }),
    /exceed payment voucher #900 amount/
  );

  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM settlements').get().c, 0);
  assert.equal(db.prepare('SELECT paid_amount FROM invoices WHERE id = 1101').get().paid_amount, 0);

  // Within the ceiling the allocation succeeds.
  const ok = core.allocatePayment(db, 1, {
    paymentVoucherId: 900,
    partyId: 1,
    allocations: [{ invoiceId: 1101, amount: 500 }]
  });
  assert.equal(ok.ok, true);
  assert.equal(db.prepare('SELECT paid_amount FROM invoices WHERE id = 1101').get().paid_amount, 500);
});

// --- 3. BOUNCED PDC reverses the settlement effect ------------------------

test('PDC BOUNCED: the settlement stays for history but stops counting as paid', async () => {
  const db = await createCoreDb();

  db.exec(`
    INSERT INTO invoices (id, company_id, customer_id, invoice_no, invoice_date, grand_total, paid_amount)
    VALUES (2001, 1, 1, 'INV-PDC', '2026-12-01', 5000, 5000);
    INSERT INTO settlements (
      id, company_id, voucher_id, party_id, invoice_id, amount, mode,
      cheque_no, cheque_date, is_pdc, pdc_due_date, pdc_status
    ) VALUES (1, 1, 77, 1, 2001, 5000, 'CHEQUE', 'CHQ-1', '2026-12-01', 1, '2026-12-05', 'PENDING');
  `);

  const bounced = core.updateChequeStatus(db, 1, 1, 'BOUNCED');
  assert.equal(bounced.status, 'BOUNCED');
  assert.equal(bounced.invoice_paid_amount, 0);

  const kept = db.prepare('SELECT * FROM settlements WHERE id = 1').get();
  assert.ok(kept, 'history row must survive a bounce');
  assert.equal(kept.pdc_status, 'BOUNCED');
  assert.equal(db.prepare('SELECT paid_amount FROM invoices WHERE id = 2001').get().paid_amount, 0);

  // The invoice is open again.
  const open = core.getOpenInvoices(db, 1, 1);
  assert.ok(open.some((inv) => inv.id === 2001), 'bounced cheque reopens the invoice');

  // Clearing it again makes it count once more.
  const cleared = core.updateChequeStatus(db, 1, 1, 'CLEARED', '2026-12-06');
  assert.equal(cleared.status, 'CLEARED');
  assert.equal(db.prepare('SELECT paid_amount FROM invoices WHERE id = 2001').get().paid_amount, 5000);
});

// --- 4. unallocate scoping and force flag ----------------------------------

test('unallocate: company-scoped, and a CLEARED PDC needs force', async () => {
  const db = await createCoreDb();

  db.exec(`
    INSERT INTO invoices (id, company_id, customer_id, invoice_no, invoice_date, grand_total, paid_amount)
    VALUES (3001, 1, 1, 'INV-UN', '2026-12-01', 4000, 4000);
    INSERT INTO settlements (
      id, company_id, voucher_id, party_id, invoice_id, amount, mode,
      cheque_no, is_pdc, pdc_due_date, pdc_status
    ) VALUES (1, 1, 88, 1, 3001, 4000, 'CHEQUE', 'CHQ-CLEAR', 1, '2026-12-01', 'CLEARED');
  `);

  assert.throws(() => core.unallocate(db, 1, 999), /not found for company 999/);

  assert.throws(() => core.unallocate(db, 1, 1), /force: true/);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM settlements').get().c, 1, 'refused unallocate keeps the row');

  const forced = core.unallocate(db, 1, 1, { force: true });
  assert.equal(forced.ok, true);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM settlements').get().c, 0);
  assert.equal(db.prepare('SELECT paid_amount FROM invoices WHERE id = 3001').get().paid_amount, 0, 'invoice is recomputed');
});

// --- 5. Portal secrets never persisted -------------------------------------

test('portal client: auth bodies and tokens are never written to the call log', async () => {
  const { StatutoryPortalClient } = require('../packages/invoix-core/src/returns/portal-client');
  const db = await createCoreDb();

  const mockHandler = async ({ path: reqPath }) => {
    if (reqPath.endsWith('/auth')) {
      return { httpStatus: 200, body: { status: '1', data: { AuthToken: 'super-secret-auth-token' } } };
    }
    return { httpStatus: 200, body: { status: '1', data: { ok: true } } };
  };

  const client = new StatutoryPortalClient({
    credentials: { gstin: '27AAAAA0000A1Z5', username: 'portal-user', password: 'hunter2-password', appKey: 'app-key-secret' },
    mockHandler,
    db,
    jobId: 5,
  });

  await client.authenticate();

  const authRow = db.prepare('SELECT * FROM statutory_portal_calls ORDER BY id ASC').all()
    .find((r) => String(r.url).endsWith('/auth'));
  assert.ok(authRow, 'auth call must be logged');
  assert.equal(authRow.request_body, '', 'auth request body must never be persisted');
  assert.ok(!String(authRow.response_body).includes('super-secret-auth-token'), 'auth token must be redacted');

  // A non-auth body with sensitive fields is redacted before it is stored.
  await client._callWithRetry({
    method: 'POST',
    path: '/eivital/v1.03/Invoice',
    body: { Password: 'p@ss', AppKey: 'key', Nested: { AuthToken: 'tok' }, Note: 'keep-me', Big: 'x'.repeat(9000) },
  });

  const invoiceRow = db.prepare('SELECT * FROM statutory_portal_calls ORDER BY id DESC LIMIT 1').get();
  const stored = String(invoiceRow.request_body);
  assert.ok(!stored.includes('p@ss'), 'password must be redacted');
  assert.ok(!stored.includes('app-key'), 'app key must be redacted');
  assert.ok(!stored.includes('"tok"'), 'nested token must be redacted');
  assert.ok(stored.includes('keep-me'), 'non-sensitive data stays');
  assert.ok(stored.includes('[REDACTED]'));
  assert.ok(stored.includes('[truncated'), 'oversized bodies must be truncated');
  assert.ok(stored.length < 9000, 'stored body must be capped');
});

// --- 6. pdcDue date validation and comparison ------------------------------

test('pdcDue: validates YYYY-MM-DD and compares calendar dates, not strings', () => {
  assert.equal(core.pdcDue('2026-04-10', '2026-05-01'), 'OVERDUE');
  assert.equal(core.pdcDue('2026-05-01', '2026-04-10'), 'DUE');
  assert.equal(core.pdcDue('2026-05-01', '2026-05-01'), 'DUE');
  assert.equal(core.pdcDue('2026-04-10', '2026-05-01', 'CLEARED'), 'CLEARED');
  assert.equal(core.pdcDue('2026-04-10', '2026-05-01', 'BOUNCED'), 'BOUNCED');

  assert.throws(() => core.pdcDue('10/04/2026', '2026-05-01'), /YYYY-MM-DD/);
  assert.throws(() => core.pdcDue('2026-02-30', '2026-05-01'), /YYYY-MM-DD/);
  assert.throws(() => core.pdcDue('2026-04-10', 'not-a-date'), /YYYY-MM-DD/);
});
