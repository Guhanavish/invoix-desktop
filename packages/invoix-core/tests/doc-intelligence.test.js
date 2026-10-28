'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { extractDocumentData, createDraftVoucherFromDocument } = require('../src');
const { createTestDatabase } = require('./helpers/test-db');

test('Document Intelligence Suite (§Wave 5, Item 47 / S8)', async (t) => {
  const sampleBillText = `
    TAX INVOICE
    SUPPLIER: BHARAT INDUSTRIAL SUPPLIES
    GSTIN: 27AABCB1234F1Z5
    Invoice No: BIS/2026/8841
    Date: 2026-10-18
    Item: Steel Bearings 50 Nos @ 200.00 = 10000.00
    CGST 9%: 900.00
    SGST 9%: 900.00
    Total Amount: 11,800.00
  `;

  await t.test('1. local rule extractor detects GSTIN, invoice number, date, and totals', () => {
    const extracted = extractDocumentData(sampleBillText);

    assert.strictEqual(extracted.supplierGstin, '27AABCB1234F1Z5');
    assert.strictEqual(extracted.invoiceNo, 'BIS/2026/8841');
    assert.strictEqual(extracted.invoiceDate, '2026-10-18');
    assert.strictEqual(extracted.grandTotal, 11800.00);
    assert.strictEqual(extracted.taxAmount, 1800.00);
    assert.strictEqual(extracted.taxType, 'INTRASTATE');
    assert.ok(extracted.confidence >= 0.8, 'High confidence when all key fields are detected');
  });

  await t.test('2. creates draft voucher for human review without auto-posting', async () => {
    const db = await createTestDatabase();

    // Insert matching supplier
    db.prepare(`
      INSERT INTO customers (name, gstin)
      VALUES ('Bharat Industrial Supplies', '27AABCB1234F1Z5')
    `).run();

    const extracted = extractDocumentData(sampleBillText);
    const draft = createDraftVoucherFromDocument(db, extracted, 1);

    assert.strictEqual(draft.isDraft, true, 'Draft flag must be true');
    assert.strictEqual(draft.status, 'DRAFT_FOR_REVIEW');
    assert.strictEqual(draft.voucherType, 'PURCHASE');
    assert.strictEqual(draft.voucherNo, 'BIS/2026/8841');
    assert.strictEqual(draft.grandTotal, 11800.00);
    assert.strictEqual(draft.partyName, 'Bharat Industrial Supplies');
  });
});
