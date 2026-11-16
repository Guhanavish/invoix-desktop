'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const initSqlJs = require('sql.js');
const { runMigrations, createLegacyTables } = require('../src/accounting/migration');
const {
  createTaxRate,
  resolveTaxRate,
  listTaxRates,
  closeTaxRate,
  deleteTaxRate,
  normalizeRate,
} = require('../src/accounting/tax-rates');

async function createTestApi() {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  const api = {
    exec: (sql) => db.run(sql),
    prepare(sql) {
      return {
        run: (...p) => {
          const s = db.prepare(sql);
          s.bind(p);
          s.step();
          s.free();
          const res = db.exec('SELECT last_insert_rowid()');
          return { lastInsertRowid: res[0]?.values[0]?.[0] || 0 };
        },
        get: (...p) => {
          const s = db.prepare(sql);
          s.bind(p);
          const ok = s.step();
          const r = ok ? s.getAsObject() : null;
          s.free();
          return r;
        },
        all: (...p) => {
          const s = db.prepare(sql);
          s.bind(p);
          const a = [];
          while (s.step()) a.push(s.getAsObject());
          s.free();
          return a;
        },
      };
    },
  };
  createLegacyTables(api);
  runMigrations(api);
  return api;
}

test('effective GST rates are company scoped, date resolved, and reject overlap', async () => {
  const api = await createTestApi();

  // 1. Create first window: 2020-01-01 to 2024-12-31
  const first = createTaxRate(api, {
    companyId: 1,
    code: '1001',
    name: 'Flour',
    rate: 5,
    cgst: 2.5,
    sgst: 2.5,
    igst: 5,
    effectiveFrom: '2020-01-01',
    effectiveTo: '2024-12-31',
  });
  assert.equal(first.rate, 5);
  assert.equal(first.cgst, 2.5);
  assert.equal(first.sgst, 2.5);
  assert.equal(first.igst, 5);

  // 2. Abutting window: 2025-01-01 open-ended (valid, no overlap with 2024-12-31)
  const second = createTaxRate(api, {
    companyId: 1,
    code: '1001',
    name: 'Flour revised',
    rate: 12,
    effectiveFrom: '2025-01-01',
  });
  assert.equal(second.rate, 12);
  assert.equal(second.cgst, 6); // Auto-split half
  assert.equal(second.sgst, 6);
  assert.equal(second.igst, 12); // Auto full rate

  // 3. Different company: same HSN, isolated
  createTaxRate(api, {
    companyId: 2,
    code: '1001',
    name: 'Other company flour',
    rate: 18,
    effectiveFrom: '2020-01-01',
  });

  // 4. Boundary resolution checks (inclusive)
  assert.equal(resolveTaxRate(api, { companyId: 1, hsnSac: '1001', date: '2020-01-01' }).id, first.id);
  assert.equal(resolveTaxRate(api, { companyId: 1, hsnSac: '1001', date: '2024-12-31' }).id, first.id);
  assert.equal(resolveTaxRate(api, { companyId: 1, hsnSac: '1001', date: '2025-01-01' }).rate, 12);
  assert.equal(resolveTaxRate(api, { companyId: 1, hsnSac: '1001', date: '2026-06-30' }).rate, 12);
  assert.equal(resolveTaxRate(api, { companyId: 2, hsnSac: '1001', date: '2025-01-01' }).rate, 18);

  // 5. Date prior to start date returns null
  assert.equal(resolveTaxRate(api, { companyId: 1, hsnSac: '1001', date: '2019-12-31' }), null);

  // 6. Missing classification returns null
  assert.equal(resolveTaxRate(api, { companyId: 1, hsnSac: 'missing', date: '2025-01-01' }), null);

  // 7. Overlap detection
  assert.throws(
    () => createTaxRate(api, { companyId: 1, code: '1001', name: 'Overlap', rate: 5, effectiveFrom: '2024-12-01' }),
    /overlaps/
  );
  // Attempting to create an overlapping window with the open-ended second window
  assert.throws(
    () => createTaxRate(api, { companyId: 1, code: '1001', name: 'Overlap open', rate: 18, effectiveFrom: '2025-06-01' }),
    /overlaps/
  );

  // 8. Auto-close predecessor
  const third = createTaxRate(
    api,
    {
      companyId: 1,
      code: '1001',
      name: 'Flour future',
      rate: 18,
      effectiveFrom: '2027-01-01',
    },
    { autoClosePrevious: true }
  );
  assert.equal(third.rate, 18);

  // Check that second window was automatically closed on 2026-12-31
  const updatedSecond = api.prepare('SELECT effective_to FROM tax_rates WHERE id = ?').get(second.id);
  assert.equal(updatedSecond.effective_to, '2026-12-31');

  // Verify resolution across all 3 windows
  assert.equal(resolveTaxRate(api, { companyId: 1, hsnSac: '1001', date: '2024-05-01' }).rate, 5);
  assert.equal(resolveTaxRate(api, { companyId: 1, hsnSac: '1001', date: '2026-05-01' }).rate, 12);
  assert.equal(resolveTaxRate(api, { companyId: 1, hsnSac: '1001', date: '2027-05-01' }).rate, 18);

  // 9. Manual closeTaxRate
  const testClose = createTaxRate(api, {
    companyId: 1,
    code: '998311',
    name: 'Consulting',
    rate: 18,
    effectiveFrom: '2024-01-01',
  });
  const closed = closeTaxRate(api, { id: testClose.id, effectiveTo: '2024-12-31', companyId: 1 });
  assert.equal(closed.effective_to, '2024-12-31');
  assert.equal(resolveTaxRate(api, { companyId: 1, hsnSac: '998311', date: '2025-01-01' }), null);

  // 10. deleteTaxRate
  deleteTaxRate(api, testClose.id, 1);
  assert.equal(api.prepare('SELECT id FROM tax_rates WHERE id = ?').get(testClose.id), null);
});

