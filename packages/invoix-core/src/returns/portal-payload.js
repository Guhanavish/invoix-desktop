'use strict';

const { generateGstr1 } = require('./gstr1');
const { round2 } = require('../util/money');

/**
 * Builds the official GSTN portal JSON filing payload according to GSTN specifications.
 * Supports passing either raw vouchers or a generated report.
 *
 * @param {Object|Array} input - Either a list of vouchers or an existing report object
 * @param {Object} options - { gstin, fp, gt, cur_gt }
 * @returns {Object} GST portal format JSON
 */
function buildPortalGstr1(input, options = {}) {
  const gstin = String(options.gstin || (input && input.gstin) || '').trim().toUpperCase();
  const fp = String(options.fp || options.period || (input && input.fp) || '062026').trim();
  const gt = Number(options.gt ?? (input && input.gt) ?? 0);
  const cur_gt = Number(options.cur_gt ?? (input && input.cur_gt) ?? 0);

  let gstr1Data;
  if (Array.isArray(input)) {
    gstr1Data = generateGstr1({ gstin, fp, vouchers: input });
  } else if (input && input.b2b !== undefined) {
    gstr1Data = input;
  } else if (input && input.data && input.data.b2b !== undefined) {
    gstr1Data = input.data;
  } else if (input && input.vouchers) {
    gstr1Data = generateGstr1({ gstin, fp, vouchers: input.vouchers });
  } else {
    gstr1Data = generateGstr1({ gstin, fp, vouchers: [] });
  }

  // Ensure official GSTN 12-section layout
  const payload = {
    gstin,
    fp,
    gt,
    cur_gt,
    b2b: gstr1Data.b2b || [],
    b2cl: gstr1Data.b2cl || [],
    b2cs: gstr1Data.b2cs || [],
    cdnr: gstr1Data.cdnr || [],
    cdnur: gstr1Data.cdnur || [],
    exp: gstr1Data.exp || [],
    at: gstr1Data.at || [],
    atadj: gstr1Data.atadj || [],
    hsn: {
      data: Array.isArray(gstr1Data.hsn) ? gstr1Data.hsn : (gstr1Data.hsn?.data || [])
    },
    doc_issue: {
      doc_det: Array.isArray(gstr1Data.doc_issue) ? gstr1Data.doc_issue : (gstr1Data.doc_issue?.doc_det || [])
    }
  };

  return payload;
}

/**
 * Validates a GSTR-1 portal payload against statutory rules and checks HSN completeness.
 *
 * @param {Object} payload - GSTR-1 payload produced by buildPortalGstr1
 * @returns {Object} Validation report with checklist
 */
function validateGstr1PortalPayload(payload = {}) {
  const errors = [];
  const warnings = [];

  // 1. GSTIN format check
  const gstinRegex = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
  if (!payload.gstin) {
    errors.push('GSTIN is required');
  } else if (!gstinRegex.test(payload.gstin)) {
    errors.push(`Invalid supplier GSTIN format: ${payload.gstin}`);
  }

  // 2. Return period (fp) format check: MMYYYY
  const fpRegex = /^(0[1-9]|1[0-2])20[0-9]{2}$/;
  if (!payload.fp || !fpRegex.test(payload.fp)) {
    errors.push(`Invalid filing period format (expected MMYYYY, got: ${payload.fp || 'empty'})`);
  }

  // 3. Taxable supply totals calculation
  let b2bTxval = 0;
  let b2bCount = 0;
  for (const recipient of payload.b2b || []) {
    for (const inv of recipient.inv || []) {
      b2bCount++;
      for (const itm of inv.itms || []) {
        b2bTxval = round2(b2bTxval + (Number(itm.itm_det?.txval) || 0));
      }
    }
  }

  let b2clTxval = 0;
  let b2clCount = 0;
  for (const posGroup of payload.b2cl || []) {
    for (const inv of posGroup.inv || []) {
      b2clCount++;
      for (const itm of inv.itms || []) {
        b2clTxval = round2(b2clTxval + (Number(itm.itm_det?.txval) || 0));
      }
    }
  }

  let b2csTxval = 0;
  const b2csCount = (payload.b2cs || []).length;
  for (const item of payload.b2cs || []) {
    b2csTxval = round2(b2csTxval + (Number(item.txval) || 0));
  }

  const totalSuppliesTxval = round2(b2bTxval + b2clTxval + b2csTxval);

  // 4. HSN summary calculation
  let hsnTxval = 0;
  const hsnItems = payload.hsn?.data || [];
  const hsnCount = hsnItems.length;

  for (const h of hsnItems) {
    hsnTxval = round2(hsnTxval + (Number(h.txval) || 0));
  }

  // HSN comparison invariant: HSN taxable total must equal taxable total of supplies
  if (totalSuppliesTxval > 0) {
    if (hsnCount === 0) {
      errors.push('HSN summary (Table 12) is missing but outward supplies exist');
    } else {
      const diff = Math.abs(round2(totalSuppliesTxval - hsnTxval));
      if (diff > 0.05) {
        errors.push(
          `HSN summary taxable value (₹${hsnTxval.toFixed(2)}) does not match total outward supplies taxable value (₹${totalSuppliesTxval.toFixed(2)}), diff: ₹${diff.toFixed(2)}`
        );
      }
    }
  }

  // 5. Document issue table verification
  const docDet = payload.doc_issue?.doc_det || [];
  let docCount = 0;
  for (const det of docDet) {
    if (Array.isArray(det.docs)) {
      for (const d of det.docs) {
        docCount += Number(d.totcnt || d.totnum || 0);
      }
    } else {
      docCount += Number(det.totnum || det.totcnt || 0);
    }
  }
  if (totalSuppliesTxval > 0 && docCount === 0) {
    warnings.push('Document issue summary (Table 13) is empty');
  }

  const isValid = errors.length === 0;

  return {
    valid: isValid,
    errors,
    warnings,
    summary: {
      b2b_invoices: b2bCount,
      b2b_taxable: b2bTxval,
      b2cl_invoices: b2clCount,
      b2cl_taxable: b2clTxval,
      b2cs_entries: b2csCount,
      b2cs_taxable: b2csTxval,
      total_taxable: totalSuppliesTxval,
      hsn_items: hsnCount,
      hsn_taxable: hsnTxval,
      hsn_balanced: Math.abs(round2(totalSuppliesTxval - hsnTxval)) <= 0.05,
      doc_issue_count: docCount,
      ready_for_filing: isValid && warnings.length === 0,
    }
  };
}

module.exports = {
  buildPortalGstr1,
  validateGstr1PortalPayload,
};
