'use strict';

const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { app } = require('electron');
const { createLogger } = require('./lib/logger');
const { StartupError } = require('./lib/errors');
const {
  encryptDatabase,
  decryptDatabaseDetailed,
  setKeyProvider
} = require('../../packages/invoix-core/src/util/encryption');
const {
  CURRENT_SCHEMA_VERSION,
  checkSchemaVersion,
  runMigrations
} = require('../../packages/invoix-core/src/accounting/migration');

const logger = createLogger('database');

let db = null;
let SQL = null;
let selfHealNotice = null;
const BACKUP_KEEP = 5;

class Statement {
  constructor(database, sql) {
    this._db = database;
    this._sql = sql;
  }

  run(...params) {
    try {
      const stmt = this._db.prepare(this._sql);
      stmt.bind(params);
      stmt.step();
      stmt.free();
      const result = this._db.exec('SELECT last_insert_rowid() as id');
      return { lastInsertRowid: result[0]?.values[0]?.[0] || 0, changes: this._db.getRowsModified() };
    } catch (e) {
      logger.error('E_IPC', `SQL run error: ${e.message}`, { sql: this._sql });
      throw new Error(`SQL run error: ${e.message}\nSQL: ${this._sql}\nParams: ${JSON.stringify(params)}`);
    }
  }

  get(...params) {
    try {
      const stmt = this._db.prepare(this._sql);
      stmt.bind(params);
      if (stmt.step()) {
        const result = stmt.getAsObject();
        stmt.free();
        return result;
      }
      stmt.free();
      return null;
    } catch (e) {
      logger.error('E_IPC', `SQL get error: ${e.message}`, { sql: this._sql });
      throw new Error(`SQL get error: ${e.message}\nSQL: ${this._sql}\nParams: ${JSON.stringify(params)}`);
    }
  }

  all(...params) {
    try {
      const stmt = this._db.prepare(this._sql);
      stmt.bind(params);
      const results = [];
      while (stmt.step()) {
        results.push(stmt.getAsObject());
      }
      stmt.free();
      return results;
    } catch (e) {
      logger.error('E_IPC', `SQL all error: ${e.message}`, { sql: this._sql });
      throw new Error(`SQL all error: ${e.message}\nSQL: ${this._sql}\nParams: ${JSON.stringify(params)}`);
    }
  }
}

class Database {
  constructor(sqlDb) {
    this._db = sqlDb;
  }

  prepare(sql) {
    return new Statement(this._db, sql);
  }

  exec(sql) {
    this._db.run(sql);
  }

  getRowsModified() {
    return this._db.getRowsModified();
  }
}

function getUserDataDir() {
  try {
    return app?.getPath ? app.getPath('userData') : (process.env.INVOIX_USER_DATA || process.cwd());
  } catch (e) {
    return process.env.INVOIX_USER_DATA || process.cwd();
  }
}

function getKeyFilePath() {
  return path.join(getUserDataDir(), 'keystore.bin');
}

let encryptionKey = null;

/**
 * Load the database key from the OS keystore, creating it on first run.
 *
 * The key is a random 32-byte value. It is wrapped by Electron's `safeStorage`,
 * which is DPAPI-backed on Windows, and the wrapped blob is what sits on disk.
 * Copying `keystore.bin` to another machine does not reveal the key, because
 * DPAPI binds it to the user account.
 *
 * `INVOIX_DB_KEY` exists for CI and headless test runs. It is read first so a
 * test can run on a machine where DPAPI is unavailable, and it never touches
 * the keystore file.
 *
 * There is no machine-derived fallback. If the keystore cannot supply a key the
 * app refuses to start rather than writing the books in the clear.
 *
 * @returns {Buffer} 32-byte key
 */