test('statutory GST component validation in normalizeRate', () => {
  // Valid intra/inter combinations
  assert.doesNotThrow(() => normalizeRate({ rate: 18, cgst: 9, sgst: 9, igst: 18, name: 'T', code: '00', effectiveFrom: '2024-01-01' }));
  assert.doesNotThrow(() => normalizeRate({ rate: 5, cgst: 2.5, sgst: 2.5, igst: 5, name: 'T', code: '00', effectiveFrom: '2024-01-01' }));
  assert.doesNotThrow(() => normalizeRate({ rate: 18, name: 'T', code: '00', effectiveFrom: '2024-01-01' })); // defaults

  // Fractional rates (e.g. rough diamonds / precious stones at 0.25% or 3%)
  assert.doesNotThrow(() => normalizeRate({ rate: 0.25, cgst: 0.125, sgst: 0.125, igst: 0.25, name: 'Diamonds', code: '7102', effectiveFrom: '2024-01-01' }));
  assert.doesNotThrow(() => normalizeRate({ rate: 3, cgst: 1.5, sgst: 1.5, igst: 3, name: 'Gold', code: '7108', effectiveFrom: '2024-01-01' }));

  // Invalid: CGST + SGST does not equal total rate
  assert.throws(
    () => normalizeRate({ rate: 18, cgst: 10, sgst: 9, igst: 18, name: 'T', code: '00', effectiveFrom: '2024-01-01' }),
    /CGST \+ SGST/
  );

  // Invalid: IGST does not equal total rate
  assert.throws(
    () => normalizeRate({ rate: 18, cgst: 9, sgst: 9, igst: 12, name: 'T', code: '00', effectiveFrom: '2024-01-01' }),
    /IGST/
  );

  // Invalid: Positive rate with explicit zero IGST (undercharging bug prevention)
  assert.throws(
    () => normalizeRate({ rate: 18, cgst: 9, sgst: 9, igst: 0, name: 'T', code: '00', effectiveFrom: '2024-01-01' }),
    /IGST/
  );

  // Invalid: end date before start date
  assert.throws(
    () => normalizeRate({ rate: 18, name: 'T', code: '00', effectiveFrom: '2024-06-01', effectiveTo: '2024-05-01' }),
    /End date must be on or after start date/
  );
});

