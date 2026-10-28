'use strict';

/**
 * Regenerate the golden report snapshots.
 *
 * Usage:
 *   node packages/invoix-core/tests/regenerate-golden.js            # rewrite the goldens
 *   node packages/invoix-core/tests/regenerate-golden.js --check    # report which would change
 *
 * The clock is pinned to GOLDEN_TODAY so the snapshots are stable forever and
 * do not need re-recording every midnight.
 */

const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const core = require('../src');
const { runMigrations } = require('../src/accounting/migration');

/** The frozen "today" every golden snapshot is recorded against. */
const GOLDEN_TODAY = '2026-10-20';

const FIXTURE = path.join(__dirname, 'fixtures', 'einvoice-v1.1.1.db');
const GOLDEN_DIR = path.join(__dirname, 'golden');

class TestStatement {
  constructor(db, sql) { this._db = db; this._sql = sql; }
  run(...params) {
    const stmt = this._db.prepare(this._sql);
    stmt.bind(params); stmt.step(); stmt.free();
    const result = this._db.exec('SELECT last_insert_rowid() as id');
    return { lastInsertRowid: result[0]?.values[0]?.[0] || 0 };
  }
  get(...params) {
    const stmt = this._db.prepare(this._sql); stmt.bind(params);
    if (stmt.step()) { const res = stmt.getAsObject(); stmt.free(); return res; }
    stmt.free(); return null;
  }
  all(...params) {
    const stmt = this._db.prepare(this._sql); stmt.bind(params);
    const results = []; while (stmt.step()) results.push(stmt.getAsObject()); stmt.free(); return results;
  }
}
class TestDbWrapper {
  constructor(sqlDb) { this._db = sqlDb; }
  prepare(sql) { return new TestStatement(this._db, sql); }
  exec(sql) { this._db.run(sql); }
}

(async () => {
  const checkOnly = process.argv.includes('--check');
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database(fs.readFileSync(FIXTURE));
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);

  core.setClock(() => new Date(`${GOLDEN_TODAY}T00:00:00.000Z`));
  const reports = core.reportEngine.listReports();
  let changed = 0;

  for (const rep of reports) {
    const result = core.reportEngine.executeReport(db, rep.id, {
      companyId: 1,
      ledgerId: 3,
      omitTimestamp: true,
    });
    const target = path.join(GOLDEN_DIR, `${rep.id}.json`);
    const next = JSON.stringify(result, null, 2) + '\n';
    const current = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
    if (current === next) continue;
    changed++;
    console.log(`  ${checkOnly ? 'WOULD CHANGE' : 'updated   '}  golden/${rep.id}.json`);
    if (!checkOnly) fs.writeFileSync(target, next, 'utf8');
  }

  core.resetClock();
  console.log(`\n  ${checkOnly ? 'Would change' : 'Updated'}: ${changed} of ${reports.length} golden snapshot(s).`);
  console.log(`  Clock pinned to ${GOLDEN_TODAY}.`);
})();
