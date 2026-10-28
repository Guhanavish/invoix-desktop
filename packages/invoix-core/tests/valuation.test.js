'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb } = require('./helpers/test-db');
const { runMigrations } = require('../src/accounting/migration');
const {
  ValuationMethod,
  getValuationMethod,
  setValuationMethod,
  applyReceiptValuation,
  applyIssueValuation,
} = require('../src/accounting/valuation');
const { createBatch } = require('../src/accounting/stock');
const { ReportEngine } = require('../src/reports/engine');

test('Stock Valuation Layer (§Wave 3, Item 32)', async (t) => {
  const db = await createTestDb();
  runMigrations(db);
  const reportEngine = new ReportEngine();

  // Create product
  const pRes = db.prepare(`
    INSERT INTO products (name, description, unit, price, stock_quantity)
    VALUES ('Widget Pro', 'High-grade widget', 'Pcs', 100, 0)
  `).run();
  const itemId = pRes.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get().id;

  await t.test('FIFO consumes the earliest batch first', () => {
    // Switch company valuation method to FIFO
    setValuationMethod(db, 1, 'FIFO');
    assert.equal(getValuationMethod(db, 1), 'FIFO');

    // Create 3 batches with different expiry dates and rates
    // Batch 1: Expires Nov 2026, 50 units @ Rs 100
    const b1 = createBatch(db, {
      companyId: 1,
      itemId,
      batchNo: 'BATCH-NOV',
      expiryDate: '2026-11-01',
      openingQty: 50,
      valuationRate: 100,
    });

    // Batch 2: Expires Dec 2026, 50 units @ Rs 120
    const b2 = createBatch(db, {
      companyId: 1,
      itemId,
      batchNo: 'BATCH-DEC',
      expiryDate: '2026-12-01',
      openingQty: 50,
      valuationRate: 120,
    });

    // Batch 3: Expires Jan 2027, 50 units @ Rs 150
    const b3 = createBatch(db, {
      companyId: 1,
      itemId,
      batchNo: 'BATCH-JAN',
      expiryDate: '2027-01-01',
      openingQty: 50,
      valuationRate: 150,
    });

    // Issue 70 units under FIFO
    // Should consume all 50 units of Batch 1 (earliest, @ 100 = 5000)
    // and 20 units of Batch 2 (@ 120 = 2400)
    // Total cost = 7400, effective rate = 7400 / 70 = 105.71
    const issueRes = applyIssueValuation(db, {
      companyId: 1,
      itemId,
      godownId: 1,
      qty: 70,
      method: 'FIFO',
    });

    assert.equal(issueRes.consumed_batches.length, 2, 'Should consume exactly 2 batches');
    assert.equal(issueRes.consumed_batches[0].batch_no, 'BATCH-NOV', 'Earliest expiring batch BATCH-NOV must be consumed first');
    assert.equal(issueRes.consumed_batches[0].consumed_qty, 50);
    assert.equal(issueRes.consumed_batches[0].rate, 100);

    assert.equal(issueRes.consumed_batches[1].batch_no, 'BATCH-DEC', 'Second batch BATCH-DEC consumed next');
    assert.equal(issueRes.consumed_batches[1].consumed_qty, 20);
    assert.equal(issueRes.consumed_batches[1].rate, 120);

    assert.equal(issueRes.total_cost, 7400);

    // Verify remaining batch quantities in DB
    const checkB1 = db.prepare('SELECT qty_in_hand FROM batches WHERE id = ?').get(b1.id);
    const checkB2 = db.prepare('SELECT qty_in_hand FROM batches WHERE id = ?').get(b2.id);
    const checkB3 = db.prepare('SELECT qty_in_hand FROM batches WHERE id = ?').get(b3.id);

    assert.equal(checkB1.qty_in_hand, 0, 'Batch 1 must be exhausted (0)');
    assert.equal(checkB2.qty_in_hand, 30, 'Batch 2 must have 30 units remaining');
    assert.equal(checkB3.qty_in_hand, 50, 'Batch 3 must remain untouched (50)');
  });

  await t.test('the weighted average is recomputed on each receipt', () => {
    // Create new test product for MWA testing
    const mRes = db.prepare(`
      INSERT INTO products (name, description, unit, price, stock_quantity)
      VALUES ('Raw Material X', 'Industrial compound', 'Kg', 50, 0)
    `).run();
    const rawId = mRes.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get().id;

    // First receipt: 100 kg @ Rs 50 -> total 5,000, avg = 50
    const r1 = applyReceiptValuation(db, {
      companyId: 1,
      itemId: rawId,
      godownId: 1,
      qty: 100,
      rate: 50,
      method: 'WEIGHTED_AVERAGE',
    });
    assert.equal(r1.balance_qty, 100);
    assert.equal(r1.balance_value, 5000);
    assert.equal(r1.avg_rate, 50);

    // Second receipt: 100 kg @ Rs 70 -> total 5000 + 7000 = 12,000, qty = 200, avg = 60
    const r2 = applyReceiptValuation(db, {
      companyId: 1,
      itemId: rawId,
      godownId: 1,
      qty: 100,
      rate: 70,
      method: 'WEIGHTED_AVERAGE',
    });
    assert.equal(r2.balance_qty, 200);
    assert.equal(r2.balance_value, 12000);
    assert.equal(r2.avg_rate, 60, 'Weighted average recomputed to 60 on second receipt');

    // Third receipt: 50 kg @ Rs 100 -> total 12000 + 5000 = 17,000, qty = 250, avg = 68
    const r3 = applyReceiptValuation(db, {
      companyId: 1,
      itemId: rawId,
      godownId: 1,
      qty: 50,
      rate: 100,
      method: 'WEIGHTED_AVERAGE',
    });
    assert.equal(r3.balance_qty, 250);
    assert.equal(r3.balance_value, 17000);
    assert.equal(r3.avg_rate, 68, 'Weighted average recomputed to 68 on third receipt');
  });

  await t.test('the Stock Valuation report shows a cost, not just a quantity', () => {
    // Generate Stock Valuation report
    const report = reportEngine.generateStockValuation(db, {
      companyId: 1,
      omitTimestamp: true,
    });

    assert.equal(report.ok, true);
    assert.ok(report.data.items.length > 0, 'Report must contain stock items');

    const item = report.data.items.find((it) => it.product_name === 'Raw Material X');
    assert.ok(item, 'Report must list Raw Material X');

    // Shows quantity
    assert.equal(item.quantity, 250);

    // Shows cost and valuation rate
    assert.equal(item.valuation_rate, 68);
    assert.equal(item.valuation_value, 17000);
    assert.equal(item.ledger_value, 17000);

    // Summary totals cost
    assert.ok(report.data.summary.total_stock_value > 0);
  });
});