function loadOrCreateKey() {
  if (encryptionKey) return encryptionKey;

  const envKey = process.env.INVOIX_DB_KEY;
  if (envKey) {
    encryptionKey = crypto.createHash('sha256').update(envKey).digest();
    logger.info('E_BACKUP', 'Database key supplied by INVOIX_DB_KEY (not the OS keystore)');
    return encryptionKey;
  }

  let safeStorage = null;
  try {
    safeStorage = require('electron').safeStorage;
  } catch (e) {
    safeStorage = null;
  }

  if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function' || !safeStorage.isEncryptionAvailable()) {
    throw new StartupError(
      'E_ENCRYPTION_KEY_MISSING',
      'The operating-system keystore is unavailable, so Invoix cannot open the encrypted database. ' +
        'On Windows this usually means DPAPI is unavailable for this user account.',
      { keyFile: getKeyFilePath() }
    );
  }

  const keyFile = getKeyFilePath();

  if (fs.existsSync(keyFile)) {
    let wrapped;
    try {
      wrapped = fs.readFileSync(keyFile);
    } catch (readErr) {
      throw new StartupError('E_ENCRYPTION_KEY_MISSING', `Could not read the database key file: ${readErr.message}`, {
        keyFile
      });
    }
    try {
      const decoded = safeStorage.decryptString(wrapped);
      const key = Buffer.from(decoded, 'base64');
      if (key.length !== 32) throw new Error('unwrapped key is not 32 bytes');
      encryptionKey = key;
      return encryptionKey;
    } catch (unwrapErr) {
      throw new StartupError(
        'E_ENCRYPTION_KEY_MISSING',
        `The database key file exists but the OS keystore could not unwrap it: ${unwrapErr.message}. ` +
          'It was most likely created by a different Windows user account.',
        { keyFile }
      );
    }
  }

  const key = crypto.randomBytes(32);
  const wrapped = safeStorage.encryptString(key.toString('base64'));
  fs.writeFileSync(keyFile, wrapped, { mode: 0o600 });
  encryptionKey = key;
  logger.info('E_BACKUP', 'Created a new database key, wrapped by the OS keystore', { keyFile });
  return encryptionKey;
}

/** Write a plaintext database buffer to the live path, encrypted and atomically. */
function writeEncryptedAtomically(plaintextBuffer, targetPath = getDbPath()) {
  const tmpPath = targetPath + '.tmp';
  const encrypted = encryptDatabase(plaintextBuffer, null);

  const fd = fs.openSync(tmpPath, 'w');
  try {
    fs.writeSync(fd, encrypted);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }

  fs.renameSync(tmpPath, targetPath);
}

function getDbPath() {
  const userDataPath = getUserDataDir();
  return path.join(userDataPath, 'einvoice.db.enc');
}

function getLegacyDbPath() {
  const userDataPath = getUserDataDir();
  return path.join(userDataPath, 'einvoice.db');
}

function getPremigrationPath() {
  return getDbPath() + '.premigration';
}

function isDatabaseHealthy(sqlDb) {
  if (!sqlDb) return false;
  try {
    const result = sqlDb.exec('PRAGMA integrity_check');
    return result?.[0]?.values?.[0]?.[0] === 'ok';
  } catch (err) {
    return false;
  }
}

function rotateBackups() {
  const dbPath = getDbPath();
  for (let i = BACKUP_KEEP - 1; i >= 1; i--) {
    const from = `${dbPath}.${i}`;
    const to = `${dbPath}.${i + 1}`;
    if (fs.existsSync(from)) {
      try { fs.renameSync(from, to); } catch (e) {}
    }
  }
  if (fs.existsSync(dbPath)) {
    try { fs.copyFileSync(dbPath, `${dbPath}.1`); } catch (e) {}
  }
}

function listBackups() {
  const dbPath = getDbPath();
  const backups = [];
  for (let i = 1; i <= BACKUP_KEEP; i++) {
    const file = `${dbPath}.${i}`;
    if (fs.existsSync(file)) {
      try {
        const stat = fs.statSync(file);
        backups.push({
          file,
          index: i,
          size: stat.size,
          mtime: stat.mtime
        });
      } catch (e) {}
    }
  }
  return backups;
}

