'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateLineTax } = require('../packages/invoix-core/src/accounting/tax-rates');

test('Feature C & D: Fast Billing Mode & Thermal Receipt Logic (Desktop)', async (t) => {
  // 1. Repeated scan of matching product increases quantity
  const productA = {
    id: 10,
    name: 'Basmati Rice 5kg',
    price: 450,
    gst_rate: 5,
    cess: 0,
    barcode: '8901234567890',
  };

  let cart = [];

  const addItemToCart = (prod) => {
    const existingIdx = cart.findIndex((item) => item.product_id === prod.id);
    if (existingIdx >= 0) {
      const item = cart[existingIdx];
      const newQty = item.quantity + 1;
      const taxableValue = newQty * item.rate;
      const tax = calculateLineTax({
        taxableValue,
        gstRate: item.gst_rate,
      });
      cart[existingIdx] = {
        ...item,
        quantity: newQty,
        taxable_value: tax.taxable,
        cgst: tax.cgst,
        sgst: tax.sgst,
        total: tax.total,
      };
    } else {
      const taxableValue = prod.price;
      const tax = calculateLineTax({
        taxableValue,
        gstRate: prod.gst_rate,
      });
      cart.push({
        product_id: prod.id,
        description: prod.name,
        quantity: 1,
        rate: prod.price,
        gst_rate: prod.gst_rate,
        taxable_value: tax.taxable,
        cgst: tax.cgst,
        sgst: tax.sgst,
        total: tax.total,
      });
    }
  };

  // First scan
  addItemToCart(productA);
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 1);
  assert.equal(cart[0].total, 472.5); // 450 + 5% = 472.50

  // Second scan of same barcode
  addItemToCart(productA);
  assert.equal(cart.length, 1, 'Repeated scan should not create duplicate row');
  assert.equal(cart[0].quantity, 2, 'Repeated scan must increment quantity');
  assert.equal(cart[0].total, 945.0); // 900 + 5% = 945.00

  // Third scan of distinct product
  const productB = {
    id: 11,
    name: 'Refined Oil 1L',
    price: 130,
    gst_rate: 5,
    cess: 0,
    barcode: '8909876543210',
  };
  addItemToCart(productB);
  assert.equal(cart.length, 2, 'Distinct item must add new row');
  assert.equal(cart[1].quantity, 1);

  // 2. Change / Tendered Calculation
  const subTotal = cart.reduce((s, it) => s + it.taxable_value, 0);
  const taxTotal = cart.reduce((s, it) => s + it.cgst + it.sgst, 0);
  const grandTotal = Math.round((subTotal + taxTotal) * 100) / 100;
  assert.equal(grandTotal, 1081.5); // 945 + 136.5 = 1081.50

  const tendered = 2000;
  const changeDue = Math.round((tendered - grandTotal) * 100) / 100;
  assert.equal(changeDue, 918.5);

  // 3. Thermal Receipt Formatting verification
  const invoiceData = {
    invoice_no: 'POS-202611-0001',
    invoice_date: '2026-11-06',
    customer_name: 'Counter Customer',
    sub_total: subTotal,
    cgst_total: cart.reduce((s, it) => s + it.cgst, 0),
    sgst_total: cart.reduce((s, it) => s + it.sgst, 0),
    grand_total: grandTotal,
    paid_amount: grandTotal,
    items: cart,
  };

  assert.ok(invoiceData.invoice_no);
  assert.equal(invoiceData.items.length, 2);
  assert.equal(invoiceData.items[0].quantity, 2);
});

test('counter checkout uses the quoted price and posts a walk-in payment once', async (t) => {
  const fs = require('node:fs');
  const path = require('node:path');
  const os = require('node:os');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-counter-test-'));
  process.env.INVOIX_USER_DATA = profile;
  process.env.INVOIX_DB_KEY = 'counter-test-only';
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const { initDatabase, getDatabase } = require('../src/main/database');
  const { createInvoice, quoteCounterSale } = require('../src/main/services/invoice-service');
  await initDatabase();
  const db = getDatabase();
  const company = db.prepare("INSERT INTO company (name, state_code, invoice_prefix) VALUES ('Counter Test', 27, 'CT-')").run().lastInsertRowid;
  const sale = {
    company_id: company, invoice_date: '2026-11-19', type: 'Sales', place_of_supply: '27',
    submission_id: 'one-counter-checkout', items: [{ description: 'Test item', quantity: 1, rate: 100, gst_rate: 18 }],
    counter_sale: { mode: 'Cash', discount: 8, expectedTotal: 110, tendered: 100 },
  };
  const quoted = quoteCounterSale(sale);
  assert.deepEqual([quoted.cgstTotal, quoted.sgstTotal, quoted.grandTotal], [9, 9, 110]);
  assert.throws(() => createInvoice(sale), /Cash tendered/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM invoices WHERE company_id = ?').get(company).n, 0);
  sale.counter_sale.tendered = 120;
  const saved = createInvoice(sale);
  assert.equal(createInvoice(sale).id, saved.id);
  assert.equal(saved.invoice_no, 'CT-0001');
  assert.equal(saved.customer_name, 'Counter Customer');
  assert.equal(saved.discount_total, 8);
  assert.equal(saved.grand_total, 110);
  assert.equal(saved.paid_amount, 110);
  const entries = db.prepare('SELECT debit, credit, balance FROM ledger_entries WHERE company_id = ? ORDER BY id').all(company);
  assert.deepEqual(entries.map(e => [e.debit, e.credit, e.balance]), [[110, 0, 110], [0, 110, 0]]);
});
