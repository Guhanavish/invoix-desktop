'use strict';

/**
 * Invoix Core — Database Diff Engine (§Phase 5c)
 *
 * Compares two SQLite databases table-by-table to produce a deterministic,
 * reviewable diff of changes between a base snapshot and a target (proposal).
 * Supports both better-sqlite3 (desktop) and sql.js (web).
 */

const DEFAULT_IGNORED_TABLES = new Set([
  'sqlite_sequence',
  'sqlite_stat1',
  'schema_migrations',
  'op_log',
  'sync_state',
  'sync_meta',
  '_prisma_migrations',
]);

/**
 * Universal query runner supporting better-sqlite3, sql.js, and custom adapters.
 *
 * @param {object} db - SQLite database instance
 * @param {string} sql - SQL query
 * @param {Array} [params] - Positional parameters
 * @returns {Array<object>} Array of row objects
 */
function queryAll(db, sql, params = []) {
  if (!db) return [];

  // 1. better-sqlite3 driver (desktop)
  if (typeof db.prepare === 'function') {
    const stmt = db.prepare(sql);
    if (typeof stmt.all === 'function') {
      return stmt.all(...params);
    }
  }

  // 2. sql.js driver (browser / web)
  if (typeof db.exec === 'function') {
    const res = db.exec(sql, params);
    if (!res || !res.length || !res[0]) return [];
    const cols = res[0].columns;
    const values = res[0].values;
    return values.map((row) => {
      const obj = {};
      for (let i = 0; i < cols.length; i++) {
        obj[cols[i]] = row[i];
      }
      return obj;
    });
  }

  // 3. Generic Promise/callback or .all driver
  if (typeof db.all === 'function') {
    return db.all(sql, params);
  }

  throw new Error('Unsupported database driver: must provide prepare().all, exec(), or all()');
}

/**
 * Normalizes values for stable comparison across drivers.
 */
function normalizeValue(val) {
  if (val === undefined || val === null) return null;
  const isBuffer = typeof Buffer !== 'undefined' && typeof Buffer.isBuffer === 'function' && Buffer.isBuffer(val);
  const isUint8 = typeof Uint8Array !== 'undefined' && val instanceof Uint8Array;
  const isArrayBuffer = typeof ArrayBuffer !== 'undefined' && (val instanceof ArrayBuffer || (typeof ArrayBuffer.isView === 'function' && ArrayBuffer.isView(val)));

  if (isBuffer || isUint8 || isArrayBuffer) {
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      if (isBuffer) return val.toString('hex');
      return Buffer.from(val.buffer || val, val.byteOffset || 0, val.byteLength || val.length).toString('hex');
    }
    const bytes = isUint8
      ? val
      : new Uint8Array(val.buffer || val, val.byteOffset || 0, val.byteLength || val.length);
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return hex;
  }
  if (typeof val === 'number') {
    // Treat -0 as 0
    return Object.is(val, -0) ? 0 : val;
  }
  return val;
}

/**
 * Compares two row values for equality.
 */
function valuesEqual(a, b) {
  const normA = normalizeValue(a);
  const normB = normalizeValue(b);
  if (normA === normB) return true;
  if (normA === null || normB === null) return false;
  return String(normA) === String(normB);
}

/**
 * Discovers non-internal tables from sqlite_master.
 */
function getTableList(db, ignoredTables = DEFAULT_IGNORED_TABLES) {
  const rows = queryAll(
    db,
    `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC;`
  );
  return rows.map((r) => r.name).filter((name) => !ignoredTables.has(name));
}

/**
 * Gets column definitions and primary keys for a table via PRAGMA table_info.
 */
function getTableSchema(db, tableName) {
  const cols = queryAll(db, `PRAGMA table_info("${tableName.replace(/"/g, '""')}");`);
  const pkCols = cols
    .filter((c) => c.pk > 0)
    .sort((a, b) => a.pk - b.pk)
    .map((c) => c.name);

  const columnNames = cols.map((c) => c.name);

  return {
    columns: columnNames,
    pkColumns: pkCols,
  };
}

/**
 * Extracts a normalized, serializeable primary key object and key string from a row.
 */
function extractPk(row, pkColumns) {
  const pkObj = {};
  for (const col of pkColumns) {
    pkObj[col] = row[col];
  }
  const pkString = pkColumns.length === 1
    ? String(row[pkColumns[0]])
    : JSON.stringify(pkColumns.map((c) => row[c]));

  return { pkObj, pkString };
}

/**
 * Compares two SQLite databases table-by-table.
 *
 * @param {object} baseDb - Base database (local head snapshot)
 * @param {object} targetDb - Target database (web proposal snapshot)
 * @param {object} [options] - Options
 * @param {Set|Array} [options.ignoreTables] - Tables to ignore
 * @param {Array<string>} [options.includeTables] - If supplied, only compare these tables
 * @returns {object} Formatted diff result
 */
