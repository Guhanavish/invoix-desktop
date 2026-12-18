'use strict';

const { round2 } = require('../util/money');

function normalizeHsnSac(val) {
  return String(val || '').trim().toUpperCase();
}

function isLeapYear(year) {
  const y = Number(year);
  return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
}

function isValidCalendarDate(str) {
  if (typeof str !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str.trim());
  if (!match) return false;
  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10);
  const day = parseInt(match[3], 10);
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1) return false;

  const daysInMonth = [0, 31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= daysInMonth[month];
}

function dayBefore(isoDate) {
  if (!isValidCalendarDate(isoDate)) {
    throw new Error('Invalid calendar date for dayBefore: ' + isoDate);
  }
  const [y, m, d] = isoDate.split('-').map(Number);
  const dateObj = new Date(Date.UTC(y, m - 1, d));
  dateObj.setUTCDate(dateObj.getUTCDate() - 1);
  return dateObj.toISOString().slice(0, 10);
}

function normalizeRate(input = {}) {
  const rateVal = Number(input.rate);
  const rawHsn = normalizeHsnSac(input.hsn_sac || input.hsnSac || input.code || '');
  const rawCode = normalizeHsnSac(input.code || input.hsn_sac || input.hsnSac || '');

  // Default CGST/SGST to halves if omitted
  let cgstVal = input.cgst != null ? Number(input.cgst) : round2(rateVal / 2);
  let sgstVal = input.sgst != null ? Number(input.sgst) : round2(rateVal / 2);
  // Default IGST to full rate if omitted
  let igstVal = input.igst != null ? Number(input.igst) : rateVal;
  let cessVal = input.cess != null ? Number(input.cess) : 0;

  const row = {
    company_id: Number(input.company_id ?? input.companyId ?? 1),
    regime: String(input.regime || 'GST').trim().toUpperCase(),
    code: rawCode,
    hsn_sac: rawHsn,
    name: String(input.name || '').trim(),
    rate: rateVal,
    cgst: cgstVal,
    sgst: sgstVal,
    igst: igstVal,
    cess: cessVal,
    effective_from: String(input.effective_from || input.effectiveFrom || '').trim(),
    effective_to: String(input.effective_to || input.effectiveTo || '').trim(),
  };

  if (!Number.isInteger(row.company_id) || row.company_id < 1) {
    throw new Error('A valid company is required');
  }
  if (!row.hsn_sac || !row.name) {
    throw new Error('Classification code and name are required');
  }
  if (!isValidCalendarDate(row.effective_from)) {
    throw new Error('Use valid calendar dates (YYYY-MM-DD) for start date');
  }
  if (row.effective_to && !isValidCalendarDate(row.effective_to)) {
    throw new Error('Use valid calendar dates (YYYY-MM-DD) for end date');
  }
  if (row.effective_to && row.effective_to < row.effective_from) {
    throw new Error('End date must be on or after start date');
  }

  for (const key of ['rate', 'cgst', 'sgst', 'igst', 'cess']) {
    if (!Number.isFinite(row[key]) || row[key] < 0 || row[key] > 100) {
      throw new Error(`${key} must be between 0 and 100`);
    }
  }

  // Statutory GST model:
  // Intra-state split: CGST + SGST must equal the total rate.
  if (Math.abs(round2(row.cgst + row.sgst) - row.rate) > 0.01) {
    throw new Error('CGST + SGST must equal the total GST rate');
  }
  // Inter-state split: IGST is an alternative to CGST+SGST, equaling the total rate.
  // Rejects invalid positive rate with zero/incompatible IGST.
  if (Math.abs(row.igst - row.rate) > 0.01) {
    throw new Error('IGST must equal the total GST rate');
  }

  return row;
}

function checkOverlap(db, { company_id, regime, hsn_sac, effective_from, effective_to, excludeId = null }) {
  const fromVal = effective_from;
  const toVal = effective_to || '9999-12-31';

  return db.prepare(`
    SELECT id, effective_from, effective_to FROM tax_rates
    WHERE company_id = ?
      AND regime = ?
      AND hsn_sac = ?
      AND (? IS NULL OR id != ?)
      AND effective_from <= ?
      AND (effective_to = '' OR effective_to >= ?)
    LIMIT 1
  `).get(company_id, regime, hsn_sac, excludeId, excludeId, toVal, fromVal) || null;
}

function listTaxRates(db, companyId = 1) {
  return db.prepare(`
    SELECT * FROM tax_rates
    WHERE company_id = ?
    ORDER BY hsn_sac ASC, effective_from DESC
  `).all(companyId);
}

function resolveTaxRate(db, { companyId = 1, hsnSac = '', date = '' } = {}) {
  const cleanDate = String(date || '').trim();
  if (!isValidCalendarDate(cleanDate)) {
    throw new Error('A valid invoice date is required');
  }
  const code = normalizeHsnSac(hsnSac);
  if (!code) return null;

  return db.prepare(`
    SELECT * FROM tax_rates
    WHERE company_id = ?
      AND regime = 'GST'
      AND hsn_sac = ?
      AND effective_from <= ?
      AND (effective_to = '' OR effective_to >= ?)
    ORDER BY effective_from DESC
    LIMIT 1
  `).get(companyId, code, cleanDate, cleanDate) || null;
}

