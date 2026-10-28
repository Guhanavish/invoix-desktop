'use strict';

const clock = require('../util/clock');
const { round2 } = require('../util/money');

/**
 * Saves a voucher template.
 */
function saveVoucherTemplate(db, companyId, { name, voucherTypeId = 1, payload } = {}) {
  if (!name || typeof name !== 'string') {
    throw new Error('Template name is required');
  }
  const payloadJson = typeof payload === 'string' ? payload : JSON.stringify(payload || {});

  db.prepare(`
    INSERT INTO voucher_templates (company_id, name, voucher_type_id, payload_json)
    VALUES (?, ?, ?, ?)
  `).run(companyId, name.trim(), voucherTypeId, payloadJson);

  const id = db.prepare('SELECT last_insert_rowid() AS id').get()?.id || 0;
  return { id, name: name.trim(), ok: true };
}

/**
 * Lists voucher templates for a company.
 */
function listVoucherTemplates(db, companyId) {
  const rows = db.prepare(`
    SELECT vt.*, vtype.name AS voucher_type_name, vtype.internal_key
    FROM voucher_templates vt
    LEFT JOIN voucher_types vtype ON vt.voucher_type_id = vtype.id
    WHERE vt.company_id = ?
    ORDER BY vt.id DESC
  `).all(companyId);

  return rows.map((r) => {
    let parsed = {};
    try {
      parsed = JSON.parse(r.payload_json);
    } catch {
      parsed = {};
    }
    return {
      ...r,
      payload: parsed,
    };
  });
}

/**
 * Gets a voucher template by ID.
 */
function getVoucherTemplate(db, companyId, templateId) {
  const r = db.prepare(`
    SELECT vt.*, vtype.name AS voucher_type_name, vtype.internal_key
    FROM voucher_templates vt
    LEFT JOIN voucher_types vtype ON vt.voucher_type_id = vtype.id
    WHERE vt.id = ? AND vt.company_id = ?
  `).get(templateId, companyId);

  if (!r) return null;

  let parsed = {};
  try {
    parsed = JSON.parse(r.payload_json);
  } catch {
    parsed = {};
  }
  return { ...r, payload: parsed };
}

/**
 * Deletes a voucher template.
 */
function deleteVoucherTemplate(db, companyId, templateId) {
  db.prepare(`
    DELETE FROM voucher_templates WHERE id = ? AND company_id = ?
  `).run(templateId, companyId);
  return { ok: true };
}

/**
 * Parses TSV (tab-separated) lines copied from Excel or Google Sheets into voucher line items.
 *
 * Expected flexible columns:
 *   Description | HSN | Quantity | Rate | Discount % | GST %
 */
function parseTsvLines(tsvText = '') {
  if (!tsvText || typeof tsvText !== 'string') return [];

  const rawLines = tsvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length === 0) return [];

  const items = [];
  let startIndex = 0;

  // Check if first line is a header
  const firstCols = rawLines[0].split('\t').map((c) => c.trim().toLowerCase());
  if (
    firstCols.some(
      (c) =>
        c.includes('desc') ||
        c.includes('item') ||
        c.includes('qty') ||
        c.includes('rate') ||
        c.includes('price') ||
        c.includes('hsn')
    )
  ) {
    startIndex = 1;
  }

  for (let i = startIndex; i < rawLines.length; i++) {
    const cols = rawLines[i].split('\t').map((c) => c.trim());
    if (cols.length === 0 || cols.every((c) => !c)) continue;

    // Default column mapping:
    // col 0: Description / Item Name
    // col 1: HSN / SAC (or Qty if numeric)
    // col 2: Quantity
    // col 3: Rate / Price
    // col 4: Discount % (optional)
    // col 5: GST Rate % (optional)
    let description = cols[0] || `Item ${i + 1}`;
    let hsn = '';
    let quantity = 1;
    let rate = 0;
    let discount = 0;
    let gstRate = 18;

    if (cols.length === 1) {
      // Just name
      description = cols[0];
    } else if (cols.length === 2) {
      // Name, Price
      description = cols[0];
      rate = parseFloat(cols[1].replace(/[^0-9.-]/g, '')) || 0;
    } else if (cols.length === 3) {
      // Name, Qty, Rate
      description = cols[0];
      quantity = parseFloat(cols[1].replace(/[^0-9.-]/g, '')) || 1;
      rate = parseFloat(cols[2].replace(/[^0-9.-]/g, '')) || 0;
    } else if (cols.length >= 4) {
      description = cols[0];
      // Check if col 1 is HSN or Qty
      if (/^\d{4,8}$/.test(cols[1])) {
        hsn = cols[1];
        quantity = parseFloat(cols[2].replace(/[^0-9.-]/g, '')) || 1;
        rate = parseFloat(cols[3].replace(/[^0-9.-]/g, '')) || 0;
        if (cols[4]) discount = parseFloat(cols[4].replace(/[^0-9.-]/g, '')) || 0;
        if (cols[5]) gstRate = parseFloat(cols[5].replace(/[^0-9.-]/g, '')) || 18;
      } else {
        quantity = parseFloat(cols[1].replace(/[^0-9.-]/g, '')) || 1;
        rate = parseFloat(cols[2].replace(/[^0-9.-]/g, '')) || 0;
        if (cols[3]) discount = parseFloat(cols[3].replace(/[^0-9.-]/g, '')) || 0;
        if (cols[4]) gstRate = parseFloat(cols[4].replace(/[^0-9.-]/g, '')) || 18;
      }
    }

    const taxable = round2(quantity * rate * (1 - discount / 100));
    const gstAmount = round2(taxable * (gstRate / 100));
    const lineTotal = round2(taxable + gstAmount);

    items.push({
      line_no: items.length + 1,
      description,
      hsn_code: hsn,
      quantity,
      rate,
      discount_percent: discount,
      gst_rate: gstRate,
      taxable_value: taxable,
      total: lineTotal,
    });
  }

  return items;
}

module.exports = {
  saveVoucherTemplate,
  listVoucherTemplates,
  getVoucherTemplate,
  deleteVoucherTemplate,
  parseTsvLines,
};
