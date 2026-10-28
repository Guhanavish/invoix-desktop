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

async function createTaxUnitDb() {
  const SQL = await initSqlJs();
  const sqlDb = new SQL.Database();
  const db = new TestDbWrapper(sqlDb);
  runMigrations(db);
  return db;
}

test('Multi-Tax Unit & GST State Invariants (§Wave 1 Item 24)', async (t) => {
  await t.test('IGST applies when the tax unit state differs from the place of supply', async () => {
    const db = await createTaxUnitDb();

    // Tax unit 1: Karnataka (State 29)
    const unit1 = core.createTaxUnit(db, {
      companyId: 1,
      name: 'Bengaluru Branch',
      gstin: '29ABCDE1234F1Z5',
      stateCode: 29,
      address: 'Indiranagar, Bengaluru',
      isDefault: 1,
    });
    assert.ok(unit1.id > 0);

    // Place of Supply: Maharashtra (State 27)
    const pos = '27';
    const tu = core.getTaxUnit(db, unit1.id);
    assert.equal(tu.state_code, 29);

    const docTax = core.computeDocumentTax(
      [
        {
          name: 'Consulting Services',
          quantity: 1,
          rate: 10000,
          discount_percent: 0,
          gst_rate: 18,
        },
      ],
      {
        taxUnitStateCode: tu.state_code,
        placeOfSupplyStateCode: pos,
      }
    );

    assert.equal(docTax.taxable_total, 10000);
    assert.equal(docTax.igst_total, 1800);
    assert.equal(docTax.cgst_total, 0);
    assert.equal(docTax.sgst_total, 0);
    assert.equal(docTax.grand_total, 11800);
    assert.equal(docTax.items[0].is_interstate, true);
  });

  await t.test('CGST+SGST applies when they match', async () => {
    const db = await createTaxUnitDb();

    // Tax unit 2: Maharashtra (State 27)
    const unit2 = core.createTaxUnit(db, {
      companyId: 1,
      name: 'Mumbai Office',
      gstin: '27ABCDE1234F1Z5',
      stateCode: 27,
      address: 'Nariman Point, Mumbai',
      isDefault: 0,
    });

    const tu = core.getTaxUnit(db, unit2.id);
    assert.equal(tu.state_code, 27);

    // Place of Supply: Maharashtra (State 27)
    const pos = '27';

    const docTax = core.computeDocumentTax(
      [
        {
          name: 'IT Equipment',
          quantity: 2,
          rate: 25000,
          discount_percent: 0,
          gst_rate: 18,
        },
      ],
      {
        taxUnitStateCode: tu.state_code,
        placeOfSupplyStateCode: pos,
      }
    );

    assert.equal(docTax.taxable_total, 50000);
    assert.equal(docTax.igst_total, 0);
    assert.equal(docTax.cgst_total, 4500);
    assert.equal(docTax.sgst_total, 4500);
    assert.equal(docTax.grand_total, 59000);
    assert.equal(docTax.items[0].is_interstate, false);
  });

  await t.test('Tax units CRUD and default switcher', async () => {
    const db = await createTaxUnitDb();

    const u1 = core.createTaxUnit(db, { companyId: 1, name: 'Unit A', stateCode: 27, isDefault: 1 });
    const u2 = core.createTaxUnit(db, { companyId: 1, name: 'Unit B', stateCode: 29, isDefault: 0 });

    let units = core.listTaxUnits(db, 1);
    assert.ok(units.length >= 2);

    // Make Unit B default
    core.updateTaxUnit(db, u2.id, { isDefault: 1 });
    const refreshedU1 = core.getTaxUnit(db, u1.id);
    const refreshedU2 = core.getTaxUnit(db, u2.id);
    assert.equal(refreshedU1.is_default, 0);
    assert.equal(refreshedU2.is_default, 1);

    // Delete Unit A
    core.deleteTaxUnit(db, u1.id);
    const afterDel = core.getTaxUnit(db, u1.id);
    assert.equal(afterDel, null);
  });
});
