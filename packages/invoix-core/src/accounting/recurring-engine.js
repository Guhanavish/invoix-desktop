'use strict';

/**
 * Recurring Invoice Drafts Engine (§Feature H)
 * Evaluates recurring schedules, computes next occurrences with month-end and leap-year rules,
 * detects missed occurrences, and generates reviewable drafts with stable keys without auto-issuing.
 */

const { isValidCalendarDate } = require('./tax-rates');

const FREQUENCIES = ['daily', 'weekly', 'monthly', 'quarterly', 'yearly'];

function isLeapYear(year) {
  const y = Number(year);
  return (y % 4 === 0 && y % 100 !== 0) || (y % 400 === 0);
}

function getDaysInMonth(year, month) {
  const y = Number(year);
  const m = Number(month);
  const days = [0, 31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return days[m] || 30;
}

/**
 * Generates a stable unique key for an occurrence so retries / reopens never duplicate.
 */
function generateOccurrenceKey(scheduleId, dateStr) {
  return `rec_${scheduleId}_${dateStr}`;
}

/**
 * Calculates the next occurrence date given a current date and frequency.
 * Handles month-end boundaries gracefully (e.g. Jan 31 -> Feb 28/29 -> Mar 31).
 */
function computeNextOccurrence(currentDate, frequency = 'monthly', interval = 1, targetDay = null) {
  if (!isValidCalendarDate(currentDate)) {
    throw new Error('Invalid calendar date: ' + currentDate);
  }

  const [yStr, mStr, dStr] = currentDate.split('-');
  let y = parseInt(yStr, 10);
  let m = parseInt(mStr, 10);
  let d = parseInt(dStr, 10);
  const desiredDay = targetDay != null ? targetDay : d;

  const step = Math.max(1, parseInt(interval, 10) || 1);

  if (frequency === 'daily') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + step);
    return dt.toISOString().slice(0, 10);
  }

  if (frequency === 'weekly') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + (7 * step));
    return dt.toISOString().slice(0, 10);
  }

  if (frequency === 'monthly') {
    m += step;
    while (m > 12) {
      m -= 12;
      y += 1;
    }
    const maxD = getDaysInMonth(y, m);
    d = Math.min(desiredDay, maxD);
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  if (frequency === 'quarterly') {
    m += (3 * step);
    while (m > 12) {
      m -= 12;
      y += 1;
    }
    const maxD = getDaysInMonth(y, m);
    d = Math.min(desiredDay, maxD);
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  if (frequency === 'yearly') {
    y += step;
    const maxD = getDaysInMonth(y, m);
    d = Math.min(desiredDay, maxD);
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }

  throw new Error('Unsupported recurring frequency: ' + frequency);
}

/**
 * Discovers occurrences that are due up to asOfDate.
 */
function findPendingOccurrences({
  schedule,
  asOfDate,
  existingKeys = new Set(),
  maxOccurrences = 60,
} = {}) {
  if (!schedule || schedule.is_paused) return [];
  if (!isValidCalendarDate(asOfDate)) return [];

  const pending = [];
  let curr = schedule.next_occurrence || schedule.start_date;
  const targetDay = parseInt(String(schedule.start_date).slice(8, 10), 10);

  let count = 0;
  while (curr <= asOfDate && count < maxOccurrences) {
    if (schedule.end_date && curr > schedule.end_date) break;

    const key = generateOccurrenceKey(schedule.id, curr);
    if (!existingKeys.has(key)) {
      pending.push({
        scheduleId: schedule.id,
        occurrenceKey: key,
        occurrenceDate: curr,
        frequency: schedule.frequency,
      });
    }

    curr = computeNextOccurrence(curr, schedule.frequency, schedule.interval_value || 1, targetDay);
    count++;
  }

  return pending;
}

/**
 * Creates a reviewable draft invoice payload from a recurring schedule.
 * Does NOT post vouchers, issue invoices or email customers.
 */
function generateDraftPayload({
  schedule,
  occurrenceDate,
  occurrenceKey,
} = {}) {
  let template = {};
  try {
    template = typeof schedule.template_json === 'string'
      ? JSON.parse(schedule.template_json)
      : (schedule.template_json || {});
  } catch (_) {
    template = {};
  }

  return {
    schedule_id: schedule.id,
    occurrence_key: occurrenceKey || generateOccurrenceKey(schedule.id, occurrenceDate),
    occurrence_date: occurrenceDate,
    customer_id: schedule.customer_id || template.customer_id,
    customer: template.customer || null,
    invoice_date: occurrenceDate,
    due_date: template.due_date || occurrenceDate,
    type: template.type || 'Sales',
    supply_type: template.supply_type || 'B2C',
    place_of_supply: template.place_of_supply || '',
    items: Array.isArray(template.items) ? template.items.map((it) => ({ ...it })) : [],
    notes: template.notes ? `${template.notes} (Recurring draft for ${occurrenceDate})` : `Recurring draft for ${occurrenceDate}`,
    terms: template.terms || '',
    status: 'drafted',
    is_recurring_draft: true,
  };
}

module.exports = {
  FREQUENCIES,
  isLeapYear,
  getDaysInMonth,
  generateOccurrenceKey,
  computeNextOccurrence,
  findPendingOccurrences,
  generateDraftPayload,
};
