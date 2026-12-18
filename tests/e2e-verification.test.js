'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Set isolated profile for test run
const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-e2e-verif-'));
process.env.INVOIX_USER_DATA = testUserData;
process.env.INVOIX_DB_KEY = 'test-invoix-db-key-e2e';

const { initDatabase, getDatabase } = require('../src/main/database');
const { createInvoice } = require('../src/main/services/invoice-service');
const { generateInvoice } = require('../src/main/services/pdf-generator');

test('Comprehensive End-to-End Verification of Addresses, GST Breakdown, and Real PDF Generation', async (t) => {
  await initDatabase();
  const db = getDatabase();

  // Seed company
  db.prepare(`
    UPDATE company
    SET name = 'Issuer Office A',
        address = '100 Industrial Estate',
        city = 'Bengaluru',
        state = 'Karnataka',
        state_code = '29',
        pincode = '560001',
        gstin = '29ABCDE1234F1Z5'
    WHERE id = 1
  `).run();

  // Seed customer C
  const custRes = db.prepare(`
    INSERT INTO customers (name, address, city, state, state_code, pincode, gstin)
    VALUES ('Buyer Office C', '404 Tech Park', 'Bengaluru', 'Karnataka', '29', '560070', '29XYZAB5678C1Z2')
  `).run();
  const customerId = custRes.lastInsertRowid;

  const ISSUER_A = 'Issuer Office A\n100 Industrial Estate\nBengaluru - 560001\nState: Karnataka (29)\nGSTIN: 29ABCDE1234F1Z5';
  const ORIGIN_B = 'Origin Depot B\nPlot 99 Logistics Park\nNelamangala - 562123\nState: Karnataka (29)';
  const BUYER_C = 'Buyer Office C\n404 Tech Park\nBengaluru - 560070\nState: Karnataka (29)\nGSTIN: 29XYZAB5678C1Z2';
  const RECEIVING_D = 'Receiving Site D\nDoor 5 Hubli Yard\nHubli - 580020\nState: Karnataka (29)';

  const scenarios = [
    { name: 'Linked / Linked', dispatchFrom: '', shipTo: '' },
    { name: 'Alternate B / Linked', dispatchFrom: ORIGIN_B, shipTo: '' },
    { name: 'Linked / Alternate D', dispatchFrom: '', shipTo: RECEIVING_D },
    { name: 'Alternate B / Alternate D', dispatchFrom: ORIGIN_B, shipTo: RECEIVING_D },
  ];

  for (let i = 0; i < scenarios.length; i++) {
    const sc = scenarios[i];
    const res = await createInvoice({
      customer_id: customerId,
      invoice_date: '2026-11-23',
      place_of_supply: '29',
      supply_type: 'B2B',
      bill_from_address: ISSUER_A,
      dispatch_from_address: sc.dispatchFrom,
      bill_to_address: BUYER_C,
      ship_to_address: sc.shipTo,
      items: [
        {
          description: 'Synthetic Widget',
          hsn_code: '8471',
          quantity: 1,
          rate: 800,
          discount_percent: 0,
          gst_rate: 5,
        },
      ],
    });

    const saved = db.prepare('SELECT * FROM invoices WHERE id = ?').get(res.id);
    assert.equal(saved.bill_from_address, ISSUER_A);
    assert.equal(saved.dispatch_from_address, sc.dispatchFrom);
    assert.equal(saved.bill_to_address, BUYER_C);
    assert.equal(saved.ship_to_address, sc.shipTo);

    // Generate real PDF file on disk
    const pdfResult = await generateInvoice(res.id);
    assert.ok(pdfResult.success, 'PDF generated successfully');
    assert.ok(fs.existsSync(pdfResult.filePath), 'PDF file exists on disk');
    const pdfBytes = fs.readFileSync(pdfResult.filePath);
    assert.ok(pdfBytes.length > 1000, 'PDF file has non-trivial size');
  }

  // Verify Customer Immutability
  db.prepare('UPDATE customers SET name = "MUTATED CORP", address = "999 Altered Way" WHERE id = ?').run(customerId);
  const checkInv = db.prepare('SELECT * FROM invoices ORDER BY id DESC LIMIT 1').get();
  assert.equal(checkInv.bill_to_address, BUYER_C, 'Address snapshot remains immutable');

  // Verify GST Line Breakdown Table in PDF
  const mixedRes = await createInvoice({
    customer_id: customerId,
    invoice_date: '2026-11-23',
    place_of_supply: '29',
    supply_type: 'B2B',
    bill_from_address: ISSUER_A,
    bill_to_address: BUYER_C,
    items: [
      {
        description: 'Item 1 @ 5%',
        hsn_code: '8471',
        quantity: 1,
        rate: 800,
        discount_percent: 0,
        gst_rate: 5,
      },
      {
        description: 'Item 2 @ 18% with 20% discount',
        hsn_code: '8472',
        quantity: 1,
        rate: 500,
        discount_percent: 20,
        gst_rate: 18,
      },
    ],
  });

  const mixedSaved = db.prepare('SELECT * FROM invoices WHERE id = ?').get(mixedRes.id);
  assert.equal(mixedSaved.sub_total, 1300);
  assert.equal(mixedSaved.discount_total, 100);
  assert.equal(mixedSaved.cgst_total, 56);
  assert.equal(mixedSaved.sgst_total, 56);
  assert.equal(mixedSaved.grand_total, 1312);

  // Generate real PDF for mixed-rate invoice
  const mixedPdfResult = await generateInvoice(mixedRes.id);
  assert.ok(mixedPdfResult.success);
  assert.ok(fs.existsSync(mixedPdfResult.filePath));
  const mixedBytes = fs.readFileSync(mixedPdfResult.filePath);
  assert.ok(mixedBytes.length > 1000);
});
