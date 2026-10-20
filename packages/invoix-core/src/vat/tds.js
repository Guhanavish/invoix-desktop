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

module.exports = {
  calculateTDS,
  tdsRules
};
