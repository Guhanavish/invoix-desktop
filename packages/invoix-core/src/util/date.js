'use strict';

const clock = require('./clock');

/**
 * Date formatting and normalization utilities.
 */

function parseDate(dateStr) {
  if (!dateStr) return clock.currentDate();
  if (dateStr instanceof Date) return dateStr;
  const s = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    return new Date(s.slice(0, 10) + 'T00:00:00Z');
  }
  if (/^\d{2}-\d{2}-\d{4}/.test(s)) {
    const parts = s.split('-');
    return new Date(`${parts[2]}-${parts[1]}-${parts[0]}T00:00:00Z`);
  }
  return new Date(s);
}

function toIsoDate(d) {
  if (!d) return '';
  const dt = parseDate(d);
  if (isNaN(dt.getTime())) return '';
  return dt.toISOString().slice(0, 10);
}

function toPortalDate(d) {
  // DDMMYYYY for GST portal JSON payloads
  if (!d) return '';
  const iso = toIsoDate(d);
  if (!iso || iso.length < 10) return '';
  const [yyyy, mm, dd] = iso.split('-');
  return `${dd}${mm}${yyyy}`;
}

function toDisplayDate(d) {
  // DD-MM-YYYY
  if (!d) return '';
  const iso = toIsoDate(d);
  if (!iso || iso.length < 10) return '';
  const [yyyy, mm, dd] = iso.split('-');
  return `${dd}-${mm}-${yyyy}`;
}

module.exports = {
  parseDate,
  toIsoDate,
  toPortalDate,
  toDisplayDate,
};
