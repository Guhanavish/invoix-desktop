/**
 * Local-calendar date helpers.
 *
 * `new Date().toISOString().slice(0, 10)` returns the UTC date, which is
 * yesterday for Indian users between 00:00 and 05:30 IST. Every date shown to
 * or stored from the user must use the local calendar instead.
 */

/** YYYY-MM-DD for the given date in the user's local timezone. */
export function localDateString(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return '';
  // en-CA formats as YYYY-MM-DD.
  return d.toLocaleDateString('en-CA');
}

/** Today's local calendar date as YYYY-MM-DD. */
export function todayLocal() {
  return localDateString(new Date());
}

/** First day of the previous month, local time (used by report defaults). */
export function firstOfPreviousMonth(date = new Date()) {
  const d = new Date(date);
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return localDateString(d);
}

/** DD-MM-YYYY display format for an ISO date string. */
export function formatDisplayDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('en-GB');
}
