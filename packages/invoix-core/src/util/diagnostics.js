'use strict';

const crypto = require('crypto');

function redactPartyName(name) {
  if (!name || typeof name !== 'string') return 'P-00000000';
  const hash = crypto.createHash('sha256').update(String(name).trim().toLowerCase()).digest('hex').slice(0, 8);
  return `P-${hash}`;
}

function bucketAmount(amount) {
  const num = Math.abs(Number(amount) || 0);
  if (num === 0) return '0';
  if (num < 1000) return '0-1k';
  if (num < 10000) return '1k-10k';
  if (num < 50000) return '10k-50k';
  if (num < 100000) return '50k-1L';
  if (num < 500000) return '1L-5L';
  return '5L+';
}

function maskGstin(gstin) {
  if (!gstin || typeof gstin !== 'string') return '';
  const clean = gstin.trim();
  if (clean.length < 15) return clean.replace(/./g, 'X');
  return clean.slice(0, 2) + 'XXXXXXXXX' + clean.slice(-3);
}

function redactDiagnosticsData(data) {
  if (!data || typeof data !== 'object') return data;
  if (Array.isArray(data)) {
    return data.map((item) => redactDiagnosticsData(item));
  }

  const out = {};
  for (const [key, val] of Object.entries(data)) {
    const lk = key.toLowerCase();
    if (
      lk.includes('token') ||
      lk.includes('password') ||
      lk.includes('secret') ||
      lk.includes('apikey') ||
      lk === 'key' ||
      lk === 'auth'
    ) {
      continue; // drop secrets entirely
    } else if (lk.includes('party') || lk.includes('customer_name') || lk === 'name' && data.customer_id) {
      out[key] = redactPartyName(val);
    } else if (lk.includes('gstin')) {
      out[key] = maskGstin(val);
    } else if (lk.includes('amount') || lk.includes('total') || lk.includes('debit') || lk.includes('credit')) {
      out[key] = bucketAmount(val);
    } else if (typeof val === 'object' && val !== null) {
      out[key] = redactDiagnosticsData(val);
    } else {
      out[key] = val;
    }
  }
  return out;
}

function buildRedactedSummary(db, companyId) {
  const cid = companyId ? Number(companyId) : null;
  const whereClause = cid ? 'WHERE company_id = ?' : '';
  const params = cid ? [cid] : [];

  const companyCount = db.prepare('SELECT COUNT(*) as cnt FROM company').get()?.cnt || 0;
  const voucherCount = db.prepare(`SELECT COUNT(*) as cnt FROM vouchers ${whereClause}`).get(...params)?.cnt || 0;
  const ledgerCount = db.prepare(`SELECT COUNT(*) as cnt FROM ledgers ${whereClause}`).get(...params)?.cnt || 0;
  const invoiceCount = db.prepare(`SELECT COUNT(*) as cnt FROM invoices ${whereClause}`).get(...params)?.cnt || 0;
  const customersCount = db.prepare('SELECT COUNT(*) as cnt FROM customers').get()?.cnt || 0;
  const productsCount = db.prepare('SELECT COUNT(*) as cnt FROM products').get()?.cnt || 0;

  return {
    companyCount,
    voucherCount,
    ledgerCount,
    invoiceCount,
    customersCount,
    productsCount
  };
}

module.exports = {
  redactPartyName,
  bucketAmount,
  maskGstin,
  redactDiagnosticsData,
  buildRedactedSummary
};