function diffDatabases(baseDb, targetDb, options = {}) {
  const ignored = options.ignoreTables
    ? new Set([...DEFAULT_IGNORED_TABLES, ...options.ignoreTables])
    : DEFAULT_IGNORED_TABLES;

  const baseTables = new Set(getTableList(baseDb, ignored));
  const targetTables = new Set(getTableList(targetDb, ignored));

  let allTableNames = Array.from(new Set([...baseTables, ...targetTables])).sort();
  if (Array.isArray(options.includeTables) && options.includeTables.length) {
    const included = new Set(options.includeTables);
    allTableNames = allTableNames.filter((t) => included.has(t));
  }

  const result = {
    summary: {
      totalChanges: 0,
      tablesCount: 0,
      tables: {},
    },
    tables: {},
  };

  for (const tableName of allTableNames) {
    const inBase = baseTables.has(tableName);
    const inTarget = targetTables.has(tableName);

    // Schema inspection
    const schemaDb = inTarget ? targetDb : baseDb;
    const schema = getTableSchema(schemaDb, tableName);
    let pkColumns = schema.pkColumns;
    let usesRowId = false;

    // Check rowid fallback if no declared primary key
    if (!pkColumns || pkColumns.length === 0) {
      usesRowId = true;
      pkColumns = ['_rowid_'];
    }

    const selectCols = usesRowId
      ? `rowid AS _rowid_, *`
      : `*`;

    const orderBy = pkColumns
      .map((col) => `"${col.replace(/"/g, '""')}" ASC`)
      .join(', ');

    const baseRows = inBase
      ? queryAll(baseDb, `SELECT ${selectCols} FROM "${tableName.replace(/"/g, '""')}" ORDER BY ${orderBy};`)
      : [];

    const targetRows = inTarget
      ? queryAll(targetDb, `SELECT ${selectCols} FROM "${tableName.replace(/"/g, '""')}" ORDER BY ${orderBy};`)
      : [];

    // Index base rows by PK
    const baseMap = new Map();
    for (const row of baseRows) {
      const { pkString } = extractPk(row, pkColumns);
      baseMap.set(pkString, row);
    }

    // Index target rows by PK
    const targetMap = new Map();
    for (const row of targetRows) {
      const { pkString } = extractPk(row, pkColumns);
      targetMap.set(pkString, row);
    }

    const inserted = [];
    const updated = [];
    const deleted = [];

    // Detect inserted & updated
    for (const [pkStr, tRow] of targetMap.entries()) {
      const { pkObj } = extractPk(tRow, pkColumns);
      if (!baseMap.has(pkStr)) {
        // Clean out synthetic _rowid_ from public diff payload if usesRowId
        const cleanRow = { ...tRow };
        if (usesRowId) delete cleanRow._rowid_;
        inserted.push(cleanRow);
      } else {
        const bRow = baseMap.get(pkStr);
        const changedFields = [];
        const allCols = Array.from(new Set([...Object.keys(bRow), ...Object.keys(tRow)]));

        for (const col of allCols) {
          if (usesRowId && col === '_rowid_') continue;
          if (!valuesEqual(bRow[col], tRow[col])) {
            changedFields.push(col);
          }
        }

        if (changedFields.length > 0) {
          const cleanBRow = { ...bRow };
          const cleanTRow = { ...tRow };
          if (usesRowId) {
            delete cleanBRow._rowid_;
            delete cleanTRow._rowid_;
          }
          updated.push({
            pk: pkObj,
            before: cleanBRow,
            after: cleanTRow,
            changedFields,
          });
        }
      }
    }

    // Detect deleted
    for (const [pkStr, bRow] of baseMap.entries()) {
      if (!targetMap.has(pkStr)) {
        const cleanRow = { ...bRow };
        if (usesRowId) delete cleanRow._rowid_;
        deleted.push(cleanRow);
      }
    }

    const tableTotal = inserted.length + updated.length + deleted.length;
    if (tableTotal > 0) {
      result.summary.totalChanges += tableTotal;
      result.summary.tablesCount += 1;
      result.summary.tables[tableName] = {
        inserted: inserted.length,
        updated: updated.length,
        deleted: deleted.length,
        total: tableTotal,
      };
      result.tables[tableName] = {
        pkColumns,
        usesRowId,
        inserted,
        updated,
        deleted,
      };
    }
  }

  return result;
}

/**
 * Returns true if a diff result contains any changes.
 */
function hasChanges(diffResult) {
  return Boolean(diffResult && diffResult.summary && diffResult.summary.totalChanges > 0);
}

/**
 * Formats a concise human-readable summary of the diff.
 */
function formatDiffSummary(diffResult) {
  if (!diffResult || !hasChanges(diffResult)) {
    return 'No changes detected';
  }
  const sum = diffResult.summary;
  const parts = [];
  for (const [table, stats] of Object.entries(sum.tables)) {
    const tableParts = [];
    if (stats.inserted) tableParts.push(`${stats.inserted} added`);
    if (stats.updated) tableParts.push(`${stats.updated} modified`);
    if (stats.deleted) tableParts.push(`${stats.deleted} deleted`);
    parts.push(`${table} (${tableParts.join(', ')})`);
  }
  return `${sum.totalChanges} change(s) across ${sum.tablesCount} table(s): ${parts.join('; ')}`;
}

module.exports = {
  diffDatabases,
  hasChanges,
  formatDiffSummary,
  getTableList,
  getTableSchema,
  DEFAULT_IGNORED_TABLES,
};
