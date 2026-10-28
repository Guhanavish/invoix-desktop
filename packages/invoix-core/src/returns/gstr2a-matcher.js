'use strict';

const { round2 } = require('../util/money');
const { normalizeDocNumber } = require('./gstr2a');

/**
 * Parses date string into Unix epoch days for tolerant comparison.
 * Supports ISO (YYYY-MM-DD), Indian slash/dash (DD-MM-YYYY), and portal compact (DDMMYYYY).
 */
function parseDateDays(dateStr) {
  if (!dateStr) return null;
  const str = String(dateStr).trim();
  let y, m, d;
  if (/^\d{8}$/.test(str)) {
    d = parseInt(str.slice(0, 2), 10);
    m = parseInt(str.slice(2, 4), 10) - 1;
    y = parseInt(str.slice(4, 8), 10);
  } else if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
    const parts = str.split('T')[0].split('-');
    y = parseInt(parts[0], 10);
    m = parseInt(parts[1], 10) - 1;
    d = parseInt(parts[2], 10);
  } else if (/^\d{2}[-/]\d{2}[-/]\d{4}/.test(str)) {
    const parts = str.split(/[-/]/);
    d = parseInt(parts[0], 10);
    m = parseInt(parts[1], 10) - 1;
    y = parseInt(parts[2], 10);
  } else {
    const parsed = new Date(str);
    if (isNaN(parsed.getTime())) return null;
    return Math.floor(parsed.getTime() / (1000 * 60 * 60 * 24));
  }
  return Math.floor(new Date(y, m, d).getTime() / (1000 * 60 * 60 * 24));
}

/**
 * Pure matching function for in-memory purchase invoice records against portal 2A/2B lines.
 *
 * @param {Array} bookInvoices - Array of book purchase invoices
 * @param {Array|Object} portalData - Array of 2A records or portal payload
 * @param {Object} options - { dateToleranceDays: 2, amountTolerance: 1.0 }
 * @returns {Object} Reconciliation results with summary and classified rows
 */
