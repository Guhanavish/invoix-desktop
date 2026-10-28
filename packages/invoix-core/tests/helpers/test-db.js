'use strict';

const initSqlJs = require('sql.js');

class TestStatement {
  constructor(db, sql) {
    this._db = db;
    this._sql = sql;
  }
  run(...params) {
    const flatParams = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
    const stmt = this._db.prepare(this._sql);
    stmt.bind(flatParams);
    stmt.step();
    stmt.free();
    const changes = typeof this._db.getRowsModified === 'function' ? this._db.getRowsModified() : 1;
    const result = this._db.exec('SELECT last_insert_rowid() as id');
    return { changes, lastInsertRowid: result[0]?.values[0]?.[0] || 0 };
  }
  get(...params) {
    const flatParams = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
    const stmt = this._db.prepare(this._sql);
    stmt.bind(flatParams);
    if (stmt.step()) {
      const res = stmt.getAsObject();
      stmt.free();
      return res;
    }
    stmt.free();
    return null;
  }
  all(...params) {
    const flatParams = params.length === 1 && Array.isArray(params[0]) ? params[0] : params;
    const stmt = this._db.prepare(this._sql);
    stmt.bind(flatParams);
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
  transaction(fn) {
    return (...args) => {
      this._db.run('BEGIN TRANSACTION;');
      try {
        const res = fn(...args);
        this._db.run('COMMIT;');
        return res;
      } catch (err) {
        this._db.run('ROLLBACK;');
        throw err;
      }
    };
  }
  close() {
    this._db.close();
  }
}

async function createTestDb() {
  const SQL = await initSqlJs();
  const rawDb = new SQL.Database();
  return new TestDbWrapper(rawDb);
}

async function createTestDatabase() {
  const SQL = await initSqlJs();
  const rawDb = new SQL.Database();
  const db = new TestDbWrapper(rawDb);
  const { runMigrations } = require('../../src/accounting/migration');
  runMigrations(db);
  return db;
}

module.exports = {
  createTestDb,
  createTestDatabase,
  TestDbWrapper,
};
