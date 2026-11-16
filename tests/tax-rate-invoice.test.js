'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Ensure isolated profile for this test
const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-tax-invoice-test-'));
process.env.INVOIX_USER_DATA = testUserData;
process.env.INVOIX_DB_KEY = 'test-invoix-db-key-rate-tax';

const { initDatabase, getDatabase } = require('../src/main/database');
const { createInvoice } = require('../src/main/services/invoice-service');
const core = require('../packages/invoix-core/src');

test('invoice creation with effective-dated tax rates & historical stability', async () => {
  await initDatabase();
  const db = getDatabase();

  // 1. Setup company
  db.prepare(`
    UPDATE company
    SET name = 'Acme Test Corp', state_code = 27, invoice_prefix = 'INV-', invoice_last_number = 0
    WHERE id = 1
  `).run();

  // 2. Setup parties: Intra-state (MH 27) and Inter-state (KA 29)
  const custIntra = db.prepare(`
    INSERT INTO customers (name, gstin, state, state_code, address)
    VALUES ('Intra Buyer', '27AABCU9603R1ZM', 'Maharashtra', '27', 'Mumbai')
  `).run();
  const custIntraId = custIntra.lastInsertRowid;

  const custInter = db.prepare(`
    INSERT INTO customers (name, gstin, state, state_code, address)
    VALUES ('Inter Buyer', '29AABCU9603R1ZM', 'Karnataka', '29', 'Bengaluru')
  `).run();
  const custInterId = custInter.lastInsertRowid;

  // 3. Configure dated GST rates
  // Window 1: 2020-01-01 to 2024-12-31 -> 5%
  const rate1 = core.createTaxRate(db, {
    companyId: 1,
    code: '1001',
    name: 'Wheat & Flour',
    rate: 5,
    cgst: 2.5,
    sgst: 2.5,
    igst: 5,
    effectiveFrom: '2020-01-01',
    effectiveTo: '2024-12-31',
  });

  // Window 2: 2025-01-01 onwards -> 12%
  const rate2 = core.createTaxRate(db, {
    companyId: 1,
    code: '1001',
    name: 'Wheat & Flour Revised',
    rate: 12,
    cgst: 6,
    sgst: 6,
    igst: 12,
    effectiveFrom: '2025-01-01',
    effectiveTo: '',
  });

  // 4. Create Invoice in Period 1 (2024-06-15) -> Should resolve 5%
  const inv1 = createInvoice({
    invoice_date: '2024-06-15',
    customer_id: custIntraId,
    place_of_supply: '27',
    company_id: 1,
    type: 'Sales',
    items: [
      {
        description: 'Bag of Flour',
        hsn_code: '1001',
        quantity: 10,
        rate: 100, // 1000 taxable
        discount_percent: 0,
      },
    ],
  });

  assert.equal(inv1.grand_total, 1050);
  assert.equal(inv1.cgst_total, 25);
  assert.equal(inv1.sgst_total, 25);
  assert.equal(inv1.igst_total, 0);

  const inv1Items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(inv1.id);
  assert.equal(inv1Items.length, 1);
  assert.equal(inv1Items[0].gst_rate, 5);
  assert.equal(inv1Items[0].tax_rate_id, rate1.id);
  assert.equal(inv1Items[0].cgst_rate, 2.5);
  assert.equal(inv1Items[0].sgst_rate, 2.5);
  assert.equal(inv1Items[0].igst_rate, 0);
  assert.equal(inv1Items[0].total, 1050);

  // 5. Create Invoice in Period 2 (2025-06-15) -> Should resolve 12%
  const inv2 = createInvoice({
    invoice_date: '2025-06-15',
    customer_id: custIntraId,
    place_of_supply: '27',
    company_id: 1,
    type: 'Sales',
    items: [
      {
        description: 'Bag of Flour',
        hsn_code: '1001',
        quantity: 10,
        rate: 100,
        discount_percent: 0,
      },
    ],
  });

  assert.equal(inv2.grand_total, 1120);
  assert.equal(inv2.cgst_total, 60);
  assert.equal(inv2.sgst_total, 60);
  assert.equal(inv2.igst_total, 0);

  const inv2Items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(inv2.id);
  assert.equal(inv2Items[0].gst_rate, 12);
  assert.equal(inv2Items[0].tax_rate_id, rate2.id);
  assert.equal(inv2Items[0].cgst_rate, 6);
  assert.equal(inv2Items[0].sgst_rate, 6);

  // 6. Create Inter-State Invoice in Period 2 (Karnataka pos: 29) -> Resolves 12% IGST
  const inv3 = createInvoice({
    invoice_date: '2025-06-15',
    customer_id: custInterId,
    place_of_supply: '29',
    company_id: 1,
    type: 'Sales',
    items: [
      {
        description: 'Bag of Flour Interstate',
        hsn_code: '1001',
        quantity: 10,
        rate: 100,
        discount_percent: 0,
      },
    ],
  });

  assert.equal(inv3.grand_total, 1120);
  assert.equal(inv3.cgst_total, 0);
  assert.equal(inv3.sgst_total, 0);
  assert.equal(inv3.igst_total, 120);

  const inv3Items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(inv3.id);
  assert.equal(inv3Items[0].igst_rate, 12);
  assert.equal(inv3Items[0].cgst_rate, 0);
  assert.equal(inv3Items[0].sgst_rate, 0);
  assert.equal(inv3Items[0].igst, 120);

  // 7. Manual Override: User explicitly sets rate = 18%
  const inv4 = createInvoice({
    invoice_date: '2025-06-15',
    customer_id: custIntraId,
    place_of_supply: '27',
    company_id: 1,
    type: 'Sales',
    items: [
      {
        description: 'Special Flour',
        hsn_code: '1001',
        quantity: 10,
        rate: 100,
        gst_rate: 18,
        manual_override: true,
      },
    ],
  });

  assert.equal(inv4.grand_total, 1180);
  assert.equal(inv4.cgst_total, 90);
  assert.equal(inv4.sgst_total, 90);
  const inv4Items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(inv4.id);
  assert.equal(inv4Items[0].gst_rate, 18);
  assert.equal(inv4Items[0].tax_rate_id, null);

  // 8. Historical Stability: Create a 3rd rate window in the future or close period 2
  core.createTaxRate(
    db,
    {
      companyId: 1,
      code: '1001',
      name: 'Wheat & Flour Future 28%',
      rate: 28,
      effectiveFrom: '2026-01-01',
    },
    { autoClosePrevious: true }
  );

  // Re-verify that inv1, inv2, inv3 remain strictly unchanged
  const check1 = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv1.id);
  const check1Items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(inv1.id);
  assert.equal(check1.grand_total, 1050);
  assert.equal(check1Items[0].gst_rate, 5);
  assert.equal(check1Items[0].total, 1050);

  const check2 = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv2.id);
  assert.equal(check2.grand_total, 1120);

  // 9. Cleanup isolated test folder
  try {
    fs.rmSync(testUserData, { recursive: true, force: true });
  } catch (e) {}
});
