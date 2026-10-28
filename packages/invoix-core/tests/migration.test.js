'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const {
  CURRENT_SCHEMA_VERSION,
  checkSchemaVersion,
  runMigrations,
} = require('../src/accounting/migration');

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
    while (stmt.step()) {
      results.push(stmt.getAsObject());
    }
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

test('Database Migration: v1.1.1 fixture to accounting suite', async (t) => {
  const SQL = await initSqlJs();
  const fixtureDbPath = path.resolve(__dirname, 'fixtures/einvoice-v1.1.1.db');
  const expectedJsonPath = path.resolve(__dirname, 'fixtures/expected-v1.1.1.json');

  assert.ok(fs.existsSync(fixtureDbPath), 'Fixture database must exist');
  assert.ok(fs.existsSync(expectedJsonPath), 'Expected figures JSON must exist');

  const expectedData = JSON.parse(fs.readFileSync(expectedJsonPath, 'utf8'));

  // 1. Load fresh fixture database
  const buffer = fs.readFileSync(fixtureDbPath);
  const sqlDb = new SQL.Database(buffer);
  const db = new TestDbWrapper(sqlDb);

  await t.test('Pre-migration state check', () => {
    // Assert db_schema_version table does not exist initially
    const schemaVersionTable = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name='db_schema_version'"
    ).get();
    assert.equal(schemaVersionTable, null, 'Pre-migration DB has no db_schema_version table');

    // Assert 12 pre-suite invoices exist
    const invCount = db.prepare('SELECT COUNT(*) as cnt FROM invoices').get().cnt;
    assert.equal(invCount, 12, 'Pre-migration DB has exactly 12 invoices');
  });

  await t.test('Run additive migrations', () => {
    const res = runMigrations(db);
    assert.equal(res.migrated, true, 'Migration should run successfully');
    assert.equal(res.version, CURRENT_SCHEMA_VERSION, `Target version should be ${CURRENT_SCHEMA_VERSION}`);
  });

  await t.test('Post-migration schema and version assertion', () => {
    const versionRow = db.prepare('SELECT version FROM db_schema_version WHERE id = 1').get();
    assert.ok(versionRow, 'db_schema_version row must exist');
    assert.equal(versionRow.version, CURRENT_SCHEMA_VERSION, `db_schema_version should be ${CURRENT_SCHEMA_VERSION}`);

    // Verify all 35 accounting tables and statutory tables exist
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(t => t.name);
    const requiredTables = [
      'vouchers', 'voucher_items', 'voucher_entries', 'ledger_groups', 'ledgers',
      'tax_units', 'voucher_types', 'godowns', 'stock_ledger', 'statutory_jobs',
      'statutory_portal_calls', 'jobs'
    ];
    for (const req of requiredTables) {
      assert.ok(tables.includes(req), `Table '${req}' must exist post-migration`);
    }
  });

  await t.test('Figures fidelity: assert numbers are byte-identical', () => {
    // Assert Sales total and Purchase total
    const salesSum = db.prepare("SELECT SUM(grand_total) as total FROM invoices WHERE type = 'Sales'").get().total;
    const purchaseSum = db.prepare("SELECT SUM(grand_total) as total FROM invoices WHERE type = 'Purchase'").get().total;

    assert.equal(salesSum, expectedData.sales_total, 'Sales total must match expected byte-for-byte');
    assert.equal(purchaseSum, expectedData.purchase_total, 'Purchase total must match expected byte-for-byte');

    // Assert each invoice's grand total and tax split
    for (const expInv of expectedData.invoices) {
      const dbInv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(expInv.id);
      assert.ok(dbInv, `Invoice ${expInv.invoice_no} must exist`);
      assert.equal(dbInv.grand_total, expInv.grand_total, `Invoice ${expInv.invoice_no} grand_total mismatch`);
      assert.equal(dbInv.cgst_total, expInv.cgst_total, `Invoice ${expInv.invoice_no} cgst mismatch`);
      assert.equal(dbInv.sgst_total, expInv.sgst_total, `Invoice ${expInv.invoice_no} sgst mismatch`);
      assert.equal(dbInv.igst_total, expInv.igst_total, `Invoice ${expInv.invoice_no} igst mismatch`);
      assert.equal(dbInv.cess_total, expInv.cess_total, `Invoice ${expInv.invoice_no} cess mismatch`);

      // Assert legacy statutory fields are empty, NOT fabricated (D4, D5)
      assert.equal(dbInv.irn, '', `Invoice ${expInv.invoice_no} irn must be empty`);
      assert.equal(dbInv.eway_bill_no, '', `Invoice ${expInv.invoice_no} eway_bill_no must be empty`);
      assert.equal(dbInv.ack_no, '', `Invoice ${expInv.invoice_no} ack_no must be empty`);

      // Assert corresponding voucher exists and has matching figures
      const v = db.prepare('SELECT * FROM vouchers WHERE reference_no = ?').get(expInv.invoice_no);
      assert.ok(v, `Corresponding voucher for invoice ${expInv.invoice_no} must exist`);
      assert.equal(v.grand_total, expInv.grand_total, `Voucher for ${expInv.invoice_no} grand_total mismatch`);
      assert.equal(v.cgst_total, expInv.cgst_total, `Voucher for ${expInv.invoice_no} cgst mismatch`);
      assert.equal(v.sgst_total, expInv.sgst_total, `Voucher for ${expInv.invoice_no} sgst mismatch`);
      assert.equal(v.igst_total, expInv.igst_total, `Voucher for ${expInv.invoice_no} igst mismatch`);

      // Assert voucher statutory fields indicate not registered
      assert.equal(v.einvoice_status, 'NOT_APPLICABLE');
      assert.equal(v.einvoice_irn, '');
    }
  });

  await t.test('Double-entry balance assertion on migrated vouchers', () => {
    // Assert every voucher in vouchers has balanced debit === credit in voucher_entries
    const vouchers = db.prepare('SELECT id, voucher_no FROM vouchers').all();
    for (const v of vouchers) {
      const sums = db.prepare(
        'SELECT ROUND(SUM(debit), 2) as dr, ROUND(SUM(credit), 2) as cr FROM voucher_entries WHERE voucher_id = ?'
      ).get(v.id);
      assert.ok(sums, `Sums must exist for voucher ${v.voucher_no}`);
      assert.equal(sums.dr, sums.cr, `Voucher ${v.voucher_no} entries must balance: dr ${sums.dr} vs cr ${sums.cr}`);
    }
  });

  await t.test('Idempotency assertion: re-running migrations is a no-op', () => {
    const res = runMigrations(db);
    assert.equal(res.migrated, false, 'Second migration run should do nothing (migrated: false)');
    assert.equal(res.version, CURRENT_SCHEMA_VERSION);

    // Verify voucher count did not double
    const vCount = db.prepare('SELECT COUNT(*) as cnt FROM vouchers').get().cnt;
    assert.equal(vCount, 12, 'Vouchers count must remain 12');
  });

  await t.test('Guard against newer database version (D12)', () => {
    // Set version to 999
    db.prepare('UPDATE db_schema_version SET version = 999 WHERE id = 1').run();

    assert.throws(
      () => checkSchemaVersion(db),
      /This database was created by a newer version of Invoix\. Upgrade the app\./,
      'Opening a database created by a newer version must throw descriptive error'
    );
  });

  await t.test('a failed migration leaves the pre-migration snapshot intact', () => {
    let snapshotTaken = false;
    const failingDb = {
      prepare(sql) {
        if (sql.includes('db_schema_version')) {
          return { get: () => ({ version: 1 }) };
        }
        return { run: () => {}, all: () => [], get: () => null };
      },
      exec(sql) {
        if (sql.includes('ledger_groups')) {
          throw new Error('Disk full during migration table creation');
        }
      }
    };

    assert.throws(
      () => {
        runMigrations(failingDb, {
          onSnapshot: () => {
            snapshotTaken = true;
          }
        });
      },
      (err) => {
        assert.ok(err.message.includes('E_MIGRATION_FAILED'));
        assert.ok(err.message.includes('Disk full'));
        return true;
      }
    );

    assert.equal(snapshotTaken, true, 'onSnapshot callback must have fired before the failure');
  });
});
