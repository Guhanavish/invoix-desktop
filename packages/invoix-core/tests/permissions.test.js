'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const initSqlJs = require('sql.js');
const { runMigrations } = require('../src/accounting/migration');
const {
  ROLES,
  DEFAULT_PERMISSIONS,
  hasPermission,
  assertPermission,
  getRolePermissions
} = require('../src/accounting/permissions');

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

test('Roles and Permissions Matrix Suite (§Wave 4, Item 36)', async (t) => {
  await t.test('a Sales user cannot post a Payment voucher', () => {
    // Sales role permissions
    const salesCanCreateInvoice = hasPermission(ROLES.SALES, 'invoices.write');
    const salesCanReadCustomers = hasPermission(ROLES.SALES, 'customers.read');
    const salesCanPostVoucher = hasPermission(ROLES.SALES, 'vouchers.write');

    assert.equal(salesCanCreateInvoice, true, 'Sales user can write invoices');
    assert.equal(salesCanReadCustomers, true, 'Sales user can read customers');
    assert.equal(salesCanPostVoucher, false, 'Sales user CANNOT write vouchers (post payment)');

    assert.throws(
      () => {
        assertPermission(ROLES.SALES, 'vouchers.write');
      },
      /E_FORBIDDEN/,
      'assertPermission must throw E_FORBIDDEN on unauthorized action'
    );
  });

  await t.test('an Auditor can read reports and audit trail but cannot write vouchers', () => {
    assert.equal(hasPermission(ROLES.AUDITOR, 'reports.read'), true);
    assert.equal(hasPermission(ROLES.AUDITOR, 'audit.read'), true);
    assert.equal(hasPermission(ROLES.AUDITOR, 'vouchers.read'), true);

    // Auditor cannot write anything
    assert.equal(hasPermission(ROLES.AUDITOR, 'vouchers.write'), false);
    assert.equal(hasPermission(ROLES.AUDITOR, 'invoices.write'), false);
    assert.equal(hasPermission(ROLES.AUDITOR, 'masters.write'), false);
  });

  await t.test('the desktop and the web enforce the same matrix', async () => {
    const db = await createInMemoryDb();

    // Verify seeded role permissions match the canonical DEFAULT_PERMISSIONS
    for (const [role, expectedPerms] of Object.entries(DEFAULT_PERMISSIONS)) {
      const dbPerms = getRolePermissions(db, role);
      assert.ok(dbPerms.length > 0, `Role '${role}' must have permissions in DB`);

      for (const p of expectedPerms) {
        assert.ok(
          dbPerms.includes(p) || (role === ROLES.OWNER && dbPerms.includes('*')),
          `Role '${role}' in database must contain permission '${p}'`
        );
      }
    }
  });
});