function restoreBackup(backupFile) {
  if (!fs.existsSync(backupFile)) {
    throw new StartupError('E_NO_BACKUP', `Backup file ${backupFile} does not exist`);
  }
  const raw = fs.readFileSync(backupFile);
  let result;
  try {
    // A plaintext backup is rejected outright; a legacy-key backup is accepted
    // once and rewritten with the current key below.
    result = decryptDatabaseDetailed(raw, null, { allowPlaintext: false, allowLegacyKey: true });
  } catch (err) {
    throw new StartupError('E_DB_CORRUPT', `Backup file decryption failed: ${err.message}`);
  }

  const testDb = new SQL.Database(result.buffer);
  if (!isDatabaseHealthy(testDb)) {
    testDb.close();
    throw new StartupError('E_DB_CORRUPT', `Backup file ${backupFile} failed PRAGMA integrity_check`);
  }
  testDb.close();

  // Re-encrypt with the current key. Copying the backup file as-is would carry
  // a legacy key (or, historically, a plaintext payload) onto the live path.
  writeEncryptedAtomically(result.buffer);
  logger.info('E_BACKUP', `Successfully restored backup from ${backupFile}`, { keyKind: result.keyKind });
  return true;
}

function restoreNewestHealthyBackup() {
  const backups = listBackups();
  for (const b of backups) {
    try {
      const raw = fs.readFileSync(b.file);
      // Strict: a plaintext generation is skipped, never restored. A legacy-key
      // generation is accepted and immediately re-encrypted with the current key.
      const result = decryptDatabaseDetailed(raw, null, { allowPlaintext: false, allowLegacyKey: true });
      const testDb = new SQL.Database(result.buffer);
      if (isDatabaseHealthy(testDb)) {
        testDb.close();
        writeEncryptedAtomically(result.buffer);
        logger.warn('E_DB_CORRUPT', `Self-healed database using backup generation #${b.index}`, {
          file: b.file,
          keyKind: result.keyKind
        });
        return { restoredFrom: b.file, buffer: result.buffer };
      }
      testDb.close();
    } catch (e) {
      // Continue to older backup
    }
  }
  return null;
}

function cleanupLeftoverTmp() {
  const dbPath = getDbPath();
  const legacyPath = getLegacyDbPath();
  const candidates = [
    dbPath + '.tmp',
    legacyPath + '.tmp'
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      try {
        fs.unlinkSync(c);
        logger.info('E_DB_WRITE', `Cleaned up leftover temp file ${c}`);
      } catch (e) {}
    }
  }
}

