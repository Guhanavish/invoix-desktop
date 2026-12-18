/**
 * Regression tests for the accounting audit fixes.
 *
 * The renderer helper modules are ESM (.js inside a CommonJS package), so they
 * are imported through a data: URL instead of being require()d. This keeps the
 * tests dependency-free and avoids writing temporary .mjs copies.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const core = require('../packages/invoix-core/src');

async function importRendererEsm(relativePath) {
  const source = fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8');
  return import('data:text/javascript;charset=utf-8,' + encodeURIComponent(source));
}

// --- Recurring engine: capped backlog must be visible, never silent -------

test('recurring engine: a capped backlog reports truncated=true', async () => {
  const { findPendingOccurrences } = await importRendererEsm('src/renderer/src/lib/recurringEngine.js');

  const schedule = {
    id: 7,
    start_date: '2026-01-01',
    next_occurrence: '2026-01-01',
    frequency: 'daily',
    interval_value: 1,
    is_paused: 0,
  };

  const pending = findPendingOccurrences({
    schedule,
    asOfDate: '2026-03-15', // 74 daily occurrences
    existingKeys: new Set(),
    maxOccurrences: 60,
  });

  assert.equal(pending.length, 60);
  assert.equal(pending.truncated, true, 'a capped backlog must be flagged so the UI can say "run again"');
});

test('recurring engine: a complete backlog reports truncated=false', async () => {
  const { findPendingOccurrences } = await importRendererEsm('src/renderer/src/lib/recurringEngine.js');

  const schedule = {
    id: 8,
    start_date: '2026-01-01',
    next_occurrence: '2026-01-01',
    frequency: 'monthly',
    interval_value: 1,
    is_paused: 0,
  };

  const pending = findPendingOccurrences({
    schedule,
    asOfDate: '2026-03-15',
    existingKeys: new Set(),
  });

  assert.equal(pending.length, 3); // Jan, Feb, Mar
  assert.equal(pending.truncated, false);
});

test('recurring engine: existing occurrence keys are skipped and do not count as pending', async () => {
  const { findPendingOccurrences, generateOccurrenceKey } = await importRendererEsm('src/renderer/src/lib/recurringEngine.js');

  const schedule = {
    id: 9,
    start_date: '2026-01-01',
    next_occurrence: '2026-01-01',
    frequency: 'monthly',
    interval_value: 1,
    is_paused: 0,
  };

  const pending = findPendingOccurrences({
    schedule,
    asOfDate: '2026-03-15',
    existingKeys: new Set([generateOccurrenceKey(9, '2026-01-01')]),
  });

  assert.equal(pending.length, 2);
  assert.equal(pending.truncated, false);
});

// --- Local date helpers (report defaults must not fall back a day) --------

test('date helpers: localDateString never shifts a local date through UTC', async () => {
  const { localDateString, firstOfPreviousMonth } = await importRendererEsm('src/renderer/src/lib/date.js');

  assert.equal(localDateString(new Date(2026, 0, 1)), '2026-01-01');
  assert.equal(localDateString(new Date(2026, 11, 31)), '2026-12-31');
  assert.equal(firstOfPreviousMonth(new Date(2026, 0, 15)), '2025-12-01');
  assert.equal(firstOfPreviousMonth(new Date(2026, 2, 31)), '2026-02-01');
});

// --- Bank statement import (MT940/CSV parsing that feeds the recon IPC) ---

test('MT940 parser yields statement lines for the bank reconciliation import', () => {
  const mt940 = [
    ':20:STATEMENT-REF',
    ':25:1234567890',
    ':60F:C260601INR100000,00',
    ':61:2606010601D1500,00NTRFREF1//CHQ1',
    ':86:NEFT PAYMENT',
    ':61:2606020602C2500,00NTRFREF2//CHQ2',
    ':86:CUSTOMER RECEIPT',
    ':62F:C260602INR101000,00',
  ].join('\n');

  const parsed = core.parseMT940(mt940);
  assert.equal(parsed.lines.length, 2);
  assert.equal(parsed.lines[0].debit, 1500);
  assert.equal(parsed.lines[0].credit, 0);
  assert.equal(parsed.lines[0].description, 'NEFT PAYMENT');
  assert.equal(parsed.lines[1].credit, 2500);
  assert.equal(parsed.lines[1].debit, 0);
});

test('MT940 parser returns zero lines for unparseable input (import must warn, not claim success)', () => {
  const parsed = core.parseMT940('this is not a bank statement');
  assert.equal(parsed.lines.length, 0);
});

test('CSV parser reads debit/credit columns and skips rows without amounts', () => {
  const csv = [
    'Date,Narration,Reference,Debit,Credit',
    '2026-06-01,NEFT OUT,REF1,1500,',
    '2026-06-02,CUSTOMER IN,REF2,,2500',
    '2026-06-03,NO AMOUNT,REF3,,',
  ].join('\n');

  const parsed = core.parseBankCsv(csv);
  assert.equal(parsed.lines.length, 2);
  assert.equal(parsed.lines[0].debit, 1500);
  assert.equal(parsed.lines[1].credit, 2500);
});

// --- Journal posting: zero resolved lines produce zero entries -----------

test('journal posting: valid lines post entries, an empty line set posts nothing', () => {
  const base = {
    company_id: 1,
    internal_key: 'JOURNAL',
    voucher_date: '2026-06-30',
    voucher_no: 'JRN-0001',
    grand_total: 100,
  };

  const posted = core.postVoucher(base, [
    { ledger_id: 1, debit: 100, credit: 0 },
    { ledger_id: 2, debit: 0, credit: 100 },
  ], {});
  assert.equal(posted.entries.length, 2);

  const empty = core.postVoucher(base, [], {});
  assert.equal(empty.entries.length, 0, 'the service must refuse to save a JOURNAL when this is empty');
});
