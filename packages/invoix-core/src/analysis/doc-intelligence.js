'use strict';

const clock = require('../util/clock');

/**
 * Extracts structured financial fields from unstructured text (§Wave 5, Item 47).
 * Purely local, deterministic, and privacy-preserving.
 *
 * @param {string} rawText - Unstructured document text
 * @returns {Object} Extracted document data with confidence metrics
 */
function extractDocumentData(rawText = '') {
  const text = String(rawText);

  const result = {
    supplierGstin: null,
    invoiceNo: null,
    invoiceDate: null,
    subtotal: null,
    taxAmount: null,
    grandTotal: null,
    taxType: 'INTRASTATE',
    confidence: 0.0,
    fieldsDetected: []
  };

  // 1. Supplier GSTIN
  const gstinMatch = text.match(/\b([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1})\b/);
  if (gstinMatch) {
    result.supplierGstin = gstinMatch[1];
    result.fieldsDetected.push('supplierGstin');
  }

  // 2. Invoice Number
  const invNoMatch = text.match(/(?:invoice\s*no\.?|bill\s*no\.?|inv\s*no\.?|invoice\s*#|bill\s*#|invoice\s*number|bill\s*number)[\s.:#№\/-]*([A-Z0-9\/-]{3,24})/i);
  if (invNoMatch) {
    result.invoiceNo = invNoMatch[1].trim();
    result.fieldsDetected.push('invoiceNo');
  } else {
    const fallbackInv = text.match(/(?:^|\n)\s*(?:invoice|inv|bill)\s*[:#]\s*([A-Z0-9\/-]{3,24})/i);
    if (fallbackInv) {
      result.invoiceNo = fallbackInv[1].trim();
      result.fieldsDetected.push('invoiceNo');
    }
  }

  // 3. Invoice Date
  const dateMatch = text.match(/\b(\d{1,2}[-\/.]\d{1,2}[-\/.]\d{2,4}|\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2})\b/);
  if (dateMatch) {
    result.invoiceDate = dateMatch[1];
    result.fieldsDetected.push('invoiceDate');
  }

  // 4. Grand Total / Total Amount
  const totalMatch = text.match(/(?:total\s*amount|grand\s*total|net\s*amount|total|net\s*payable|amount\s*payable)[\s:₹Rs.]*([0-9,]+\.[0-9]{2})/i);
  if (totalMatch) {
    const cleaned = totalMatch[1].replace(/,/g, '');
    result.grandTotal = parseFloat(cleaned);
    result.fieldsDetected.push('grandTotal');
  }

  // 5. Tax Breakdown
  const igstMatch = text.match(/igst(?:\s*[\d.]+%)?[\s:₹Rs.]*([0-9,]+\.[0-9]{2})/i);
  if (igstMatch) {
    result.taxType = 'INTERSTATE';
    result.taxAmount = parseFloat(igstMatch[1].replace(/,/g, ''));
    result.fieldsDetected.push('igst');
  } else {
    const cgstMatch = text.match(/cgst(?:\s*[\d.]+%)?[\s:₹Rs.]*([0-9,]+\.[0-9]{2})/i);
    const sgstMatch = text.match(/sgst(?:\s*[\d.]+%)?[\s:₹Rs.]*([0-9,]+\.[0-9]{2})/i);
    if (cgstMatch && sgstMatch) {
      result.taxType = 'INTRASTATE';
      result.taxAmount = parseFloat(cgstMatch[1].replace(/,/g, '')) + parseFloat(sgstMatch[1].replace(/,/g, ''));
      result.fieldsDetected.push('cgst_sgst');
    }
  }

  // Compute confidence score based on detection weights
  let score = 0;
  if (result.supplierGstin) score += 0.35;
  if (result.invoiceNo) score += 0.25;
  if (result.grandTotal) score += 0.25;
  if (result.invoiceDate) score += 0.15;

  result.confidence = Math.min(1.0, Math.round(score * 100) / 100);

  return result;
}

/**
 * Transforms extracted document data into an unposted Draft Voucher (§Wave 5, Item 47).
 * Critical Safety Constraint: This produces a draft for human review; NEVER auto-posts directly.
 *
 * @param {Object} db - SQLite database
 * @param {Object} extractedData - Output of extractDocumentData
 * @param {number} [companyId=1]
 * @returns {Object} Draft voucher payload ready for user review
 */
function createDraftVoucherFromDocument(db, extractedData, companyId = 1) {
  if (!extractedData || extractedData.confidence < 0.2) {
    throw new Error('Document confidence is too low to construct a draft voucher');
  }

  let partyId = null;
  let partyName = 'Unknown Supplier';

  if (extractedData.supplierGstin) {
    const party = db.prepare(`SELECT id, name FROM customers WHERE gstin = ?`).get(extractedData.supplierGstin);
    if (party) {
      partyId = party.id;
      partyName = party.name;
    }
  }

  const today = clock.today();
  const grandTotal = extractedData.grandTotal || 0;
  const taxAmount = extractedData.taxAmount || 0;
  const taxableValue = Math.max(0, grandTotal - taxAmount);

  return {
    isDraft: true,
    status: 'DRAFT_FOR_REVIEW',
    companyId,
    voucherType: 'PURCHASE',
    voucherNo: extractedData.invoiceNo || `DRAFT-${Date.now().toString().slice(-6)}`,
    voucherDate: extractedData.invoiceDate || today,
    partyId,
    partyName,
    supplierGstin: extractedData.supplierGstin || '',
    taxableAmount: taxableValue,
    taxAmount: taxAmount,
    grandTotal: grandTotal,
    confidence: extractedData.confidence,
    detectedFields: extractedData.fieldsDetected,
    narration: `Draft purchase voucher created from document scan (Confidence: ${(extractedData.confidence * 100).toFixed(0)}%). Verified by reviewer.`
  };
}

module.exports = {
  extractDocumentData,
  createDraftVoucherFromDocument
};