async function initDatabase() {
  SQL = await initSqlJs();

  // Resolve the database key before touching any file. A missing keystore is
  // fatal: there is no derivable fallback, and writing the books in the clear is
  // worse than refusing to start.
  setKeyProvider(loadOrCreateKey);
  loadOrCreateKey();

  cleanupLeftoverTmp();

  const dbPath = getDbPath();
  const legacyPath = getLegacyDbPath();
  let sqlDb = null;
  let isMigratedFromLegacy = false;
  let openedWith = null;

  if (fs.existsSync(dbPath)) {
    let raw;
    try {
      raw = fs.readFileSync(dbPath);
    } catch (readErr) {
      logger.fatal('E_DB_WRITE', `Failed to read ${dbPath}`, { stack: readErr.stack });
      throw new StartupError('E_DB_WRITE', readErr.message);
    }

    let decrypted = null;
    try {
      // Live-path recovery: a build before this fix could copy a plaintext
      // generation over the live file. Refusing to open it would strand the
      // user's books, so it is accepted once with a warning and re-encrypted by
      // the saveDatabase() call below. Backups stay strict (see restore paths).
      const opened = decryptDatabaseDetailed(raw, null, { allowPlaintext: true, allowLegacyKey: true });
      decrypted = opened.buffer;
      openedWith = opened.keyKind;
    } catch (decErr) {
      logger.warn('E_DB_CORRUPT', `Encrypted database failed decryption: ${decErr.message}`);
      const healResult = restoreNewestHealthyBackup();
      if (healResult) {
        decrypted = healResult.buffer;
        selfHealNotice = { restoredFrom: healResult.restoredFrom, timestamp: new Date().toISOString() };
      } else {
        // Quarantine corrupt file
        const qPath = `${dbPath}.corrupt-${Date.now()}`;
        try { fs.renameSync(dbPath, qPath); } catch (e) {}
        logger.fatal('E_DB_CORRUPT', `Database corrupted and no healthy backup exists; quarantined to ${qPath}`);
        throw new StartupError('E_DB_CORRUPT', 'Database file is corrupted and no healthy backup exists', { quarantinedAs: qPath });
      }
    }

    const candidateDb = new SQL.Database(decrypted);
    if (!isDatabaseHealthy(candidateDb)) {
      candidateDb.close();
      logger.warn('E_DB_CORRUPT', 'Live database failed PRAGMA integrity_check; attempting self-heal');
      const healResult = restoreNewestHealthyBackup();
      if (healResult) {
        sqlDb = new SQL.Database(healResult.buffer);
        selfHealNotice = { restoredFrom: healResult.restoredFrom, timestamp: new Date().toISOString() };
      } else {
        const qPath = `${dbPath}.corrupt-${Date.now()}`;
        try { fs.renameSync(dbPath, qPath); } catch (e) {}
        logger.fatal('E_DB_CORRUPT', `Integrity check failed and no healthy backup exists; quarantined to ${qPath}`);
        throw new StartupError('E_DB_CORRUPT', 'Database failed integrity check and no backup is healthy', { quarantinedAs: qPath });
      }
    } else {
      sqlDb = candidateDb;
    }
  } else if (fs.existsSync(legacyPath)) {
    // Legacy plaintext einvoice.db exists -> load, verify and prepare for envelope encryption migration
    const raw = fs.readFileSync(legacyPath);
    const candidateDb = new SQL.Database(raw);
    if (isDatabaseHealthy(candidateDb)) {
      sqlDb = candidateDb;
      isMigratedFromLegacy = true;
      logger.info('E_BACKUP', 'Found legacy plaintext einvoice.db; migrating to encrypted envelope');
    } else {
      candidateDb.close();
      const qPath = `${legacyPath}.corrupt-${Date.now()}`;
      try { fs.renameSync(legacyPath, qPath); } catch (e) {}
      throw new StartupError('E_DB_CORRUPT', 'Legacy database failed integrity check', { quarantinedAs: qPath });
    }
  } else {
    // Brand new database
    sqlDb = new SQL.Database();
  }

  if (openedWith === 'legacy-machine') {
    logger.warn(
      'E_BACKUP',
      'Database opened with the deprecated machine-derived key. It will be re-encrypted with the OS keystore key on this save.'
    );
  } else if (openedWith === 'plaintext') {
    logger.warn(
      'E_BACKUP',
      'The live database was found in plaintext (a pre-fix self-heal could do this). It is being re-encrypted now; back up the profile after this run.'
    );
  }

  db = new Database(sqlDb);
  sqlDb.run('PRAGMA foreign_keys = ON');

  // Schema verification and migration with pre-migration snapshot safety net (§Wave 0, Item 4)
  const premigPath = getPremigrationPath();
  const takesSnapshot = () => {
    try {
      const currentBytes = Buffer.from(sqlDb.export());
      const enc = encryptDatabase(currentBytes, null);
      fs.writeFileSync(premigPath, enc);
      logger.info('E_BACKUP', `Captured pre-migration snapshot at ${premigPath}`);
    } catch (snapErr) {
      logger.warn('E_BACKUP', `Could not capture pre-migration snapshot: ${snapErr.message}`);
    }
  };

  try {
    // Guard against opening a database created by a newer version (D12)
    checkSchemaVersion(db);

    runMigrations(db, { onSnapshot: takesSnapshot });

    // Save changes atomically and encrypt
    saveDatabase();

    // If migration succeeded, delete the pre-migration snapshot
    if (fs.existsSync(premigPath)) {
      try { fs.unlinkSync(premigPath); } catch (e) {}
    }

    // If we migrated from legacy plaintext, archive it into the backup ring
    // ENCRYPTED, then remove it from disk. Copying it as-is would leave a
    // plaintext SQLite file wearing an `.enc` name in the first backup slot,
    // which the self-heal path could then restore over the live database.
    if (isMigratedFromLegacy && fs.existsSync(legacyPath)) {
      try {
        const legacyPlaintext = fs.readFileSync(legacyPath);
        fs.writeFileSync(`${dbPath}.1`, encryptDatabase(legacyPlaintext, null), { mode: 0o600 });
        fs.unlinkSync(legacyPath);
        logger.info('E_BACKUP', 'Legacy plaintext database encrypted into backup generation #1 and removed from disk.');
      } catch (e) {
        logger.warn('E_BACKUP', `Could not archive the legacy plaintext database: ${e.message}`);
      }
    }
  } catch (err) {
    if (err.message?.includes('newer version of Invoix')) {
      logger.fatal('E_DB_NEWER_SCHEMA', err.message);
      throw new StartupError('E_DB_NEWER_SCHEMA', err.message);
    } else if (err.message?.startsWith('E_MIGRATION_FAILED')) {
      logger.fatal('E_MIGRATION_FAILED', err.message);
      throw new StartupError('E_MIGRATION_FAILED', err.message, { premigrationSnapshot: premigPath });
    } else {
      logger.fatal('E_MIGRATION_FAILED', err.message);
      throw new StartupError('E_MIGRATION_FAILED', err.message, { premigrationSnapshot: premigPath });
    }
  }

  return db;
}

