const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../packages/invoix-core/src');

test('Feature I: tax unit validity boundary dates in preflight check', () => {
  const taxUnit = {
    id: 1,
    company_id: 1,
    name: 'Bangalore Branch',
    gstin: '29AAAAA0000A1Z5',
    valid_from: '2026-01-01',
    valid_to: '2026-12-31',
  };

  const baseInvoice = {
    customer: { id: 10, name: 'Customer A', gstin: '29BBBBB0000B1Z6' },
    items: [{ description: 'Consulting', price: 1000, quantity: 1, gst_rate: 18 }],
  };

  // Exactly on boundary start: 2026-01-01 -> Valid
  const resStart = core.validateInvoicePreflight({
    ...baseInvoice,
    invoiceDate: '2026-01-01',
    taxUnit,
  });
  assert.equal(resStart.errors.some((e) => e.field === 'tax_unit'), false);

  // Exactly on boundary end: 2026-12-31 -> Valid
  const resEnd = core.validateInvoicePreflight({
    ...baseInvoice,
    invoiceDate: '2026-12-31',
    taxUnit,
  });
  assert.equal(resEnd.errors.some((e) => e.field === 'tax_unit'), false);

  // Before boundary start: 2025-12-31 -> Error
  const resBefore = core.validateInvoicePreflight({
    ...baseInvoice,
    invoiceDate: '2025-12-31',
    taxUnit,
  });
  const beforeErr = resBefore.errors.find((e) => e.field === 'tax_unit');
  assert.ok(beforeErr, 'Expected tax_unit preflight error for date before valid_from');
  assert.ok(beforeErr.message.includes('before Tax Unit validity start'));

  // After boundary end: 2027-01-01 -> Error
  const resAfter = core.validateInvoicePreflight({
    ...baseInvoice,
    invoiceDate: '2027-01-01',
    taxUnit,
  });
  const afterErr = resAfter.errors.find((e) => e.field === 'tax_unit');
  assert.ok(afterErr, 'Expected tax_unit preflight error for date after valid_to');
  assert.ok(afterErr.message.includes('after Tax Unit validity end'));
});

test('Feature I: closed historical unit allows legitimate historical backdated invoices', () => {
  // Unit closed at end of 2024
  const closedUnit = {
    id: 2,
    company_id: 1,
    name: 'Old Hyderabad Unit',
    gstin: '36AAAAA0000A1Z2',
    valid_from: '2020-01-01',
    valid_to: '2024-12-31',
  };

  const baseInvoice = {
    customer: { id: 10, name: 'Client X' },
    items: [{ description: 'Historical AMC', price: 2000, quantity: 1, gst_rate: 18 }],
  };

  // Backdated invoice for 2024-06-15 is within validity window
  const resHistorical = core.validateInvoicePreflight({
    ...baseInvoice,
    invoiceDate: '2024-06-15',
    taxUnit: closedUnit,
  });
  assert.equal(resHistorical.errors.some((e) => e.field === 'tax_unit'), false);

  // New invoice for 2026-03-01 using this closed unit fails
  const resCurrent = core.validateInvoicePreflight({
    ...baseInvoice,
    invoiceDate: '2026-03-01',
    taxUnit: closedUnit,
  });
  assert.ok(resCurrent.errors.some((e) => e.field === 'tax_unit'));
});

test('Feature I: legacy / perpetual tax units with empty dates are indefinitely valid', () => {
  const legacyUnit = {
    id: 3,
    company_id: 1,
    name: 'Main HQ',
    gstin: '27AAAAA0000A1Z5',
    valid_from: '',
    valid_to: '',
  };

  const baseInvoice = {
    customer: { id: 5, name: 'General Party' },
    items: [{ description: 'Widgets', price: 500, quantity: 2, gst_rate: 12 }],
  };

  // 2020 invoice
  const res2020 = core.validateInvoicePreflight({
    ...baseInvoice,
    invoiceDate: '2020-05-10',
    taxUnit: legacyUnit,
  });
  assert.equal(res2020.errors.some((e) => e.field === 'tax_unit'), false);

  // 2030 invoice
  const res2030 = core.validateInvoicePreflight({
    ...baseInvoice,
    invoiceDate: '2030-01-01',
    taxUnit: legacyUnit,
  });
  assert.equal(res2030.errors.some((e) => e.field === 'tax_unit'), false);
});
