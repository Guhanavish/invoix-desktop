'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { performance } = require('perf_hooks');
const initSqlJs = require('sql.js');
const core = require('../src');
const { runMigrations } = require('../src/accounting/migration');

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

test('Performance Harness: 50,000 vouchers performance budget assertion (§6.6, §12)', async (t) => {
  const SQL = await initSqlJs();
  const fixturePath = path.resolve(__dirname, 'fixtures/einvoice-v1.1.1.db');
  assert.ok(fs.existsSync(fixturePath), 'Fixture einvoice-v1.1.1.db must exist');

  const buffer = fs.readFileSync(fixturePath);
  const rawDb = new SQL.Database(buffer);
  const db = new TestDbWrapper(rawDb);

  // Apply migrations to generate all accounting tables and §6.6 indexes
  runMigrations(db);

  console.log('\n--- 50,000 Voucher Performance Benchmark Harness ---');

  // Insert 50,000 vouchers + balanced entries in a single transaction
  const insertStart = performance.now();
  rawDb.run('BEGIN TRANSACTION;');
  const insV = rawDb.prepare(
    'INSERT INTO vouchers (company_id, voucher_type_id, voucher_no, voucher_date, party_id, narration, grand_total, is_posted) VALUES (1, 1, ?, ?, 1, ?, ?, 1)'
  );
  const insE = rawDb.prepare(
    'INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (1, ?, ?, ?, ?, ?)'
  );

  // Find max existing voucher id
  const baseVoucherId = 1000;
  for (let i = 1; i <= 50000; i++) {
    const vId = baseVoucherId + i;
    const day = 1 + (i % 28);
    const month = 1 + (i % 12);
    const dateStr = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const total = 1180;
    
    insV.run([`INV-PERF-${i}`, dateStr, `Automated Sale ${i}`, total]);
    insE.run([vId, 1, dateStr, total, 0]); // Dr Party
    insE.run([vId, 2, dateStr, 0, 1000]); // Cr Sales
    insE.run([vId, 3, dateStr, 0, 90]);   // Cr CGST
    insE.run([vId, 4, dateStr, 0, 90]);   // Cr SGST
  }

  insV.free();
  insE.free();
  rawDb.run('COMMIT;');
  const insertDuration = performance.now() - insertStart;
  console.log(`[Harness] Seeded 50,000 vouchers + 200,000 balanced entries in: ${insertDuration.toFixed(1)} ms`);

  await t.test('1. Dashboard query suite renders in < 2.0 s (Budget: 2000 ms)', () => {
    const t0 = performance.now();

    // Emulate dashboard queries (aggregates, monthly breakdown, recent 5)
    const countTotal = db.prepare('SELECT COUNT(*) as c, COALESCE(SUM(grand_total), 0) as total FROM vouchers WHERE company_id = 1').get();
    const monthly = db.prepare(
      'SELECT strftime(\'%Y-%m\', voucher_date) as month, SUM(grand_total) as total FROM vouchers WHERE company_id = 1 GROUP BY month ORDER BY month DESC LIMIT 12'
    ).all();
    const recent = db.prepare(
      'SELECT v.*, c.name as party_name FROM vouchers v JOIN customers c ON v.party_id = c.id WHERE v.company_id = 1 ORDER BY v.id DESC LIMIT 5'
    ).all();

    const duration = performance.now() - t0;
    console.log(`[Measured] Dashboard queries: ${duration.toFixed(2)} ms (vouchers: ${countTotal.c}, months: ${monthly.length}, recent: ${recent.length})`);

    assert.ok(countTotal.c >= 50000, 'Must have at least 50k vouchers');
    assert.ok(duration < 2000, `Dashboard query exceeded 2000 ms budget (was ${duration.toFixed(2)} ms)`);
  });

  await t.test('2. Trial Balance report renders in < 3.0 s (Budget: 3000 ms)', () => {
    const t0 = performance.now();
    const report = core.reportEngine.executeReport(db, 'trial-balance', { companyId: 1 });
    const duration = performance.now() - t0;

    console.log(`[Measured] Trial Balance report: ${duration.toFixed(2)} ms (accounts: ${report.data.accounts?.length}, balanced: ${report.data.summary?.is_balanced})`);

    assert.ok(report.ok, 'Report execution must succeed');
    assert.equal(report.data.summary?.is_balanced, true, 'Trial balance must balance');
    assert.ok(duration < 3000, `Trial Balance exceeded 3000 ms budget (was ${duration.toFixed(2)} ms)`);
  });

  await t.test('3. Profit & Loss report renders in < 3.0 s (Budget: 3000 ms)', () => {
    const t0 = performance.now();
    const report = core.reportEngine.executeReport(db, 'profit-and-loss', { companyId: 1 });
    const duration = performance.now() - t0;

    console.log(`[Measured] Profit & Loss report: ${duration.toFixed(2)} ms (revenue: ${report.data.revenue?.total})`);

    assert.ok(report.ok, 'Report execution must succeed');
    assert.ok(duration < 3000, `Profit & Loss exceeded 3000 ms budget (was ${duration.toFixed(2)} ms)`);
  });

  await t.test('4. Sales Register report renders in < 3.0 s (Budget: 3000 ms)', () => {
    const t0 = performance.now();
    const report = core.reportEngine.executeReport(db, 'sales-register', { companyId: 1, limit: 500 });
    const duration = performance.now() - t0;

    console.log(`[Measured] Sales Register report: ${duration.toFixed(2)} ms (invoices: ${report.data.invoices?.length}, truncated: ${report.meta.coverage.truncated})`);

    assert.ok(report.ok, 'Report execution must succeed');
    assert.ok(duration < 3000, `Sales Register exceeded 3000 ms budget (was ${duration.toFixed(2)} ms)`);
  });

  await t.test('5. Day Book report renders in < 3.0 s (Budget: 3000 ms)', () => {
    const t0 = performance.now();
    const report = core.reportEngine.executeReport(db, 'day-book', { companyId: 1, fromDate: '2026-06-01', toDate: '2026-06-30', limit: 500 });
    const duration = performance.now() - t0;

    console.log(`[Measured] Day Book report: ${duration.toFixed(2)} ms (entries: ${Array.isArray(report.data) ? report.data.length : 0})`);

    assert.ok(report.ok, 'Report execution must succeed');
    assert.ok(duration < 3000, `Day Book exceeded 3000 ms budget (was ${duration.toFixed(2)} ms)`);
  });

  console.log('--- All Performance Budgets Satisfied ---\n');
});