function saveDatabase() {
  if (!db || !db._db) return;
  const dbPath = getDbPath();
  const tmpPath = dbPath + '.tmp';

  try {
    const rawPlaintext = Buffer.from(db._db.export());
    const encryptedData = encryptDatabase(rawPlaintext, null);

    const fd = fs.openSync(tmpPath, 'w');
    try {
      fs.writeSync(fd, encryptedData);
      fs.fsyncSync(fd); // flush to disk before rename
    } finally {
      fs.closeSync(fd);
    }

    fs.renameSync(tmpPath, dbPath); // atomic replacement on NTFS
    rotateBackups(); // keep last 5 generations

    try {
      require('./services/drive/drive-service').queueAutoBackup('save');
    } catch (e) {}
  } catch (saveErr) {
    logger.fatal('E_DB_WRITE', `Atomic database save failed: ${saveErr.message}`, { stack: saveErr.stack });
    throw new StartupError('E_DB_WRITE', `Failed to save database: ${saveErr.message}`);
  }
}

function getDatabase() {
  if (!db) {
    throw new Error('Database not initialized');
  }
  return db;
}

/** Plaintext SQLite bytes for a portable backup snapshot. */
function exportPlaintext() {
  if (!db || !db._db) {
    throw new Error('Database not initialized');
  }
  return Buffer.from(db._db.export());
}

/**
 * Validate an arbitrary plaintext SQLite buffer before restoring it.
 * Returns the schema version recorded by the database (null when absent).
 */
function inspectPlaintextDatabase(buffer) {
  if (!SQL) throw new Error('Database engine not initialized');
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    const err = new Error('E_BACKUP_NOT_DB: The backup does not contain an Invoix database.');
    err.code = 'E_BACKUP_NOT_DB';
    throw err;
  }

  let testDb;
  try {
    testDb = new SQL.Database(buffer);
  } catch (e) {
    const err = new Error('E_BACKUP_NOT_DB: The backup does not contain a readable database.');
    err.code = 'E_BACKUP_NOT_DB';
    throw err;
  }

  try {
    const integrity = testDb.exec('PRAGMA integrity_check');
    const integrityOk = integrity?.[0]?.values?.[0]?.[0] === 'ok';
    let schemaVersion = null;
    try {
      const row = testDb.prepare('SELECT version FROM db_schema_version WHERE id = 1').get();
      if (row && Number.isInteger(row.version)) schemaVersion = row.version;
    } catch (e) {}
    return { integrityOk, schemaVersion };
  } finally {
    try { testDb.close(); } catch (e) {}
  }
}

