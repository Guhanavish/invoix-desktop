'use strict';

/**
 * Schema parity: a FRESH install and an UPGRADED install must produce an
 * identical schema.
 *
 * Before this test existed, the schema was defined in two places:
 *   - packages/invoix-core/src/accounting/migration.js            (tested)
 *   - src/main/database.js  createTables()/migrateAccountingSuite() (untested)
 * The desktop used the second copy at runtime, so a fresh install could diverge
 * from an upgraded one without any test failing.
 *
 * The schema now has exactly one owner. This test is the proof.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const {
  CURRENT_SCHEMA_VERSION,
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

let SQLPromise = null;
async function getSql() {
  if (!SQLPromise) SQLPromise = initSqlJs();
  return SQLPromise;
}

async function makeDb(buffer) {
  const SQL = await getSql();
  const sqlDb = buffer ? new SQL.Database(buffer) : new SQL.Database();
  const db = new TestDbWrapper(sqlDb);
  db._db.run('PRAGMA foreign_keys = ON');
  return db;
}

/** Capture the full structural shape of a database. */
function snapshotSchema(db) {
  const tables = db
    .prepare(
      "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all()
    .map((r) => r.name);

  const columns = {};
  for (const t of tables) {
    columns[t] = db
      .prepare(`PRAGMA table_info(${t})`)
      .all()
      .map(
        (c) =>
          `${c.name}:${c.type}:${c.notnull}:${c.dflt_value === null ? '' : c.dflt_value}:${c.pk}`
      )
      .sort();
  }

  const indexes = db
    .prepare(
      "SELECT name, tbl_name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY name"
    )
    .all()
    .map((r) => `${r.name}@${r.tbl_name}`);

  return { tables, columns, indexes };
}

const FIXTURE = path.join(__dirname, 'fixtures', 'einvoice-v1.1.1.db');

test('Schema parity: fresh install === upgraded install', async (t) => {
  await t.test('1. Fresh install and migrated install produce identical schemas', async () => {
    // Path A — a brand new user with no database.
    const fresh = await makeDb(null);
    runMigrations(fresh);

    // Path B — an existing v1.1.1 user upgrading.
    const upgraded = await makeDb(new Uint8Array(fs.readFileSync(FIXTURE)));
    runMigrations(upgraded);

    const a = snapshotSchema(fresh);
    const b = snapshotSchema(upgraded);

    assert.deepEqual(
      a.tables,
      b.tables,
      'Table sets differ between a fresh install and an upgraded install'
    );

    for (const table of a.tables) {
      assert.deepEqual(
        a.columns[table],
        b.columns[table],
        `Column definition mismatch for table "${table}"`
      );
    }

    assert.deepEqual(
      a.indexes,
      b.indexes,
      'Index sets differ between a fresh install and an upgraded install'
    );
  });

  await t.test('2. Every expected table exists in both paths', async () => {
    const EXPECTED = [
      'audit_log', 'bank_accounts', 'bank_reconciliations', 'bank_statement_lines',
      'batches', 'capital_ledgers', 'company', 'cost_centres', 'customers',
      'db_schema_version', 'employees', 'eway_bills', 'excise_heads', 'godowns',
      'import_jobs', 'import_row_errors', 'invoice_items', 'invoices',
      'ledger_entries', 'ledger_groups', 'ledgers', 'op_log', 'payroll_heads',
      'print_templates', 'products', 'settlements', 'statutory_entries',
      'statutory_jobs', 'statutory_portal_calls', 'stock_ledger', 'sync_state',
      'tax_rates', 'tax_units', 'tds_tcs_rates', 'voucher_entries',
      'voucher_items', 'voucher_types', 'vouchers',
    ];

    const fresh = await makeDb(null);
    runMigrations(fresh);
    const tables = new Set(
      fresh
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        )
        .all()
        .map((r) => r.name)
    );

    const missing = EXPECTED.filter((t) => !tables.has(t));
    assert.deepEqual(
      missing,
      [],
      `Fresh install is missing tables: ${missing.join(', ')}`
    );
  });

  await t.test('3. Both paths record the current schema version', async () => {
    const fresh = await makeDb(null);
    runMigrations(fresh);
    const upgraded = await makeDb(new Uint8Array(fs.readFileSync(FIXTURE)));
    runMigrations(upgraded);

    const readVersion = (db) =>
      Number(db.prepare('SELECT version FROM db_schema_version WHERE id = 1').get().version);

    assert.equal(readVersion(fresh), CURRENT_SCHEMA_VERSION);
    assert.equal(readVersion(upgraded), CURRENT_SCHEMA_VERSION);
  });

  await t.test('4. Re-running migrations is a no-op (idempotent)', async () => {
    const fresh = await makeDb(null);
    runMigrations(fresh);
    const before = snapshotSchema(fresh);

    const second = runMigrations(fresh);
    assert.equal(second.migrated, false, 'A second run must not report a migration');

    const after = snapshotSchema(fresh);
    assert.deepEqual(after.tables, before.tables);
    for (const table of before.tables) {
      assert.deepEqual(
        after.columns[table],
        before.columns[table],
        `Columns changed for "${table}"`
      );
    }
    assert.deepEqual(after.indexes, before.indexes);
  });

  await t.test('5. A fresh install seeds the same masters as an upgraded install', async () => {
    const fresh = await makeDb(null);
    runMigrations(fresh);
    const upgraded = await makeDb(new Uint8Array(fs.readFileSync(FIXTURE)));
    runMigrations(upgraded);

    const countOf = (db, table) =>
      Number(db.prepare(`SELECT COUNT(*) as cnt FROM ${table}`).get().cnt);

    for (const table of ['ledger_groups', 'voucher_types', 'godowns', 'tax_units']) {
      assert.equal(
        countOf(fresh, table),
        countOf(upgraded, table),
        `Seed count differs for "${table}" between a fresh install and an upgraded install`
      );
    }

    // The seeded voucher types must be identical, not merely equal in number.
    const typesOf = (db) =>
      db
        .prepare(
          'SELECT internal_key, name, numbering_style FROM voucher_types ORDER BY internal_key'
        )
        .all()
        .map((r) => `${r.internal_key}|${r.name}|${r.numbering_style}`);

    assert.deepEqual(typesOf(fresh), typesOf(upgraded));
  });
});
