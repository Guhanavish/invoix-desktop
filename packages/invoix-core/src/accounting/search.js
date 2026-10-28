'use strict';

const { REPORT_COMMANDS } = require('../util/commands');

/**
 * Universal global search across vouchers, customers, products, ledgers and reports.
 *
 * @param {Object} db - SQLite database connection
 * @param {number} companyId - Active company ID
 * @param {string} query - Search term
 * @returns {Object} Grouped search results
 */
function searchGlobal(db, companyId, query = '') {
  const q = String(query || '').trim();
  if (!q) {
    return {
      query: '',
      total_matches: 0,
      vouchers: [],
      customers: [],
      products: [],
      ledgers: [],
      reports: [],
    };
  }

  const likeTerm = `%${q}%`;

  // 1. Search Vouchers
  let vouchers = [];
  try {
    vouchers = db.prepare(`
      SELECT
        v.id,
        v.voucher_no,
        v.voucher_date,
        v.grand_total,
        v.narration,
        vt.name AS voucher_type_name
      FROM vouchers v
      LEFT JOIN voucher_types vt ON v.voucher_type_id = vt.id
      WHERE v.company_id = ? AND (v.voucher_no LIKE ? OR v.narration LIKE ? OR v.reference_no LIKE ?)
      ORDER BY v.id DESC
      LIMIT 10
    `).all(companyId, likeTerm, likeTerm, likeTerm);
  } catch {
    vouchers = [];
  }

  // 2. Search Customers / Suppliers
  let customers = [];
  try {
    customers = db.prepare(`
      SELECT id, name, gstin, phone, email
      FROM customers
      WHERE name LIKE ? OR gstin LIKE ? OR phone LIKE ? OR email LIKE ?
      ORDER BY name ASC
      LIMIT 10
    `).all(likeTerm, likeTerm, likeTerm, likeTerm);
  } catch {
    customers = [];
  }

  // 3. Search Products
  let products = [];
  try {
    products = db.prepare(`
      SELECT id, name, description, hsn_code, price
      FROM products
      WHERE name LIKE ? OR description LIKE ? OR hsn_code LIKE ?
      ORDER BY name ASC
      LIMIT 10
    `).all(likeTerm, likeTerm, likeTerm);
  } catch {
    products = [];
  }

  // 4. Search Ledgers
  let ledgers = [];
  try {
    ledgers = db.prepare(`
      SELECT id, name, kind, opening_balance
      FROM ledgers
      WHERE company_id = ? AND (name LIKE ? OR kind LIKE ?)
      ORDER BY name ASC
      LIMIT 10
    `).all(companyId, likeTerm, likeTerm);
  } catch {
    ledgers = [];
  }

  // 5. Search Reports Catalogue
  const qLower = q.toLowerCase();
  const reports = REPORT_COMMANDS.filter(
    (r) =>
      r.label.toLowerCase().includes(qLower) ||
      r.id.toLowerCase().includes(qLower) ||
      r.keywords.some((k) => k.toLowerCase().includes(qLower))
  ).map((r) => ({
    id: r.id.replace('report:', ''),
    label: r.label,
    group: r.group,
  }));

  const total = vouchers.length + customers.length + products.length + ledgers.length + reports.length;

  return {
    query: q,
    total_matches: total,
    vouchers,
    customers,
    products,
    ledgers,
    reports,
  };
}

module.exports = {
  searchGlobal,
};
