'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb } = require('./helpers/test-db');
const { runMigrations } = require('../src/accounting/migration');
const {
  createBatch,
  getBatches,
  getBatchById,
  recordStockMovement,
  postStockJournal,
} = require('../src/accounting/stock');
const { ReportEngine } = require('../src/reports/engine');

test('Stock and Batch Management Suite (§Wave 3, Item 31)', async (t) => {
  const db = await createTestDb();
  runMigrations(db);
  const reportEngine = new ReportEngine();

  // Create a test product
  const pRes = db.prepare(`
    INSERT INTO products (name, description, unit, price, stock_quantity, allow_negative_stock)
    VALUES ('Amoxicillin 500mg', 'Antibiotic Capsules', 'Box', 250, 0, 0)
  `).run();
  const itemId = pRes.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get().id;

  await t.test('a batch expiry within the horizon appears in the expiry report', () => {
    // Register batch expiring in 30 days
    const batch = createBatch(db, {
      companyId: 1,
      itemId,
      batchNo: 'AMX-2026-B1',
      manufacturingDate: '2026-01-01',
      expiryDate: '2026-11-15',
      openingQty: 100,
      valuationRate: 200,
    });

    assert.ok(batch.id > 0, 'Batch should be created with valid ID');
    assert.equal(batch.batch_no, 'AMX-2026-B1');

    // Generate batch expiry report as of 2026-10-20 with 60 days horizon
    const report = reportEngine.generateBatchExpiry(db, {
      companyId: 1,
      horizonDays: 60,
      asOnDate: '2026-10-20',
      omitTimestamp: true,
    });

    assert.equal(report.ok, true);
    assert.ok(report.data.batches.length >= 1, 'Should contain at least one expiring batch');

    const found = report.data.batches.find((b) => b.batch_no === 'AMX-2026-B1');
    assert.ok(found, 'Created batch AMX-2026-B1 must appear in expiry report');
    assert.equal(found.product_id, itemId);
    assert.equal(found.quantity, 100);
    assert.equal(found.value_at_risk, 20000); // 100 * 200
    assert.ok(found.days_remaining > 0 && found.days_remaining <= 60);
  });

  await t.test('a negative stock is flagged, not blocked, when the policy allows it', () => {
    // 1. By default, policy is strict (allow_negative_stock = 0)
    // Current stock for item is 100. Attempting to issue 150 must throw.
    assert.throws(
      () => {
        recordStockMovement(db, {
          companyId: 1,
          itemId,
          outQty: 150,
          allowNegativeStock: false,
        });
      },
      /Negative stock not permitted/
    );

    // 2. When allowNegativeStock is permitted, it succeeds with a warning flag
    const res = recordStockMovement(db, {
      companyId: 1,
      itemId,
      outQty: 150,
      allowNegativeStock: true,
    });

    assert.equal(res.is_negative, true, 'Movement must be flagged as negative');
    assert.equal(res.warning, 'NEGATIVE_STOCK', 'Warning should be NEUTRAL/NEGATIVE_STOCK');
    assert.equal(res.balance_qty, -50, 'Balance qty should reflect negative stock of -50');
  });

  await t.test('a physical count adjustment posts a Stock Journal voucher', () => {
    // Physical count adjustment: counted 60 units vs current book stock (-50)
    const sj = postStockJournal(db, {
      companyId: 1,
      voucherNo: 'SJ-TEST-001',
      voucherDate: '2026-10-21',
      narration: 'Annual stock audit adjustment',
      adjustments: [
        {
          itemId,
          godownId: 1,
          physicalQty: 60,
          bookQty: -50,
          unitRate: 200,
        },
      ],
    });

    assert.ok(sj.voucher_id > 0, 'Stock Journal voucher must be created');
    assert.equal(sj.voucher_no, 'SJ-TEST-001');

    // Verify voucher in DB
    const voucher = db.prepare('SELECT * FROM vouchers WHERE id = ?').get(sj.voucher_id);
    assert.ok(voucher, 'Voucher row must exist in database');

    const vt = db.prepare('SELECT internal_key FROM voucher_types WHERE id = ?').get(voucher.voucher_type_id);
    assert.equal(vt.internal_key, 'STOCK_JOURNAL', 'Voucher type must be STOCK_JOURNAL');

    // Verify voucher item was inserted
    const items = db.prepare('SELECT * FROM voucher_items WHERE voucher_id = ?').all(sj.voucher_id);
    assert.equal(items.length, 1);
    assert.equal(items[0].quantity, 110); // abs(60 - (-50)) = 110

    // Verify stock_ledger entry was posted
    const lastSl = db.prepare(`
      SELECT * FROM stock_ledger WHERE voucher_id = ? AND item_id = ?
    `).get(sj.voucher_id, itemId);

    assert.ok(lastSl, 'stock_ledger movement must be recorded for voucher');
    assert.equal(lastSl.in_qty, 110);
    assert.equal(lastSl.balance_qty, 60, 'Final balance quantity should match physical count of 60');
  });
});
