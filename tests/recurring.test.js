const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../packages/invoix-core/src');

test('Feature H: computeNextOccurrence handles monthly and month-end clamping', () => {
  // Jan 31 in non-leap year (2026) -> Feb 28 -> Mar 31
  const t1 = core.computeNextOccurrence('2026-01-31', 'monthly', 1, 31);
  assert.equal(t1, '2026-02-28');

  const t2 = core.computeNextOccurrence('2026-02-28', 'monthly', 1, 31);
  assert.equal(t2, '2026-03-31');

  // Leap year 2024: Jan 31 -> Feb 29
  const t3 = core.computeNextOccurrence('2024-01-31', 'monthly', 1, 31);
  assert.equal(t3, '2024-02-29');
});

test('Feature H: computeNextOccurrence handles daily, weekly, quarterly, yearly', () => {
  assert.equal(core.computeNextOccurrence('2026-03-01', 'daily', 3), '2026-03-04');
  assert.equal(core.computeNextOccurrence('2026-03-01', 'weekly', 2), '2026-03-15');
  assert.equal(core.computeNextOccurrence('2026-01-15', 'quarterly', 1, 15), '2026-04-15');
  assert.equal(core.computeNextOccurrence('2024-02-29', 'yearly', 1, 29), '2025-02-28');
});

test('Feature H: stable occurrence keys prevent duplicate generation', () => {
  const k1 = core.generateOccurrenceKey(42, '2026-04-01');
  const k2 = core.generateOccurrenceKey(42, '2026-04-01');
  assert.equal(k1, 'rec_42_2026-04-01');
  assert.equal(k1, k2);

  const existing = new Set([k1]);
  const schedule = {
    id: 42,
    start_date: '2026-04-01',
    next_occurrence: '2026-04-01',
    frequency: 'monthly',
    interval_value: 1,
    is_paused: 0,
  };

  const pending = core.findPendingOccurrences({
    schedule,
    asOfDate: '2026-04-01',
    existingKeys: existing,
  });

  // Since k1 is already in existing, it should NOT be yielded as pending
  assert.equal(pending.length, 0);
});

test('Feature H: findPendingOccurrences detects missed backlog up to asOfDate', () => {
  const schedule = {
    id: 10,
    start_date: '2026-01-01',
    next_occurrence: '2026-01-01',
    frequency: 'monthly',
    interval_value: 1,
    is_paused: 0,
  };

  const pending = core.findPendingOccurrences({
    schedule,
    asOfDate: '2026-03-15',
    existingKeys: new Set(),
  });

  // Jan 1, Feb 1, Mar 1
  assert.equal(pending.length, 3);
  assert.equal(pending[0].occurrenceDate, '2026-01-01');
  assert.equal(pending[1].occurrenceDate, '2026-02-01');
  assert.equal(pending[2].occurrenceDate, '2026-03-01');
});

test('Feature H: paused schedule yields no occurrences', () => {
  const schedule = {
    id: 11,
    start_date: '2026-01-01',
    next_occurrence: '2026-01-01',
    frequency: 'monthly',
    interval_value: 1,
    is_paused: 1,
  };

  const pending = core.findPendingOccurrences({
    schedule,
    asOfDate: '2026-03-15',
    existingKeys: new Set(),
  });

  assert.equal(pending.length, 0);
});

test('Feature H: generateDraftPayload creates reviewable draft without posting or legal numbers', () => {
  const schedule = {
    id: 99,
    customer_id: 5,
    name: 'Hosting Retainer',
    template_json: JSON.stringify({
      customer_id: 5,
      type: 'Sales',
      items: [{ description: 'Managed Server', quantity: 1, price: 5000, gst_rate: 18 }],
      notes: 'Standard contract',
    }),
  };

  const draft = core.generateDraftPayload({
    schedule,
    occurrenceDate: '2026-05-01',
    occurrenceKey: 'rec_99_2026-05-01',
  });

  assert.equal(draft.schedule_id, 99);
  assert.equal(draft.occurrence_key, 'rec_99_2026-05-01');
  assert.equal(draft.invoice_date, '2026-05-01');
  assert.equal(draft.customer_id, 5);
  assert.equal(draft.status, 'drafted');
  assert.equal(draft.is_recurring_draft, true);
  assert.equal(draft.items.length, 1);
  assert.equal(draft.items[0].price, 5000);
  assert.ok(draft.notes.includes('2026-05-01'));
});
