'use strict';

/**
 * High-precision integer-paise monetary arithmetic.
 * Ensures zero floating-point drift in accounting and statutory calculations.
 */

function round2(num) {
  if (typeof num !== 'number' || isNaN(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

function toPaise(rupees) {
  if (typeof rupees !== 'number' || isNaN(rupees)) {
    rupees = parseFloat(rupees) || 0;
  }
  return Math.round((rupees + Number.EPSILON) * 100);
}

function fromPaise(paise) {
  if (typeof paise !== 'number' || isNaN(paise)) {
    paise = parseInt(paise, 10) || 0;
  }
  return paise / 100;
}

function paiseAdd(...amounts) {
  let totalPaise = 0;
  for (const amt of amounts) {
    totalPaise += toPaise(amt);
  }
  return fromPaise(totalPaise);
}

function paiseSub(a, b) {
  return fromPaise(toPaise(a) - toPaise(b));
}

function paiseMul(amount, factor) {
  return fromPaise(Math.round(toPaise(amount) * factor));
}

function paiseDiv(amount, divisor) {
  if (!divisor) throw new Error('Division by zero in monetary arithmetic');
  return fromPaise(Math.round(toPaise(amount) / divisor));
}

function formatPaise(paise) {
  const rupees = fromPaise(paise);
  return rupees.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatRupees(amount) {
  const val = round2(typeof amount === 'number' ? amount : parseFloat(amount) || 0);
  return val.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

class UnbalancedVoucherError extends Error {
  constructor(totalDebit, totalCredit, details = {}) {
    super(
      `Unbalanced voucher: Total Debits (₹${formatRupees(totalDebit)}) do not equal Total Credits (₹${formatRupees(totalCredit)}). Difference: ₹${formatRupees(Math.abs(totalDebit - totalCredit))}`
    );
    this.name = 'UnbalancedVoucherError';
    this.totalDebit = totalDebit;
    this.totalCredit = totalCredit;
    this.difference = Math.abs(toPaise(totalDebit) - toPaise(totalCredit));
    this.details = details;
  }
}

function isBalanced(entries) {
  let sumDebitPaise = 0;
  let sumCreditPaise = 0;
  for (const entry of entries) {
    sumDebitPaise += toPaise(entry.debit || 0);
    sumCreditPaise += toPaise(entry.credit || 0);
  }
  return sumDebitPaise === sumCreditPaise;
}

function assertBalanced(entries, voucherContext = {}) {
  let sumDebitPaise = 0;
  let sumCreditPaise = 0;

  for (const entry of entries) {
    sumDebitPaise += toPaise(entry.debit || 0);
    sumCreditPaise += toPaise(entry.credit || 0);
  }

  if (sumDebitPaise !== sumCreditPaise) {
    throw new UnbalancedVoucherError(
      fromPaise(sumDebitPaise),
      fromPaise(sumCreditPaise),
      voucherContext
    );
  }
  return true;
}

module.exports = {
  round2,
  toPaise,
  fromPaise,
  paiseAdd,
  paiseSub,
  paiseMul,
  paiseDiv,
  formatPaise,
  formatRupees,
  UnbalancedVoucherError,
  isBalanced,
  assertBalanced,
};
