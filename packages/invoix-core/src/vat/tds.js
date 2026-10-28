'use strict';

const tdsRules = require('../rules/tax.tds.json');
const { round2 } = require('../util/money');

/**
 * Computes TDS deduction for a voucher item.
 * @param {string} section - e.g. '194C', '194J', '194H', '194Q', '194I_PLANT', '194I_LAND'
 * @param {number} taxableAmount - base amount before tax
 * @param {Object} options - { hasPan: boolean, isIndividualOrHUF: boolean, isTechnical: boolean, cumulativeYearAmount: number }
 */
function calculateTDS(section, taxableAmount, options = {}) {
  const rule = tdsRules.sections.find(s => s.section.toUpperCase() === section.toUpperCase());
  if (!rule) {
    return { applies: false, rate: 0, tdsAmount: 0, reason: 'Section not found' };
  }

  const {
    hasPan = true,
    isIndividualOrHUF = false,
    isTechnical = false,
    cumulativeYearAmount = 0
  } = options;

  const totalYearAmount = round2(cumulativeYearAmount + taxableAmount);

  // Check thresholds
  let thresholdExceeded = false;
  if (rule.aggregate_threshold && totalYearAmount >= rule.aggregate_threshold) {
    thresholdExceeded = true;
  } else if (rule.single_threshold && taxableAmount >= rule.single_threshold) {
    thresholdExceeded = true;
  }

  if (!thresholdExceeded && totalYearAmount < (rule.aggregate_threshold || 0)) {
    return {
      applies: false,
      rate: 0,
      tdsAmount: 0,
      threshold: rule.aggregate_threshold || rule.single_threshold,
      reason: 'Below statutory threshold'
    };
  }

  // Determine rate
  let rate = 0;
  if (!hasPan) {
    rate = rule.rate_no_pan || 20.0;
  } else if (section.toUpperCase() === '194C') {
    rate = isIndividualOrHUF ? (rule.rate_individual_huf || 1.0) : (rule.rate_others || 2.0);
  } else if (section.toUpperCase() === '194J') {
    rate = isTechnical ? (rule.rate_technical || 2.0) : (rule.rate_professional || 10.0);
  } else {
    rate = rule.rate || 0;
  }

  // If 194Q, TDS applies only on the amount exceeding the ₹50L threshold
  let eligibleAmount = taxableAmount;
  if (section.toUpperCase() === '194Q') {
    const threshold = rule.aggregate_threshold || 5000000;
    if (cumulativeYearAmount >= threshold) {
      eligibleAmount = taxableAmount;
    } else {
      eligibleAmount = Math.max(0, totalYearAmount - threshold);
    }
  }

  const tdsAmount = round2(eligibleAmount * rate / 100);

  return {
    applies: tdsAmount > 0,
    section: rule.section,
    nature: rule.nature,
    rate,
    taxableAmount,
    eligibleAmount,
    tdsAmount,
    hasPan
  };
}

/**
 * Records a statutory deduction row into the statutory_entries table.
 *
 * @param {Object} db - Database connection
 * @param {Object} params - Entry details
 * @returns {number|null} Inserted rowid
 */
function recordStatutoryEntry(db, {
  companyId = 1,
  voucherId = 0,
  kind = 'TDS',
  section = '',
  taxableAmount = 0,
  taxRate = 0,
  taxAmount = 0,
  challanNo = '',
  challanDate = '',
  bsrCode = '',
  period = '',
} = {}) {
  if (!db || typeof db.prepare !== 'function') return null;
  const stmt = db.prepare(`
    INSERT INTO statutory_entries (
      company_id, voucher_id, kind, section, taxable_amount, tax_rate, tax_amount,
      challan_no, challan_date, bsr_code, period
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const res = stmt.run(
    companyId,
    voucherId,
    String(kind || 'TDS').toUpperCase(),
    String(section || '').toUpperCase(),
    round2(Number(taxableAmount) || 0),
    Number(taxRate) || 0,
    round2(Number(taxAmount) || 0),
    String(challanNo || ''),
    String(challanDate || ''),
    String(bsrCode || ''),
    String(period || '')
  );
  return res.lastInsertRowid;
}

/**
 * Computes quarterly Form 26Q TDS summary grouped by section.
 *
 * @param {Object} db - Database connection
 * @param {Object} options - { companyId, quarter, from, to, period }
 * @returns {Object} 26Q report with sections breakdown and totals
 */
function get26qQuarterlySummary(db, options = {}) {
  if (!db || typeof db.prepare !== 'function') {
    return { company_id: 1, form: '26Q', quarter: '', sections: [], summary: {} };
  }

  const companyId = options.companyId || 1;
  const quarter = options.quarter || 'Q1';
  const from = options.from || '';
  const to = options.to || '';

  let where = 'WHERE se.company_id = ? AND se.kind = \'TDS\'';
  const params = [companyId];

  if (options.period) {
    where += ' AND se.period = ?';
    params.push(options.period);
  } else if (from && to) {
    where += ' AND se.period >= ? AND se.period <= ?';
    params.push(from, to);
  }

  const rows = db.prepare(`
    SELECT se.section,
           COUNT(*) as entry_count,
           COALESCE(SUM(se.taxable_amount), 0) as total_taxable,
           COALESCE(SUM(se.tax_amount), 0) as total_tds,
           COALESCE(SUM(CASE WHEN se.challan_no != '' THEN se.tax_amount ELSE 0 END), 0) as total_deposited,
           COUNT(DISTINCT CASE WHEN se.challan_no != '' THEN se.challan_no ELSE NULL END) as challan_count
    FROM statutory_entries se
    ${where}
    GROUP BY se.section
    ORDER BY se.section
  `).all(...params);

  let grandTaxable = 0;
  let grandTds = 0;
  let grandDeposited = 0;
  let totalEntries = 0;

  const sections = rows.map(r => {
    grandTaxable = round2(grandTaxable + r.total_taxable);
    grandTds = round2(grandTds + r.total_tds);
    grandDeposited = round2(grandDeposited + r.total_deposited);
    totalEntries += r.entry_count;

    return {
      section: r.section,
      entry_count: r.entry_count,
      taxable_amount: round2(r.total_taxable),
      tds_deducted: round2(r.total_tds),
      tds_deposited: round2(r.total_deposited),
      balance_payable: round2(r.total_tds - r.total_deposited),
      challan_count: r.challan_count,
    };
  });

  return {
    company_id: companyId,
    form: '26Q',
    quarter,
    sections,
    summary: {
      total_sections: sections.length,
      total_entries: totalEntries,
      total_taxable: grandTaxable,
      total_tds_deducted: grandTds,
      total_tds_deposited: grandDeposited,
      balance_payable: round2(grandTds - grandDeposited),
    }
  };
}

module.exports = {
  calculateTDS,
  recordStatutoryEntry,
  get26qQuarterlySummary,
  tdsRules
};
