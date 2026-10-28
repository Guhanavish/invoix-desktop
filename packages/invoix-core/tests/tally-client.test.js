'use strict';

const test = require('node:test');
const assert = require('node:assert');
const {
  buildTallyRequestEnvelope,
  requestTally,
  importTallyData,
  buildTallyExportXml
} = require('../src');
const { createTestDatabase } = require('./helpers/test-db');

test('Tally Interop & Live Client Suite (§Wave 5, Items 43 & 44)', async (t) => {
  await t.test('1. the envelope matches the recovered Tally format', async () => {
    const envelope = buildTallyRequestEnvelope({
      reportName: 'List of Accounts',
      sqlRequest: 'SELECT * FROM Ledger',
      format: 'XML'
    });

    assert.ok(envelope.includes('<ENVELOPE>'), 'Envelope root tag must exist');
    assert.ok(envelope.includes('<TALLYREQUEST>Export Data</TALLYREQUEST>'), 'Tally request header must be Export Data');
    assert.ok(envelope.includes('<REPORTNAME>List of Accounts</REPORTNAME>'), 'Report name must be specified');
    assert.ok(envelope.includes('<SQLREQUEST>SELECT * FROM Ledger</SQLREQUEST>'), 'SQL request must be included');
    assert.ok(envelope.includes('<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>'), 'Format must be XML');
  });

  await t.test('2. requestTally dispatches HTTP POST with envelope payload', async () => {
    let capturedUrl = '';
    let capturedMethod = '';
    let capturedBody = '';

    const mockFetch = async (url, opts) => {
      capturedUrl = url;
      capturedMethod = opts.method;
      capturedBody = opts.body;
      return {
        ok: true,
        text: async () => '<ENVELOPE><BODY><DATA>ACCOUNTS</DATA></BODY></ENVELOPE>'
      };
    };

    const res = await requestTally({
      host: '127.0.0.1',
      port: 9000,
      reportName: 'Trial Balance',
      fetchFn: mockFetch
    });

    assert.strictEqual(capturedUrl, 'http://127.0.0.1:9000');
    assert.strictEqual(capturedMethod, 'POST');
    assert.ok(capturedBody.includes('<REPORTNAME>Trial Balance</REPORTNAME>'));
    assert.ok(res.includes('<DATA>ACCOUNTS</DATA>'));
  });

  await t.test('3. live Tally import creates ledgers and logs row errors to dead table', async () => {
    const db = await createTestDatabase();

    const sampleTallyXml = `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <BODY>
    <IMPORTDATA>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="Tally Supplier Alpha" ACTION="Create">
            <NAME>Tally Supplier Alpha</NAME>
            <PARENT>Sundry Creditors</PARENT>
            <OPENINGBALANCE>15000.00</OPENINGBALANCE>
          </LEDGER>
        </TALLYMESSAGE>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="" ACTION="Create">
            <NAME></NAME>
            <PARENT>Sundry Debtors</PARENT>
          </LEDGER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;

    const summary = await importTallyData(db, {
      companyId: 1,
      xmlData: sampleTallyXml
    });

    assert.ok(summary.jobId > 0, 'Import job must be registered in import_jobs');
    assert.strictEqual(summary.createdRows, 1, 'Valid ledger should be created');
    assert.strictEqual(summary.skippedRows, 1, 'Empty ledger row should be skipped');

    // Verify row error is recorded in import_row_errors
    const errors = db.prepare('SELECT * FROM import_row_errors WHERE job_id = ?').all(summary.jobId);
    assert.strictEqual(errors.length, 1, 'Exactly 1 error row recorded in import_row_errors');
    assert.strictEqual(errors[0].entity, 'LEDGER');
    assert.strictEqual(errors[0].key, 'EMPTY_NAME');

    // Verify created ledger in database
    const created = db.prepare(`SELECT * FROM ledgers WHERE name = 'Tally Supplier Alpha'`).get();
    assert.ok(created, 'Ledger Tally Supplier Alpha must be in ledgers table');
    assert.strictEqual(created.opening_balance, 15000);
  });

  await t.test('4. Tally export XML includes standard message structures', async () => {
    const xml = buildTallyExportXml({
      company: { name: 'Acme Test Corp' },
      ledgers: [{ name: 'HDFC Bank', parent_group_name: 'Bank Accounts', opening_balance: 50000 }],
      items: [{ name: 'Industrial Valve', unit: 'Nos', stock_quantity: 120 }],
      vouchers: [{
        voucher_type: 'Sales',
        voucher_no: 'INV-001',
        voucher_date: '2026-10-22',
        narration: 'Test sale',
        entries: [
          { ledger_name: 'Customer A', debit: 1180, credit: 0 },
          { ledger_name: 'Sales Account', debit: 0, credit: 1000 },
          { ledger_name: 'Output CGST', debit: 0, credit: 90 },
          { ledger_name: 'Output SGST', debit: 0, credit: 90 }
        ]
      }]
    });

    assert.ok(xml.includes('<TALLYREQUEST>Import Data</TALLYREQUEST>'));
    assert.ok(xml.includes('<SVCURRENTCOMPANY>Acme Test Corp</SVCURRENTCOMPANY>'));
    assert.ok(xml.includes('<LEDGER NAME="HDFC Bank"'));
    assert.ok(xml.includes('<STOCKITEM NAME="Industrial Valve"'));
    assert.ok(xml.includes('<VOUCHER VCHTYPE="Sales"'));
    assert.ok(xml.includes('<LEDGERNAME>Customer A</LEDGERNAME>'));
    assert.ok(xml.includes('<AMOUNT>-1180.00</AMOUNT>'));
  });
});
