'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateTDS, recordStatutoryEntry, get26qQuarterlySummary } = require('../src/vat/tds');
const { runMigrations } = require('../src/accounting/migration');
const { createTestDb } = require('./helpers/test-db');

test('TDS / TCS Statutory Automation', async (t) => {
  await t.test('a payment below the threshold is not deducted', () => {
    // 194C single invoice threshold is ₹30,000 (aggregate ₹1,00,000)
    const smallPayment = calculateTDS('194C', 25000, {
      hasPan: true,
      isIndividualOrHUF: true,
      cumulativeYearAmount: 0,
    });

    assert.equal(smallPayment.applies, false);
    assert.equal(smallPayment.tdsAmount, 0);
    assert.equal(smallPayment.reason, 'Below statutory threshold');

    // 194J professional fees threshold is ₹30,000
    const smallProfFee = calculateTDS('194J', 20000, {
      hasPan: true,
      isTechnical: false,
      cumulativeYearAmount: 0,
    });

    assert.equal(smallProfFee.applies, false);
    assert.equal(smallProfFee.tdsAmount, 0);

    // Crossing threshold: ₹50,000 professional fees (10% TDS)
    const aboveThreshold = calculateTDS('194J', 50000, {
      hasPan: true,
      isTechnical: false,
      cumulativeYearAmount: 0,
    });

    assert.equal(aboveThreshold.applies, true);
    assert.equal(aboveThreshold.rate, 10);
    assert.equal(aboveThreshold.tdsAmount, 5000);
  });

  await t.test('the deduction writes a statutory entry', async () => {
    const db = await createTestDb();
    runMigrations(db);

    const deduction = calculateTDS('194J', 50000, { hasPan: true });
    assert.equal(deduction.applies, true);

    const entryId = recordStatutoryEntry(db, {
      companyId: 1,
      voucherId: 501,
      kind: 'TDS',
      section: deduction.section,
      taxableAmount: deduction.taxableAmount,
      taxRate: deduction.rate,
      taxAmount: deduction.tdsAmount,
      challanNo: 'CH-2026-001',
      challanDate: '2026-07-07',
      bsrCode: '0210045',
      period: '062026',
    });

    assert.ok(entryId > 0, 'Entry ID must be positive');

    const entry = db.prepare('SELECT * FROM statutory_entries WHERE id = ?').get(entryId);
    assert.equal(entry.company_id, 1);
    assert.equal(entry.voucher_id, 501);
    assert.equal(entry.kind, 'TDS');
    assert.equal(entry.section, '194J');
    assert.equal(entry.taxable_amount, 50000);
    assert.equal(entry.tax_amount, 5000);
    assert.equal(entry.challan_no, 'CH-2026-001');

    db.close();
  });

  await t.test('26Q summary aggregates by section', async () => {
    const db = await createTestDb();
    runMigrations(db);

    // Seed multiple TDS deductions across sections
    // 194J: 2 entries (50,000 @ 10% = 5,000; 100,000 @ 10% = 10,000)
    recordStatutoryEntry(db, {
      companyId: 1,
      voucherId: 1,
      kind: 'TDS',
      section: '194J',
      taxableAmount: 50000,
      taxRate: 10,
      taxAmount: 5000,
      challanNo: 'CH-01',
      period: '062026',
    });
    recordStatutoryEntry(db, {
      companyId: 1,
      voucherId: 2,
      kind: 'TDS',
      section: '194J',
      taxableAmount: 100000,
      taxRate: 10,
      taxAmount: 10000,
      challanNo: '', // Pending deposit
      period: '062026',
    });

    // 194C: 1 entry (40,000 @ 2% = 800)
    recordStatutoryEntry(db, {
      companyId: 1,
      voucherId: 3,
      kind: 'TDS',
      section: '194C',
      taxableAmount: 40000,
      taxRate: 2,
      taxAmount: 800,
      challanNo: 'CH-02',
      period: '062026',
    });

    // 194I_RENT: 1 entry (300,000 @ 10% = 30,000)
    recordStatutoryEntry(db, {
      companyId: 1,
      voucherId: 4,
      kind: 'TDS',
      section: '194I_RENT',
      taxableAmount: 300000,
      taxRate: 10,
      taxAmount: 30000,
      challanNo: 'CH-03',
      period: '062026',
    });

    const summary = get26qQuarterlySummary(db, { companyId: 1, period: '062026', quarter: 'Q1' });

    assert.equal(summary.form, '26Q');
    assert.equal(summary.quarter, 'Q1');
    assert.equal(summary.summary.total_sections, 3);
    assert.equal(summary.summary.total_entries, 4);
    assert.equal(summary.summary.total_taxable, 490000); // 50k + 100k + 40k + 300k
    assert.equal(summary.summary.total_tds_deducted, 45800); // 5000 + 10000 + 800 + 30000
    assert.equal(summary.summary.total_tds_deposited, 35800); // 5000 + 800 + 30000
    assert.equal(summary.summary.balance_payable, 10000); // 45800 - 35800

    const sec194J = summary.sections.find(s => s.section === '194J');
    assert.ok(sec194J);
    assert.equal(sec194J.entry_count, 2);
    assert.equal(sec194J.taxable_amount, 150000);
    assert.equal(sec194J.tds_deducted, 15000);
    assert.equal(sec194J.tds_deposited, 5000);
    assert.equal(sec194J.balance_payable, 10000);

    db.close();
  });
});