function matchGstr2aRecords(bookInvoices = [], portalData = [], options = {}) {
  const dateTolerance = options.dateToleranceDays !== undefined ? options.dateToleranceDays : 2;
  const amountTolerance = options.amountTolerance !== undefined ? options.amountTolerance : 1.0;

  // Flatten portal 2A records
  const portalItems = [];
  const b2bList = Array.isArray(portalData) ? portalData : (portalData.b2b || []);

  for (const group of b2bList) {
    if (group.inv && Array.isArray(group.inv)) {
      // Grouped by CTIN
      const ctin = String(group.ctin || '').trim().toUpperCase();
      for (const inv of group.inv) {
        const inum = inv.inum || '';
        const idt = inv.idt || '';
        const val = round2(Number(inv.val) || 0);

        let txval = 0;
        let tax = 0;
        for (const itm of (inv.itms || [])) {
          const det = itm.itm_det || itm;
          txval = round2(txval + (Number(det.txval) || 0));
          const lineTax = (Number(det.iamt) || 0) + (Number(det.camt) || 0) + (Number(det.samt) || 0) + (Number(det.csamt) || 0);
          tax = round2(tax + lineTax);
        }

        portalItems.push({
          supplier_gstin: ctin,
          invoice_no: inum,
          norm_invoice_no: normalizeDocNumber(inum),
          invoice_date: idt,
          date_days: parseDateDays(idt),
          taxable_amount: txval,
          tax_amount: tax,
          itc_available: tax,
          raw: inv,
          matched: false
        });
      }
    } else {
      // Flat 2A line object
      const ctin = String(group.supplier_gstin || group.ctin || '').trim().toUpperCase();
      const inum = String(group.invoice_no || group.inum || '').trim();
      const idt = String(group.invoice_date || group.idt || '').trim();
      const txval = round2(Number(group.taxable_amount ?? group.taxable_value ?? group.txval) || 0);
      const tax = round2(Number(group.tax_amount ?? group.tax ?? group.total_tax) || 0);
      const itc = round2(Number(group.itc_available ?? group.itc ?? tax) || 0);

      portalItems.push({
        supplier_gstin: ctin,
        invoice_no: inum,
        norm_invoice_no: normalizeDocNumber(inum),
        invoice_date: idt,
        date_days: parseDateDays(idt),
        taxable_amount: txval,
        tax_amount: tax,
        itc_available: itc,
        raw: group,
        matched: false
      });
    }
  }

  // Flatten Book Purchase records
  const booksItems = bookInvoices.map(b => {
    const gstin = String(b.party_gstin || b.supplier_gstin || b.customer_gstin || '').trim().toUpperCase();
    const inum = String(b.invoice_no || b.voucher_no || b.reference_no || '').trim();
    const idt = String(b.invoice_date || b.voucher_date || '').trim();
    const txval = round2(Number(b.sub_total ?? b.taxable_amount ?? b.taxable_total ?? b.taxable_value) || 0);
    const tax = round2(Number(b.tax_amount ?? b.tax_total ?? ((b.cgst_total || 0) + (b.sgst_total || 0) + (b.igst_total || 0) + (b.cess_total || 0))) || 0);

    return {
      invoice_id: b.id || b.voucher_id || null,
      supplier_gstin: gstin,
      invoice_no: inum,
      norm_invoice_no: normalizeDocNumber(inum),
      invoice_date: idt,
      date_days: parseDateDays(idt),
      taxable_amount: txval,
      tax_amount: tax,
      matched: false
    };
  });

  const matched = [];
  const valueDiff = [];
  const missingIn2A = [];
  const extraIn2A = [];

  // Match books against portal items
  for (const b of booksItems) {
    const candidates = portalItems.filter(p =>
      !p.matched &&
      p.supplier_gstin === b.supplier_gstin &&
      p.norm_invoice_no === b.norm_invoice_no
    );

    if (candidates.length === 0) {
      missingIn2A.push({
        match_status: 'MISSING_IN_2A',
        company_id: options.companyId || 1,
        period: options.period || '',
        supplier_gstin: b.supplier_gstin,
        invoice_no: b.invoice_no,
        invoice_date: b.invoice_date,
        taxable_amount: b.taxable_amount,
        tax_amount: b.tax_amount,
        itc_available: 0,
        matched_invoice_id: b.invoice_id,
        variance: b.tax_amount,
        raw_json: JSON.stringify({ books: b, portal: null })
      });
      continue;
    }

    const candidate = candidates[0];
    const valDiff = Math.abs(b.taxable_amount - candidate.taxable_amount);
    const taxDiff = Math.abs(b.tax_amount - candidate.tax_amount);
    const dateDiffDays = (b.date_days !== null && candidate.date_days !== null)
      ? Math.abs(b.date_days - candidate.date_days)
      : 0;

    candidate.matched = true;
    b.matched = true;

    if (valDiff <= amountTolerance && taxDiff <= amountTolerance && dateDiffDays <= dateTolerance) {
      matched.push({
        match_status: 'MATCHED',
        company_id: options.companyId || 1,
        period: options.period || '',
        supplier_gstin: candidate.supplier_gstin,
        invoice_no: candidate.invoice_no,
        invoice_date: candidate.invoice_date,
        taxable_amount: candidate.taxable_amount,
        tax_amount: candidate.tax_amount,
        itc_available: candidate.itc_available,
        matched_invoice_id: b.invoice_id,
        variance: round2(b.tax_amount - candidate.tax_amount),
        raw_json: JSON.stringify({ books: b, portal: candidate })
      });
    } else {
      valueDiff.push({
        match_status: 'VALUE_DIFF',
        company_id: options.companyId || 1,
        period: options.period || '',
        supplier_gstin: candidate.supplier_gstin,
        invoice_no: candidate.invoice_no,
        invoice_date: candidate.invoice_date,
        taxable_amount: candidate.taxable_amount,
        tax_amount: candidate.tax_amount,
        itc_available: candidate.itc_available,
        matched_invoice_id: b.invoice_id,
        variance: round2(b.tax_amount - candidate.tax_amount),
        raw_json: JSON.stringify({ books: b, portal: candidate, valDiff, taxDiff, dateDiffDays })
      });
    }
  }

  // Any unmatched portal records are EXTRA_IN_2A
  for (const p of portalItems) {
    if (!p.matched) {
      extraIn2A.push({
        match_status: 'EXTRA_IN_2A',
        company_id: options.companyId || 1,
        period: options.period || '',
        supplier_gstin: p.supplier_gstin,
        invoice_no: p.invoice_no,
        invoice_date: p.invoice_date,
        taxable_amount: p.taxable_amount,
        tax_amount: p.tax_amount,
        itc_available: p.itc_available,
        matched_invoice_id: null,
        variance: -p.tax_amount,
        raw_json: JSON.stringify({ books: null, portal: p })
      });
    }
  }

  const itcBooks = round2(booksItems.reduce((sum, b) => sum + b.tax_amount, 0));
  const itc2A = round2(portalItems.reduce((sum, p) => sum + p.tax_amount, 0));
  const itcMatched = round2(matched.reduce((sum, m) => sum + m.tax_amount, 0));
  const itcDelta = round2(itcBooks - itc2A);

  const rows = [...matched, ...valueDiff, ...missingIn2A, ...extraIn2A];

  return {
    summary: {
      total_books_invoices: booksItems.length,
      total_2a_invoices: portalItems.length,
      matched_count: matched.length,
      value_diff_count: valueDiff.length,
      missing_in_2a_count: missingIn2A.length,
      extra_in_2a_count: extraIn2A.length,
      itc_books: itcBooks,
      itc_2a: itc2A,
      itc_matched: itcMatched,
      itc_delta: itcDelta,
    },
    rows,
  };
}

