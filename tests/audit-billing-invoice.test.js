'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

/**
 * Regression suite for the New Invoice audit findings.
 *
 * The page itself is JSX, so these cover the pure pieces it relies on:
 * the renderer preflight library and the local-calendar date helpers.
 */
test('Billing: New Invoice audit regressions', async (t) => {
  let validateInvoicePreflight;
  let isInterStateSupply;
  let normalizeLineQuantity;
  let todayLocal;
  let localDateString;

  await t.test('load shared helpers', async () => {
    ({ validateInvoicePreflight, isInterStateSupply, normalizeLineQuantity } = await import('../src/renderer/src/lib/invoicePreflight.js'));
    ({ todayLocal, localDateString } = await import('../src/renderer/src/lib/date.js'));
    assert.equal(typeof validateInvoicePreflight, 'function');
    assert.equal(typeof isInterStateSupply, 'function');
    assert.equal(typeof normalizeLineQuantity, 'function');
    assert.equal(typeof todayLocal, 'function');
    assert.equal(typeof localDateString, 'function');
  });

  const baseInvoice = () => ({
    invoice: {
      invoice_no: 'INV-1001',
      invoice_date: '2026-03-15',
      place_of_supply: '27',
      supply_type: 'B2C',
      grand_total: 1180,
    },
    customer: { id: 1, name: 'Acme Retail' },
    items: [
      { id: 'l1', description: 'Widget', hsn_code: '8471', quantity: 1, rate: 1000, gst_rate: 18 },
    ],
  });

  await t.test('a clean invoice has no errors or warnings', () => {
    const res = validateInvoicePreflight(baseInvoice());
    assert.equal(res.isValid, true);
    assert.equal(res.errors.length, 0);
    assert.equal(res.warnings.length, 0);
  });

  await t.test('empty place of supply is a blocking error (was: silent IGST)', () => {
    const args = baseInvoice();
    args.invoice.place_of_supply = '';
    const res = validateInvoicePreflight(args);
    assert.equal(res.isValid, false);
    assert.ok(res.errors.some((e) => e.field === 'place_of_supply'));
  });

  await t.test('zero quantity is allowed only for an intentional free sample', () => {
    const sample = baseInvoice();
    sample.items = [
      { id: 'l1', description: 'Sample sachet', hsn_code: '8471', quantity: 0, rate: 0, gst_rate: 18, free_sample: true },
    ];
    sample.invoice.grand_total = 0;
    const sampleRes = validateInvoicePreflight(sample);
    assert.equal(sampleRes.errors.some((e) => e.field === 'item_l1_quantity'), false);
    assert.equal(sampleRes.errors.some((e) => e.field === 'grand_total'), false);

    const plainZero = baseInvoice();
    plainZero.items = [
      { id: 'l1', description: 'Widget', hsn_code: '8471', quantity: 0, rate: 100, gst_rate: 18 },
    ];
    assert.ok(validateInvoicePreflight(plainZero).errors.some((e) => e.field === 'item_l1_quantity'));

    const negativeSample = baseInvoice();
    negativeSample.items = [
      { id: 'l1', description: 'Sample sachet', hsn_code: '8471', quantity: -1, rate: 0, gst_rate: 18, free_sample: true },
    ];
    assert.ok(validateInvoicePreflight(negativeSample).errors.some((e) => e.field === 'item_l1_quantity'));
  });

  await t.test('an unresolved rate never passes on a stale gst_rate', () => {
    const unresolved = baseInvoice();
    unresolved.items = [
      { id: 'l1', description: 'Mystery item', hsn_code: '9999', quantity: 1, rate: 100, gst_rate: 18, rate_source: 'unresolved' },
    ];
    assert.ok(validateInvoicePreflight(unresolved).errors.some((e) => e.field === 'item_l1_hsn'));

    const lookupFailed = baseInvoice();
    lookupFailed.items = [
      { id: 'l1', description: 'Mystery item', hsn_code: '9999', quantity: 1, rate: 100, gst_rate: 18, lookup_error: 'Lookup failed' },
    ];
    assert.ok(validateInvoicePreflight(lookupFailed).errors.some((e) => e.field === 'item_l1_hsn'));

    const manual = baseInvoice();
    manual.items = [
      { id: 'l1', description: 'Widget', hsn_code: '8471', quantity: 1, rate: 1000, gst_rate: 18, rate_source: 'manual', manual_override: true },
    ];
    assert.equal(validateInvoicePreflight(manual).errors.some((e) => e.field === 'item_l1_hsn'), false);
  });

  await t.test('a provided e-way bill number suppresses the high-value transport warning', () => {
    const noRef = baseInvoice();
    noRef.invoice.grand_total = 75000;
    assert.ok(validateInvoicePreflight(noRef).warnings.some((w) => w.field === 'vehicle_no'));

    const withEway = baseInvoice();
    withEway.invoice.grand_total = 75000;
    withEway.invoice.eway_bill_no = 'EWB-1234567890';
    assert.equal(validateInvoicePreflight(withEway).warnings.some((w) => w.field === 'vehicle_no'), false);

    const withVehicle = baseInvoice();
    withVehicle.invoice.grand_total = 75000;
    withVehicle.invoice.vehicle_no = 'MH12AB1234';
    assert.equal(validateInvoicePreflight(withVehicle).warnings.some((w) => w.field === 'vehicle_no'), false);
  });

  await t.test('discount above 100% is an error, not just a warning', () => {
    const over = baseInvoice();
    over.items = [
      { id: 'l1', description: 'Widget', hsn_code: '8471', quantity: 1, rate: 1000, gst_rate: 18, discount_percent: 120 },
    ];
    over.invoice.grand_total = -200;
    const res = validateInvoicePreflight(over);
    assert.equal(res.isValid, false);
    assert.ok(res.errors.some((e) => e.field === 'item_l1_discount'));
    assert.ok(res.errors.some((e) => e.field === 'grand_total'));

    const large = baseInvoice();
    large.items = [
      { id: 'l1', description: 'Widget', hsn_code: '8471', quantity: 1, rate: 1000, gst_rate: 18, discount_percent: 60 },
    ];
    const largeRes = validateInvoicePreflight(large);
    assert.equal(largeRes.errors.some((e) => e.field === 'item_l1_discount'), false);
    assert.ok(largeRes.warnings.some((w) => w.field === 'item_l1_discount'));
  });

  await t.test('non-positive invoice totals are blocked', () => {
    const zero = baseInvoice();
    zero.invoice.grand_total = 0;
    assert.ok(validateInvoicePreflight(zero).errors.some((e) => e.field === 'grand_total'));

    const negative = baseInvoice();
    negative.invoice.grand_total = -50;
    assert.ok(validateInvoicePreflight(negative).errors.some((e) => e.field === 'grand_total'));
  });

  await t.test('an empty place of supply previews as intra-state (seller state)', () => {
    assert.equal(isInterStateSupply('', 27), false);
    assert.equal(isInterStateSupply('27', 27), false);
    assert.equal(isInterStateSupply('29', 27), true);
    assert.equal(isInterStateSupply('', 0), true); // unknown seller state stays conservative
  });

  await t.test('zero quantity survives the save mapping for free samples', () => {
    assert.equal(normalizeLineQuantity({ quantity: 0, free_sample: true }), 0);
    assert.equal(normalizeLineQuantity({ quantity: '0', free_sample: true }), 0);
    assert.equal(normalizeLineQuantity({ quantity: 2.5 }), 2.5);
    assert.equal(normalizeLineQuantity({ quantity: '' }), 1);
    assert.equal(normalizeLineQuantity({}), 1);
  });

  await t.test('local calendar date helpers stay on the user local date, not UTC', () => {
    // Local midnight+30min: in any non-UTC zone the UTC date can differ.
    const d = new Date(2026, 0, 1, 0, 30, 0);
    const expected = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    assert.equal(localDateString(d), expected);

    const now = new Date();
    const expectedToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    assert.equal(todayLocal(), expectedToday);
  });
});
