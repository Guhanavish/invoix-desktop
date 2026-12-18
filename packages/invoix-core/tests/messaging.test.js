'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const initSqlJs = require('sql.js');
const { runMigrations } = require('../src/accounting/migration');
const {
  renderMessageTemplate,
  isQuietHours,
  sendMessage,
  logMessageDispatch
} = require('../src/accounting/messaging');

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
    const result = this._db.exec('SELECT last_insert_rowid() as id');
    return { lastInsertRowid: result[0]?.values[0]?.[0] || 0 };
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

test('Multi-Channel Messaging and Quiet Hours Suite (§Wave 4, Item 39)', async (t) => {
  await t.test('renders message template with variables', () => {
    const rendered = renderMessageTemplate('invoice_dispatch', {
      customer_name: 'Rajesh Textiles',
      invoice_no: 'INV-2026-100',
      grand_total: '45,000.00',
      due_date: '2026-07-01',
      payment_url: 'https://invoix.app/pay/tok_123'
    });

    assert.ok(rendered.includes('Rajesh Textiles'));
    assert.ok(rendered.includes('INV-2026-100'));
    assert.ok(rendered.includes('₹45,000.00'));
    assert.ok(rendered.includes('https://invoix.app/pay/tok_123'));
  });

  await t.test('quiet hours enforce no messages during restricted window', () => {
    // 2:00 AM is in quiet hours
    assert.equal(isQuietHours('2026-06-20T02:00:00'), true);
    // 10:30 PM (22:30) is in quiet hours
    assert.equal(isQuietHours('2026-06-20T22:30:00'), true);
    // 2:00 PM (14:00) is outside quiet hours
    assert.equal(isQuietHours('2026-06-20T14:00:00'), false);
    // 10:00 AM is outside quiet hours
    assert.equal(isQuietHours('2026-06-20T10:00:00'), false);
  });

  await t.test('message dispatch logs to message_log table', async () => {
    const db = await createInMemoryDb();

    // 1. Dispatch permitted during daytime (14:00)
    const result = sendMessage(db, {
      companyId: 1,
      channel: 'whatsapp',
      recipient: '+919876543210',
      template: 'payment_receipt',
      vars: {
        customer_name: 'Vikram',
        receipt_no: 'RCP-2026-001',
        amount: '12,500.00',
        payment_ref: 'HDFC-IMPS-8989'
      },
      enforceQuietHours: true,
      currentTime: '2026-06-20T14:00:00'
    });

    assert.equal(result.success, true);
    assert.ok(result.messageId > 0);

    // Verify row in message_log table
    const logRow = db.prepare('SELECT * FROM message_log WHERE id = ?').get(result.messageId);
    assert.equal(logRow.channel, 'whatsapp');
    assert.equal(logRow.recipient, '+919876543210');
    assert.equal(logRow.template, 'payment_receipt');
    assert.equal(logRow.status, 'SENT');

    // 2. Dispatch rejected during quiet hours (23:00)
    assert.throws(
      () => {
        sendMessage(db, {
          companyId: 1,
          channel: 'sms',
          recipient: '+919876543210',
          template: 'payment_reminder',
          vars: { customer_name: 'Vikram', invoice_no: 'INV-1', overdue_days: 5, amount_due: '100', payment_url: 'url' },
          enforceQuietHours: true,
          currentTime: '2026-06-20T23:00:00'
        });
      },
      /E_QUIET_HOURS/
    );

    // Verify rejected log row
    const rejectedLog = db.prepare('SELECT status, error FROM message_log WHERE status = "REJECTED_QUIET_HOURS"').get();
    assert.ok(rejectedLog, 'Quiet hours rejection must be logged in message_log');
    assert.ok(rejectedLog.error.includes('quiet hours'));

    // 3. A dispatch without a delivery provider must never claim SENT.
    const simulated = sendMessage(db, {
      companyId: 1,
      channel: 'whatsapp',
      recipient: '+919876543210',
      template: 'payment_receipt',
      vars: { customer_name: 'Vikram', receipt_no: 'RCP-2', amount: '10.00', payment_ref: 'X' },
      enforceQuietHours: true,
      currentTime: '2026-06-20T14:00:00',
      simulate: true,
    });
    assert.equal(simulated.simulated, true);
    assert.equal(simulated.status, 'SIMULATED');
    assert.match(simulated.providerRef, /^SIM-/);
    const simRow = db.prepare('SELECT status FROM message_log WHERE id = ?').get(simulated.messageId);
    assert.equal(simRow.status, 'SIMULATED');
  });
});
