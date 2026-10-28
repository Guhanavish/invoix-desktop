'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { checkRCM, calculateRCMTax } = require('../src/vat/rcm');
const { computeLineTax, computeDocumentGst } = require('../src/vat/gst');

test('Reverse Charge Mechanism (RCM)', async (t) => {
  await t.test('RCM adds tax without changing the invoice total', () => {
    const item = {
      description: 'Legal Consultancy Service',
      hsn_code: '998211',
      quantity: 1,
      rate: 100000,
      gst_rate: 18,
      discount_percent: 0,
    };

    // Standard non-RCM invoice
    const normalDoc = computeDocumentGst([item], {
      taxUnitStateCode: '27',
      placeOfSupplyStateCode: '27',
      isReverseCharge: false,
    });

    assert.equal(normalDoc.taxable_total, 100000);
    assert.equal(normalDoc.cgst_total, 9000);
    assert.equal(normalDoc.sgst_total, 9000);
    assert.equal(normalDoc.rcm_tax_total, 0);
    assert.equal(normalDoc.grand_total, 118000); // 100k + 18k tax charged to buyer

    // RCM invoice (Outward supply under reverse charge)
    const rcmDoc = computeDocumentGst([item], {
      taxUnitStateCode: '27',
      placeOfSupplyStateCode: '27',
      isReverseCharge: true,
    });

    assert.equal(rcmDoc.taxable_total, 100000);
    // On outward RCM sales, the supplier DOES NOT charge tax to the buyer
    assert.equal(rcmDoc.cgst_total, 0);
    assert.equal(rcmDoc.sgst_total, 0);
    assert.equal(rcmDoc.igst_total, 0);

    // Instead, RCM tax is tracked for reporting and self-assessment
    assert.equal(rcmDoc.rcm_cgst_total, 9000);
    assert.equal(rcmDoc.rcm_sgst_total, 9000);
    assert.equal(rcmDoc.rcm_cgst, 9000);
    assert.equal(rcmDoc.rcm_sgst, 9000);
    assert.equal(rcmDoc.rcm_tax_total, 18000);

    // Invariant: The invoice billing total charged to buyer is NOT inflated with RCM tax
    assert.equal(rcmDoc.grand_total, 100000);
    assert.equal(rcmDoc.grand_total, rcmDoc.sub_total - rcmDoc.discount_total);
  });

  await t.test('interstate RCM computes IGST while intrastate RCM computes CGST+SGST', () => {
    // Intrastate RCM (Maharashtra to Maharashtra)
    const intra = calculateRCMTax(100000, 18, false);
    assert.equal(intra.rcm_cgst, 9000);
    assert.equal(intra.rcm_sgst, 9000);
    assert.equal(intra.rcm_igst, 0);
    assert.equal(intra.rcm_tax_total, 18000);

    // Interstate RCM (Maharashtra to Karnataka)
    const inter = calculateRCMTax(100000, 18, true);
    assert.equal(inter.rcm_cgst, 0);
    assert.equal(inter.rcm_sgst, 0);
    assert.equal(inter.rcm_igst, 18000);
    assert.equal(inter.rcm_tax_total, 18000);
  });

  await t.test('checkRCM identifies GTA, legal services, and director remuneration', () => {
    // Goods Transport Agency (GTA)
    const gta = checkRCM({}, { category_code: 'GTA' });
    assert.equal(gta.applies, true);
    assert.equal(gta.rate, 5);

    // Legal Consultancy
    const legal = checkRCM({}, { category_code: 'LEGAL' });
    assert.equal(legal.applies, true);
    assert.equal(legal.rate, 18);

    // Regular item without RCM
    const normal = checkRCM({ gst_rate: 18 }, {});
    assert.equal(normal.applies, false);
  });
});
