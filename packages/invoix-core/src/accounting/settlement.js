'use strict';

const clock = require('../util/clock');
const { round2 } = require('../util/money');

/**
 * Determines whether a PDC is OVERDUE, DUE, or CLEARED.
 *
 * @param {string} pdcDueDate - Due date (YYYY-MM-DD)
 * @param {string} [asOfDate] - Cut-off date (defaults to engine clock)
 * @param {string} [status] - Current status from database
 * @returns {'CLEARED' | 'OVERDUE' | 'DUE'}
 */
function pdcDue(pdcDueDate, asOfDate, status = 'PENDING') {
  if (status === 'CLEARED') return 'CLEARED';
  if (status === 'BOUNCED') return 'BOUNCED';
  if (!pdcDueDate) return 'DUE';

  const today = asOfDate || clock.today();
  if (pdcDueDate < today) {
    return 'OVERDUE';
  }
  return 'DUE';
}

/**
 * Retrieves open (unpaid or partially paid) invoices for a party.
 */
function getOpenInvoices(db, companyId, partyId) {
  const rows = db.prepare(`
    SELECT
      i.id,
      COALESCE(i.invoice_no, '') AS invoice_number,
      i.invoice_date,
      i.due_date,
      COALESCE(i.grand_total, 0) AS total,
      COALESCE((SELECT SUM(amount) FROM settlements s WHERE s.invoice_id = i.id), 0) AS settled_amount
    FROM invoices i
    WHERE i.company_id = ? AND i.customer_id = ?
    ORDER BY i.invoice_date ASC, i.id ASC
  `).all(companyId, partyId);

  return rows
    .map(row => {
      const settled = round2(row.settled_amount);
      const total = round2(row.total);
      const outstanding = round2(total - settled);
      return {
        id: row.id,
        invoice_number: row.invoice_number,
        invoice_date: row.invoice_date,
        due_date: row.due_date,
        total,
        settled_amount: settled,
        outstanding_amount: outstanding
      };
    })
    .filter(inv => inv.outstanding_amount > 0.005);
}

/**
 * Allocates a payment / receipt across one or more invoices.
 *
 * @param {Object} db - SQLite database connection
 * @param {number} companyId - Active company ID
 * @param {Object} params - Allocation parameters
 */
function allocatePayment(db, companyId, {
  paymentVoucherId = 0,
  partyId,
  allocations = [],
  mode = 'BANK',
  chequeNo = '',
  chequeDate = '',
  bankName = '',
  bankBranch = '',
  isPdc = 0,
  pdcDueDate = ''
} = {}) {
  if (!partyId) {
    throw new Error('Party ID is required for settlement allocation');
  }
  if (!Array.isArray(allocations) || allocations.length === 0) {
    throw new Error('Allocations array must contain at least one item');
  }

  const createdSettlements = [];
  const stmtInsert = db.prepare(`
    INSERT INTO settlements (
      company_id, voucher_id, party_id, invoice_id, amount,
      mode, cheque_no, cheque_date, bank_name, bank_branch,
      is_pdc, pdc_due_date, pdc_status, reconciled
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
  `);

  const stmtUpdateInvoice = db.prepare(`
    UPDATE invoices
    SET paid_amount = ?
    WHERE id = ?
  `);

  for (const item of allocations) {
    const invoiceId = Number(item.invoiceId || item.invoice_id);
    const amount = round2(Number(item.amount || 0));

    if (!invoiceId || amount <= 0) continue;

    const inv = db.prepare(`
      SELECT id, COALESCE(grand_total, 0) AS total, paid_amount
      FROM invoices
      WHERE id = ? AND company_id = ?
    `).get(invoiceId, companyId);

    if (!inv) {
      throw new Error(`Invoice #${invoiceId} not found for company ${companyId}`);
    }

    const existingSettled = db.prepare(`
      SELECT COALESCE(SUM(amount), 0) AS settled
      FROM settlements
      WHERE invoice_id = ?
    `).get(invoiceId)?.settled || 0;

    const maxAllocatable = round2(inv.total - existingSettled);
    if (amount > round2(maxAllocatable + 0.01)) {
      throw new Error(
        `Over-allocation rejected: requested amount ₹${amount} exceeds invoice #${invoiceId} outstanding balance ₹${maxAllocatable}`
      );
    }

    const pdcStatus = isPdc ? pdcDue(pdcDueDate, clock.today(), 'PENDING') : 'CLEARED';

    stmtInsert.run(
      companyId,
      paymentVoucherId,
      partyId,
      invoiceId,
      amount,
      mode,
      chequeNo,
      chequeDate,
      bankName,
      bankBranch,
      isPdc ? 1 : 0,
      pdcDueDate,
      pdcStatus
    );

    const settlementId = db.prepare('SELECT last_insert_rowid() AS id').get()?.id || 0;

    // Recalculate invoice paid amount from settlements
    const newTotalSettled = round2(existingSettled + amount);
    stmtUpdateInvoice.run(newTotalSettled, invoiceId);

    createdSettlements.push({
      id: settlementId,
      invoice_id: invoiceId,
      amount
    });
  }

  return {
    ok: true,
    settlements: createdSettlements
  };
}

/**
 * Removes an allocation from settlements and restores invoice outstanding balance.
 */
function unallocate(db, settlementId) {
  const row = db.prepare(`
    SELECT * FROM settlements WHERE id = ?
  `).get(settlementId);

  if (!row) {
    throw new Error(`Settlement #${settlementId} not found`);
  }

  if (row.invoice_id) {
    const inv = db.prepare('SELECT id, COALESCE(grand_total, 0) AS total, paid_amount FROM invoices WHERE id = ?').get(row.invoice_id);
    if (inv) {
      const remainingSettled = db.prepare(`
        SELECT COALESCE(SUM(amount), 0) AS settled
        FROM settlements
        WHERE invoice_id = ? AND id != ?
      `).get(row.invoice_id, settlementId)?.settled || 0;

      const newPaid = round2(remainingSettled);
      db.prepare('UPDATE invoices SET paid_amount = ? WHERE id = ?').run(newPaid, row.invoice_id);
    }
  }

  db.prepare('DELETE FROM settlements WHERE id = ?').run(settlementId);
  return { ok: true, removed_id: settlementId };
}

/**
 * Lists settlements for a party.
 */
function getPartySettlements(db, companyId, partyId) {
  return db.prepare(`
    SELECT
      s.*,
      COALESCE(i.invoice_no, '') AS invoice_number,
      COALESCE(i.grand_total, 0) AS invoice_total
    FROM settlements s
    LEFT JOIN invoices i ON s.invoice_id = i.id
    WHERE s.company_id = ? AND s.party_id = ?
    ORDER BY s.id DESC
  `).all(companyId, partyId);
}

module.exports = {
  pdcDue,
  getOpenInvoices,
  allocatePayment,
  unallocate,
  getPartySettlements
};
