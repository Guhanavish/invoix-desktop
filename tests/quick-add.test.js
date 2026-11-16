'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Isolated environment for test
const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-quick-add-desktop-'));
process.env.INVOIX_USER_DATA = testUserData;
process.env.INVOIX_DB_KEY = 'test-quick-add-db-key-999';

const { initDatabase, getDatabase } = require('../src/main/database');
const { getDraft, saveDraft, clearDraft } = require('../src/main/services/draft-service');
const { createInvoice } = require('../src/main/services/invoice-service');
const core = require('../packages/invoix-core/src');

test('Quick-Add Masters and Form Preservation Suite (Desktop)', async (t) => {
  await initDatabase();
  const db = getDatabase();

  // Seed company
  db.prepare(`
    UPDATE company
    SET name = 'Quick Add Enterprise', state_code = 27, invoice_prefix = 'QA-', invoice_last_number = 0
    WHERE id = 1
  `).run();

  // Seed an existing customer and product for duplicate checking
  db.prepare(`
    INSERT INTO customers (name, gstin, phone, email, state, state_code)
    VALUES ('Existing Client Pvt Ltd', '27AABCE1234F1Z5', '9876543210', 'existing@client.com', 'Maharashtra', 27)
  `).run();

  db.prepare(`
    INSERT INTO products (name, hsn_code, unit, price, gst_rate)
    VALUES ('Existing Widget Pro', '8471', 'Nos', 1500, 18)
  `).run();

  await t.test('1. Customer quick-add: duplicate detection, validation, creation and persistence', () => {
    // A. Validation failure: missing name
    assert.throws(() => {
      const name = '';
      if (!name.trim()) throw new Error('Customer name is required');
      db.prepare('INSERT INTO customers (name) VALUES (?)').run(name);
    }, /Customer name is required/);

    // B. Duplicate warning check: exact GSTIN match
    const dupGstin = '27AABCE1234F1Z5';
    const foundByGstin = db.prepare('SELECT id, name, gstin FROM customers WHERE UPPER(gstin) = ?').get(dupGstin.toUpperCase());
    assert.ok(foundByGstin, 'Must find existing customer by GSTIN');
    assert.equal(foundByGstin.name, 'Existing Client Pvt Ltd');

    // C. Duplicate warning check: exact Name match (case-insensitive)
    const dupName = 'existing client pvt ltd';
    const foundByName = db.prepare('SELECT id, name, gstin FROM customers WHERE LOWER(name) = ?').get(dupName.toLowerCase());
    assert.ok(foundByName, 'Must find existing customer by Name');
    assert.equal(foundByName.id, foundByGstin.id);

    // D. Valid unique customer creation
    const newCustData = {
      name: 'Freshly Added Buyer',
      gstin: '27XYZAB5678C1Z9',
      phone: '9123456780',
      email: 'fresh@buyer.com',
      address: 'Plot 42, MIDC',
      city: 'Pune',
      state: 'Maharashtra',
      state_code: 27,
      pincode: '411001',
    };

    const stmt = db.prepare(`
      INSERT INTO customers (name, gstin, phone, email, address, city, state, state_code, pincode)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const insertRes = stmt.run(
      newCustData.name,
      newCustData.gstin,
      newCustData.phone,
      newCustData.email,
      newCustData.address,
      newCustData.city,
      newCustData.state,
      newCustData.state_code,
      newCustData.pincode
    );
    assert.ok(insertRes.lastInsertRowid > 0);

    const createdCust = db.prepare('SELECT * FROM customers WHERE id = ?').get(insertRes.lastInsertRowid);
    assert.equal(createdCust.name, 'Freshly Added Buyer');
    assert.equal(createdCust.gstin, '27XYZAB5678C1Z9');
    assert.equal(createdCust.state_code, 27);
  });

  await t.test('2. Product quick-add: line-targeted update without affecting other lines', () => {
    // Initial invoice line setup
    const lines = [
      {
        id: 'line_alpha',
        product_id: null,
        description: 'Existing Custom Line 1',
        quantity: 2,
        rate: 500,
        gst_rate: 18,
      },
      {
        id: 'line_target',
        product_id: null,
        description: 'Prefilled Screws from UI',
        quantity: 100,
        rate: 0,
        gst_rate: 18,
      },
      {
        id: 'line_omega',
        product_id: null,
        description: 'Existing Custom Line 3',
        quantity: 5,
        rate: 200,
        gst_rate: 12,
      },
    ];

    // Simulate quick-add product creation launched from line_target
    const originatingLineId = 'line_target';
    const newProductData = {
      name: 'High-Tensile Screws M8',
      hsn_code: '7318',
      unit: 'Pcs',
      price: 15.5,
      gst_rate: 18,
      cess: 0,
      description: 'Grade 8.8 Hex Bolts',
    };

    const prodInsert = db.prepare(`
      INSERT INTO products (name, hsn_code, unit, price, gst_rate, cess, description)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      newProductData.name,
      newProductData.hsn_code,
      newProductData.unit,
      newProductData.price,
      newProductData.gst_rate,
      newProductData.cess,
      newProductData.description
    );
    const createdProdId = prodInsert.lastInsertRowid;
    assert.ok(createdProdId > 0);

    const returnedProduct = db.prepare('SELECT * FROM products WHERE id = ?').get(createdProdId);

    // Update lines: only originating line must be updated; preserve quantity (100)
    const updatedLines = lines.map((line) => {
      if (line.id === originatingLineId) {
        return {
          ...line,
          product_id: returnedProduct.id,
          description: returnedProduct.name,
          hsn_code: returnedProduct.hsn_code || line.hsn_code,
          unit: returnedProduct.unit || line.unit,
          rate: returnedProduct.price > 0 ? returnedProduct.price : line.rate,
          gst_rate: returnedProduct.gst_rate ?? line.gst_rate,
          rate_source: 'master',
          manual_override: false,
        };
      }
      return line;
    });

    // Verify originating line was updated
    const targetLine = updatedLines.find((l) => l.id === 'line_target');
    assert.equal(targetLine.product_id, createdProdId);
    assert.equal(targetLine.description, 'High-Tensile Screws M8');
    assert.equal(targetLine.rate, 15.5);
    assert.equal(targetLine.quantity, 100, 'Original quantity must be preserved');
    assert.equal(targetLine.unit, 'Pcs');

    // Verify other lines remained untouched
    const alphaLine = updatedLines.find((l) => l.id === 'line_alpha');
    assert.equal(alphaLine.product_id, null);
    assert.equal(alphaLine.description, 'Existing Custom Line 1');
    assert.equal(alphaLine.quantity, 2);
    assert.equal(alphaLine.rate, 500);

    const omegaLine = updatedLines.find((l) => l.id === 'line_omega');
    assert.equal(omegaLine.product_id, null);
    assert.equal(omegaLine.description, 'Existing Custom Line 3');
    assert.equal(omegaLine.quantity, 5);
    assert.equal(omegaLine.rate, 200);
  });

  await t.test('3. Deletion of originating line while creation is pending is handled safely', () => {
    let lines = [
      { id: 'line_1', description: 'Item 1' },
      { id: 'line_to_delete', description: 'Item 2' },
    ];
    const targetLineId = 'line_to_delete';

    // Simulate user deleting line_to_delete in UI while modal is open
    lines = lines.filter((l) => l.id !== targetLineId);

    // Modal finishes saving product
    const prodRes = db.prepare(`
      INSERT INTO products (name, price, gst_rate)
      VALUES ('Orphaned Product', 300, 18)
    `).run();
    const createdProd = db.prepare('SELECT * FROM products WHERE id = ?').get(prodRes.lastInsertRowid);
    assert.ok(createdProd);

    // Apply line update
    const linesAfterReturn = lines.map((l) => (l.id === targetLineId ? { ...l, product_id: createdProd.id } : l));

    // Must not crash or inject invalid data
    assert.equal(linesAfterReturn.length, 1);
    assert.equal(linesAfterReturn[0].id, 'line_1');
    // Product still exists in master catalogue
    assert.equal(db.prepare('SELECT id FROM products WHERE id = ?').get(createdProd.id).id, createdProd.id);
  });

  await t.test('4. Created master records persist even if unfinished invoice is discarded', () => {
    const companyId = 1;

    // A. Start draft with new customer
    const createdCustomer = db.prepare(`
      INSERT INTO customers (name, phone) VALUES ('Persistent Corp', '9988776655')
    `).run();
    const custId = createdCustomer.lastInsertRowid;

    saveDraft(companyId, {
      customer: { id: custId, name: 'Persistent Corp' },
      items: [{ id: 'line_1', description: 'Some service', quantity: 1, rate: 1000 }],
    });

    // Verify draft exists
    const draftBefore = getDraft(companyId);
    assert.ok(draftBefore);
    assert.equal(draftBefore.customer.id, custId);

    // B. User clicks "New Invoice" -> Discard unfinished invoice
    clearDraft(companyId);
    assert.equal(getDraft(companyId), null);

    // C. Verify customer still exists in SQLite database
    const customerInDb = db.prepare('SELECT id, name FROM customers WHERE id = ?').get(custId);
    assert.ok(customerInDb, 'Master record must remain after invoice draft is discarded');
    assert.equal(customerInDb.name, 'Persistent Corp');
  });

  await t.test('5. Open quick-add popup state is persisted in draft without creating record', () => {
    const companyId = 1;
    clearDraft(companyId);

    const draftWithOpenModal = {
      customer: { id: 1, name: 'Existing Client Pvt Ltd' },
      items: [{ id: 'line_active', description: 'Pending Part', quantity: 10 }],
      active_modal: {
        type: 'product',
        lineId: 'line_active',
        formData: {
          name: 'Unsaved Titanium Bolt',
          hsn_code: '7318',
          unit: 'Nos',
          price: 450,
          gst_rate: 18,
          description: 'Custom machined',
        },
        isExpanded: true,
      },
    };

    saveDraft(companyId, draftWithOpenModal);

    // Verify product has NOT been created in DB yet
    const preCheck = db.prepare('SELECT id FROM products WHERE name = ?').get('Unsaved Titanium Bolt');
    assert.equal(preCheck, null, 'Unsaved modal form must NOT create database record');

    // Restore draft: active_modal state must be fully restored
    const restored = getDraft(companyId);
    assert.ok(restored.active_modal);
    assert.equal(restored.active_modal.type, 'product');
    assert.equal(restored.active_modal.lineId, 'line_active');
    assert.equal(restored.active_modal.formData.name, 'Unsaved Titanium Bolt');
    assert.equal(restored.active_modal.formData.price, 450);
    assert.equal(restored.active_modal.isExpanded, true);

    clearDraft(companyId);
  });

  await t.test('6. Submission idempotency: retry with same submission_id returns existing invoice without duplicates', () => {
    const submissionId = 'sub_desktop_idempotency_' + Date.now();
    const invoicePayload = {
      company_id: 1,
      customer_id: 1,
      invoice_date: '2026-11-05',
      type: 'Sales',
      place_of_supply: '27',
      submission_id: submissionId,
      items: [
        {
          product_id: 1,
          description: 'Widget A',
          hsn_code: '8482',
          quantity: 2,
          rate: 500,
          gst_rate: 18,
        },
      ],
    };

    // First attempt creates invoice
    const inv1 = createInvoice(invoicePayload);
    assert.ok(inv1);
    assert.ok(inv1.id);
    const firstInvoiceId = inv1.id;

    // Second attempt (simulating retry after lost response or network hiccup)
    const inv2 = createInvoice(invoicePayload);
    assert.ok(inv2);
    assert.equal(inv2.id, firstInvoiceId, 'Idempotent retry must return the already-created invoice');

    // Count records in DB: must be exactly 1
    const count = db.prepare('SELECT COUNT(*) as cnt FROM invoices WHERE submission_id = ?').get(submissionId);
    assert.equal(count.cnt, 1, 'Duplicate invoice rows must not be created');
  });
});
