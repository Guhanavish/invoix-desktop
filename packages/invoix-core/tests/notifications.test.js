'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const initSqlJs = require('sql.js');
const { runMigrations } = require('../src/accounting/migration');
const {
  createNotification,
  listNotifications,
  markNotificationRead,
  generateSystemAlerts
} = require('../src/accounting/notifications');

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

test('In-App Notifications and Alerts Suite (§Wave 4, Item 41)', async (t) => {
  await t.test('generates system alert for overdue invoices', async () => {
    const db = await createInMemoryDb();

    // Insert an overdue invoice (due in 2025)
    db.prepare(`
      INSERT INTO invoices (
        company_id, customer_id, invoice_no, invoice_date, due_date, sub_total, grand_total, paid_amount
      ) VALUES (1, 1, 'INV-OVERDUE-01', '2025-01-01', '2025-01-15', 5000, 5900, 0)
    `).run();

    // Insert a GSTR-2A discrepancy line
    db.prepare(`
      INSERT INTO gstr2a_lines (
        company_id, period, supplier_gstin, invoice_no, match_status, variance
      ) VALUES (1, '062026', '27AABCS1429B1Z0', 'SUP-INV-88', 'VALUE_DIFF', 360)
    `).run();

    // Trigger system alert generation
    const alerts = generateSystemAlerts(db, 1);
    assert.equal(alerts.length, 2, 'Should generate alert for overdue invoice and GSTR-2A discrepancy');

    const overdueAlert = alerts.find(a => a.kind === 'OVERDUE');
    assert.ok(overdueAlert);
    assert.ok(overdueAlert.title.includes('INV-OVERDUE-01'));

    const gstr2aAlert = alerts.find(a => a.kind === 'GSTR2A_MISMATCH');
    assert.ok(gstr2aAlert);
    assert.ok(gstr2aAlert.body.includes('360'));

    // Re-running generation does not duplicate alerts
    const secondPass = generateSystemAlerts(db, 1);
    assert.equal(secondPass.length, 0, 'Alert generation must be idempotent');
  });

  await t.test('marking notification as read updates read_at', async () => {
    const db = await createInMemoryDb();

    const notif = createNotification(db, {
      companyId: 1,
      kind: 'NEW_VERSION',
      severity: 'INFO',
      title: 'Update Available',
      body: 'Invoix v1.2.0 is ready for install.'
    });

    assert.ok(notif.id > 0);

    // Verify unread list contains it
    const unread = listNotifications(db, { companyId: 1, unreadOnly: true });
    assert.equal(unread.length, 1);
    assert.equal(unread[0].id, notif.id);

    // Mark as read
    const marked = markNotificationRead(db, notif.id);
    assert.equal(marked, true);

    // Verify unread list is now empty
    const unreadAfter = listNotifications(db, { companyId: 1, unreadOnly: true });
    assert.equal(unreadAfter.length, 0);

    // Full list still has it
    const allNotifs = listNotifications(db, { companyId: 1, unreadOnly: false });
    assert.equal(allNotifs.length, 1);
    assert.ok(allNotifs[0].read_at, 'read_at must be populated');
  });
});
