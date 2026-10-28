'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  redactPartyName,
  bucketAmount,
  maskGstin,
  redactDiagnosticsData,
  buildRedactedSummary
} = require('../src/util/diagnostics');

test('Diagnostics Redaction suite (§Wave 0, Item 9)', async (t) => {
  await t.test('diagnostics never contain a token', () => {
    const raw = {
      appVersion: '1.1.1',
      token: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.dummysecret',
      syncConfig: {
        password: 'mySuperSecretPassword',
        serverUrl: 'https://invoixweb.vercel.app',
        apiKey: 'api-xyz-987'
      }
    };

    const redacted = redactDiagnosticsData(raw);
    assert.equal(redacted.token, undefined, 'token field must be completely omitted');
    assert.equal(redacted.syncConfig.password, undefined, 'password must be omitted');
    assert.equal(redacted.syncConfig.apiKey, undefined, 'apiKey must be omitted');
    assert.equal(redacted.syncConfig.serverUrl, 'https://invoixweb.vercel.app');
  });

  await t.test('party names and amounts are redacted', () => {
    const rawData = {
      party: 'Acme Global Traders Pvt Ltd',
      amount: 45200.50,
      total: 120500,
      gstin: '27ABCDE1234F1Z5'
    };

    const redacted = redactDiagnosticsData(rawData);
    assert.ok(redacted.party.startsWith('P-'), 'Party name replaced with P-<hash>');
    assert.ok(!redacted.party.includes('Acme'), 'Original party name must not appear');
    assert.equal(redacted.amount, '10k-50k', '45,200 must be bucketed to 10k-50k');
    assert.equal(redacted.total, '1L-5L', '120,500 must be bucketed to 1L-5L');
    assert.equal(redacted.gstin, '27XXXXXXXXX1Z5', 'GSTIN must be masked');
  });

  await t.test('the summary counts are correct', () => {
    // Stub database
    const fakeDb = {
      prepare: (sql) => ({
        get: () => ({ cnt: 42 })
      })
    };

    const summary = buildRedactedSummary(fakeDb, 1);
    assert.equal(summary.companyCount, 42);
    assert.equal(summary.voucherCount, 42);
    assert.equal(summary.ledgerCount, 42);
    assert.equal(summary.invoiceCount, 42);
  });
});
