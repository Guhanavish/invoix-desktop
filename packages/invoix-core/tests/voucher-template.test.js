'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const initSqlJs = require('sql.js');
const { runMigrations } = require('../src/accounting/migration');
const core = require('../src');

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

async function createTemplateDb() {
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database();
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);
  return db;
}

test('Voucher Templates & TSV Clipboard Suite (§Wave 1 Item 21)', async (t) => {
  await t.test('a template produces a valid balanced voucher', async () => {
    const db = await createTemplateDb();

    // 1. Save template for monthly consultancy fee
    const templatePayload = {
      party_id: 1,
      narration: 'Monthly Retainer Consultancy Fee',
      items: [
        { description: 'Cloud Architecture Retainer', hsn_code: '998313', quantity: 1, rate: 50000, gst_rate: 18 }
      ],
      ledgers: { sales: 101, receivable: 201, output_cgst: 401, output_sgst: 402 }
    };

    const saved = core.saveVoucherTemplate(db, 1, {
      name: 'Monthly Retainer Template',
      voucherTypeId: 1,
      payload: templatePayload
    });

    assert.ok(saved.id > 0);
    assert.equal(saved.name, 'Monthly Retainer Template');

    // 2. Retrieve template and verify payload
    const retrieved = core.getVoucherTemplate(db, 1, saved.id);
    assert.ok(retrieved);
    assert.equal(retrieved.payload.narration, 'Monthly Retainer Consultancy Fee');
    assert.equal(retrieved.payload.items.length, 1);

    // 3. Post voucher using template payload
    const voucherModel = {
      id: 99,
      company_id: 1,
      type: 'SALES',
      voucher_no: 'INV-TEMP-001',
      voucher_date: '2026-06-01',
      party_id: retrieved.payload.party_id,
      narration: retrieved.payload.narration,
      place_of_supply: '27'
    };

    const context = {
      taxUnitStateCode: '27',
      ledgers: retrieved.payload.ledgers
    };

    const postResult = core.postVoucher(voucherModel, retrieved.payload.items, context);
    assert.ok(postResult.entries.length >= 2);

    const totalDr = postResult.entries.reduce((s, e) => s + e.debit, 0);
    const totalCr = postResult.entries.reduce((s, e) => s + e.credit, 0);
    assert.equal(totalDr, 59000);
    assert.equal(totalCr, 59000);
    assert.equal(totalDr - totalCr, 0);
  });

  await t.test('TSV clipboard parsing produces valid items', () => {
    // Simulated TSV clipboard from Excel with 3 rows
    const excelTsv = `Description\tHSN\tQuantity\tRate\tDiscount\tGST\n` +
      `Aluminium Extrusion Section 6063\t7604\t15\t450\t5\t18\n` +
      `Stainless Steel Fasteners M8\t7318\t100\t12.50\t0\t18\n` +
      `EPDM Rubber Gasket Strip\t4016\t50\t85\t10\t18`;

    const items = core.parseTsvLines(excelTsv);
    assert.equal(items.length, 3, 'Should parse exactly 3 items');

    assert.equal(items[0].description, 'Aluminium Extrusion Section 6063');
    assert.equal(items[0].hsn_code, '7604');
    assert.equal(items[0].quantity, 15);
    assert.equal(items[0].rate, 450);
    assert.equal(items[0].discount_percent, 5);
    assert.equal(items[0].gst_rate, 18);

    assert.equal(items[1].description, 'Stainless Steel Fasteners M8');
    assert.equal(items[1].quantity, 100);
    assert.equal(items[1].rate, 12.50);

    assert.equal(items[2].description, 'EPDM Rubber Gasket Strip');
    assert.equal(items[2].quantity, 50);
    assert.equal(items[2].rate, 85);
    assert.equal(items[2].discount_percent, 10);
  });
});
