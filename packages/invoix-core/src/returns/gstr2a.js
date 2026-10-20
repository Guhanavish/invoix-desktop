'use strict';

const { round2 } = require('../util/money');

/**
 * Normalizes an invoice number for tolerant comparison.
 * e.g. "INV/2026/001" -> "INV20261", "00123" -> "123".
 */
function normalizeDocNumber(docNo) {
  if (!docNo) return '';
  const cleaned = String(docNo).toUpperCase().replace(/[^A-Z0-9]/g, '');
  return cleaned.replace(/^0+/, '');
}

/**
 * Parses date string into Unix timestamp in days.
 */
function parseDateDays(dateStr) {
  if (!dateStr) return null;
  // Handle DD-MM-YYYY or DDMMYYYY
  let y, m, d;
  if (/^\d{8}$/.test(dateStr)) {
    d = parseInt(dateStr.slice(0, 2), 10);
    m = parseInt(dateStr.slice(2, 4), 10) - 1;
    y = parseInt(dateStr.slice(4, 8), 10);
  } else {
    const parsed = new Date(dateStr);
    if (isNaN(parsed.getTime())) return null;
    return Math.floor(parsed.getTime() / (1000 * 60 * 60 * 24));
  }
  return Math.floor(new Date(y, m, d).getTime() / (1000 * 60 * 60 * 24));
}

/**
 * Reconciles purchase vouchers with GSTR-2A / 2B portal JSON data.
 * @param {Array} purchaseVouchers - Invoix purchase vouchers
 * @param {Object|Array} portalData - GSTR-2A/2B JSON payload or array of b2b records
 * @param {Object} options - { dateToleranceDays: 3, amountTolerance: 1.0 }
 * @returns {Object} Reconciliation report
 */
