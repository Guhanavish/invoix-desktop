'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { matchGstr2a, matchGstr2aRecords } = require('../src/returns/gstr2a-matcher');
const { runMigrations } = require('../src/accounting/migration');
const { createTestDb } = require('./helpers/test-db');

test('GSTR-2A / 2B Reconciliation Matcher', async (t) => {
  const books = [
    {
      id: 101,
      party_gstin: '27AABCU9603R1ZM',
      invoice_no: 'INV-2026-101',
      invoice_date: '2026-06-15',
      taxable_amount: 50000,
      tax_amount: 9000,
      grand_total: 59000,
    },
    {
      id: 102,
      party_gstin: '27AABCU9603R1ZM',
      invoice_no: 'INV-2026-102',
      invoice_date: '2026-06-18',
      taxable_amount: 30000,
      tax_amount: 5400,
      grand_total: 35400,
    },
    {
      id: 103,
      party_gstin: '29AABCS1429B1Z0',
      invoice_no: 'INV-2026-103',
      invoice_date: '2026-06-20',
      taxable_amount: 20000,
      tax_amount: 3600,
      grand_total: 23600,
    },
  ];

  const portal = [
    // Exact match for 101
    {
      supplier_gstin: '27AABCU9603R1ZM',
      invoice_no: 'INV/2026/101',
      invoice_date: '2026-06-15',
      taxable_amount: 50000,
      tax_amount: 9000,
    },
    // Value diff for 102 (books=30000, 2A=28000)
    {
      supplier_gstin: '27AABCU9603R1ZM',
      invoice_no: 'INV-2026-102',
      invoice_date: '2026-06-18',
      taxable_amount: 28000,
      tax_amount: 5040,
    },
    // Extra in 2A (unbooked invoice from supplier)
    {
      supplier_gstin: '27XYZAB1234C1Z1',
      invoice_no: 'INV-EXTRA-999',
      invoice_date: '2026-06-25',
      taxable_amount: 15000,
      tax_amount: 2700,
    },
  ];

  await t.test('an exact match is MATCHED', () => {
    const res = matchGstr2aRecords(books, portal);
    const row = res.rows.find(r => r.matched_invoice_id === 101);
    assert.ok(row, 'Row for invoice 101 must exist');
    assert.equal(row.match_status, 'MATCHED');
    assert.equal(row.variance, 0);
  });

  await t.test('a price difference is VALUE_DIFF', () => {
    const res = matchGstr2aRecords(books, portal);
    const row = res.rows.find(r => r.matched_invoice_id === 102);
    assert.ok(row, 'Row for invoice 102 must exist');
    assert.equal(row.match_status, 'VALUE_DIFF');
    assert.equal(row.variance, 360); // 5400 - 5040
  });

  await t.test('a supplier invoice missing from 2A is MISSING_IN_2A', () => {
    const res = matchGstr2aRecords(books, portal);
    const row = res.rows.find(r => r.matched_invoice_id === 103);
    assert.ok(row, 'Row for invoice 103 must exist');
    assert.equal(row.match_status, 'MISSING_IN_2A');
    assert.equal(row.variance, 3600);
  });

  await t.test('unbooked supplier invoice in 2A is EXTRA_IN_2A', () => {
    const res = matchGstr2aRecords(books, portal);
    const row = res.rows.find(r => r.invoice_no === 'INV-EXTRA-999');
    assert.ok(row, 'Row for EXTRA-999 must exist');
    assert.equal(row.match_status, 'EXTRA_IN_2A');
    assert.equal(row.matched_invoice_id, null);
  });

  await t.test('ITC delta headline reflects net variance', () => {
    const res = matchGstr2aRecords(books, portal);
    assert.equal(res.summary.matched_count, 1);
    assert.equal(res.summary.value_diff_count, 1);
    assert.equal(res.summary.missing_in_2a_count, 1);
    assert.equal(res.summary.extra_in_2a_count, 1);
    // ITC in books: 9000 + 5400 + 3600 = 18000
    assert.equal(res.summary.itc_books, 18000);
    // ITC in 2A: 9000 + 5040 + 2700 = 16740
    assert.equal(res.summary.itc_2a, 16740);
    // Delta: 18000 - 16740 = 1260
    assert.equal(res.summary.itc_delta, 1260);
  });

  await t.test('database persistence writes rows to gstr2a_lines', async () => {
    const db = await createTestDb();
    runMigrations(db);

    const res = matchGstr2a(db, {
      companyId: 1,
      period: '062026',
      purchaseInvoices: books,
      portalLines: portal,
      persist: true,
    });

    const lines = db.prepare('SELECT * FROM gstr2a_lines WHERE company_id = 1 AND period = ?').all('062026');
    assert.equal(lines.length, res.rows.length);
    assert.ok(lines.some(l => l.match_status === 'MATCHED'));
    assert.ok(lines.some(l => l.match_status === 'VALUE_DIFF'));
    assert.ok(lines.some(l => l.match_status === 'MISSING_IN_2A'));
    assert.ok(lines.some(l => l.match_status === 'EXTRA_IN_2A'));
    db.close();
  });
});
