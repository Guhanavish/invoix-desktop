'use strict';

const clock = require('../util/clock');

/**
 * Creates an in-app notification (§Wave 4, Item 41).
 *
 * @param {Object} db
 * @param {Object} params
 * @param {number} params.companyId
 * @param {string} params.kind - 'DUE_SOON' | 'OVERDUE' | 'GSTR2A_MISMATCH' | 'SYNC_FAILED' | 'BACKUP_STALE' | 'PORTAL_CALL_FAILED' | 'NEW_VERSION'
 * @param {string} [params.severity='INFO'] - 'INFO' | 'WARNING' | 'ERROR' | 'SUCCESS'
 * @param {string} params.title
 * @param {string} params.body
 * @param {string} [params.refType='']
 * @param {string} [params.refId='']
 * @returns {Object}
 */
function createNotification(db, {
  companyId,
  kind,
  severity = 'INFO',
  title,
  body,
  refType = '',
  refId = ''
} = {}) {
  if (!companyId || !kind || !title) {
    throw new Error('companyId, kind, and title are required to create a notification');
  }

  const res = db.prepare(`
    INSERT INTO notifications (
      company_id, kind, severity, title, body, ref_type, ref_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now','localtime'))
  `).run(companyId, kind, severity, title, body || '', refType, String(refId));

  return {
    id: res.lastInsertRowid,
    company_id: companyId,
    kind,
    severity,
    title,
    body,
    ref_type: refType,
    ref_id: refId
  };
}

/**
 * Lists notifications for a company, optionally filtering for unread.
 *
 * @param {Object} db
 * @param {Object} params
 * @param {number} params.companyId
 * @param {boolean} [params.unreadOnly=false]
 * @param {number} [params.limit=50]
 * @returns {Array}
 */
function listNotifications(db, { companyId, unreadOnly = false, limit = 50 } = {}) {
  let sql = `
    SELECT id, company_id, kind, severity, title, body, ref_type, ref_id, read_at, created_at
    FROM notifications
    WHERE company_id = ?
  `;

  if (unreadOnly) {
    sql += ` AND read_at IS NULL`;
  }

  sql += ` ORDER BY id DESC LIMIT ?`;

  return db.prepare(sql).all(companyId, limit);
}

/**
 * Marks a notification as read.
 *
 * @param {Object} db
 * @param {number} notificationId
 * @returns {boolean}
 */
function markNotificationRead(db, notificationId) {
  const res = db.prepare(`
    UPDATE notifications
    SET read_at = datetime('now','localtime')
    WHERE id = ?
  `).run(notificationId);

  return res.changes > 0;
}

/**
 * Scans the database and generates system alert notifications:
 * 1. Overdue customer invoices
 * 2. GSTR-2A reconciliation discrepancies (VALUE_DIFF, MISSING_IN_2A)
 *
 * @param {Object} db
 * @param {number} companyId
 * @returns {Array} Newly generated alerts
 */
function generateSystemAlerts(db, companyId) {
  const today = clock.today();
  const createdAlerts = [];

  // 1. Check Overdue Invoices
  const overdueInvoices = db.prepare(`
    SELECT id, invoice_no, due_date, grand_total, paid_amount
    FROM invoices
    WHERE company_id = ?
      AND due_date IS NOT NULL
      AND due_date < ?
      AND (grand_total - COALESCE(paid_amount, 0)) > 0.005
    LIMIT 20
  `).all(companyId, today);

  for (const inv of overdueInvoices) {
    const existing = db.prepare(`
      SELECT id FROM notifications
      WHERE company_id = ? AND kind = 'OVERDUE' AND ref_type = 'invoice' AND ref_id = ?
    `).get(companyId, String(inv.id));

    if (!existing) {
      const balance = Math.round(((inv.grand_total || 0) - (inv.paid_amount || 0)) * 100) / 100;
      const notif = createNotification(db, {
        companyId,
        kind: 'OVERDUE',
        severity: 'WARNING',
        title: `Overdue Invoice #${inv.invoice_no}`,
        body: `Invoice #${inv.invoice_no} was due on ${inv.due_date}. Balance remaining: ₹${balance}.`,
        refType: 'invoice',
        refId: inv.id
      });
      createdAlerts.push(notif);
    }
  }

  // 2. Check GSTR-2A Discrepancies
  const mismatches = db.prepare(`
    SELECT id, supplier_gstin, invoice_no, variance, match_status
    FROM gstr2a_lines
    WHERE company_id = ? AND match_status IN ('VALUE_DIFF', 'MISSING_IN_2A')
    LIMIT 10
  `).all(companyId);

  for (const mm of mismatches) {
    const existing = db.prepare(`
      SELECT id FROM notifications
      WHERE company_id = ? AND kind = 'GSTR2A_MISMATCH' AND ref_type = 'gstr2a_line' AND ref_id = ?
    `).get(companyId, String(mm.id));

    if (!existing) {
      const notif = createNotification(db, {
        companyId,
        kind: 'GSTR2A_MISMATCH',
        severity: 'ERROR',
        title: `GSTR-2A Variance: ${mm.match_status}`,
        body: `Supplier ${mm.supplier_gstin} invoice ${mm.invoice_no || 'N/A'} has variance of ₹${mm.variance}.`,
        refType: 'gstr2a_line',
        refId: mm.id
      });
      createdAlerts.push(notif);
    }
  }

  return createdAlerts;
}

module.exports = {
  createNotification,
  listNotifications,
  markNotificationRead,
  generateSystemAlerts
};
