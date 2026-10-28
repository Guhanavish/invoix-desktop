'use strict';

const crypto = require('crypto');
const clock = require('../util/clock');
const { round2 } = require('../util/money');
const { allocatePayment } = require('./settlement');

/**
 * Creates a public, tokenised payment or statement link for an invoice / party.
 *
 * @param {Object} db - SQLite database connection
 * @param {Object} params
 * @param {number} params.companyId - Company ID
 * @param {number} params.invoiceId - Invoice ID
 * @param {number} [params.amount] - Payment amount (defaults to invoice balance)
 * @param {string} [params.expiresAt] - Optional ISO expiration date string
 * @param {string} [params.kind='PAYMENT'] - Link kind ('PAYMENT' | 'STATEMENT')
 * @param {string} [params.token] - Optional preset token (generated if omitted)
 * @returns {Object} Created link record
 */
function createPaymentLink(db, {
  companyId,
  invoiceId,
  amount,
  expiresAt = null,
  kind = 'PAYMENT',
  token
} = {}) {
  if (!companyId || !invoiceId) {
    throw new Error('companyId and invoiceId are required to create a payment link');
  }

  const invoice = db.prepare(`
    SELECT id, grand_total, paid_amount, customer_id, invoice_no, invoice_date, due_date
    FROM invoices
    WHERE id = ? AND company_id = ?
  `).get(invoiceId, companyId);

  if (!invoice) {
    throw new Error(`Invoice #${invoiceId} not found for company ${companyId}`);
  }

  const linkToken = token || crypto.randomBytes(16).toString('hex');
  const targetAmount = amount !== undefined && amount !== null
    ? round2(Number(amount))
    : round2(Math.max(0, (invoice.grand_total || 0) - (invoice.paid_amount || 0)));

  const res = db.prepare(`
    INSERT INTO payment_links (
      company_id, invoice_id, kind, token, amount, expires_at, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 'OPEN', datetime('now','localtime'))
  `).run(companyId, invoiceId, kind, linkToken, targetAmount, expiresAt);

  return {
    id: res.lastInsertRowid,
    company_id: companyId,
    invoice_id: invoiceId,
    kind,
    token: linkToken,
    amount: targetAmount,
    expires_at: expiresAt,
    status: 'OPEN'
  };
}

/**
 * Retrieves payment link details with invoice and company information.
 * Evaluates link expiration against the current date.
 *
 * @param {Object} db
 * @param {string} token
 * @returns {Object|null}
 */
function getPaymentLink(db, token) {
  if (!token) return null;

  const link = db.prepare(`
    SELECT id, company_id, invoice_id, kind, token, amount, expires_at, status, paid_at, payment_ref, created_at
    FROM payment_links
    WHERE token = ?
  `).get(token);

  if (!link) return null;

  const today = clock.today();
  let isExpired = false;
  if (link.expires_at) {
    // If expires_at is date string (YYYY-MM-DD) or ISO string
    const expDate = link.expires_at.slice(0, 10);
    if (expDate < today) {
      isExpired = true;
    }
  }

  const invoice = db.prepare(`
    SELECT i.*, c.name AS customer_name, c.email AS customer_email, c.phone AS customer_phone, c.gstin AS customer_gstin
    FROM invoices i
    LEFT JOIN customers c ON c.id = i.customer_id
    WHERE i.id = ? AND i.company_id = ?
  `).get(link.invoice_id, link.company_id);

  const items = invoice
    ? db.prepare(`SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id ASC`).all(invoice.id)
    : [];

  const company = db.prepare(`
    SELECT id, name, gstin, pan, email, phone, address, city, state_code, bank_name, bank_account, bank_branch, bank_ifsc
    FROM company
    WHERE id = ?
  `).get(link.company_id);

  return {
    link: {
      ...link,
      is_expired: isExpired
    },
    invoice: invoice ? { ...invoice, items } : null,
    company
  };
}

/**
 * Records a customer payment against a payment link.
 * Creates an immutable settlement in the books immediately (§17, §35).
 *
 * @param {Object} db
 * @param {Object} params
 * @param {string} params.token - Link token
 * @param {string} [params.paymentRef] - Reference ID (gateway txn id, UPI ref, etc.)
 * @param {string} [params.paidAt] - Payment timestamp
 * @param {string} [params.paymentMode='ONLINE'] - Payment channel / mode
 * @returns {Object} Payment result
 */
