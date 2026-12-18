'use strict';

const clock = require('../util/clock');
const { pdcDue, recomputeInvoicePaidAmount, runInTransaction } = require('./settlement');

/**
 * Lists post-dated cheques (PDC) from settlements.
 */
function listPdcCheques(db, companyId, { status = '', from = '', to = '' } = {}) {
  let sql = `
    SELECT
      s.*,
      c.name AS party_name,
      c.phone AS party_phone,
      COALESCE(i.invoice_no, '') AS invoice_number
    FROM settlements s
    LEFT JOIN customers c ON s.party_id = c.id
    LEFT JOIN invoices i ON s.invoice_id = i.id
    WHERE s.company_id = ? AND s.is_pdc = 1
  `;
  const params = [companyId];

  if (from) {
    sql += ' AND s.pdc_due_date >= ?';
    params.push(from);
  }
  if (to) {
    sql += ' AND s.pdc_due_date <= ?';
    params.push(to);
  }

  sql += ' ORDER BY s.pdc_due_date ASC, s.id ASC';

  const rows = db.prepare(sql).all(...params);
  const today = clock.today();

  const cheques = rows.map((r) => {
    const computedStatus = r.pdc_status === 'CLEARED' || r.pdc_status === 'BOUNCED'
      ? r.pdc_status
      : pdcDue(r.pdc_due_date, today, r.pdc_status);

    return {
      ...r,
      effective_status: computedStatus,
    };
  });

  if (status) {
    const upper = status.toUpperCase();
    return cheques.filter((c) => c.effective_status === upper);
  }

  return cheques;
}

/**
 * Updates a PDC cheque's status ('CLEARED', 'BOUNCED', 'PENDING').
 *
 * A BOUNCED cheque keeps its row for history but stops counting towards the
 * invoice's paid amount; the invoice is recomputed from the remaining
 * settlements, and an audit entry records the bounce. Moving a cheque back
 * out of BOUNCED makes it count again and recomputes once more.
 */
function updateChequeStatus(db, companyId, settlementId, status, clearedDate = '') {
  const s = db.prepare(`
    SELECT * FROM settlements WHERE id = ? AND company_id = ?
  `).get(settlementId, companyId);

  if (!s) {
    throw new Error(`Cheque settlement #${settlementId} not found`);
  }

  const validStatuses = ['CLEARED', 'BOUNCED', 'PENDING'];
  const upper = String(status || '').toUpperCase();
  if (!validStatuses.includes(upper)) {
    throw new Error(`Invalid PDC status: ${status}. Expected: ${validStatuses.join(', ')}`);
  }

  const date = upper === 'CLEARED' ? (clearedDate || clock.today()) : '';
  const previousStatus = String(s.pdc_status || 'PENDING').toUpperCase();

  return runInTransaction(db, () => {
    db.prepare(`
      UPDATE settlements
      SET pdc_status = ?, pdc_cleared_date = ?
      WHERE id = ?
    `).run(upper, date, settlementId);

    let invoicePaidAmount = null;
    if (s.invoice_id) {
      invoicePaidAmount = recomputeInvoicePaidAmount(db, s.invoice_id);

      if (upper === 'BOUNCED' && previousStatus !== 'BOUNCED') {
        try {
          db.prepare(`
            INSERT INTO audit_log (company_id, user_id, entity, entity_id, action, field, old_value, new_value, reason)
            VALUES (?, 'local', 'settlement', ?, 'BOUNCE', 'pdc_status', ?, 'BOUNCED', ?)
          `).run(
            companyId,
            settlementId,
            previousStatus,
            `Cheque${s.cheque_no ? ` ${s.cheque_no}` : ''} bounced; invoice #${s.invoice_id} paid amount recomputed`
          );
        } catch (_) {
          // Audit log is best-effort; the reconciliation above is what matters.
        }
      }
    }

    return {
      ok: true,
      settlement_id: settlementId,
      status: upper,
      cleared_date: date,
      invoice_id: s.invoice_id || 0,
      invoice_paid_amount: invoicePaidAmount,
    };
  });
}

module.exports = {
  listPdcCheques,
  updateChequeStatus,
};
