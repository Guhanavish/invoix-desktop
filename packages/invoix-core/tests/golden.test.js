'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const core = require('../src');
const { runMigrations } = require('../src/accounting/migration');

/**
 * The frozen "today" every golden snapshot is recorded against.
 *
 * Without this, the suite breaks at midnight: reports that default to "today"
 * (as_on_date, oldest_unpaid_date, stock ageing) would change their output
 * every day, and CI would fail overnight for no real reason.
 *
 * MUST match GOLDEN_TODAY in regenerate-golden.js.
 */
const GOLDEN_TODAY = '2026-10-20';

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

test('Golden Report Suite: all 25 catalogue reports match byte-stable snapshots (§4.3, §6.3)', async (t) => {
  const SQL = await initSqlJs();
  const fixturePath = path.resolve(__dirname, 'fixtures/einvoice-v1.1.1.db');
  assert.ok(fs.existsSync(fixturePath), 'Fixture einvoice-v1.1.1.db must exist');

  const buffer = fs.readFileSync(fixturePath);
  const sqlDb = new SQL.Database(buffer);
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);
  core.setClock(() => new Date(GOLDEN_TODAY + 'T00:00:00.000Z'));

  const reports = core.reportEngine.listReports();
  assert.equal(reports.length, 25, 'Engine must expose exactly 25 catalogue reports');

  for (const rep of reports) {
    await t.test(`Report [${rep.id}] snapshot verification`, () => {
      const goldenFilePath = path.resolve(__dirname, `golden/${rep.id}.json`);
      assert.ok(fs.existsSync(goldenFilePath), `Golden snapshot file golden/${rep.id}.json must exist`);

      const expectedJson = JSON.parse(fs.readFileSync(goldenFilePath, 'utf8'));
      const actualResult = core.reportEngine.executeReport(db, rep.id, {
        companyId: 1,
        ledgerId: 3,
        omitTimestamp: true,
      });

      assert.deepEqual(
        actualResult,
        expectedJson,
        `Report '${rep.id}' output must match its golden snapshot byte-for-byte`
      );
    });
  }

  core.resetClock();
});

test('Report Exporters: CSV UTF-8 BOM, JSON, and XLSX compliance (§6.4)', async () => {
  const SQL = await initSqlJs();
  const fixturePath = path.resolve(__dirname, 'fixtures/einvoice-v1.1.1.db');
  const buffer = fs.readFileSync(fixturePath);
  const sqlDb = new SQL.Database(buffer);
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);

  const tb = core.reportEngine.executeReport(db, 'trial-balance', { companyId: 1, omitTimestamp: true });

  // 1. CSV export
  const csvRes = core.exportReport('trial-balance', tb, 'csv');
  assert.equal(csvRes.contentType, 'text/csv; charset=utf-8');
  assert.ok(csvRes.data.startsWith('\uFEFF'), 'CSV export must start with UTF-8 BOM');
  assert.ok(csvRes.data.includes('"Sales Account"'));

  // 2. JSON export
  const jsonRes = core.exportReport('trial-balance', tb, 'json');
  assert.equal(jsonRes.contentType, 'application/json; charset=utf-8');
  const parsed = JSON.parse(jsonRes.data);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.meta.report, 'trial-balance');

  // 3. PDF doc definition export
  const pdfRes = core.exportReport('trial-balance', tb, 'pdf');
  assert.ok(pdfRes.docDefinition.content);
  assert.ok(Array.isArray(pdfRes.docDefinition.content));
});
