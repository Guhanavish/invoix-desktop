'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestDb } = require('./helpers/test-db');
const { runMigrations } = require('../src/accounting/migration');
const {
  listCostCentres,
  createCostCentre,
  listCapitalLedgers,
  createCapitalLedger,
  getCostCentreReport,
} = require('../src/accounting/cost-centres');
const { ReportEngine } = require('../src/reports/engine');

test('Cost Centres and Capital Ledgers Suite (§Wave 3, Item 34)', async (t) => {
  const db = await createTestDb();
  runMigrations(db);
  const reportEngine = new ReportEngine();

  // Create cost centres
  const ccMumbai = createCostCentre(db, {
    companyId: 1,
    name: 'Mumbai Branch',
    code: 'CC-MUM',
  });

  const ccPune = createCostCentre(db, {
    companyId: 1,
    name: 'Pune Operations',
    code: 'CC-PUN',
  });

  assert.ok(ccMumbai.id > 0);
  assert.ok(ccPune.id > 0);

  await t.test('a voucher line can carry a cost centre', () => {
    // 1. Post a payment voucher carrying ccMumbai on line 1 and ccPune on line 2
    const vRes = db.prepare(`
      INSERT INTO vouchers (
        company_id, voucher_type_id, voucher_no, voucher_date, narration,
        sub_total, grand_total, is_posted, is_cancelled, source
      ) VALUES (1, 3, 'PV-CC-001', '2026-10-21', 'Branch utility expense payment', 15000, 15000, 1, 0, 'DESKTOP')
    `).run();
    const voucherId = vRes.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get().id;

    // Line 1: Telephone expense for Mumbai (Debit 10,000)
    db.prepare(`
      INSERT INTO voucher_entries (
        company_id, voucher_id, ledger_id, cost_centre_id, entry_date, narration, debit, credit
      ) VALUES (1, ?, 1, ?, '2026-10-21', 'Mumbai office telephone', 10000, 0)
    `).run(voucherId, ccMumbai.id);

    // Line 2: Electricity expense for Pune (Debit 5,000)
    db.prepare(`
      INSERT INTO voucher_entries (
        company_id, voucher_id, ledger_id, cost_centre_id, entry_date, narration, debit, credit
      ) VALUES (1, ?, 1, ?, '2026-10-21', 'Pune plant electricity', 5000, 0)
    `).run(voucherId, ccPune.id);

    // Line 3: Cash/Bank credit (15,000)
    db.prepare(`
      INSERT INTO voucher_entries (
        company_id, voucher_id, ledger_id, cost_centre_id, entry_date, narration, debit, credit
      ) VALUES (1, ?, 2, 0, '2026-10-21', 'Cash disbursement', 0, 15000)
    `).run(voucherId);

    // Verify voucher_entries rows carry cost centres
    const entries = db.prepare('SELECT * FROM voucher_entries WHERE voucher_id = ?').all(voucherId);
    assert.equal(entries.length, 3);

    const mumEntry = entries.find((e) => e.cost_centre_id === ccMumbai.id);
    assert.ok(mumEntry, 'Entry with Mumbai cost centre must exist');
    assert.equal(mumEntry.debit, 10000);

    const punEntry = entries.find((e) => e.cost_centre_id === ccPune.id);
    assert.ok(punEntry, 'Entry with Pune cost centre must exist');
    assert.equal(punEntry.debit, 5000);

    // Cost centre report verifies transactions by centre
    const ccReport = getCostCentreReport(db, { companyId: 1, costCentreId: ccMumbai.id });
    assert.equal(ccReport.ok, true);
    assert.equal(ccReport.data.summary.total_debit, 10000);
  });

  await t.test('capital ledgers track partner opening and current capital', () => {
    // Register partner capital ledgers
    const cap1 = createCapitalLedger(db, {
      companyId: 1,
      partnerName: 'Rajesh Sharma',
      profitSharingRatio: 60,
      openingCapital: 500000,
      currentCapital: 650000,
    });

    const cap2 = createCapitalLedger(db, {
      companyId: 1,
      partnerName: 'Priya Verma',
      profitSharingRatio: 40,
      openingCapital: 300000,
      currentCapital: 390000,
    });

    assert.ok(cap1.id > 0);
    assert.ok(cap2.id > 0);

    const list = listCapitalLedgers(db, 1);
    assert.ok(list.length >= 2, 'Should list both capital ledgers');

    const p1 = list.find((c) => c.partner_name === 'Rajesh Sharma');
    assert.ok(p1);
    assert.equal(p1.profit_sharing_ratio, 60);
    assert.equal(p1.opening_capital, 500000);
    assert.equal(p1.current_capital, 650000);

    const p2 = list.find((c) => c.partner_name === 'Priya Verma');
    assert.ok(p2);
    assert.equal(p2.profit_sharing_ratio, 40);
    assert.equal(p2.opening_capital, 300000);
    assert.equal(p2.current_capital, 390000);
  });

  await t.test('trial balance can be filtered by cost centre', () => {
    // 1. Unfiltered Trial Balance includes all transactions
    const fullTb = reportEngine.generateTrialBalance(db, { companyId: 1, omitTimestamp: true });
    assert.equal(fullTb.ok, true);
    const ledger1Full = fullTb.data.accounts.find((a) => a.ledger_id === 1);
    assert.ok(ledger1Full);
    // Period debit should include both Mumbai (10,000) and Pune (5,000) = 15,000
    assert.equal(ledger1Full.period_debit, 15000);

    // 2. Filtered Trial Balance for Mumbai Branch (ccMumbai.id)
    const mumbaiTb = reportEngine.generateTrialBalance(db, {
      companyId: 1,
      costCentreId: ccMumbai.id,
      omitTimestamp: true,
    });
    assert.equal(mumbaiTb.ok, true);
    const ledger1Mum = mumbaiTb.data.accounts.find((a) => a.ledger_id === 1);
    assert.ok(ledger1Mum);
    assert.equal(ledger1Mum.period_debit, 10000, 'Mumbai-filtered trial balance must only reflect 10,000 debit');
    assert.equal(mumbaiTb.data.summary.total_period_debit, 10000);

    // 3. Filtered Trial Balance for Pune Operations (ccPune.id)
    const puneTb = reportEngine.generateTrialBalance(db, {
      companyId: 1,
      costCentreId: ccPune.id,
      omitTimestamp: true,
    });
    assert.equal(puneTb.ok, true);
    const ledger1Pun = puneTb.data.accounts.find((a) => a.ledger_id === 1);
    assert.ok(ledger1Pun);
    assert.equal(ledger1Pun.period_debit, 5000, 'Pune-filtered trial balance must only reflect 5,000 debit');
    assert.equal(puneTb.data.summary.total_period_debit, 5000);
  });
});
