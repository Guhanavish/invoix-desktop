'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src');

test('Posting Matrix: Wave 1 Vouchers (§Wave 1 Item 16)', async (t) => {
  const context = {
    taxUnitStateCode: '27',
    ledgers: {
      sales: 101,
      purchase: 102,
      receivable: 201,
      payable: 202,
      bank: 301,
      cash: 302,
      output_cgst: 401,
      output_sgst: 402,
      output_igst: 403,
      input_cgst: 405,
      input_sgst: 406,
      input_igst: 407,
    },
  };

  await t.test('1. A Receipt voucher for ₹5,000 debits Bank/Cash and credits party ledger', () => {
    const voucher = {
      id: 10,
      voucher_no: 'RCT-001',
      voucher_date: '2026-06-01',
      internal_key: 'RECEIPT',
      party_id: 501,
      party_ledger_id: 201,
      account_ledger_id: 301, // Bank
      grand_total: 5000,
      narration: 'Receipt from customer Alpha',
    };

    const res = core.postVoucher(voucher, [], context);
    assert.equal(res.entries.length, 2);

    const bankEntry = res.entries.find((e) => e.ledger_id === 301);
    const partyEntry = res.entries.find((e) => e.ledger_id === 201);

    assert.ok(bankEntry, 'Bank ledger should be in entries');
    assert.ok(partyEntry, 'Party ledger should be in entries');

    assert.equal(bankEntry.debit, 5000);
    assert.equal(bankEntry.credit, 0);

    assert.equal(partyEntry.debit, 0);
    assert.equal(partyEntry.credit, 5000);

    const totalDr = res.entries.reduce((s, e) => s + e.debit, 0);
    const totalCr = res.entries.reduce((s, e) => s + e.credit, 0);
    assert.equal(totalDr, totalCr);
  });

  await t.test('2. A Payment voucher for ₹7,500 debits party ledger and credits Cash/Bank', () => {
    const voucher = {
      id: 11,
      voucher_no: 'PMT-001',
      voucher_date: '2026-06-02',
      internal_key: 'PAYMENT',
      party_id: 502,
      party_ledger_id: 202, // Payable
      account_ledger_id: 302, // Cash
      grand_total: 7500,
      narration: 'Payment to supplier Beta',
    };

    const res = core.postVoucher(voucher, [], context);
    assert.equal(res.entries.length, 2);

    const partyEntry = res.entries.find((e) => e.ledger_id === 202);
    const cashEntry = res.entries.find((e) => e.ledger_id === 302);

    assert.ok(partyEntry, 'Party ledger should be present');
    assert.ok(cashEntry, 'Cash ledger should be present');

    assert.equal(partyEntry.debit, 7500);
    assert.equal(partyEntry.credit, 0);

    assert.equal(cashEntry.debit, 0);
    assert.equal(cashEntry.credit, 7500);

    const totalDr = res.entries.reduce((s, e) => s + e.debit, 0);
    const totalCr = res.entries.reduce((s, e) => s + e.credit, 0);
    assert.equal(totalDr, totalCr);
  });

  await t.test('3. A Contra voucher moves money between two bank accounts with both ledgers updated', () => {
    const voucher = {
      id: 12,
      voucher_no: 'CNT-001',
      voucher_date: '2026-06-03',
      internal_key: 'CONTRA',
      to_ledger_id: 301, // Bank HDFC
      from_ledger_id: 302, // Cash in hand
      grand_total: 10000,
      narration: 'Cash deposit into bank',
    };

    const res = core.postVoucher(voucher, [], context);
    assert.equal(res.entries.length, 2);

    const toEntry = res.entries.find((e) => e.ledger_id === 301);
    const fromEntry = res.entries.find((e) => e.ledger_id === 302);

    assert.equal(toEntry.debit, 10000);
    assert.equal(toEntry.credit, 0);

    assert.equal(fromEntry.debit, 0);
    assert.equal(fromEntry.credit, 10000);
  });

  await t.test('4. A Journal voucher posts custom lines where debit = credit, difference 0', () => {
    const journalLines = [
      { ledger_id: 501, debit: 12000, credit: 0, narration: 'Rent Expense' },
      { ledger_id: 502, debit: 3000, credit: 0, narration: 'Electricity Expense' },
      { ledger_id: 301, debit: 0, credit: 15000, narration: 'Bank' },
    ];

    const voucher = {
      id: 13,
      voucher_no: 'JRN-001',
      voucher_date: '2026-06-04',
      internal_key: 'JOURNAL',
      narration: 'Monthly utility expenses',
    };

    const res = core.postVoucher(voucher, journalLines, context);
    assert.equal(res.entries.length, 3);

    const totalDr = res.entries.reduce((s, e) => s + e.debit, 0);
    const totalCr = res.entries.reduce((s, e) => s + e.credit, 0);
    assert.equal(totalDr, 15000);
    assert.equal(totalCr, 15000);
    assert.equal(totalDr - totalCr, 0);
  });
});
