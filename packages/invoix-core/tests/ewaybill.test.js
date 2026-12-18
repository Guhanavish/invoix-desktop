'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateValidityDuration,
  computeAatoDistanceBand,
  recordStatutoryPortalCall,
  generateEwayBillPayload,
} = require('../src/returns/ewaybill');
const { StatutoryPortalClient } = require('../src/returns/portal-client');
const { runMigrations } = require('../src/accounting/migration');
const { createTestDb } = require('./helpers/test-db');

test('E-Way Bill & E-Invoice Portal Integration', async (t) => {
  await t.test('AATO is computed from the distance band', () => {
    // Local / sub 50 km band
    const local = computeAatoDistanceBand(45);
    assert.equal(local.band, 'LOCAL');
    assert.equal(local.validityDays, 1);
    assert.equal(local.requiresPartB, false);

    // Rule 138(10): one day per 200 km or part thereof.
    const short = computeAatoDistanceBand(90);
    assert.equal(short.band, 'SHORT');
    assert.equal(short.validityDays, 1);
    assert.equal(short.kmPerDay, 200);
    assert.equal(short.requiresPartB, true);

    const medium = computeAatoDistanceBand(350);
    assert.equal(medium.band, 'MEDIUM');
    assert.equal(medium.validityDays, 2);

    const longHaul = computeAatoDistanceBand(1200);
    assert.equal(longHaul.band, 'LONG');
    assert.equal(longHaul.validityDays, 6);
  });

  await t.test('the validity window matches the rule for the distance', () => {
    // Regular cargo: 1 day per 200 km or part thereof.
    const r1 = calculateValidityDuration(50, 'R');
    assert.equal(r1.days, 1);
    assert.equal(r1.hours, 24);
    assert.equal(r1.kmPerDay, 200);
    assert.equal(r1.isOdc, false);

    const r2 = calculateValidityDuration(90, 'R');
    assert.equal(r2.days, 1);
    assert.equal(r2.hours, 24);

    const r3 = calculateValidityDuration(180, 'R');
    assert.equal(r3.days, 1);
    assert.equal(r3.hours, 24);

    const r4 = calculateValidityDuration(350, 'R');
    assert.equal(r4.days, 2);
    assert.equal(r4.hours, 48);

    // Over Dimensional Cargo (ODC): 1 day per 20 km (or part thereof)
    const odc1 = calculateValidityDuration(18, 'O');
    assert.equal(odc1.days, 1);
    assert.equal(odc1.hours, 24);

    const odc2 = calculateValidityDuration(25, 'O');
    assert.equal(odc2.days, 2);
    assert.equal(odc2.hours, 48);

    const odc3 = calculateValidityDuration(100, 'O');
    assert.equal(odc3.days, 5);
    assert.equal(odc3.hours, 120);
  });

  await t.test('every portal call is recorded in statutory_portal_calls', async () => {
    const db = await createTestDb();
    runMigrations(db);

    // 1. Direct recording helper
    const callId = recordStatutoryPortalCall(db, {
      jobId: 42,
      direction: 'OUT',
      method: 'POST',
      url: 'https://einv-apisandbox.nic.in/ewaybillapi/v1.03/ewayapi/genewaybill',
      requestBody: { docNo: 'INV-1001', transDistance: 120 },
      responseBody: { ewbNo: '101010101010', status: 'GEN' },
      httpStatus: 200,
      durationMs: 145,
    });
    assert.ok(callId > 0, 'Call record ID must be positive');

    // 2. Client mock invocation auto-recording
    const client = new StatutoryPortalClient({
      db,
      jobId: 99,
      sandbox: true,
      mockHandler: async ({ path, method }) => {
        if (path.includes('/auth')) {
          return {
            httpStatus: 200,
            body: {
              status: '1',
              data: {
                AuthToken: 'mock-auth-token-12345',
              },
            },
          };
        }
        return {
          httpStatus: 200,
          body: {
            status: '1',
            data: {
              EwbNo: '123456789012',
              EwbDt: '2026-06-20 10:30:00',
              ValidUpto: '2026-06-22 23:59:59',
            },
          },
        };
      },
    });

    const res = await client.generateEwayBill({
      invoice: {
        company_gstin: '27AABCU9603R1ZN',
        party_gstin: '27AABCU9603R1ZM',
        voucher_no: 'INV-2026-001',
        grand_total: 85000,
      },
      transporter: { vehicleNo: 'MH12AB1234', distance: 250 },
    });

    assert.ok(res.data.EwbNo);

    // Verify statutory_portal_calls entries in DB
    const calls = db.prepare('SELECT * FROM statutory_portal_calls ORDER BY id ASC').all();
    assert.ok(calls.length >= 2, `Expected at least 2 logged portal calls, found ${calls.length}`);
    assert.ok(calls.some(c => c.job_id === 42 && c.http_status === 200));
    assert.ok(calls.some(c => c.job_id === 99 && c.url.includes('genewaybill')));

    db.close();
  });

  await t.test('generateEwayBillPayload builds complete Part A and Part B', () => {
    const payload = generateEwayBillPayload({
      company_gstin: '27AABCU9603R1ZN',
      company_name: 'Invoix Tech',
      voucher_no: 'INV-2026-099',
      voucher_date: '2026-06-20',
      grand_total: 100000,
      sub_total: 84745.76,
      cgst_total: 7627.12,
      sgst_total: 7627.12,
      items: [
        { description: 'Monitors', hsn_code: '85285200', quantity: 10, taxable_value: 84745.76, gst_rate: 18 },
      ],
    }, {
      vehicleNo: 'MH-12-AB-1234',
      vehicleType: 'R',
      distance: 300,
    });

    assert.equal(payload.partA.docNo, 'INV-2026-099');
    assert.equal(payload.partA.fromGstin, '27AABCU9603R1ZN');
    assert.equal(payload.partB.vehicleNo, 'MH12AB1234');
    assert.equal(payload.estimatedValidity.days, 2);
    assert.equal(payload.distanceBand.band, 'MEDIUM');
  });
});
