'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validateInvoicePreflight, GSTIN_REGEX } = require('../packages/invoix-core/src/accounting/invoice-preflight');

test('Invoice Preflight Checks (§Feature E)', async (t) => {
  await t.test('clean valid invoice passes preflight with zero errors or warnings', () => {
    const result = validateInvoicePreflight({
      invoice: {
        invoice_no: 'INV-2026-001',
        invoice_date: '2026-03-15',
        due_date: '2026-03-30',
        supply_type: 'B2C',
        grand_total: 1500,
      },
      customer: { id: 10, name: 'Acme Retail' },
      items: [
        {
          id: 'line-1',
          description: 'Widget A',
          hsn_code: '8471',
          quantity: 2,
          rate: 500,
          discount_percent: 10,
          gst_rate: 18,
          status: 'resolved',
        },
      ],
      company: { id: 1, name: 'Invoix HQ', state_code: 27 },
    });

    assert.equal(result.isValid, true);
    assert.equal(result.errors.length, 0);
    assert.equal(result.warnings.length, 0);
  });

  await t.test('missing customer blocks saving', () => {
    const result = validateInvoicePreflight({
      invoice: { invoice_no: 'INV-001', invoice_date: '2026-03-15' },
      customer: null,
      items: [{ description: 'Item 1', quantity: 1, rate: 100 }],
    });

    assert.equal(result.isValid, false);
    assert.ok(result.errors.some((e) => e.field === 'customer'));
  });

  await t.test('missing invoice number blocks saving', () => {
    const result = validateInvoicePreflight({
      invoice: { invoice_no: '', invoice_date: '2026-03-15' },
      customer: { id: 1, name: 'Alice' },
      items: [{ description: 'Item 1', quantity: 1, rate: 100 }],
    });

    assert.equal(result.isValid, false);
    assert.ok(result.errors.some((e) => e.field === 'invoice_no'));
  });

  await t.test('invalid calendar dates block saving', () => {
    const invalidDates = ['2026-02-29', '2026-04-31', '2026-13-01', '2026-00-10', 'not-a-date'];
    for (const badDate of invalidDates) {
      const result = validateInvoicePreflight({
        invoice: { invoice_no: 'INV-001', invoice_date: badDate },
        customer: { id: 1, name: 'Alice' },
        items: [{ description: 'Item 1', quantity: 1, rate: 100 }],
      });
      assert.equal(result.isValid, false, `Expected ${badDate} to be invalid`);
      assert.ok(result.errors.some((e) => e.field === 'invoice_date'));
    }
  });

  await t.test('item-level blocking errors (missing desc, non-positive qty, negative rate, unresolved tax)', () => {
    const result = validateInvoicePreflight({
      invoice: { invoice_no: 'INV-001', invoice_date: '2026-03-15' },
      customer: { id: 1, name: 'Alice' },
      items: [
        { id: 'l1', description: '', quantity: 1, rate: 100 },
        { id: 'l2', description: 'Item 2', quantity: 0, rate: 100 },
        { id: 'l3', description: 'Item 3', quantity: 2, rate: -50 },
        { id: 'l4', description: 'Item 4', quantity: 1, rate: 100, status: 'unresolved' },
      ],
    });

    assert.equal(result.isValid, false);
    assert.ok(result.errors.some((e) => e.field === 'item_l1_description'));
    assert.ok(result.errors.some((e) => e.field === 'item_l2_quantity'));
    assert.ok(result.errors.some((e) => e.field === 'item_l3_rate'));
    assert.ok(result.errors.some((e) => e.field === 'item_l4_hsn'));
  });

  await t.test('advisory warnings: missing HSN, >50% discount, due date before invoice date, B2B missing GSTIN, high value lacking eway bill', () => {
    const result = validateInvoicePreflight({
      invoice: {
        invoice_no: 'INV-001',
        invoice_date: '2026-03-15',
        due_date: '2026-03-10', // Prior to invoice date!
        supply_type: 'B2B',
        grand_total: 75000, // >= 50,000 without vehicle/eway bill!
      },
      customer: { id: 1, name: 'Corporate Client', gstin: '' }, // Missing GSTIN for B2B!
      items: [
        {
          id: 'l1',
          description: 'Special Service',
          hsn_code: '', // Missing HSN
          quantity: 1,
          rate: 75000,
          discount: 40000, // > 50% discount
          status: 'resolved',
        },
      ],
    });

    // Valid because all are advisory warnings, not blocking errors
    assert.equal(result.isValid, true);
    assert.ok(result.warnings.some((w) => w.field === 'item_l1_hsn'));
    assert.ok(result.warnings.some((w) => w.field === 'item_l1_discount'));
    assert.ok(result.warnings.some((w) => w.field === 'due_date'));
    assert.ok(result.warnings.some((w) => w.field === 'customer_gstin'));
    assert.ok(result.warnings.some((w) => w.field === 'vehicle_no'));
  });

  await t.test('tax unit validity date bounds enforcement (§Feature I)', () => {
    const taxUnit = {
      id: 5,
      name: 'Mumbai Warehouse',
      valid_from: '2026-01-01',
      valid_to: '2026-06-30',
    };

    // Before valid_from
    const beforeRes = validateInvoicePreflight({
      invoice: { invoice_no: 'INV-1', invoice_date: '2025-12-31' },
      customer: { id: 1, name: 'Alice' },
      items: [{ description: 'Goods', quantity: 1, rate: 100 }],
      taxUnit,
    });
    assert.equal(beforeRes.isValid, false);
    assert.ok(beforeRes.errors.some((e) => e.field === 'tax_unit'));

    // After valid_to
    const afterRes = validateInvoicePreflight({
      invoice: { invoice_no: 'INV-2', invoice_date: '2026-07-01' },
      customer: { id: 1, name: 'Alice' },
      items: [{ description: 'Goods', quantity: 1, rate: 100 }],
      taxUnit,
    });
    assert.equal(afterRes.isValid, false);
    assert.ok(afterRes.errors.some((e) => e.field === 'tax_unit'));

    // In validity window
    const withinRes = validateInvoicePreflight({
      invoice: { invoice_no: 'INV-3', invoice_date: '2026-03-15' },
      customer: { id: 1, name: 'Alice' },
      items: [{ description: 'Goods', quantity: 1, rate: 100 }],
      taxUnit,
    });
    assert.equal(withinRes.isValid, true);
    assert.ok(!withinRes.errors.some((e) => e.field === 'tax_unit'));
  });
});
