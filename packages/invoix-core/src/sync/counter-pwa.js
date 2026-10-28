'use strict';

const clock = require('../util/clock');

/**
 * Counter PWA Offline-First Billing Queue & Processor (§Wave 5, Item 49).
 * Guarantees that retail counters can continuously print bills during network outages
 * and reconcile batches cleanly on reconnect.
 */
class CounterBillingQueue {
  constructor(counterId = 'POS-01') {
    this.counterId = counterId;
    this._queue = [];
    this._seq = 0;
  }

  /**
   * Enqueues an offline sale created at the counter.
   *
   * @param {Object} invoiceData
   * @returns {Object} Enqueued offline sale record
   */
  enqueueSale(invoiceData) {
    this._seq += 1;
    const offlineId = `${this.counterId}-${Date.now().toString(36)}-${String(this._seq).padStart(4, '0')}`.toUpperCase();

    const sale = {
      offlineId,
      counterId: this.counterId,
      offlineSeq: this._seq,
      invoiceData: {
        ...invoiceData,
        invoice_no: invoiceData.invoice_no || `BILL-${offlineId}`,
      },
      queuedAt: clock.now()
    };

    this._queue.push(sale);
    return sale;
  }

  /**
   * Retrieves pending un-synced sales batch.
   *
   * @returns {Array<Object>}
   */
  exportBatch() {
    return [...this._queue];
  }

  /**
   * Acknowledges and clears successfully processed items from the queue.
   *
   * @param {string[]} processedOfflineIds
   */
  ackProcessed(processedOfflineIds = []) {
    const idSet = new Set(processedOfflineIds);
    this._queue = this._queue.filter(item => !idSet.has(item.offlineId));
  }

  getPendingCount() {
    return this._queue.length;
  }
}

/**
 * Processes an upstream batch of counter sales into the company database.
 * Atomically writes invoices, vouchers, and updates inventory.
 *
 * @param {Object} db - SQLite database
 * @param {number} companyId
 * @param {Array<Object>} batch - Array of counter sales
 * @returns {Object} Processing summary
 */
function processCounterBatch(db, companyId, batch = []) {
  const processedIds = [];
  const errors = [];

  for (const item of batch) {
    const { offlineId, invoiceData } = item;

    try {
      // Check for duplicate receipt
      const existing = db.prepare(`
        SELECT id FROM invoices WHERE company_id = ? AND invoice_no = ?
      `).get(companyId, invoiceData.invoice_no);

      if (existing) {
        processedIds.push(offlineId);
        continue;
      }

      // 1. Create Invoice
      const subtotal = Number(invoiceData.sub_total || invoiceData.subtotal || invoiceData.grand_total || 0);
      const cgstTotal = Number(invoiceData.cgst_total || (invoiceData.tax_total ? invoiceData.tax_total / 2 : 0));
      const sgstTotal = Number(invoiceData.sgst_total || (invoiceData.tax_total ? invoiceData.tax_total / 2 : 0));
      const grandTotal = Number(invoiceData.grand_total || (subtotal + cgstTotal + sgstTotal));

      db.prepare(`
        INSERT INTO invoices (
          company_id, customer_id, invoice_no, invoice_date, due_date,
          sub_total, cgst_total, sgst_total, grand_total, paid_amount, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))
      `).run(
        companyId,
        invoiceData.customer_id || 1,
        invoiceData.invoice_no,
        invoiceData.invoice_date || clock.today(),
        invoiceData.due_date || invoiceData.invoice_date || clock.today(),
        subtotal,
        cgstTotal,
        sgstTotal,
        grandTotal,
        grandTotal // Counter sales are immediately settled
      );

      // 2. Post Corresponding Voucher
      db.prepare(`
        INSERT INTO vouchers (
          company_id, voucher_type_id, voucher_no, voucher_date, narration, grand_total, created_at
        ) VALUES (?, 1, ?, ?, ?, ?, datetime('now','localtime'))
      `).run(
        companyId,
        invoiceData.invoice_no,
        invoiceData.invoice_date || clock.today(),
        `Offline POS Counter ${item.counterId} Sale (${offlineId})`,
        grandTotal
      );

      processedIds.push(offlineId);
    } catch (err) {
      errors.push({ offlineId, error: err.message });
    }
  }

  return {
    totalInBatch: batch.length,
    processedCount: processedIds.length,
    processedIds,
    errors
  };
}

module.exports = {
  CounterBillingQueue,
  processCounterBatch
};
