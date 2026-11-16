'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  suggestColumnMapping,
  validateImportRow,
  planImportBatch,
  escapeCsvValue,
  exportErrorSummaryCsv,
} = require('../packages/invoix-core/src/accounting/import-engine');

test('Customer/Product CSV and Excel Import Wizard (§Feature G)', async (t) => {
  await t.test('auto-suggests column mapping from arbitrary spreadsheet headers', () => {
    const custHeaders = ['Party Name', 'GST No', 'Contact Number', 'Street Address', 'City Name', 'Pin'];
    const custMapping = suggestColumnMapping(custHeaders, 'customers');
    assert.equal(custMapping.name, 'Party Name');
    assert.equal(custMapping.gstin, 'GST No');
    assert.equal(custMapping.phone, 'Contact Number');
    assert.equal(custMapping.address, 'Street Address');
    assert.equal(custMapping.city, 'City Name');
    assert.equal(custMapping.pincode, 'Pin');

    const prodHeaders = ['Item Description', 'Rate', 'HSN Code', 'Barcode SKU', 'GST %'];
    const prodMapping = suggestColumnMapping(prodHeaders, 'products');
    assert.equal(prodMapping.name, 'Item Description');
    assert.equal(prodMapping.price, 'Rate');
    assert.equal(prodMapping.hsn_code, 'HSN Code');
    assert.equal(prodMapping.barcode, 'Barcode SKU');
    assert.equal(prodMapping.gst_rate, 'GST %');
  });

  await t.test('validates customer and product rows with detailed error reasons', () => {
    // Missing name
    const badCust = validateImportRow({ name: '', gstin: '27AAAAA0000A1Z5' }, 'customers', 2);
    assert.equal(badCust.isValid, false);
    assert.ok(badCust.errors.some((e) => e.field === 'name'));

    // Malformed GSTIN
    const badGstin = validateImportRow({ name: 'Acme', gstin: 'INVALID-GSTIN' }, 'customers', 3);
    assert.equal(badGstin.isValid, false);
    assert.ok(badGstin.errors.some((e) => e.field === 'gstin'));

    // Negative product rate
    const badProd = validateImportRow({ name: 'Widget', price: -10 }, 'products', 4);
    assert.equal(badProd.isValid, false);
    assert.ok(badProd.errors.some((e) => e.field === 'price'));

    // Clean customer
    const cleanCust = validateImportRow(
      { name: 'Bharat Traders', gstin: '27AAAAA0000A1Z5', phone: '9876543210', pincode: '400001' },
      'customers',
      5
    );
    assert.equal(cleanCust.isValid, true);
    assert.equal(cleanCust.data.name, 'Bharat Traders');
    assert.equal(cleanCust.data.pincode, '400001');
  });

  await t.test('deduplication policies: skip_existing, update_existing, create_new', () => {
    const existing = [
      { id: 101, name: 'Existing Customer A', gstin: '27AAAAA0000A1Z5' },
    ];

    const rows = [
      { 'Party': 'Existing Customer A Updated', 'Tax ID': '27AAAAA0000A1Z5' },
      { 'Party': 'Brand New Customer', 'Tax ID': '29BBBBB1111B1Z2' },
    ];
    const mapping = { name: 'Party', gstin: 'Tax ID' };

    // 1. Policy: skip_existing
    const planSkip = planImportBatch({
      rows,
      mapping,
      entityType: 'customers',
      policy: 'skip_existing',
      existingItems: existing,
    });
    assert.equal(planSkip.validCount, 2);
    assert.equal(planSkip.planned[0].action, 'skip');
    assert.equal(planSkip.planned[1].action, 'create');

    // 2. Policy: update_existing
    const planUpdate = planImportBatch({
      rows,
      mapping,
      entityType: 'customers',
      policy: 'update_existing',
      existingItems: existing,
    });
    assert.equal(planUpdate.planned[0].action, 'update');
    assert.equal(planUpdate.planned[0].data.id, 101);
    assert.equal(planUpdate.planned[1].action, 'create');

    // 3. Policy: create_new
    const planCreate = planImportBatch({
      rows,
      mapping,
      entityType: 'customers',
      policy: 'create_new',
      existingItems: existing,
    });
    assert.equal(planCreate.planned[0].action, 'create');
    assert.equal(planCreate.planned[1].action, 'create');
  });

  await t.test('never silently merges customers based only on similar name without GSTIN', () => {
    const existing = [
      { id: 201, name: 'Acme Enterprises', gstin: '' },
    ];
    const rows = [
      { 'Name': 'Acme Enterprises' }, // identical name but no GSTIN
    ];
    const mapping = { name: 'Name' };

    const plan = planImportBatch({
      rows,
      mapping,
      entityType: 'customers',
      policy: 'skip_existing',
      existingItems: existing,
    });

    // Must NOT merge or skip based on name alone — creates separate customer
    assert.equal(plan.planned[0].action, 'create');
  });

  await t.test('defends against CSV/Excel formula injection (DDE attacks)', () => {
    const maliciousValues = [
      '=cmd|/c calc.exe!A1',
      '+12345',
      '-@SUM(A1:A10)',
      '@calc',
      '\t=malicious',
    ];

    for (const val of maliciousValues) {
      const escaped = escapeCsvValue(val);
      assert.ok(
        escaped.startsWith("'") || escaped.startsWith('"\''),
        `Expected ${val} to be escaped with single quote, got ${escaped}`
      );
    }

    const csvReport = exportErrorSummaryCsv([
      { rowNumber: 2, identifier: '=DDE("server")', message: 'Test error', fixHint: 'None' },
    ]);
    assert.ok(csvReport.includes("'=DDE") || csvReport.includes("\"'=DDE"));
    assert.ok(!csvReport.includes("\n=DDE") && !csvReport.includes("\r\n=DDE"));
  });

  await t.test('ignores completely blank spreadsheet rows', () => {
    const rows = [
      { 'Name': 'Real Item', 'Price': '100' },
      { 'Name': '', 'Price': '   ' },
      { 'Name': null, 'Price': undefined },
    ];
    const mapping = { name: 'Name', price: 'Price' };

    const plan = planImportBatch({
      rows,
      mapping,
      entityType: 'products',
      policy: 'create_new',
    });

    assert.equal(plan.validCount, 1);
    assert.equal(plan.errorCount, 0);
  });
});
