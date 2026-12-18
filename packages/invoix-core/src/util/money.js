'use strict';

/**
 * High-precision integer-paise monetary arithmetic.
 * Ensures zero floating-point drift in accounting and statutory calculations.
 */

/**
 * Rounds half away from zero at the paise boundary. Math.round() alone rounds
 * negative halves toward zero (-1.005 -> -1.00) and Number.EPSILON is far
 * below the ULP of ordinary rupee magnitudes, so both were replaced by a
 * symmetric, binary-error-tolerant helper.
 */
function roundPaise(value) {
  if (!Number.isFinite(value)) return 0;
  const scaled = value * 100;
  const magnitude = Math.round(Math.abs(scaled) + 1e-9);
  return scaled < 0 ? -magnitude : magnitude;
}

function round2(num) {
  if (typeof num !== 'number' || isNaN(num)) return 0;
  return roundPaise(num) / 100;
}

function toPaise(rupees) {
  if (typeof rupees !== 'number' || isNaN(rupees)) {
    rupees = parseFloat(rupees) || 0;
  }
  return roundPaise(rupees);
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

/**
 * Indian-system amount in words, shared by the desktop and web PDF/cheque
 * pipelines. Previously each host had its own copy and the desktop wrapper
 * called a non-existent core export.
 */
function toRupeesInWords(amount) {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen',
    'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function convert(n) {
    if (n === 0) return '';
    if (n < 20) return ones[n];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '');
    if (n < 1000) return ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + convert(n % 100) : '');
    if (n < 100000) return convert(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 ? ' ' + convert(n % 1000) : '');
    if (n < 10000000) return convert(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 ? ' ' + convert(n % 100000) : '');
    return convert(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 ? ' ' + convert(n % 10000000) : '');
  }

  const negative = Number(amount) < 0;
  const totalPaise = Math.abs(toPaise(amount));
  if (totalPaise === 0) return 'Zero Rupees Only';
  const whole = Math.floor(totalPaise / 100);
  const decimal = totalPaise % 100;
  let words = (convert(whole) || 'Zero') + ' Rupee' + (whole === 1 ? '' : 's');
  if (decimal > 0) words += ' ' + convert(decimal) + ' Paise';
  return (negative ? 'Negative ' : '') + words + ' Only';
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
  toRupeesInWords,
  UnbalancedVoucherError,
  isBalanced,
  assertBalanced,
};