/**
 * Full reconciliation workflow: matches lines, optionally queries database, and persists to gstr2a_lines.
 *
 * @param {Object} db - Database connection
 * @param {Object} options - { companyId, period, portalLines, purchaseInvoices, persist }
 * @returns {Object} Reconciliation results
 */
function matchGstr2a(db, options = {}) {
  const companyId = options.companyId || 1;
  const period = options.period || '';
  let purchaseInvoices = options.purchaseInvoices;

  if (!purchaseInvoices && db && typeof db.prepare === 'function') {
    // Query purchase invoices from DB for this company
    try {
      purchaseInvoices = db.prepare(`
        SELECT id, party_gstin, invoice_no, invoice_date, sub_total, cgst_total, sgst_total, igst_total, cess_total, grand_total
        FROM invoices
        WHERE company_id = ? AND LOWER(type) = 'purchase'
        ORDER BY invoice_date DESC
      `).all(companyId);
    } catch {
      purchaseInvoices = [];
    }
  }

  const results = matchGstr2aRecords(purchaseInvoices || [], options.portalLines || options.portalData || [], {
    ...options,
    companyId,
    period,
  });

  // Persist into gstr2a_lines if db is provided and persist !== false
  if (db && typeof db.prepare === 'function' && options.persist !== false) {
    try {
      const deleteExisting = db.prepare(`
        DELETE FROM gstr2a_lines WHERE company_id = ? AND period = ?
      `);
      const insertLine = db.prepare(`
        INSERT INTO gstr2a_lines (
          company_id, period, supplier_gstin, invoice_no, invoice_date,
          taxable_amount, tax_amount, itc_available, match_status,
          matched_invoice_id, variance, raw_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const tx = db.transaction((rows) => {
        deleteExisting.run(companyId, period);
        for (const r of rows) {
          insertLine.run(
            companyId,
            period,
            r.supplier_gstin,
            r.invoice_no,
            r.invoice_date,
            r.taxable_amount,
            r.tax_amount,
            r.itc_available,
            r.match_status,
            r.matched_invoice_id,
            r.variance,
            r.raw_json
          );
        }
      });
      tx(results.rows);
    } catch {
      // Ignore DB persistence errors in environments without table
    }
  }

  return results;
}

module.exports = {
  matchGstr2a,
  matchGstr2aRecords,
  parseDateDays,
};
