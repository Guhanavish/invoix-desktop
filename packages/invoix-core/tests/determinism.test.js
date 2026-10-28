'use strict';

/**
 * Determinism guarantees.
 *
 * Two rules are enforced here:
 *
 *  1. Given the SAME data, the SAME rule set and an explicit reporting date, a
 *     report's output must not depend on the wall clock. Two runs on different
 *     days, with different frozen clocks, must produce byte-identical output.
 *
 *  2. The report engine must not read the system clock directly. Every wall-clock
 *     read must go through the injectable clock in util/clock.js. A stray
 *     `new Date()` in a report silently reintroduces the "fails at midnight" bug.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const core = require('../src');
const { runMigrations } = require('../src/accounting/migration');

const FIXTURE = path.join(__dirname, 'fixtures', 'einvoice-v1.1.1.db');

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

function freshDb() {
  const SQL = initSqlJsSync;
  const sqlDb = new SQL.Database(new Uint8Array(fs.readFileSync(FIXTURE)));
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);
  return db;
}

let SQLPromise = null;
async function initSqlJsSync() {
  if (!SQLPromise) SQLPromise = initSqlJs();
  return SQLPromise;
}

async function buildDb() {
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database(new Uint8Array(fs.readFileSync(FIXTURE)));
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);
  return db;
}

test('Determinism: reports do not depend on the wall clock', async (t) => {
  const db = await buildDb();

  await t.test('1. An explicit asOnDate makes every report clock-independent', () => {
    const REPORTS = core.reportEngine.listReports();
    const base = { companyId: 1, ledgerId: 3, omitTimestamp: true, asOnDate: '2026-10-20' };

    const outputs = [];
    for (const day of ['2026-01-01', '2026-10-20', '2027-06-30']) {
      core.setClock(() => new Date(day + 'T00:00:00.000Z'));
      outputs.push(
        REPORTS.map((rep) => JSON.stringify(core.reportEngine.executeReport(db, rep.id, base)))
      );
    }
    core.resetClock();

    assert.equal(outputs.length, 3);
    for (let i = 0; i < REPORTS.length; i++) {
      assert.equal(
        outputs[0][i],
        outputs[1][i],
        `Report '${REPORTS[i].id}' changed when the clock moved to 2026-10-20 despite an explicit asOnDate`
      );
      assert.equal(
        outputs[1][i],
        outputs[2][i],
        `Report '${REPORTS[i].id}' changed when the clock moved to 2027-06-30 despite an explicit asOnDate`
      );
    }
  });

  await t.test('2. No module under src/ reads the system clock directly', () => {
    const root = path.join(__dirname, '../src');
    const clockFile = path.resolve(root, 'util', 'clock.js');

    const walk = (dir) => {
      const files = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...walk(full));
        else if (entry.isFile() && entry.name.endsWith('.js')) files.push(full);
      }
      return files;
    };

    const offenders = [];
    for (const file of walk(root)) {
      // clock.js is the one place allowed to construct "now".
      if (path.resolve(file) === clockFile) continue;

      const source = fs.readFileSync(file, 'utf8');
      // Strip comments so a mention inside a comment does not trip the check.
      const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      // Bare `new Date()` is a wall-clock read. `new Date(value)` parses a given
      // value and is allowed.
      const bare = code.match(/new Date\(\s*\)/g) || [];
      if (bare.length > 0) {
        offenders.push(`${path.relative(root, file)} (${bare.length})`);
      }
    }

    assert.deepEqual(
      offenders,
      [],
      `Every "now" read must go through util/clock.js. Offenders: ${offenders.join(', ') || 'none'}`
    );
  });

  await t.test('3. The injected clock is what the engine uses for "today"', () => {
    core.setClock(() => new Date('2031-07-04T00:00:00.000Z'));
    try {
      assert.equal(core.today(), '2031-07-04');
      const out = core.reportEngine.executeReport(db, 'balance-sheet', {
        companyId: 1,
        omitTimestamp: true,
      });
      assert.equal(
        out.data.as_on_date,
        '2031-07-04',
        'A report that defaults to "today" must use the injected clock'
      );
    } finally {
      core.resetClock();
    }
  });

  await t.test('4. The clock can be reset to the real system clock', () => {
    core.setClock(() => new Date('2031-07-04T00:00:00.000Z'));
    core.resetClock();
    assert.notEqual(core.today(), '2031-07-04', 'resetClock must restore the real clock');
  });
});

test('Backfilled vouchers carry the CUSTOMER id, not the ledger id', async (t) => {
  const db = await buildDb();

  await t.test('1. vouchers.party_id is always a valid customer id', () => {
    const bad = db
      .prepare(`
        SELECT v.id, v.voucher_no, v.party_id
        FROM vouchers v
        LEFT JOIN customers c ON c.id = v.party_id
        WHERE v.party_id <> 0 AND c.id IS NULL
      `)
      .all();
    assert.deepEqual(bad, [], `vouchers.party_id must reference customers.id. Offenders: ${JSON.stringify(bad)}`);
  });

  await t.test('2. voucher_entries.party_id is always a valid customer id', () => {
    const bad = db
      .prepare(`
        SELECT ve.id, ve.party_id
        FROM voucher_entries ve
        LEFT JOIN customers c ON c.id = ve.party_id
        WHERE ve.party_id <> 0 AND c.id IS NULL
      `)
      .all();
    assert.deepEqual(bad, [], `voucher_entries.party_id must reference customers.id. Offenders: ${JSON.stringify(bad)}`);
  });

  await t.test('3. The party line of a voucher resolves to its customer', () => {
    const rows = db
      .prepare(`
        SELECT v.voucher_no, v.party_id AS voucher_party, l.party_id AS ledger_party
        FROM vouchers v
        JOIN voucher_entries ve ON ve.voucher_id = v.id AND ve.party_id <> 0
        JOIN ledgers l ON l.id = ve.ledger_id
        LIMIT 20
      `)
      .all();
    assert.ok(rows.length > 0, 'the fixture must produce party-keyed voucher entries');
    for (const r of rows) {
      assert.equal(
        r.voucher_party,
        r.ledger_party,
        `voucher ${r.voucher_no}: party_id (${r.voucher_party}) must equal the party of its ledger (${r.ledger_party})`
      );
    }
  });

  await t.test('4. Outstanding resolves a real oldest-unpaid date (not "today")', () => {
    const out = core.reportEngine.executeReport(db, 'outstanding', {
      companyId: 1,
      omitTimestamp: true,
      asOnDate: '2026-10-20',
    });
    assert.ok(out.data.parties.length > 0, 'outstanding must return parties');

    // Every party must have a genuine oldest-unpaid date taken from the data,
    // and it must be strictly earlier than the reporting date. A party with no
    // vouchers would otherwise be stamped with the cut-off date.
    for (const p of out.data.parties) {
      assert.ok(
        /^\d{4}-\d{2}-\d{2}$/.test(p.oldest_unpaid_date),
        `party ${p.party_name}: oldest_unpaid_date must be a date`
      );
      assert.ok(
        p.oldest_unpaid_date < '2026-10-20',
        `party ${p.party_name}: oldest_unpaid_date (${p.oldest_unpaid_date}) must come from the ledger, not from the reporting date`
      );
    }
  });

  await t.test('5. Every backfilled voucher carries its line items', () => {
    // A lost voucher id writes voucher_items against voucher_id = 0, which
    // silently empties the GSTR-1 line items, the HSN summary and every party
    // balance. Nothing throws, so only an explicit assertion catches it.
    const orphans = db
      .prepare('SELECT COUNT(*) c FROM voucher_items WHERE voucher_id = 0')
      .get();
    assert.equal(
      Number(orphans.c),
      0,
      'voucher_items must reference a real voucher (no voucher_id = 0 rows)'
    );

    const itemsPerVoucher = db
      .prepare(
        `SELECT v.voucher_no, COUNT(vi.id) c
         FROM vouchers v LEFT JOIN voucher_items vi ON vi.voucher_id = v.id
         GROUP BY v.id`
      )
      .all();
    for (const v of itemsPerVoucher) {
      assert.ok(
        Number(v.c) > 0,
        `voucher ${v.voucher_no} has no line items — its items were written against the wrong voucher id`
      );
    }
  });

  await t.test('6. GSTR-1 carries line items and an HSN summary', () => {
    const out = core.reportEngine.executeReport(db, 'gstr1', {
      companyId: 1,
      omitTimestamp: true,
      from: '2000-01-01',
      to: '2999-12-31',
    });
    const d = out.data;
    assert.ok(Array.isArray(d.b2b) && d.b2b.length > 0, 'GSTR-1 must have B2B invoices');

    let itemCount = 0;
    for (const party of d.b2b) {
      for (const inv of party.inv || []) {
        assert.ok(
          Array.isArray(inv.itms) && inv.itms.length > 0,
          `GSTR-1 invoice ${inv.inum} has no line items — the portal rejects a B2B invoice without them`
        );
        itemCount += inv.itms.length;
      }
    }
    assert.ok(itemCount > 0, 'GSTR-1 must carry line items');

    const hsn = d.hsn && (d.hsn.data || d.hsn);
    assert.ok(
      Array.isArray(hsn) && hsn.length > 0,
      'GSTR-1 must carry an HSN summary — it is mandatory for B2B'
    );
  });
});