function recordPayment(db, {
  token,
  paymentRef = '',
  paidAt,
  paymentMode = 'ONLINE'
} = {}) {
  if (!token) {
    throw new Error('Payment link token is required');
  }

  const link = db.prepare(`
    SELECT id, company_id, invoice_id, amount, status, expires_at
    FROM payment_links
    WHERE token = ?
  `).get(token);

  if (!link) {
    throw new Error('Payment link not found');
  }

  if (link.status === 'PAID') {
    throw new Error('Link has already been paid');
  }

  const today = clock.today();
  if (link.expires_at && link.expires_at.slice(0, 10) < today) {
    throw new Error('Link has expired');
  }

  const invoice = db.prepare(`
    SELECT id, customer_id, grand_total, paid_amount
    FROM invoices
    WHERE id = ? AND company_id = ?
  `).get(link.invoice_id, link.company_id);

  if (!invoice) {
    throw new Error('Invoice not found');
  }

  const paymentDate = paidAt ? paidAt.slice(0, 10) : today;
  const payRef = paymentRef || `PAY-${token.slice(0, 8).toUpperCase()}`;

  // 1. Allocate settlement directly into accounting books
  const settlements = allocatePayment(db, link.company_id, {
    partyId: invoice.customer_id,
    allocations: [{ invoiceId: invoice.id, amount: link.amount }],
    mode: paymentMode,
    chequeNo: payRef,
    chequeDate: paymentDate,
    bankName: paymentMode
  });

  // 2. Mark payment link as PAID and closed
  db.prepare(`
    UPDATE payment_links
    SET status = 'PAID', paid_at = ?, payment_ref = ?
    WHERE id = ?
  `).run(paidAt || datetimeNow(), payRef, link.id);

  return {
    success: true,
    linkId: link.id,
    invoiceId: invoice.id,
    amount: link.amount,
    settlement: settlements[0] || null
  };
}

/**
 * Retrieves complete client statement data for self-service portal (§42).
 *
 * @param {Object} db
 * @param {number} companyId
 * @param {number} customerId
 * @param {Object} [options]
 * @param {string} [options.fromDate]
 * @param {string} [options.toDate]
 * @returns {Object} Customer statement, ledger, and ageing
 */
function getClientStatementData(db, companyId, customerId, { fromDate, toDate } = {}) {
  const customer = db.prepare(`
    SELECT * FROM customers WHERE id = ?
  `).get(customerId);

  if (!customer) {
    throw new Error(`Customer #${customerId} not found`);
  }

  const company = db.prepare(`
    SELECT id, name, gstin, pan, email, phone, address, city, state_code, bank_name, bank_account, bank_ifsc
    FROM company WHERE id = ?
  `).get(companyId);

  // Invoices & outstanding
  const invoices = db.prepare(`
    SELECT
      i.id,
      i.invoice_no,
      i.invoice_date,
      i.due_date,
      i.grand_total,
      COALESCE(i.paid_amount, 0) AS paid_amount,
      ROUND(i.grand_total - COALESCE(i.paid_amount, 0), 2) AS balance_due,
      CASE
        WHEN COALESCE(i.paid_amount, 0) >= i.grand_total THEN 'PAID'
        WHEN COALESCE(i.paid_amount, 0) > 0 THEN 'PARTIAL'
        ELSE 'UNPAID'
      END AS status
    FROM invoices i
    WHERE i.company_id = ? AND i.customer_id = ?
    ORDER BY i.invoice_date ASC, i.id ASC
  `).all(companyId, customerId);

  const today = clock.today();
  const ageing = {
    current: 0,
    overdue30: 0,
    overdue60: 0,
    overdue90: 0,
    totalOutstanding: 0
  };

  const outstandingInvoices = [];
  for (const inv of invoices) {
    const balance = round2(inv.balance_due);
    if (balance > 0.005) {
      outstandingInvoices.push(inv);
      ageing.totalOutstanding = round2(ageing.totalOutstanding + balance);

      const dueDate = inv.due_date || inv.invoice_date;
      const daysOverdue = Math.floor((new Date(today) - new Date(dueDate)) / (1000 * 60 * 60 * 24));

      if (daysOverdue <= 0) {
        ageing.current = round2(ageing.current + balance);
      } else if (daysOverdue <= 30) {
        ageing.overdue30 = round2(ageing.overdue30 + balance);
      } else if (daysOverdue <= 60) {
        ageing.overdue60 = round2(ageing.overdue60 + balance);
      } else {
        ageing.overdue90 = round2(ageing.overdue90 + balance);
      }
    }
  }

  // Settlements / payments received
  const settlements = db.prepare(`
    SELECT s.*, i.invoice_no
    FROM settlements s
    LEFT JOIN invoices i ON i.id = s.invoice_id
    WHERE s.company_id = ? AND s.party_id = ?
    ORDER BY s.created_at ASC
  `).all(companyId, customerId);

  return {
    company,
    customer,
    statementDate: today,
    invoices,
    outstandingInvoices,
    settlements,
    ageing
  };
}

function datetimeNow() {
  return clock.now();
}

module.exports = {
  createPaymentLink,
  getPaymentLink,
  recordPayment,
  getClientStatementData
};
