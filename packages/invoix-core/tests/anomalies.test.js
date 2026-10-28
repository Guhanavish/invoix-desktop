'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { scanAnomalies } = require('../src');
const { createTestDatabase } = require('./helpers/test-db');

test('Anomaly & Risk Detection Suite (§Wave 5, Item 45)', async (t) => {
  await t.test('1. a round amount just under the threshold is flagged', async () => {
    const db = await createTestDatabase();

    // Insert voucher with amount 1,95,000 via voucher and voucher_entries
    const vRes = db.prepare(`
      INSERT INTO vouchers (company_id, voucher_type_id, voucher_no, voucher_date, narration)
      VALUES (1, 2, 'PAY-901', '2026-10-15', 'Consulting fee split')
    `).run();

    db.prepare(`
      INSERT INTO voucher_entries (company_id, voucher_id, entry_date, ledger_id, debit, credit)
      VALUES (1, ?, '2026-10-15', 1, 195000.00, 0)
    `).run(vRes.lastInsertRowid);

    const findings = scanAnomalies(db, 1);
    const a001 = findings.find(f => f.ruleId === 'A001');

    assert.ok(a001, 'Rule A001 must flag transaction just under threshold');
    assert.strictEqual(a001.severity, 'MEDIUM');
    assert.strictEqual(a001.refNo, 'PAY-901');
    assert.strictEqual(a001.amount, 195000.00);
  });

  await t.test('2. duplicate invoice numbers are detected and flagged', async () => {
    const db = await createTestDatabase();

    db.prepare(`
      INSERT INTO invoices (company_id, customer_id, invoice_no, invoice_date, grand_total)
      VALUES (1, 1, 'INV-DUP-99', '2026-10-10', 5000)
    `).run();
    db.prepare(`
      INSERT INTO invoices (company_id, customer_id, invoice_no, invoice_date, grand_total)
      VALUES (1, 2, 'INV-DUP-99', '2026-10-12', 7500)
    `).run();

    const findings = scanAnomalies(db, 1);
    const a003 = findings.find(f => f.ruleId === 'A003');

    assert.ok(a003, 'Rule A003 must flag duplicate invoice number');
    assert.strictEqual(a003.severity, 'HIGH');
    assert.strictEqual(a003.refNo, 'INV-DUP-99');
  });

  await t.test('3. high-value transaction missing PAN is flagged', async () => {
    const db = await createTestDatabase();

    // Create party without PAN / short GSTIN
    const custRes = db.prepare(`
      INSERT INTO customers (name, gstin)
      VALUES ('No PAN Enterprise', '')
    `).run();

    const vRes = db.prepare(`
      INSERT INTO vouchers (company_id, voucher_type_id, voucher_no, voucher_date, party_id)
      VALUES (1, 1, 'VCH-HIGH-01', '2026-10-18', ?)
    `).run(custRes.lastInsertRowid);

    db.prepare(`
      INSERT INTO voucher_entries (company_id, voucher_id, entry_date, ledger_id, debit, credit)
      VALUES (1, ?, '2026-10-18', 1, 250000.00, 0)
    `).run(vRes.lastInsertRowid);

    const findings = scanAnomalies(db, 1);
    const a004 = findings.find(f => f.ruleId === 'A004');

    assert.ok(a004, 'Rule A004 must flag transaction >= ₹2,00,000 missing PAN');
    assert.strictEqual(a004.severity, 'HIGH');
    assert.strictEqual(a004.refNo, 'VCH-HIGH-01');
  });
});
