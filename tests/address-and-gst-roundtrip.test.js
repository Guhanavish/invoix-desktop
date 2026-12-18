'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

// Set isolated profile for test run
const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-addr-gst-test-'));
process.env.INVOIX_USER_DATA = testUserData;
process.env.INVOIX_DB_KEY = 'test-invoix-db-key-addr-gst';

const { initDatabase, getDatabase } = require('../src/main/database');
const { createInvoice } = require('../src/main/services/invoice-service');

const ISSUER_OFFICE_A = 'Issuer Office A\n100 Industrial Estate, Andheri East\nMumbai - 400093\nState: Maharashtra (27)\nGSTIN: 27AAAAA0000A1Z5';
const ORIGIN_DEPOT_B = 'Origin Depot B\nPlot 42, MIDC Logistics Hub\nNagpur - 440001\nState: Maharashtra (27)';
const BUYER_OFFICE_C = 'Buyer Office C\n300 Tech Park, Hinjewadi\nPune - 411057\nState: Maharashtra (27)\nGSTIN: 27BBBBB0000B1Z6';
const RECEIVING_SITE_D = 'Receiving Site D\nGate 3, Factory Yard, Chakan\nPune - 410501';

test('Address Roles and GST Line Breakdown Acceptance Suite', async (t) => {
  await initDatabase();
  const db = getDatabase();

  // Setup company
  db.prepare(`
    UPDATE company
    SET name = 'Issuer Office A',
        address = '100 Industrial Estate, Andheri East',
        city = 'Mumbai',
        pincode = '400093',
        state = 'Maharashtra',
        state_code = 27,
        gstin = '27AAAAA0000A1Z5',
        invoice_prefix = 'INV-',
        invoice_last_number = 0
    WHERE id = 1
  `).run();

  // Setup customers: Intrastate (MH 27) and Interstate (KA 29)
  const custC = db.prepare(`
    INSERT INTO customers (name, address, city, pincode, state, state_code, gstin)
    VALUES ('Buyer Office C', '300 Tech Park, Hinjewadi', 'Pune', '411057', 'Maharashtra', '27', '27BBBBB0000B1Z6')
  `).run();
  const customerCId = custC.lastInsertRowid;

  const custKA = db.prepare(`
    INSERT INTO customers (name, address, city, pincode, state, state_code, gstin)
    VALUES ('Interstate Buyer K', '400 Silicon Valley', 'Bengaluru', '560001', 'Karnataka', '29', '29KKKKK0000K1Z8')
  `).run();
  const customerKAId = custKA.lastInsertRowid;

  await t.test('1. Address Role: Linked Origin & Linked Delivery (A issues/dispatches, C billed/receives)', async () => {
    const inv = createInvoice({
      invoice_date: '2026-11-23',
      customer_id: customerCId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      bill_from_address: ISSUER_OFFICE_A,
      dispatch_from_address: '', // Linked to Bill From
      bill_to_address: BUYER_OFFICE_C,
      ship_to_address: '', // Linked to Bill To
      items: [{
        description: 'Synthetic Test Item',
        quantity: 1,
        rate: 800,
        gst_rate: 18,
      }],
    });

    assert.ok(inv.id, 'Invoice created successfully');
    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.bill_from_address, ISSUER_OFFICE_A);
    assert.equal(row.dispatch_from_address, '');
    assert.equal(row.bill_to_address, BUYER_OFFICE_C);
    assert.equal(row.ship_to_address, '');
  });

  await t.test('2. Address Role: Alternate B Origin & Linked Delivery (A issues, B dispatches, C billed/receives)', async () => {
    const inv = createInvoice({
      invoice_date: '2026-11-23',
      customer_id: customerCId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      bill_from_address: ISSUER_OFFICE_A,
      dispatch_from_address: ORIGIN_DEPOT_B,
      bill_to_address: BUYER_OFFICE_C,
      ship_to_address: '', // Linked
      items: [{
        description: 'Synthetic Test Item',
        quantity: 1,
        rate: 800,
        gst_rate: 18,
      }],
    });

    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.bill_from_address, ISSUER_OFFICE_A);
    assert.equal(row.dispatch_from_address, ORIGIN_DEPOT_B);
    assert.equal(row.bill_to_address, BUYER_OFFICE_C);
    assert.equal(row.ship_to_address, '');
  });

  await t.test('3. Address Role: Linked Origin & Alternate D Delivery (A issues/dispatches, C billed, D receives)', async () => {
    const inv = createInvoice({
      invoice_date: '2026-11-23',
      customer_id: customerCId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      bill_from_address: ISSUER_OFFICE_A,
      dispatch_from_address: '', // Linked
      bill_to_address: BUYER_OFFICE_C,
      ship_to_address: RECEIVING_SITE_D,
      items: [{
        description: 'Synthetic Test Item',
        quantity: 1,
        rate: 800,
        gst_rate: 18,
      }],
    });

    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.bill_from_address, ISSUER_OFFICE_A);
    assert.equal(row.dispatch_from_address, '');
    assert.equal(row.bill_to_address, BUYER_OFFICE_C);
    assert.equal(row.ship_to_address, RECEIVING_SITE_D);
  });

  await t.test('4. Address Role: Alternate B Origin & Alternate D Delivery (all 4 distinct, no SQL param swapping)', async () => {
    const inv = createInvoice({
      invoice_date: '2026-11-23',
      customer_id: customerCId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      bill_from_address: ISSUER_OFFICE_A,
      dispatch_from_address: ORIGIN_DEPOT_B,
      bill_to_address: BUYER_OFFICE_C,
      ship_to_address: RECEIVING_SITE_D,
      items: [{
        description: 'Synthetic Test Item',
        quantity: 1,
        rate: 800,
        gst_rate: 18,
      }],
    });

    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.bill_from_address, ISSUER_OFFICE_A);
    assert.equal(row.dispatch_from_address, ORIGIN_DEPOT_B);
    assert.equal(row.bill_to_address, BUYER_OFFICE_C);
    assert.equal(row.ship_to_address, RECEIVING_SITE_D);
  });

  await t.test('5. Historical snapshot immutability on customer master change', async () => {
    const inv = createInvoice({
      invoice_date: '2026-11-23',
      customer_id: customerCId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      bill_from_address: ISSUER_OFFICE_A,
      dispatch_from_address: ORIGIN_DEPOT_B,
      bill_to_address: BUYER_OFFICE_C,
      ship_to_address: RECEIVING_SITE_D,
      items: [{ description: 'Item 1', quantity: 1, rate: 100, gst_rate: 18 }],
    });

    // Mutate customer master
    db.prepare(`UPDATE customers SET name = 'MODIFIED Customer C Name' WHERE id = ?`).run(customerCId);

    // Verify invoice snapshot remains intact
    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.bill_to_address, BUYER_OFFICE_C);
  });

  // GST Arithmetic Scenarios (§Issue 2)
  await t.test('6. GST Arithmetic: Intrastate 5% on ₹800.00 -> CGST ₹20, SGST ₹20, Total ₹840', async () => {
    const inv = createInvoice({
      invoice_date: '2026-11-23',
      customer_id: customerCId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      items: [{ description: 'Goods 5%', quantity: 1, rate: 800, gst_rate: 5 }],
    });

    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.sub_total, 800.00);
    assert.equal(row.discount_total, 0.00);
    assert.equal(row.cgst_total, 20.00);
    assert.equal(row.sgst_total, 20.00);
    assert.equal(row.igst_total, 0.00);
    assert.equal(row.grand_total, 840.00);
  });

  await t.test('7. GST Arithmetic: Intrastate 9% on ₹800.00 -> CGST ₹36, SGST ₹36, Total ₹872', async () => {
    const inv = createInvoice({
      invoice_date: '2026-11-23',
      customer_id: customerCId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      items: [{ description: 'Goods 9%', quantity: 1, rate: 800, gst_rate: 9, manual_override: true }],
    });

    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.sub_total, 800.00);
    assert.equal(row.cgst_total, 36.00);
    assert.equal(row.sgst_total, 36.00);
    assert.equal(row.igst_total, 0.00);
    assert.equal(row.grand_total, 872.00);
  });

  await t.test('8. GST Arithmetic: Intrastate 18% on ₹800.00 -> CGST ₹72, SGST ₹72, Total ₹944', async () => {
    const inv = createInvoice({
      invoice_date: '2026-11-23',
      customer_id: customerCId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      items: [{ description: 'Goods 18%', quantity: 1, rate: 800, gst_rate: 18 }],
    });

    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.sub_total, 800.00);
    assert.equal(row.cgst_total, 72.00);
    assert.equal(row.sgst_total, 72.00);
    assert.equal(row.igst_total, 0.00);
    assert.equal(row.grand_total, 944.00);
  });

  await t.test('9. GST Arithmetic: Interstate 18% on ₹800.00 -> IGST ₹144, Total ₹944', async () => {
    const inv = createInvoice({
      invoice_date: '2026-11-23',
      customer_id: customerKAId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '29', // Karnataka
      items: [{ description: 'Interstate Goods 18%', quantity: 1, rate: 800, gst_rate: 18 }],
    });

    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.sub_total, 800.00);
    assert.equal(row.cgst_total, 0.00);
    assert.equal(row.sgst_total, 0.00);
    assert.equal(row.igst_total, 144.00);
    assert.equal(row.grand_total, 944.00);
  });

  await t.test('10. GST Arithmetic: Explicit zero 0% on ₹800.00 -> Total ₹800', async () => {
    const inv = createInvoice({
      invoice_date: '2026-11-23',
      customer_id: customerCId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      items: [{ description: 'Exempt Goods 0%', quantity: 1, rate: 800, gst_rate: 0 }],
    });

    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.sub_total, 800.00);
    assert.equal(row.cgst_total, 0.00);
    assert.equal(row.sgst_total, 0.00);
    assert.equal(row.igst_total, 0.00);
    assert.equal(row.grand_total, 800.00);
  });

  await t.test('11. Mixed-rate intrastate: ₹800 @ 5% + ₹500 with 20% disc @ 18% -> Taxable ₹1,200, CGST ₹56, SGST ₹56, Payable ₹1,312', async () => {
    const inv = createInvoice({
      invoice_date: '2026-11-23',
      customer_id: customerCId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      items: [
        { description: 'Line 1 (5%)', quantity: 1, rate: 800, discount_percent: 0, gst_rate: 5 },
        { description: 'Line 2 (18% with 20% disc)', quantity: 1, rate: 500, discount_percent: 20, gst_rate: 18 },
      ],
    });

    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.sub_total, 1300.00);
    assert.equal(row.discount_total, 100.00);
    // Taxable = 1300 - 100 = 1200
    // Line 1: 800 @ 2.5% CGST = 20, 2.5% SGST = 20
    // Line 2: 400 @ 9% CGST = 36, 9% SGST = 36
    assert.equal(row.cgst_total, 56.00);
    assert.equal(row.sgst_total, 56.00);
    assert.equal(row.igst_total, 0.00);
    assert.equal(row.grand_total, 1312.00);
  });

  await t.test('12. Mixed-rate interstate: ₹800 @ 5% + ₹500 with 20% disc @ 18% -> Taxable ₹1,200, IGST ₹112, Payable ₹1,312', async () => {
    const inv = createInvoice({
      invoice_date: '2026-11-23',
      customer_id: customerKAId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '29',
      items: [
        { description: 'Line 1 (5%)', quantity: 1, rate: 800, discount_percent: 0, gst_rate: 5 },
        { description: 'Line 2 (18% with 20% disc)', quantity: 1, rate: 500, discount_percent: 20, gst_rate: 18 },
      ],
    });
    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.sub_total, 1300.00);
    assert.equal(row.discount_total, 100.00);
    assert.equal(row.cgst_total, 0.00);
    assert.equal(row.sgst_total, 0.00);
    assert.equal(row.igst_total, 112.00);
    assert.equal(row.grand_total, 1312.00);
  });

  await t.test('13. Sparse bill: zero NIL fabrication and clean defaults', async () => {
    const inv = createInvoice({
      invoice_no: '0007/CS',
      invoice_date: '2026-11-23',
      customer_id: customerCId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      items: [{ description: 'Counter Spare Part', quantity: 2, unit: 'Nos', rate: 150, gst_rate: 0, manual_override: true }],
    });
    const row = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(row.invoice_no, '0007/CS');
    assert.equal(row.grand_total, 300.00);
    for (const [col, val] of Object.entries(row)) {
      if (typeof val === 'string') {
        assert.notEqual(val.trim().toUpperCase(), 'NIL', `Column ${col} must never be fabricated as NIL`);
      }
    }
    const ewb = db.prepare('SELECT * FROM eway_bills WHERE invoice_id = ?').get(inv.id);
    assert.equal(ewb, null);
  });

  await t.test('14. Complete 20-row Section 7 coverage, signed round-off, paise words, e-Way Bill, bank non-swap & historical immutability', async () => {
    db.prepare(`
      UPDATE company SET
        locality = 'MIDC Phase II',
        district = 'Mumbai Suburban',
        phone = '022-40001111',
        alt_phone = '022-40002222',
        bank_account_holder = 'Issuer Office A Pvt Ltd',
        bank_name = 'Seller Federal Bank',
        bank_account = 'SELL-99887766',
        bank_branch = 'Andheri SME',
        bank_ifsc = 'SELL0000123',
        declaration_text = 'Original declaration text 2026.',
        authorised_signatory = 'R. Meenakshi',
        signatory_designation = 'Managing Director',
        jurisdiction_text = 'Mumbai Jurisdiction',
        computer_generated_note = 'Computer generated valid invoice'
      WHERE id = 1
    `).run();

    db.prepare(`
      UPDATE customers SET
        bank_name = 'BUYER WRONG BANK DO NOT USE',
        bank_account = 'BUYER-BAD-ACCT',
        bank_ifsc = 'BUYER000999'
      WHERE id = ?
    `).run(customerCId);

    const inv = createInvoice({
      invoice_no: '0042/26-27',
      invoice_date: '2026-11-24',
      customer_id: customerCId,
      company_id: 1,
      type: 'Sales',
      place_of_supply: '27',
      supply_type: 'B2B',
      irn: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
      ack_no: '112233445566778',
      ack_date: '2026-11-24 14:32:10',
      signed_qr: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.synthetic-signed-qr-sentinel',
      bill_from_address: ISSUER_OFFICE_A,
      dispatch_from_address: ORIGIN_DEPOT_B,
      dispatch_from_name: 'Nagpur Regional Dispatch',
      dispatch_from_gstin: '27BRANCH9999B1Z1',
      dispatch_from_city: 'Nagpur',
      dispatch_from_district: 'Nagpur District',
      dispatch_from_state: 'Maharashtra',
      dispatch_from_state_code: 27,
      dispatch_from_pincode: '440001',
      bill_to_address: BUYER_OFFICE_C,
      ship_to_address: RECEIVING_SITE_D,
      ship_to_name: 'Chakan Yard Recipient',
      ship_to_gstin: '27SHIPP8888S1Z9',
      delivery_note_ref: 'DN-REF-701',
      delivery_note_date: '2026-11-22',
      supplier_ref: 'SR-REF-702',
      supplier_ref_date: '2026-11-21',
      other_references: 'OTHER-REF-703',
      buyers_order_no: 'PO-REF-704',
      buyers_order_date: '2026-11-20',
      dispatch_doc_no: 'DISP-705',
      dispatched_through: 'Highway Freight Carriers',
      destination: 'Chakan Logistics Zone',
      bill_of_lading_no: 'LR-706',
      bill_of_lading_date: '2026-11-24',
      vehicle_no: 'MH12ZZ9988',
      terms_of_delivery: 'FOR Chakan Site',
      mode_terms_of_payment: '30 Days NEFT',
      other_charges_label: 'Freight & Handling',
      other_charges: 100.00,
      round_off: -0.40,
      e_and_oe: 1,
      include_eway_annexure: 1,
      eway_bill_no: '141009988776',
      eway_bill_date: '2026-11-24 15:05:00',
      valid_from: '2026-11-24 15:05:00',
      valid_to: '2026-11-26 23:59:00',
      generated_by: '27AAAAA0000A1Z5',
      transport_mode: '1 - Road',
      distance: 145,
      distance_unit: 'KM',
      eway_supply_type: 'Outward',
      sub_supply_type: 'Supply',
      transaction_type: 'Combination of 2 and 3',
      transporter_name: 'Deccan Roadlines',
      transporter_id: '27TRANSPORTER1Z',
      transport_doc_no: 'TR-DOC-91',
      transport_doc_date: '2026-11-24',
      from_place: 'Nagpur MIDC',
      cewb_no: 'CEWB-887766',
      eway_qr: 'EWBQR:141009988776',
      items: [
        {
          description: 'Precision Alloy Shaft Assembly',
          item_notes: 'Packed in weatherproof crates',
          pack_count: '4',
          pack_type: 'Crates',
          net_weight: 28.5,
          net_weight_unit: 'Kg',
          hsn_code: '8483',
          mrp_marginal: 'MRP 1100 / unit',
          quantity: 1,
          unit: 'Set',
          rate: 800,
          rate_per_unit: 'Set',
          discount_percent: 0,
          gst_rate: 5,
        },
        {
          description: 'Copper Conduit Bundle',
          item_notes: 'Batch #B-99',
          pack_count: '2',
          pack_type: 'Coils',
          net_weight: 12,
          net_weight_unit: 'Kg',
          hsn_code: '7411',
          quantity: 1,
          unit: 'Nos',
          rate: 500,
          discount_percent: 20,
          gst_rate: 18,
        },
      ],
    });

    const saved = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    const savedItems = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ? ORDER BY id ASC').all(inv.id);
    const savedEwb = db.prepare('SELECT * FROM eway_bills WHERE invoice_id = ?').get(inv.id);

    // Arithmetic: 1200 + 112 GST + 100 other_charges - 0.40 round_off = 1411.60
    assert.equal(saved.invoice_no, '0042/26-27');
    assert.equal(saved.other_charges_label, 'Freight & Handling');
    assert.equal(saved.other_charges, 100.00);
    assert.equal(saved.round_off, -0.40);
    assert.equal(saved.grand_total, 1411.60);
    assert.match(saved.amount_in_words, /One Thousand Four Hundred Eleven Rupees Sixty Paise Only/);
    assert.equal(saved.tax_amount_in_words, 'One Hundred Twelve Rupees Only');
    assert.equal(saved.delivery_note_date, '2026-11-22');
    assert.equal(saved.supplier_ref, 'SR-REF-702');
    assert.equal(saved.supplier_ref_date, '2026-11-21');
    assert.equal(saved.buyers_order_date, '2026-11-20');
    assert.equal(saved.bill_of_lading_date, '2026-11-24');
    assert.equal(saved.irn.length, 64);
    assert.equal(saved.ack_date, '2026-11-24 14:32:10');
    assert.equal(saved.signed_qr, 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.synthetic-signed-qr-sentinel');
    // Sales invoice MUST snapshot seller bank, NEVER buyer bank
    assert.equal(saved.seller_bank_holder, 'Issuer Office A Pvt Ltd');
    assert.equal(saved.seller_bank_name, 'Seller Federal Bank');
    assert.equal(saved.seller_bank_account, 'SELL-99887766');
    assert.notEqual(saved.seller_bank_account, 'BUYER-BAD-ACCT');
    // Distinct items & packing
    assert.equal(savedItems[0].item_notes, 'Packed in weatherproof crates');
    assert.equal(savedItems[0].pack_count, '4');
    assert.equal(savedItems[0].net_weight, 28.5);
    assert.equal(savedItems[0].mrp_marginal, 'MRP 1100 / unit');
    // e-Way Bill annexure
    assert.equal(saved.include_eway_annexure, 1);
    assert.equal(savedEwb.eway_bill_no, '141009988776');
    assert.equal(savedEwb.transport_mode, '1 - Road');
    assert.equal(savedEwb.distance, 145);
    assert.equal(savedEwb.cewb_no, 'CEWB-887766');
    assert.equal(savedEwb.transport_doc_no, 'TR-DOC-91');
    assert.equal(savedEwb.transport_doc_date, '2026-11-24');

    // Mutate BOTH company and customer masters after issuance
    db.prepare(`UPDATE company SET name = 'MUTATED COMPANY', bank_account = 'NEW-BANK-000', declaration_text = 'NEW DECL', jurisdiction_text = 'DELHI' WHERE id = 1`).run();
    db.prepare(`UPDATE customers SET name = 'MUTATED CUSTOMER', gstin = '29MUTATED0001Z1' WHERE id = ?`).run(customerCId);

    const reprinted = db.prepare('SELECT * FROM invoices WHERE id = ?').get(inv.id);
    assert.equal(reprinted.bill_from_name, 'Issuer Office A');
    assert.equal(reprinted.seller_bank_account, 'SELL-99887766');
    assert.equal(reprinted.declaration_text, 'Original declaration text 2026.');
    assert.equal(reprinted.jurisdiction_text, 'Mumbai Jurisdiction');
    assert.equal(reprinted.bill_to_address, BUYER_OFFICE_C);
  });
});
