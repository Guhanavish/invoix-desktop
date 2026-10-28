'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { CounterBillingQueue, processCounterBatch } = require('../src');
const { createTestDatabase } = require('./helpers/test-db');

test('Counter PWA Offline-First Billing Suite (§Wave 5, Item 49 / S9)', async (t) => {
  await t.test('1. offline billing queue generates unique identifiers and sequence numbers', async () => {
    const queue = new CounterBillingQueue('COUNTER-A');

    const sale1 = queue.enqueueSale({
      invoice_no: 'POS-001',
      grand_total: 450.00
    });
    const sale2 = queue.enqueueSale({
      grand_total: 1200.00
    });

    assert.strictEqual(queue.getPendingCount(), 2);
    assert.ok(sale1.offlineId.startsWith('COUNTER-A-'));
    assert.strictEqual(sale1.offlineSeq, 1);
    assert.strictEqual(sale2.offlineSeq, 2);
    assert.ok(sale2.invoiceData.invoice_no.startsWith('BILL-COUNTER-A-'));
  });

  await t.test('2. upstream batch processing creates invoices and vouchers idempotently', async () => {
    const db = await createTestDatabase();
    const queue = new CounterBillingQueue('COUNTER-02');

    const s1 = queue.enqueueSale({
      invoice_no: 'BILL-CNT2-101',
      subtotal: 1000,
      tax_amount: 180,
      grand_total: 1180
    });
    const s2 = queue.enqueueSale({
      invoice_no: 'BILL-CNT2-102',
      subtotal: 500,
      tax_amount: 90,
      grand_total: 590
    });

    const batch = queue.exportBatch();
    const summary = processCounterBatch(db, 1, batch);

    assert.strictEqual(summary.processedCount, 2);
    assert.strictEqual(summary.errors.length, 0);

    // Verify invoice created in database
    const inv = db.prepare(`SELECT * FROM invoices WHERE invoice_no = 'BILL-CNT2-101'`).get();
    assert.ok(inv, 'Invoice must exist');
    assert.strictEqual(inv.grand_total, 1180);

    // Re-running same batch is idempotent
    const summary2 = processCounterBatch(db, 1, batch);
    assert.strictEqual(summary2.processedCount, 2, 'Must recognize existing invoices and skip duplicate insert');
  });
});