function createTaxRate(db, input, { autoClosePrevious = false } = {}) {
  const row = normalizeRate(input);

  if (autoClosePrevious) {
    // Find active open-ended predecessor that starts strictly before this new rate
    const prev = db.prepare(`
      SELECT id, effective_from FROM tax_rates
      WHERE company_id = ? AND regime = ? AND hsn_sac = ? AND effective_to = '' AND effective_from < ?
      ORDER BY effective_from DESC LIMIT 1
    `).get(row.company_id, row.regime, row.hsn_sac, row.effective_from);

    if (prev) {
      const closeDate = dayBefore(row.effective_from);
      if (closeDate >= prev.effective_from) {
        db.prepare('UPDATE tax_rates SET effective_to = ? WHERE id = ?').run(closeDate, prev.id);
      }
    }
  }

  const overlap = checkOverlap(db, row);
  if (overlap) {
    throw new Error('This rate overlaps an existing effective date window');
  }

  db.prepare(`
    INSERT INTO tax_rates (
      company_id, regime, code, hsn_sac, name,
      rate, cgst, sgst, igst, cess,
      effective_from, effective_to
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    row.company_id, row.regime, row.code, row.hsn_sac, row.name,
    row.rate, row.cgst, row.sgst, row.igst, row.cess,
    row.effective_from, row.effective_to
  );

  return db.prepare('SELECT * FROM tax_rates WHERE id = last_insert_rowid()').get();
}

function closeTaxRate(db, { id, effectiveTo, companyId = 1 } = {}) {
  if (!id) throw new Error('Tax rate ID is required');
  const cleanTo = String(effectiveTo || '').trim();
  if (!isValidCalendarDate(cleanTo)) {
    throw new Error('Use valid calendar date (YYYY-MM-DD) for closing date');
  }

  const existing = db.prepare('SELECT * FROM tax_rates WHERE id = ? AND company_id = ?').get(id, companyId);
  if (!existing) {
    throw new Error('Tax rate not found');
  }
  if (cleanTo < existing.effective_from) {
    throw new Error('End date must be on or after start date');
  }

  const overlap = checkOverlap(db, {
    company_id: existing.company_id,
    regime: existing.regime,
    hsn_sac: existing.hsn_sac,
    effective_from: existing.effective_from,
    effective_to: cleanTo,
    excludeId: id,
  });
  if (overlap) {
    throw new Error('Closing date causes an overlap with another rate window');
  }

  db.prepare('UPDATE tax_rates SET effective_to = ? WHERE id = ? AND company_id = ?').run(cleanTo, id, companyId);
  return db.prepare('SELECT * FROM tax_rates WHERE id = ?').get(id);
}

function deleteTaxRate(db, id, companyId = 1) {
  if (!id) throw new Error('Tax rate ID is required');
  db.prepare('DELETE FROM tax_rates WHERE id = ? AND company_id = ?').run(id, companyId);
  return { success: true, id };
}

function calculateLineTax({
  taxableValue = 0,
  isInterState = false,
  isRcm = false,
  gstRate = 0,
  cgstRate,
  sgstRate,
  igstRate,
  cessRate = 0,
} = {}) {
  const taxable = round2(taxableValue);
  const totalGst = Number(gstRate) || 0;
  const effCgstRate = cgstRate != null ? Number(cgstRate) : round2(totalGst / 2);
  const effSgstRate = sgstRate != null ? Number(sgstRate) : round2(totalGst / 2);
  const effIgstRate = igstRate != null ? Number(igstRate) : totalGst;
  const effCessRate = Number(cessRate || 0);

  let cgst = 0;
  let sgst = 0;
  let igst = 0;
  let rcmCgst = 0;
  let rcmSgst = 0;
  let rcmIgst = 0;

  if (isRcm) {
    if (isInterState) {
      rcmIgst = round2((taxable * effIgstRate) / 100);
    } else {
      rcmCgst = round2((taxable * effCgstRate) / 100);
      rcmSgst = round2((taxable * effSgstRate) / 100);
    }
  } else if (isInterState) {
    igst = round2((taxable * effIgstRate) / 100);
  } else {
    cgst = round2((taxable * effCgstRate) / 100);
    sgst = round2((taxable * effSgstRate) / 100);
  }

  const cess = round2((taxable * effCessRate) / 100);
  const total = round2(taxable + cgst + sgst + igst + cess);
  // RCM cess is a self-assessed liability and must stay in the RCM total.
  const rcmTotal = round2(rcmCgst + rcmSgst + rcmIgst + (isRcm ? cess : 0));

  return {
    taxable,
    cgst,
    sgst,
    igst,
    cess,
    total,
    rcmCgst,
    rcmSgst,
    rcmIgst,
    rcmTotal,
  };
}

module.exports = {
  normalizeHsnSac,
  isLeapYear,
  isValidCalendarDate,
  dayBefore,
  normalizeRate,
  listTaxRates,
  resolveTaxRate,
  createTaxRate,
  closeTaxRate,
  deleteTaxRate,
  calculateLineTax,
};
