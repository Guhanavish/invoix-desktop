'use strict';

const clock = require('../util/clock');
const { round2 } = require('../util/money');

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Parses a strict YYYY-MM-DD calendar date into UTC milliseconds.
 * Returns null when the value is not a real date in that exact format.
 */
function parseIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  const parsed = new Date(0);
  parsed.setUTCHours(0, 0, 0, 0);
  parsed.setUTCFullYear(year, month - 1, day);
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    return null;
  }
  return parsed.getTime();
}

/**
 * Runs `fn` inside one SQLite transaction when the adapter exposes exec().
 * Rolls back and rethrows on any error. Adapters without transactions still
 * run `fn`, so callers must validate before writing (allocatePayment does).
 */
function runInTransaction(db, fn) {
  if (!db || typeof db.exec !== 'function') return fn();

  let inTransaction = false;
  try {
    db.exec('BEGIN');
    inTransaction = true;
    const result = fn();
    db.exec('COMMIT');
    inTransaction = false;
    return result;
  } catch (err) {
    if (inTransaction) {
      try { db.exec('ROLLBACK'); } catch (_) {}
    }
    throw err;
  }
}

/**
 * Recomputes invoices.paid_amount from the settlements that still count.
 * A BOUNCED cheque stays in the register for history but no longer counts.
 *
 * @returns {number} The recomputed paid amount.
 */
function recomputeInvoicePaidAmount(db, invoiceId) {
  const id = Number(invoiceId || 0);
  if (!id) return 0;

  const settled = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS settled
    FROM settlements
    WHERE invoice_id = ? AND COALESCE(pdc_status, '') <> 'BOUNCED'
  `).get(id)?.settled || 0;

  const paid = round2(settled);
  db.prepare('UPDATE invoices SET paid_amount = ? WHERE id = ?').run(paid, id);
  return paid;
}

/**
 * Determines whether a PDC is OVERDUE, DUE, CLEARED or BOUNCED.
 *
 * Dates are validated as real YYYY-MM-DD calendar dates and compared as
 * dates, never as strings (string comparison misorders unpadded input).
 *
 * @param {string} pdcDueDate - Due date (YYYY-MM-DD)
 * @param {string} [asOfDate] - Cut-off date (defaults to engine clock)
 * @param {string} [status] - Current status from database
 * @returns {'CLEARED' | 'BOUNCED' | 'OVERDUE' | 'DUE'}
 */
function pdcDue(pdcDueDate, asOfDate, status = 'PENDING') {
  if (status === 'CLEARED') return 'CLEARED';
  if (status === 'BOUNCED') return 'BOUNCED';
  if (!pdcDueDate) return 'DUE';

  const dueMs = parseIsoDate(pdcDueDate);
  if (dueMs === null) {
    throw new Error(`Invalid PDC due date "${pdcDueDate}": expected a real date in YYYY-MM-DD format.`);
  }

  const today = asOfDate || clock.today();
  const todayMs = parseIsoDate(today);
  if (todayMs === null) {
    throw new Error(`Invalid as-of date "${today}": expected a real date in YYYY-MM-DD format.`);
  }

  return dueMs < todayMs ? 'OVERDUE' : 'DUE';
}

/**
 * Retrieves open (unpaid or partially paid) invoices for a party.
 * BOUNCED settlements do not count towards the settled amount.
 */
function getOpenInvoices(db, companyId, partyId) {
  const rows = db.prepare(`
    SELECT
      i.id,
      COALESCE(i.invoice_no, '') AS invoice_number,
      i.invoice_date,
      i.due_date,
      COALESCE(i.grand_total, 0) AS total,
      COALESCE((
        SELECT SUM(s.amount) FROM settlements s
        WHERE s.invoice_id = i.id AND COALESCE(s.pdc_status, '') <> 'BOUNCED'
      ), 0) AS settled_amount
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
 * Every allocation is validated BEFORE anything is written, and the writes
 * run in one transaction, so a rejected batch never leaves partial rows.
 * When paymentVoucherId resolves to a voucher, the sum of the allocations may
 * not exceed that voucher's amount.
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

  const voucherId = Number(paymentVoucherId || 0);

  // Phase 1: validate the whole batch before writing anything.
  const planned = [];
  const plannedByInvoice = new Map();
  let plannedTotal = 0;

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
      WHERE invoice_id = ? AND COALESCE(pdc_status, '') <> 'BOUNCED'
    `).get(invoiceId)?.settled || 0;

    // Earlier lines in this same batch are not in the database yet, so count
    // them here or two lines could jointly over-allocate one invoice.
    const alreadyPlanned = plannedByInvoice.get(invoiceId) || 0;
    const maxAllocatable = round2(inv.total - existingSettled - alreadyPlanned);
    if (amount > round2(maxAllocatable + 0.01)) {
      throw new Error(
        `Over-allocation rejected: requested amount ₹${amount} exceeds invoice #${invoiceId} outstanding balance ₹${maxAllocatable}`
      );
    }

    planned.push({ invoiceId, amount });
    plannedByInvoice.set(invoiceId, round2(alreadyPlanned + amount));
    plannedTotal = round2(plannedTotal + amount);
  }

  // The payment voucher is the source of truth for how much money moved:
  // allocations can never total more than it. Only enforced when it resolves.
  if (voucherId > 0) {
    const payment = db.prepare(`
      SELECT id, COALESCE(grand_total, 0) AS amount
      FROM vouchers
      WHERE id = ? AND company_id = ?
    `).get(voucherId, companyId);

    if (payment) {
      const paymentAmount = round2(Number(payment.amount) || 0);
      if (plannedTotal > round2(paymentAmount + 0.01)) {
        throw new Error(
          `Over-allocation rejected: allocations total ₹${plannedTotal} exceed payment voucher #${voucherId} amount ₹${paymentAmount}`
        );
      }
    }
  }

  if (planned.length === 0) {
    return { ok: true, settlements: [] };
  }

  const pdcStatus = isPdc ? pdcDue(pdcDueDate, clock.today(), 'PENDING') : 'CLEARED';

  const createdSettlements = runInTransaction(db, () => {
    const stmtInsert = db.prepare(`
      INSERT INTO settlements (
        company_id, voucher_id, party_id, invoice_id, amount,
        mode, cheque_no, cheque_date, bank_name, bank_branch,
        is_pdc, pdc_due_date, pdc_status, reconciled
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
    `);

    const inserted = [];
    for (const { invoiceId, amount } of planned) {
      stmtInsert.run(
        companyId,
        voucherId,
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

      // Recalculate invoice paid amount from the settlements that count.
      recomputeInvoicePaidAmount(db, invoiceId);

      inserted.push({
        id: settlementId,
        invoice_id: invoiceId,
        amount
      });
    }
    return inserted;
  });

  return {
    ok: true,
    settlements: createdSettlements
  };
}

