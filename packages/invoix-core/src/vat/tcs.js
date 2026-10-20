'use strict';

const tcsRules = require('../rules/tax.tcs.json');
const { round2 } = require('../util/money');

/**
 * Computes TCS collection for an invoice/voucher.
 * @param {string} section - e.g. '206C(1H)', '206C(1F)', '206C(1)'
 * @param {number} invoiceAmount - gross sale consideration including tax
 * @param {Object} options - { hasPan: boolean, cumulativeYearAmount: number }
 */
function calculateTCS(section, invoiceAmount, options = {}) {
  const rule = tcsRules.sections.find(s => s.section.toUpperCase() === section.toUpperCase());
  if (!rule) {
    return { applies: false, rate: 0, tcsAmount: 0, reason: 'Section not found' };
  }

  const {
    hasPan = true,
    cumulativeYearAmount = 0
  } = options;

  const totalYearAmount = round2(cumulativeYearAmount + invoiceAmount);

  // For 206C(1H), threshold is ₹50 Lakhs
  let eligibleAmount = invoiceAmount;
  if (rule.threshold && rule.threshold > 0) {
    if (totalYearAmount <= rule.threshold) {
      return {
        applies: false,
        rate: 0,
        tcsAmount: 0,
        threshold: rule.threshold,
        reason: 'Below statutory threshold'
      };
    }
    if (cumulativeYearAmount >= rule.threshold) {
      eligibleAmount = invoiceAmount;
    } else {
      eligibleAmount = Math.max(0, totalYearAmount - rule.threshold);
    }
  }

  const rate = hasPan ? rule.rate : (rule.rate_no_pan || 1.0);
  const tcsAmount = round2(eligibleAmount * rate / 100);

  return {
    applies: tcsAmount > 0,
    section: rule.section,
    nature: rule.nature,
    rate,
    invoiceAmount,
    eligibleAmount,
    tcsAmount,
    hasPan
  };
}

module.exports = {
  calculateTCS,
  tcsRules
};
