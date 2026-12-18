'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src');
const { createTestDb } = require('./helpers/test-db');
const { runMigrations } = require('../src/accounting/migration');
const { computeDocumentTax, computeLineTax } = require('../src/vat/gst');
const {
  setValuationMethod,
  applyReceiptValuation,
  applyIssueValuation,
  computeMovingWeightedAverage,
} = require('../src/accounting/valuation');
const { createBatch } = require('../src/accounting/stock');

test('Bug regressions: money, GST, posting and stock', async (t) => {
  await t.test('negative half-paise rounding is symmetric', () => {
    assert.equal(core.toPaise(1.005), 101);
    assert.equal(core.toPaise(-1.005), -101);
    assert.equal(core.round2(-1.005), -1.01);
  });

  await t.test('amount in words is available from the shared core', () => {
    assert.equal(
      core.toRupeesInWords(1234.56),
      'One Thousand Two Hundred Thirty Four Rupees Fifty Six Paise Only'
    );
    assert.equal(core.toRupeesInWords(0), 'Zero Rupees Only');
  });

  await t.test('an explicit zero quantity is not charged as one unit', () => {
    const res = computeLineTax(
      { quantity: 0, rate: 100, gst_rate: 18 },
      { taxUnitStateCode: '27', placeOfSupplyStateCode: '27' }
    );
    assert.equal(res.quantity, 0);
    assert.equal(res.taxable_value, 0);
    assert.equal(res.cgst, 0);
    assert.equal(res.sgst, 0);
  });

  await t.test('RCM cess is part of the self-assessed liability', () => {
    const res = computeLineTax(
      { quantity: 1, rate: 100, gst_rate: 0, cess_rate: 10 },
      { taxUnitStateCode: '27', placeOfSupplyStateCode: '27', isReverseCharge: true }
    );
    assert.equal(res.cess, 10);
    assert.equal(res.rcm_tax, 10);
    const summary = computeDocumentTax(
      [{ quantity: 1, rate: 100, gst_rate: 0, cess_rate: 10 }],
      { taxUnitStateCode: '27', placeOfSupplyStateCode: '27', isReverseCharge: true }
    );
    assert.equal(summary.rcm_tax_total, 10);
    assert.equal(summary.rcm_total, 10);
    assert.equal(summary.taxable_value, 100);
    assert.equal(summary.is_reverse_charge, true);
  });

  const context = {
    taxUnitStateCode: '27',
    ledgers: {
      sales: 101, purchase: 102, receivable: 201, payable: 202,
      output_cgst: 401, output_sgst: 402, output_igst: 403, output_cess: 404,
      input_cgst: 405, input_sgst: 406, input_igst: 407, input_cess: 408,
    },
  };

  await t.test('credit and debit notes with cess post in balance', () => {
    const items = [{ quantity: 1, rate: 100, gst_rate: 0, cess_rate: 10 }];
    const credit = core.postVoucher({
      id: 1, internal_key: 'CREDIT_NOTE', voucher_date: '2026-06-01',
      party_id: 501, party_ledger_id: 201,
    }, items, context);
    assert.ok(credit.entries.some((e) => e.ledger_id === 404 && e.debit === 10));
    assert.equal(core.isBalanced(credit.entries), true);

    const debit = core.postVoucher({
      id: 2, internal_key: 'DEBIT_NOTE', voucher_date: '2026-06-01',
      party_id: 501, party_ledger_id: 202,
    }, items, context);
    assert.ok(debit.entries.some((e) => e.ledger_id === 408 && e.credit === 10));
    assert.equal(core.isBalanced(debit.entries), true);
  });

  await t.test('an RCM purchase records input credit and self-assessed liability', () => {
    const res = core.postVoucher({
      id: 3, internal_key: 'PURCHASE', voucher_date: '2026-06-01',
      party_id: 501, party_ledger_id: 202, is_reverse_charge: true,
      place_of_supply: '27',
    }, [{ quantity: 1, rate: 100, gst_rate: 18 }], context);
    assert.equal(core.isBalanced(res.entries), true);
    assert.ok(res.entries.some((e) => e.ledger_id === 405 && e.debit === 18));
    assert.ok(res.entries.some((e) => e.ledger_id === 401 && e.credit === 18));
  });

  await t.test('a full MWA issue leaves no negative residual value', () => {
    const res = computeMovingWeightedAverage(
      { balance_qty: 3, balance_value: 100.01 },
      { out_qty: 3 }
    );
    assert.equal(res.balance_qty, 0);
    assert.equal(res.balance_value, 0);
  });

  await t.test('multi-batch FIFO issues keep correct running balances', async () => {
    const db = await createTestDb();
    runMigrations(db);
    setValuationMethod(db, 1, 'FIFO');
    const p = db.prepare(
      'INSERT INTO products (name, unit, price, stock_quantity) VALUES (?, ?, ?, 0)'
    ).run('Widget', 'Pcs', 120);
    const itemId = Number(p.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get().id);
    const b1 = createBatch(db, {
      companyId: 1, itemId, batchNo: 'B1', expiryDate: '2026-11-01', openingQty: 0, valuationRate: 100,
    });
    const b2 = createBatch(db, {
      companyId: 1, itemId, batchNo: 'B2', expiryDate: '2026-12-01', openingQty: 0, valuationRate: 120,
    });

    applyReceiptValuation(db, { companyId: 1, itemId, godownId: 1, batchId: b1.id, qty: 50, rate: 100, entryDate: '2026-06-01' });
    applyReceiptValuation(db, { companyId: 1, itemId, godownId: 1, batchId: b2.id, qty: 50, rate: 120, entryDate: '2026-06-02' });

    const issue = applyIssueValuation(db, {
      companyId: 1, itemId, godownId: 1, qty: 70, entryDate: '2026-06-03',
    });
    assert.equal(issue.total_cost, 7400);
    assert.equal(issue.balance_qty, 30);
    assert.equal(issue.balance_value, 3600);
    assert.equal(issue.remaining_unfulfilled, 0);
    const rows = db.prepare(
      'SELECT balance_qty, balance_value FROM stock_ledger WHERE item_id = ? AND out_qty > 0 ORDER BY id ASC'
    ).all(itemId);
    assert.deepEqual(rows.map((r) => r.balance_qty), [50, 30]);
    assert.deepEqual(rows.map((r) => r.balance_value), [6000, 3600]);
    assert.equal(db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(itemId).stock_quantity, 30);
  });

  await t.test('negative stock is refused unless explicitly allowed', async () => {
    const db = await createTestDb();
    runMigrations(db);
    const p = db.prepare(
      'INSERT INTO products (name, unit, price, stock_quantity) VALUES (?, ?, ?, 0)'
    ).run('Widget', 'Pcs', 100);
    const itemId = Number(p.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get().id);
    applyReceiptValuation(db, { companyId: 1, itemId, godownId: 1, qty: 10, rate: 100, entryDate: '2026-06-01' });
    assert.throws(
      () => applyIssueValuation(db, { companyId: 1, itemId, godownId: 1, qty: 20, entryDate: '2026-06-02' }),
      /Negative stock not permitted/
    );
  });
});