test('calendar date validation rejects invalid calendar dates and timezone drift', () => {
  const { isValidCalendarDate, dayBefore } = require('../src/accounting/tax-rates');

  // Valid calendar dates
  assert.equal(isValidCalendarDate('2024-01-01'), true);
  assert.equal(isValidCalendarDate('2024-02-29'), true); // leap year
  assert.equal(isValidCalendarDate('2024-12-31'), true);

  // Invalid calendar dates
  assert.equal(isValidCalendarDate('2025-02-29'), false); // 2025 is non-leap
  assert.equal(isValidCalendarDate('2026-02-30'), false); // Feb 30 never exists
  assert.equal(isValidCalendarDate('2026-04-31'), false); // April has 30 days
  assert.equal(isValidCalendarDate('2026-06-31'), false); // June has 30 days
  assert.equal(isValidCalendarDate('2026-00-10'), false); // Month 0
  assert.equal(isValidCalendarDate('2026-13-01'), false); // Month 13
  assert.equal(isValidCalendarDate('2026-05-00'), false); // Day 0
  assert.equal(isValidCalendarDate('not-a-date'), false);

  // normalizeRate rejects invalid calendar dates
  assert.throws(
    () => normalizeRate({ rate: 18, name: 'T', code: '00', effectiveFrom: '2026-02-30' }),
    /valid calendar dates/
  );
  assert.throws(
    () => normalizeRate({ rate: 18, name: 'T', code: '00', effectiveFrom: '2026-04-31' }),
    /valid calendar dates/
  );
  assert.throws(
    () => normalizeRate({ rate: 18, name: 'T', code: '00', effectiveFrom: '2024-01-01', effectiveTo: '2026-13-01' }),
    /valid calendar dates/
  );

  // dayBefore produces exact UTC calendar days across leap and month boundaries
  assert.equal(dayBefore('2024-03-01'), '2024-02-29'); // Leap leap day
  assert.equal(dayBefore('2025-03-01'), '2025-02-28'); // Non-leap
  assert.equal(dayBefore('2024-01-01'), '2023-12-31'); // Year boundary
  assert.equal(dayBefore('2024-05-01'), '2024-04-30'); // 30-day month
});

test('calculateLineTax produces byte-identical intra, inter, and RCM results', () => {
  const { calculateLineTax } = require('../src/accounting/tax-rates');

  // 1. Intra-state calculation (CGST + SGST, no IGST)
  const intra = calculateLineTax({
    taxableValue: 1000,
    isInterState: false,
    isRcm: false,
    gstRate: 18,
    cessRate: 0,
  });
  assert.equal(intra.taxable, 1000);
  assert.equal(intra.cgst, 90);
  assert.equal(intra.sgst, 90);
  assert.equal(intra.igst, 0);
  assert.equal(intra.cess, 0);
  assert.equal(intra.total, 1180);

  // 2. Inter-state calculation (IGST only)
  const inter = calculateLineTax({
    taxableValue: 1000,
    isInterState: true,
    isRcm: false,
    gstRate: 18,
    cessRate: 2, // 2% cess
  });
  assert.equal(inter.taxable, 1000);
  assert.equal(inter.cgst, 0);
  assert.equal(inter.sgst, 0);
  assert.equal(inter.igst, 180);
  assert.equal(inter.cess, 20);
  assert.equal(inter.total, 1200);

  // 3. RCM transaction (no tax added to customer invoice total, but rcm components recorded)
  const rcm = calculateLineTax({
    taxableValue: 1000,
    isInterState: false,
    isRcm: true,
    gstRate: 18,
  });
  assert.equal(rcm.taxable, 1000);
  assert.equal(rcm.cgst, 0);
  assert.equal(rcm.sgst, 0);
  assert.equal(rcm.igst, 0);
  assert.equal(rcm.total, 1000);
  assert.equal(rcm.rcmCgst, 90);
  assert.equal(rcm.rcmSgst, 90);
  assert.equal(rcm.rcmTotal, 180);
});
