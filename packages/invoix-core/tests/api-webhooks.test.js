'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const initSqlJs = require('sql.js');
const { runMigrations } = require('../src/accounting/migration');
const {
  generateApiKey,
  verifyApiKey,
  revokeApiKey,
  createWebhookEndpoint,
  signWebhookPayload,
  verifyWebhookSignature,
  queueWebhook
} = require('../src/accounting/api-webhooks');

class TestStatement {
  constructor(db, sql) {
    this._db = db;
    this._sql = sql;
  }
  run(...params) {
    const stmt = this._db.prepare(this._sql);
    stmt.bind(params);
    stmt.step();
    stmt.free();
    const changes = typeof this._db.getRowsModified === 'function' ? this._db.getRowsModified() : 1;
    const result = this._db.exec('SELECT last_insert_rowid() as id');
    return { changes, lastInsertRowid: result[0]?.values[0]?.[0] || 0 };
  }
  get(...params) {
    const stmt = this._db.prepare(this._sql);
    stmt.bind(params);
    if (stmt.step()) {
      const res = stmt.getAsObject();
      stmt.free();
      return res;
    }
    stmt.free();
    return null;
  }
  all(...params) {
    const stmt = this._db.prepare(this._sql);
    stmt.bind(params);
    const results = [];
    while (stmt.step()) results.push(stmt.getAsObject());
    stmt.free();
    return results;
  }
}

class TestDbWrapper {
  constructor(sqlDb) {
    this._db = sqlDb;
  }
  prepare(sql) {
    return new TestStatement(this._db, sql);
  }
  exec(sql) {
    this._db.run(sql);
  }
}

async function createInMemoryDb() {
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database();
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);
  return db;
}

test('Public API and Webhooks Suite (§Wave 4, Item 37)', async (t) => {
  await t.test('a revoked API key is rejected', async () => {
    const db = await createInMemoryDb();

    // 1. Generate key
    const { apiKey, record } = generateApiKey(db, {
      companyId: 1,
      name: 'Integration Test Key',
      scopes: ['invoices.read', 'reports.read']
    });

    assert.ok(apiKey.startsWith('inv_live_'), 'Key must start with standard prefix');
    assert.equal(record.name, 'Integration Test Key');

    // 2. Active key verifies successfully
    const verification = verifyApiKey(db, apiKey);
    assert.equal(verification.valid, true);
    assert.equal(verification.keyRecord.company_id, 1);
    assert.deepEqual(verification.keyRecord.scopes, ['invoices.read', 'reports.read']);

    // 3. Revoke key
    const revoked = revokeApiKey(db, record.id, 1);
    assert.equal(revoked, true);

    // 4. Revoked key is rejected
    const afterRevoke = verifyApiKey(db, apiKey);
    assert.equal(afterRevoke.valid, false);
    assert.equal(afterRevoke.reason, 'REVOKED');
  });

  await t.test('a webhook signature verifies', () => {
    const secret = 'whsec_9876543210abcdef9876543210abcdef';
    const payload = JSON.stringify({
      event: 'invoice.paid',
      data: { invoice_id: 101, amount: 25000, paid_at: '2026-06-20T12:00:00Z' }
    });

    const signature = signWebhookPayload(payload, secret);
    assert.ok(signature.startsWith('sha256='), 'Signature must start with sha256=');

    // Verification succeeds with correct payload and secret
    const isValid = verifyWebhookSignature(payload, secret, signature);
    assert.equal(isValid, true, 'Valid signature must verify');

    // Tampered payload fails verification
    const tamperedPayload = JSON.stringify({
      event: 'invoice.paid',
      data: { invoice_id: 101, amount: 50000, paid_at: '2026-06-20T12:00:00Z' }
    });
    const isTamperedValid = verifyWebhookSignature(tamperedPayload, secret, signature);
    assert.equal(isTamperedValid, false, 'Tampered payload must fail signature verification');

    // Wrong secret fails verification
    const wrongSecret = 'whsec_00000000000000000000000000000000';
    const isWrongSecretValid = verifyWebhookSignature(payload, wrongSecret, signature);
    assert.equal(isWrongSecretValid, false, 'Wrong secret must fail verification');
  });

  await t.test('webhook payload signing uses HMAC-SHA256 and queues deliveries', async () => {
    const db = await createInMemoryDb();

    // Register webhook endpoint
    const endpoint = createWebhookEndpoint(db, {
      companyId: 1,
      url: 'https://api.merchant.com/webhook',
      events: ['invoice.created', 'invoice.paid']
    });

    assert.ok(endpoint.id > 0);
    assert.ok(endpoint.secret.startsWith('whsec_'));

    // Trigger event and queue webhook
    const queued = queueWebhook(db, {
      companyId: 1,
      event: 'invoice.created',
      payload: { invoice_id: 42, grand_total: 15000 }
    });

    assert.equal(queued.length, 1);
    assert.equal(queued[0].url, 'https://api.merchant.com/webhook');
    assert.ok(queued[0].signature.startsWith('sha256='));

    // Assert row in webhook_deliveries
    const deliveryRow = db.prepare('SELECT * FROM webhook_deliveries WHERE id = ?').get(queued[0].id);
    assert.equal(deliveryRow.status, 'PENDING');
    assert.equal(deliveryRow.event, 'invoice.created');
  });
});
