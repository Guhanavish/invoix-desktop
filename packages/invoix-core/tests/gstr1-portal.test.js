'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPortalGstr1, validateGstr1PortalPayload } = require('../src/returns/portal-payload');

test('GSTR-1 Portal Filing Pack', async (t) => {
  const gstin = '27AABCU9603R1ZN';
  const fp = '062026';

  const sampleB2bVouchers = [
    {
      voucher_no: 'INV-2026-001',
      voucher_type_key: 'SALES',
      voucher_date: '2026-06-10',
      party_gstin: '27AABCU9603R1ZM',
      place_of_supply: '27',
      tax_unit_state_code: '27',
      grand_total: 118000,
      items: [
        {
          hsn_code: '84713010',
          description: 'Laptops',
          quantity: 2,
          rate: 50000,
          taxable_value: 100000,
          gst_rate: 18,
          cgst: 9000,
          sgst: 9000,
          igst: 0,
          cess: 0,
          total: 118000,
          unit: 'NOS',
        },
      ],
    },
    {
      voucher_no: 'INV-2026-002',
      voucher_type_key: 'SALES',
      voucher_date: '2026-06-15',
      party_gstin: '29AABCS1429B1Z0',
      place_of_supply: '29',
      tax_unit_state_code: '27',
      grand_total: 59000,
      items: [
        {
          hsn_code: '85171200',
          description: 'Smartphones',
          quantity: 5,
          rate: 10000,
          taxable_value: 50000,
          gst_rate: 18,
          cgst: 0,
          sgst: 0,
          igst: 9000,
          cess: 0,
          total: 59000,
          unit: 'NOS',
        },
      ],
    },
  ];

  await t.test('the portal payload validates against the GST schema', () => {
    const payload = buildPortalGstr1(sampleB2bVouchers, { gstin, fp });

    // Official GSTN envelope structure
    assert.equal(payload.gstin, gstin);
    assert.equal(payload.fp, fp);
    assert.ok(Array.isArray(payload.b2b));
    assert.ok(Array.isArray(payload.b2cl));
    assert.ok(Array.isArray(payload.b2cs));
    assert.ok(payload.hsn && Array.isArray(payload.hsn.data));
    assert.ok(payload.doc_issue && Array.isArray(payload.doc_issue.doc_det));

    const report = validateGstr1PortalPayload(payload);
    assert.equal(report.valid, true, `Validation failed with errors: ${report.errors.join(', ')}`);
    assert.equal(report.errors.length, 0);
    assert.equal(report.summary.b2b_invoices, 2);
    assert.equal(report.summary.total_taxable, 150000);
  });

  await t.test('HSN summary totals equal the B2B taxable total', () => {
    const payload = buildPortalGstr1(sampleB2bVouchers, { gstin, fp });
    const report = validateGstr1PortalPayload(payload);

    assert.equal(report.summary.b2b_taxable, 150000);
    assert.equal(report.summary.hsn_taxable, 150000);
    assert.equal(report.summary.hsn_balanced, true);

    // HSN count matches distinct HSN+rate combinations
    assert.equal(report.summary.hsn_items, 2);
    assert.equal(report.summary.b2b_taxable, report.summary.hsn_taxable);
  });

  await t.test('invalid GSTIN or missing period triggers validation errors', () => {
    const badPayload = buildPortalGstr1(sampleB2bVouchers, { gstin: 'INVALID_GST', fp: '999999' });
    const report = validateGstr1PortalPayload(badPayload);
    assert.equal(report.valid, false);
    assert.ok(report.errors.some(e => e.includes('GSTIN')));
    assert.ok(report.errors.some(e => e.includes('period')));
  });
});
