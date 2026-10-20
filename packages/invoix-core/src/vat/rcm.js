'use strict';

const rcmRules = require('../rules/tax.rcm.json');
const { round2 } = require('../util/money');

/**
 * Checks if reverse charge applies to a given line item or transaction.
 * @param {Object} item - line item with hsn_code or service category
 * @param {Object} options - { is_reverse_charge, supplier_type, category_code }
 * @returns {Object} { applies: boolean, rate: number, category: Object|null }
 */
function checkRCM(item = {}, options = {}) {
  if (options.is_reverse_charge) {
    const category = rcmRules.categories.find(c => c.code === options.category_code) || null;
    const rate = category ? category.rate : (item.gst_rate || 0);
    return { applies: true, rate, category };
  }

  // Category code match
  if (options.category_code) {
    const category = rcmRules.categories.find(c => c.code === options.category_code);
    if (category) {
      return { applies: true, rate: category.rate, category };
    }
  }

  return { applies: false, rate: 0, category: null };
}

/**
 * Computes RCM tax split.
 * In RCM, the recipient pays tax to the government:
 * On sales voucher: RCM tax is recorded for reporting (Table 4B) but NOT added to party billing total.
 * On purchase voucher: RCM tax is self-assessed and payable to government, eligible for ITC under Table 4(A)(3).
 */
function calculateRCMTax(taxableValue, gstRate, isInterState = false) {
  const tax = round2(taxableValue * gstRate / 100);
  if (isInterState) {
    return {
      rcm_cgst: 0,
      rcm_sgst: 0,
      rcm_igst: tax,
      rcm_tax_total: tax
    };
  } else {
    const half = round2(taxableValue * gstRate / 200);
    return {
      rcm_cgst: half,
      rcm_sgst: half,
      rcm_igst: 0,
      rcm_tax_total: round2(half * 2)
    };
  }
}

module.exports = {
  checkRCM,
  calculateRCMTax,
  rcmRules
};