/**
 * Removes an allocation from settlements and restores invoice outstanding balance.
 *
 * @param {Object} db - SQLite database connection
 * @param {number} settlementId - Settlement to remove
 * @param {number} [companyId] - When set, the settlement must belong to this company
 * @param {Object} [options]
 * @param {boolean} [options.force=false] - Allow removing a CLEARED PDC or reconciled settlement
 */
function unallocate(db, settlementId, companyId, options = {}) {
  // Backwards-compatible call shape: unallocate(db, id, { force })
  let scopedCompanyId = Number(companyId || 0);
  let force = Boolean(options && options.force);
  if (companyId && typeof companyId === 'object') {
    force = Boolean(companyId.force);
    scopedCompanyId = 0;
  }

  const row = scopedCompanyId > 0
    ? db.prepare('SELECT * FROM settlements WHERE id = ? AND company_id = ?').get(settlementId, scopedCompanyId)
    : db.prepare('SELECT * FROM settlements WHERE id = ?').get(settlementId);

  if (!row) {
    throw new Error(scopedCompanyId > 0
      ? `Settlement #${settlementId} not found for company ${scopedCompanyId}`
      : `Settlement #${settlementId} not found`);
  }

  // A cleared cheque (or a reconciled bank settlement) already moved real
  // money: removing it silently would un-reconcile the bank. Require force.
  const isClearedPdc = Number(row.is_pdc) === 1 && row.pdc_status === 'CLEARED';
  const isReconciled = Number(row.reconciled) === 1;
  if (!force && (isClearedPdc || isReconciled)) {
    const what = isClearedPdc
      ? `cleared PDC cheque${row.cheque_no ? ` ${row.cheque_no}` : ''}`
      : 'reconciled bank settlement';
    throw new Error(`Settlement #${settlementId} is a ${what}. Pass { force: true } to unallocate it anyway.`);
  }

  return runInTransaction(db, () => {
    // Reverse the bank-reconciliation pointer so no statement line is left
    // matched to a settlement that no longer exists.
    try {
      db.prepare(`
        UPDATE bank_statement_lines
        SET matched = 0, matched_settlement_id = 0
        WHERE matched_settlement_id = ?
      `).run(settlementId);
    } catch (_) {
      // Bank reconciliation tables are optional in older databases.
    }

    db.prepare('DELETE FROM settlements WHERE id = ?').run(settlementId);

    // Recompute AFTER the delete so the removed row no longer counts.
    if (row.invoice_id) {
      const inv = db.prepare('SELECT id FROM invoices WHERE id = ?').get(row.invoice_id);
      if (inv) recomputeInvoicePaidAmount(db, row.invoice_id);
    }

    return { ok: true, removed_id: settlementId };
  });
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
  getPartySettlements,
  recomputeInvoicePaidAmount,
  runInTransaction
};
