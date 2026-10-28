'use strict';

/**
 * A single, injectable clock.
 *
 * Every part of Invoix that needs "now" or "today" must read it from here rather
 * than calling `new Date()` directly. Two reasons:
 *
 *  1. Determinism. The brief requires that the same data plus the same rule set
 *     produce byte-identical report output. A report that defaults to "today"
 *     silently changes every midnight — the golden suite broke the moment the
 *     date rolled over, and would have broken again in CI every night.
 *
 *  2. Testability. A test can freeze the clock and assert a stable snapshot
 *     instead of re-recording the golden files every day.
 *
 * The clock is process-global by design: an injected clock must apply to every
 * caller, otherwise a report could mix a frozen "today" with a live one.
 */

let clockFn = null;

/**
 * Install a clock. Pass a function returning a Date (or an ISO string).
 * Passing null restores the real system clock.
 *
 * @param {(() => Date | string) | null} fn
 */
function setClock(fn) {
  clockFn = typeof fn === 'function' ? fn : null;
}

/** Restore the real system clock. */
function resetClock() {
  clockFn = null;
}

/** True when a test clock is installed. */
function isFrozen() {
  return clockFn !== null;
}

function currentDate() {
  if (!clockFn) return new Date();
  const v = clockFn();
  if (v instanceof Date) return v;
  const parsed = new Date(v);
  if (Number.isNaN(parsed.getTime())) {
    throw new TypeError('Clock function must return a Date or a parseable date string');
  }
  return parsed;
}

/** Current instant as an ISO-8601 string (UTC). */
function now() {
  return currentDate().toISOString();
}

/** Current calendar date as YYYY-MM-DD (UTC). */
function today() {
  return currentDate().toISOString().slice(0, 10);
}

/** Current calendar year as YYYY. */
function currentYear() {
  return currentDate().toISOString().slice(0, 4);
}

/** Current month as YYYY-MM. */
function currentMonth() {
  return currentDate().toISOString().slice(0, 7);
}

/** Difference in whole days between two YYYY-MM-DD strings (b - a). */
function daysBetween(a, b) {
  const ms = new Date(b).getTime() - new Date(a).getTime();
  return Math.floor(ms / 86400000);
}

module.exports = {
  setClock,
  resetClock,
  isFrozen,
  now,
  currentDate,
  today,
  currentYear,
  currentMonth,
  daysBetween,
};