function reconcileGstr2A(purchaseVouchers = [], portalData = {}, options = {}) {
  const dateTolerance = options.dateToleranceDays !== undefined ? options.dateToleranceDays : 3;
  const amountTolerance = options.amountTolerance !== undefined ? options.amountTolerance : 1.0;

  // Flatten portal items
  const portalItems = [];
  const b2bList = portalData.b2b || (Array.isArray(portalData) ? portalData : []);

  for (const group of b2bList) {
    const ctin = (group.ctin || '').trim().toUpperCase();
    const invList = group.inv || [];
    for (const inv of invList) {
      const inum = inv.inum || (Array.isArray(inv.inv) ? inv.inv[0] : '');
      const idt = inv.idt || (Array.isArray(inv.idt) ? inv.idt[0] : '');
      const val = round2(inv.val || 0);

      let txval = 0;
      let iamt = 0;
      let camt = 0;
      let samt = 0;
      let csamt = 0;

      for (const itm of (inv.itms || [])) {
        const d = itm.itm_det || itm;
        txval = round2(txval + (d.txval || 0));
        iamt = round2(iamt + (d.iamt || 0));
        camt = round2(camt + (d.camt || 0));
        samt = round2(samt + (d.samt || 0));
        csamt = round2(csamt + (d.csamt || 0));
      }

      const totalTax = round2(iamt + camt + samt + csamt);

      portalItems.push({
        supplier_gstin: ctin,
        invoice_no: inum,
        norm_invoice_no: normalizeDocNumber(inum),
        invoice_date: idt,
        date_days: parseDateDays(idt),
        val,
        taxable_value: txval,
        total_tax: totalTax,
        iamt,
        camt,
        samt,
        csamt,
        matched: false
      });
    }
  }

  // Flatten Invoix purchase vouchers
  const booksItems = purchaseVouchers.map(v => {
    const inum = v.voucher_no || v.invoice_no || v.reference_no || '';
    const idt = v.voucher_date || v.invoice_date || '';
    const gstin = (v.party_gstin || v.supplier_gstin || v.customer_gstin || '').trim().toUpperCase();
    const txval = round2(v.sub_total || 0);
    const totalTax = round2((v.cgst_total || 0) + (v.sgst_total || 0) + (v.igst_total || 0) + (v.cess_total || 0));
    const val = round2(v.grand_total || (txval + totalTax));

    return {
      voucher_id: v.id || v.voucher_id || 0,
      supplier_gstin: gstin,
      invoice_no: inum,
      norm_invoice_no: normalizeDocNumber(inum),
      invoice_date: idt,
      date_days: parseDateDays(idt),
      val,
      taxable_value: txval,
      total_tax: totalTax,
      cgst: round2(v.cgst_total || 0),
      sgst: round2(v.sgst_total || 0),
      igst: round2(v.igst_total || 0),
      cess: round2(v.cess_total || 0),
      matched: false
    };
  });

  const matchedRows = [];
  const valueDiffersRows = [];
  const dateDiffersRows = [];
  const missingIn2ARows = [];
  const missingInInvoixRows = [];

  // Match books items against portal items
  for (const b of booksItems) {
    // Find candidate by supplier GSTIN & normalized invoice number
    const candidates = portalItems.filter(p =>
      !p.matched &&
      p.supplier_gstin === b.supplier_gstin &&
      p.norm_invoice_no === b.norm_invoice_no
    );

    if (candidates.length === 0) {
      missingIn2ARows.push({
        status: 'MISSING_IN_2A',
        books: b,
        portal: null,
        tax_delta: b.total_tax
      });
      continue;
    }

    // Pick best candidate
    const candidate = candidates[0];
    const valDiff = Math.abs(b.taxable_value - candidate.taxable_value);
    const taxDiff = Math.abs(b.total_tax - candidate.total_tax);
    const dateDiffDays = (b.date_days !== null && candidate.date_days !== null)
      ? Math.abs(b.date_days - candidate.date_days)
      : 0;

    candidate.matched = true;
    b.matched = true;

    if (valDiff <= amountTolerance && taxDiff <= amountTolerance && dateDiffDays <= dateTolerance) {
      matchedRows.push({
        status: 'MATCHED',
        books: b,
        portal: candidate,
        tax_delta: round2(b.total_tax - candidate.total_tax)
      });
    } else if (valDiff > amountTolerance || taxDiff > amountTolerance) {
      valueDiffersRows.push({
        status: 'VALUE_DIFFERS',
        books: b,
        portal: candidate,
        val_diff: round2(b.taxable_value - candidate.taxable_value),
        tax_delta: round2(b.total_tax - candidate.total_tax)
      });
    } else {
      dateDiffersRows.push({
        status: 'DATE_DIFFERS',
        books: b,
        portal: candidate,
        date_diff_days: dateDiffDays,
        tax_delta: round2(b.total_tax - candidate.total_tax)
      });
    }
  }

  // Unmatched portal items are MISSING_IN_INVOIX
  for (const p of portalItems) {
    if (!p.matched) {
      missingInInvoixRows.push({
        status: 'MISSING_IN_INVOIX',
        books: null,
        portal: p,
        tax_delta: round2(-p.total_tax)
      });
    }
  }

  // Summarize ITC
  const itcInBooks = round2(booksItems.reduce((acc, r) => acc + r.total_tax, 0));
  const itcInPortal = round2(portalItems.reduce((acc, r) => acc + r.total_tax, 0));
  const itcMatched = round2(matchedRows.reduce((acc, r) => acc + r.portal.total_tax, 0));
  const itcAtRisk = round2(missingIn2ARows.reduce((acc, r) => acc + r.books.total_tax, 0));
  const itcUnclaimed = round2(missingInInvoixRows.reduce((acc, r) => acc + r.portal.total_tax, 0));

  return {
    summary: {
      total_books_invoices: booksItems.length,
      total_portal_invoices: portalItems.length,
      matched_count: matchedRows.length,
      value_differs_count: valueDiffersRows.length,
      date_differs_count: dateDiffersRows.length,
      missing_in_2a_count: missingIn2ARows.length,
      missing_in_invoix_count: missingInInvoixRows.length,
      itc_in_books: itcInBooks,
      itc_in_portal: itcInPortal,
      itc_matched: itcMatched,
      itc_at_risk_unfiled: itcAtRisk,
      itc_unclaimed_in_books: itcUnclaimed,
      net_itc_delta: round2(itcInBooks - itcInPortal)
    },
    rows: [
      ...matchedRows,
      ...valueDiffersRows,
      ...dateDiffersRows,
      ...missingIn2ARows,
      ...missingInInvoixRows
    ]
  };
}

module.exports = {
  reconcileGstr2A,
  normalizeDocNumber
};
