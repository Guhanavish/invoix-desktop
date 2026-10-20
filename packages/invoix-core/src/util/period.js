'use strict';

const { parseDate, toIsoDate } = require('./date');

/**
 * Indian Statutory & Accounting Period Utilities (FY: April 1 to March 31).
 */

function getFinancialYear(dateVal) {
  const d = parseDate(dateVal);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1; // 1-12

  // If month is Jan, Feb, Mar (1, 2, 3), FY started in previous year
  const startYear = month >= 4 ? year : year - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endYearShort}`;
}

function getFinancialYearRange(dateVal) {
  const d = parseDate(dateVal);
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;

  const startYear = month >= 4 ? year : year - 1;
  const from = `${startYear}-04-01`;
  const to = `${startYear + 1}-03-31`;
  return { from, to, startYear, endYear: startYear + 1 };
}

function getQuarter(dateVal) {
  const d = parseDate(dateVal);
  const month = d.getUTCMonth() + 1; // 1-12

  if (month >= 4 && month <= 6) return 'Q1';
  if (month >= 7 && month <= 9) return 'Q2';
  if (month >= 10 && month <= 12) return 'Q3';
  return 'Q4'; // Jan-Mar
}

function getQuarterRange(financialYear, quarter) {
  const [startYearStr] = financialYear.split('-');
  const startYear = parseInt(startYearStr, 10);

  switch (quarter.toUpperCase()) {
    case 'Q1':
      return { from: `${startYear}-04-01`, to: `${startYear}-06-30` };
    case 'Q2':
      return { from: `${startYear}-07-01`, to: `${startYear}-09-30` };
    case 'Q3':
      return { from: `${startYear}-10-01`, to: `${startYear}-12-31` };
    case 'Q4':
      return { from: `${startYear + 1}-01-01`, to: `${startYear + 1}-03-31` };
    default:
      throw new Error(`Invalid quarter: ${quarter}. Expected Q1, Q2, Q3, or Q4.`);
  }
}

function getGstReturnPeriod(dateVal) {
  // Returns MMYYYY format required by GSTN APIs (e.g. 062026 for June 2026)
  const d = parseDate(dateVal);
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getUTCFullYear());
  return `${mm}${yyyy}`;
}

module.exports = {
  getFinancialYear,
  getFinancialYearRange,
  getQuarter,
  getQuarterRange,
  getGstReturnPeriod,
};
