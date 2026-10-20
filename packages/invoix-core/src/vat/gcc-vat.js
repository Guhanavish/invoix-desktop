'use strict';

const gccRules = require('../rules/tax.vat-gcc.json');
const { round2 } = require('../util/money');

/**
 * Computes GCC / UAE 5% VAT.
 */
function calculateGCCVat(taxableValue, category = 'STANDARD') {
  if (category === 'ZERO_RATED' || category === 'EXEMPT') {
    return {
      taxableValue: round2(taxableValue),
      vatRate: 0,
      vatAmount: 0,
      total: round2(taxableValue),
      category
    };
  }

  const vatRate = gccRules.standard_rate || 5.0;
  const vatAmount = round2(taxableValue * vatRate / 100);
  return {
    taxableValue: round2(taxableValue),
    vatRate,
    vatAmount,
    total: round2(taxableValue + vatAmount),
    category: 'STANDARD'
  };
}

module.exports = {
  calculateGCCVat,
  gccRules
};
