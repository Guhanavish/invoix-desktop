'use strict';

/**
 * Regression guard for the E-Way Bill payload generator audit:
 *  - invoix-core maps an invoice to EWB-01 Part A / Part B with Rule 138(10)
 *    validity and never fabricates a portal-issued EWB number.
 *  - GstReports.jsx wires the local generator (invoice selector, Copy and
 *    Download actions) without claiming portal submission.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  generateEwayBillPayload,
  validateVehicleNumber,
  calculateValidityDuration,
} = require('../packages/invoix-core/src/returns/ewaybill');

const SAMPLE_INVOICE = {
  company_gstin: '27AABCU9603R1ZN',
  company_name: 'Invoix Tech Pvt Ltd',
  voucher_no: 'INV-2026-101',
  voucher_date: '2026-12-01',
  party_gstin: '29AABCU9603R1ZP',
  party_name: 'Karnataka Traders',
  place_of_supply_code: 29,
  sub_total: 10000,
  cgst_total: 0,
  sgst_total: 0,
  igst_total: 1800,
  cess_total: 0,
  grand_total: 11800,
  items: [
    { hsn_code: '84713010', description: 'Laptop', quantity: 2, taxable_value: 10000, gst_rate: 18, igst: true },
  ],
};

test('E-Way Bill generator: core payload mapping', async (t) => {
  await t.test('maps Part A header, values and items from the invoice', () => {
    const payload = generateEwayBillPayload(SAMPLE_INVOICE, {
      vehicleNo: 'MH-12-AB-1234',
      vehicleType: 'R',
      distance: 250,
      transporterId: '27AABCU9603R1Z9',
      transporterName: 'Safe Haulage',
      transDocNo: 'TRP-77',
      transDocDate: '2026-12-02',
    });

    assert.equal(payload.partA.docType, 'INV');
    assert.equal(payload.partA.docNo, 'INV-2026-101');
    assert.equal(payload.partA.docDate, '2026-12-01');
    assert.equal(payload.partA.fromGstin, '27AABCU9603R1ZN');
    assert.equal(payload.partA.fromTrdName, 'Invoix Tech Pvt Ltd');
    assert.equal(payload.partA.toGstin, '29AABCU9603R1ZP');
    assert.equal(payload.partA.toTrdName, 'Karnataka Traders');
    assert.equal(payload.partA.actToStateCode, 29);
    assert.equal(payload.partA.totalValue, 10000);
    assert.equal(payload.partA.igstValue, 1800);
    assert.equal(payload.partA.totInvValue, 11800);
    assert.equal(payload.partA.transDistance, 250);

    assert.equal(payload.partA.itemList.length, 1);
    const item = payload.partA.itemList[0];
    assert.equal(item.itemNo, 1);
    assert.equal(item.hsnCode, 84713010);
    assert.equal(item.productName, 'Laptop');
    assert.equal(item.quantity, 2);
    assert.equal(item.taxableAmount, 10000);
    assert.equal(item.igstRate, 18);
  });

  await t.test('Part B carries the transporter block and normalised vehicle number', () => {
    const payload = generateEwayBillPayload(SAMPLE_INVOICE, {
      vehicleNo: 'MH 12 AB 1234',
      vehicleType: 'O',
      distance: 250,
      transporterId: '27AABCU9603R1Z9',
      transporterName: 'Safe Haulage',
      transDocNo: 'TRP-77',
      transDocDate: '2026-12-02',
    });
    assert.equal(payload.partB.vehicleNo, 'MH12AB1234');
    assert.equal(payload.partB.vehicleType, 'O');
    assert.equal(payload.partB.transMode, '1');
    assert.equal(payload.partB.transporterId, '27AABCU9603R1Z9');
    assert.equal(payload.partB.transporterName, 'Safe Haulage');
    assert.equal(payload.partB.transDocNo, 'TRP-77');
    assert.equal(payload.partB.transDocDate, '2026-12-02');
  });

  await t.test('validity follows Rule 138(10) for regular cargo and ODC', () => {
    const regular = generateEwayBillPayload(SAMPLE_INVOICE, { distance: 250, vehicleType: 'R' });
    assert.deepEqual(
      {
        days: regular.estimatedValidity.days,
        hours: regular.estimatedValidity.hours,
        kmPerDay: regular.estimatedValidity.kmPerDay,
        isOdc: regular.estimatedValidity.isOdc,
      },
      { days: 2, hours: 48, kmPerDay: 200, isOdc: false }
    );
    assert.equal(regular.distanceBand.band, 'MEDIUM');
    assert.equal(regular.distanceBand.requiresPartB, true);

    const odc = generateEwayBillPayload(SAMPLE_INVOICE, { distance: 250, vehicleType: 'O' });
    assert.deepEqual(
      {
        days: odc.estimatedValidity.days,
        hours: odc.estimatedValidity.hours,
        kmPerDay: odc.estimatedValidity.kmPerDay,
        isOdc: odc.estimatedValidity.isOdc,
      },
      { days: 13, hours: 312, kmPerDay: 20, isOdc: true }
    );

    // The direct helper stays tied to the same rule: 1 day per 200 km (or part).
    assert.equal(calculateValidityDuration(201, 'R').days, 2);
    assert.equal(calculateValidityDuration(21, 'O').days, 2);
  });

  await t.test('never fabricates a portal-issued EWB number or IRN', () => {
    const payload = generateEwayBillPayload(SAMPLE_INVOICE, { vehicleNo: 'MH12AB1234', distance: 120 });
    const json = JSON.stringify(payload);
    assert.ok(!/ewbNo|EwbNo|ewb_no|ewayBillNo/i.test(json), 'payload must not contain an EWB number field');
    assert.ok(!/irn|ackNo|ackDt/i.test(json), 'payload must not contain e-invoice credentials');
  });

  await t.test('vehicle validation matches the portal plate format', () => {
    assert.equal(validateVehicleNumber('MH-12-AB-1234').vehicleNo, 'MH12AB1234');
    assert.equal(validateVehicleNumber('DL01A1234').valid, true);
    assert.equal(validateVehicleNumber('KA05MN4567').valid, true);
    assert.equal(validateVehicleNumber('').valid, false);
    assert.equal(validateVehicleNumber('MH12AB').valid, false);
    assert.match(validateVehicleNumber('1234').error, /Invalid vehicle number/);
  });
});

test('GstReports page: local E-Way Bill generator contract', async (t) => {
  const page = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'renderer', 'src', 'pages', 'GstReports.jsx'),
    'utf8'
  );

  await t.test('keeps the existing Rule 138(10) distance/validity calculator', () => {
    assert.match(page, /E-Way Bill Distance & Validity Calculator/);
    assert.match(page, /Rule 138\(10\)/);
  });

  await t.test('wires the preload generateEwayBill bridge', () => {
    assert.match(page, /electronAPI\??\.generateEwayBill/);
  });

  await t.test('has an invoice selector fed by getInvoices and item hydration via getInvoice', () => {
    assert.match(page, /getInvoices\?\.\(\{\s*company_id/);
    assert.match(page, /getInvoice\?\.\(/);
    assert.match(page, /<select[^>]*id="ewb-invoice"/);
    assert.match(page, /handleSelectEwbInvoice/);
  });

  await t.test('offers Copy and Download .json actions for the payload', () => {
    assert.match(page, /navigator\.clipboard/);
    assert.match(page, /handleCopyEwbPayload/);
    assert.match(page, /handleDownloadEwbPayload/);
    assert.match(page, /Download \.json/);
    assert.match(page, /\.json`/);
  });

  await t.test('does not claim portal submission or an issued EWB number', () => {
    assert.match(page, /Payload ready to file on the portal/);
    assert.ok(!/E-?Way Bill generated successfully/i.test(page), 'must not claim generation success from the portal');
    assert.ok(!/ewbNo\s*[:=]/.test(page), 'must not assign an EWB number');
    assert.ok(!/window\.open\([^)]*ewaybill/i.test(page), 'must not open the portal');
    assert.ok(!/fetch\([^)]*ewaybill/i.test(page), 'must not call the portal');
  });
});