/** Keep the last three pre-restore copies so a bad restore is recoverable. */
function pruneSafetyCopies(keep = 3) {
  try {
    const dir = getUserDataDir();
    const copies = fs
      .readdirSync(dir)
      .filter((name) => /^pre-restore-.*\.db\.enc$/.test(name))
      .map((name) => {
        const file = path.join(dir, name);
        let mtime = 0;
        try { mtime = fs.statSync(file).mtimeMs; } catch (e) {}
        return { file, mtime };
      })
      .sort((a, b) => b.mtime - a.mtime);
    for (const old of copies.slice(keep)) {
      try { fs.unlinkSync(old.file); } catch (e) {}
    }
  } catch (e) {}
}

/** Write the current database to a timestamped safety copy before a restore. */

function listSafetyCopies() {
  try {
    const dir = getUserDataDir();
    return fs
      .readdirSync(dir)
      .filter((name) => /^pre-restore-.*\.db\.enc$/.test(name))
      .map((name) => {
        const file = path.join(dir, name);
        let mtime = 0;
        let size = 0;
        try {
          const st = fs.statSync(file);
          mtime = st.mtimeMs;
          size = st.size;
        } catch (e) {}
        return { name, file, mtime, size };
      })
      .sort((a, b) => b.mtime - a.mtime);
  } catch (e) {
    return [];
  }
}

function createSafetyCopy() {
  if (!db || !db._db) throw new Error('Database not initialized');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = path.join(getUserDataDir(), `pre-restore-${stamp}.db.enc`);
  writeEncryptedAtomically(exportPlaintext(), file);
  pruneSafetyCopies();
  return file;
}

/**
 * Replace the live database with a validated plaintext SQLite buffer.
 *
 * The in-memory database is closed and discarded. The app is expected to
 * relaunch immediately; keeping the old in-memory copy alive would let a later
 * save overwrite the restored file.
 */
function replaceFromPlaintext(buffer) {
  writeEncryptedAtomically(buffer);
  try {
    if (db && db._db) db._db.close();
  } catch (e) {}
  db = null;
}


function closeDatabase() {
  if (db) {
    try {
      saveDatabase();
    } catch (e) {}
    try {
      db._db.close();
    } catch (e) {}
    db = null;
  }
}

function getStartupNotice() {
  const premigPath = getPremigrationPath();
  return {
    selfHealNotice,
    hasPremigrationSnapshot: fs.existsSync(premigPath)
  };
}

function restorePremigrationSnapshot() {
  const premigPath = getPremigrationPath();
  if (!fs.existsSync(premigPath)) {
    throw new StartupError('E_NO_BACKUP', 'No pre-migration snapshot found.');
  }

  let result;
  try {
    result = decryptDatabaseDetailed(fs.readFileSync(premigPath), null, {
      allowPlaintext: false,
      allowLegacyKey: true
    });
  } catch (err) {
    throw new StartupError('E_DB_CORRUPT', `Pre-migration snapshot could not be opened: ${err.message}`);
  }

  // Re-encrypt rather than copy: the snapshot may predate the current key.
  writeEncryptedAtomically(result.buffer);
  logger.info('E_BACKUP', 'Restored database from pre-migration snapshot.', { keyKind: result.keyKind });
  return true;
}

module.exports = {
  initDatabase,
  getDatabase,
  closeDatabase,
  saveDatabase,
  exportPlaintext,
  inspectPlaintextDatabase,
  createSafetyCopy,
  listSafetyCopies,
  replaceFromPlaintext,
  getDbPath,
  listBackups,
  restoreBackup,
  isDatabaseHealthy,
  getStartupNotice,
  restorePremigrationSnapshot
};
