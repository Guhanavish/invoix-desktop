'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const initSqlJs = require('sql.js');

const {
  MAGIC_HEADER,
  isEncrypted,
  isPlaintextSqlite,
  encryptDatabase,
  decryptDatabase,
  decryptDatabaseDetailed,
  setKeyProvider,
  legacyMachineKey
} = require('../src/util/encryption');
const { runMigrations } = require('../src/accounting/migration');

// Pure test helper mirroring database.js operations for testing durability mechanics
class DurabilityHarness {
  constructor(scratchDir, encryptionKey = null) {
    this.dir = scratchDir;
    this.dbPath = path.join(scratchDir, 'einvoice.db.enc');
    this.key = encryptionKey || 'test-machine-key-12345';
    this.BACKUP_KEEP = 5;
    this.sqlDb = null;
    this.selfHealNotice = null;
    this.openedWith = null;
  }

  async init(SQL) {
    // Delete leftovers
    const tmp = this.dbPath + '.tmp';
    if (fs.existsSync(tmp)) {
      try { fs.unlinkSync(tmp); } catch (e) {}
    }

    if (fs.existsSync(this.dbPath)) {
      const raw = fs.readFileSync(this.dbPath);
      let buffer;
      try {
        // Mirror database.js: the live file may be plaintext (a pre-fix
        // self-heal could leave it that way) and is accepted once, then
        // re-encrypted by save() below.
        const opened = decryptDatabaseDetailed(raw, this.key, {
          allowPlaintext: true,
          allowLegacyKey: true
        });
        buffer = opened.buffer;
        this.openedWith = opened.keyKind;
      } catch (err) {
        // Corrupt or wrong key -> attempt self heal
        const healed = this.restoreNewestHealthyBackup(SQL);
        if (healed) {
          buffer = healed;
        } else {
          // Quarantine corrupt file
          const qPath = `${this.dbPath}.corrupt-${Date.now()}`;
          fs.renameSync(this.dbPath, qPath);
          const e = new Error('E_DB_CORRUPT: Database corrupted and no healthy backup exists');
          e.code = 'E_DB_CORRUPT';
          e.quarantinedAs = qPath;
          throw e;
        }
      }

      const candidate = new SQL.Database(buffer);
      if (!this.isHealthy(candidate)) {
        candidate.close();
        const healed = this.restoreNewestHealthyBackup(SQL);
        if (healed) {
          this.sqlDb = new SQL.Database(healed);
        } else {
          const qPath = `${this.dbPath}.corrupt-${Date.now()}`;
          fs.renameSync(this.dbPath, qPath);
          const e = new Error('E_DB_CORRUPT: Integrity check failed and no healthy backup exists');
          e.code = 'E_DB_CORRUPT';
          e.quarantinedAs = qPath;
          throw e;
        }
      } else {
        this.sqlDb = candidate;
      }
    } else {
      this.sqlDb = new SQL.Database();
    }

    // Run migrations
    const wrapper = {
      _db: this.sqlDb,
      prepare: (sql) => {
        const stmt = this.sqlDb.prepare(sql);
        return {
          run: (...params) => { stmt.bind(params); stmt.step(); stmt.free(); return {}; },
          get: (...params) => { stmt.bind(params); const r = stmt.step() ? stmt.getAsObject() : null; stmt.free(); return r; },
          all: (...params) => { stmt.bind(params); const out = []; while (stmt.step()) out.push(stmt.getAsObject()); stmt.free(); return out; }
        };
      },
      exec: (sql) => this.sqlDb.run(sql)
    };
    runMigrations(wrapper);
    this.save();
    return this.sqlDb;
  }

  isHealthy(sqlDb) {
    try {
      const res = sqlDb.exec('PRAGMA integrity_check');
      return res?.[0]?.values?.[0]?.[0] === 'ok';
    } catch {
      return false;
    }
  }

  save() {
    const tmpPath = this.dbPath + '.tmp';
    const plaintext = Buffer.from(this.sqlDb.export());
    const payload = encryptDatabase(plaintext, this.key);

    const fd = fs.openSync(tmpPath, 'w');
    try {
      fs.writeSync(fd, payload);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }

    fs.renameSync(tmpPath, this.dbPath);
    this.rotateBackups();
  }

  simulateCrashedSave(corruptPayload) {
    const tmpPath = this.dbPath + '.tmp';
    fs.writeFileSync(tmpPath, corruptPayload);
    // Crash before renameSync!
  }

  rotateBackups() {
    for (let i = this.BACKUP_KEEP - 1; i >= 1; i--) {
      const from = `${this.dbPath}.${i}`;
      const to = `${this.dbPath}.${i + 1}`;
      if (fs.existsSync(from)) {
        try { fs.renameSync(from, to); } catch (e) {}
      }
    }
    if (fs.existsSync(this.dbPath)) {
      try { fs.copyFileSync(this.dbPath, `${this.dbPath}.1`); } catch (e) {}
    }
  }

  listBackups() {
    const backups = [];
    for (let i = 1; i <= this.BACKUP_KEEP; i++) {
      const file = `${this.dbPath}.${i}`;
      if (fs.existsSync(file)) {
        const stat = fs.statSync(file);
        backups.push({ file, index: i, size: stat.size, mtime: stat.mtime });
      }
    }
    return backups;
  }

  /** Write a plaintext buffer to `targetPath` as an INVOIXDB1 envelope, atomically. */
  writeEncrypted(plaintextBuffer, targetPath = this.dbPath) {
    const tmpPath = targetPath + '.tmp';
    const payload = encryptDatabase(plaintextBuffer, this.key);
    const fd = fs.openSync(tmpPath, 'w');
    try {
      fs.writeSync(fd, payload);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpPath, targetPath);
  }

  restoreBackup(file, SQL) {
    if (!fs.existsSync(file)) throw new Error('E_NO_BACKUP');
    const raw = fs.readFileSync(file);
    const opened = decryptDatabaseDetailed(raw, this.key, { allowPlaintext: false, allowLegacyKey: true });
    const candidate = new SQL.Database(opened.buffer);
    if (!this.isHealthy(candidate)) {
      candidate.close();
      throw new Error('E_DB_CORRUPT: Backup failed integrity check');
    }
    candidate.close();
    // Re-encrypt with the current key — never copy the backup file as-is.
    this.writeEncrypted(opened.buffer);
    return true;
  }

  restoreNewestHealthyBackup(SQL) {
    const backups = this.listBackups();
    for (const b of backups) {
      try {
        const raw = fs.readFileSync(b.file);
        const opened = decryptDatabaseDetailed(raw, this.key, {
          allowPlaintext: false,
          allowLegacyKey: true
        });
        const testDb = new SQL.Database(opened.buffer);
        if (this.isHealthy(testDb)) {
          testDb.close();
          this.writeEncrypted(opened.buffer);
          this.selfHealNotice = { restoredFrom: b.file, timestamp: new Date().toISOString() };
          return opened.buffer;
        }
        testDb.close();
      } catch (e) {
        // Continue to older backup
      }
    }
    return null;
  }
}

test('Durability and Crash Recovery Suite (§Wave 0, Items 1-3, 14-15)', async (t) => {
  const SQL = await initSqlJs();
  const tmpDir = path.join(os.tmpdir(), 'invoix-durability-' + Date.now());
  fs.mkdirSync(tmpDir, { recursive: true });

  t.after(() => {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  });

  await t.test('saveDatabase writes atomically and never leaves a partial file', async () => {
    const harness = new DurabilityHarness(tmpDir);
    await harness.init(SQL);

    assert.ok(fs.existsSync(harness.dbPath), 'database file exists');
    assert.equal(fs.existsSync(harness.dbPath + '.tmp'), false, 'no .tmp file survives after save');

    const fileBuffer = fs.readFileSync(harness.dbPath);
    assert.ok(isEncrypted(fileBuffer), 'saved database is encrypted');
  });

  await t.test('a crash during save leaves the previous database intact', async () => {
    const harness = new DurabilityHarness(tmpDir);
    await harness.init(SQL);

    const liveBefore = fs.readFileSync(harness.dbPath);
    harness.simulateCrashedSave(Buffer.from('TRUNCATED_CRASH_GARBAGE'));

    // Verify .tmp exists
    assert.ok(fs.existsSync(harness.dbPath + '.tmp'));

    // Live DB is untouched
    const liveAfter = fs.readFileSync(harness.dbPath);
    assert.ok(liveBefore.equals(liveAfter), 'live database remained completely intact');

    // On next init, .tmp is cleaned up
    await harness.init(SQL);
    assert.equal(fs.existsSync(harness.dbPath + '.tmp'), false, 'leftover .tmp was cleaned on init');
  });

  await t.test('the backup ring keeps the last N generations', async () => {
    const harness = new DurabilityHarness(tmpDir);
    await harness.init(SQL);

    // Save 7 times
    for (let i = 0; i < 7; i++) {
      harness.save();
    }

    const backups = harness.listBackups();
    assert.equal(backups.length, 5, 'exactly BACKUP_KEEP=5 backups are kept');
    assert.ok(fs.existsSync(`${harness.dbPath}.1`));
    assert.ok(fs.existsSync(`${harness.dbPath}.5`));
    assert.equal(fs.existsSync(`${harness.dbPath}.6`), false, '.6 is never created');
  });

  await t.test('restore replaces the live database', async () => {
    const harness = new DurabilityHarness(tmpDir);
    await harness.init(SQL);

    harness.sqlDb.run("CREATE TABLE test_marker (val TEXT)");
    harness.sqlDb.run("INSERT INTO test_marker VALUES ('v1')");
    harness.save();

    // Modify live database
    harness.sqlDb.run("UPDATE test_marker SET val = 'v2'");
    harness.save();

    // Backup .2 holds the v1 state
    const backupFile = `${harness.dbPath}.2`;
    assert.ok(fs.existsSync(backupFile));

    const restored = harness.restoreBackup(backupFile, SQL);
    assert.equal(restored, true);

    const reloaded = await harness.init(SQL);
    const row = reloaded.exec("SELECT val FROM test_marker");
    assert.equal(row[0].values[0][0], 'v1', 'database restored to state from backup .2');
  });

  await t.test('a corrupt database is detected on boot', async () => {
    const corruptDir = path.join(tmpDir, 'corrupt-test');
    fs.mkdirSync(corruptDir, { recursive: true });
    const harness = new DurabilityHarness(corruptDir);

    // Write completely invalid file to live path with no backups
    fs.writeFileSync(harness.dbPath, Buffer.from('NOT_A_VALID_DATABASE_AT_ALL'));

    await assert.rejects(
      async () => {
        await harness.init(SQL);
      },
      (err) => {
        assert.equal(err.code, 'E_DB_CORRUPT');
        return true;
      },
      'Corrupt database must throw E_DB_CORRUPT'
    );
  });

  await t.test('boot self-heals from the newest healthy backup', async () => {
    const healDir = path.join(tmpDir, 'heal-test');
    fs.mkdirSync(healDir, { recursive: true });
    const harness = new DurabilityHarness(healDir);
    await harness.init(SQL);

    // Save twice to establish backups
    harness.save();
    harness.save();
    assert.ok(fs.existsSync(`${harness.dbPath}.1`));

    // Corrupt the live database
    fs.writeFileSync(harness.dbPath, Buffer.from('INVOIXDB1_GARBAGE_PAYLOAD'));

    // Boot again -> should self-heal
    await harness.init(SQL);
    assert.ok(harness.selfHealNotice, 'self-heal notice was announced');
    assert.ok(harness.selfHealNotice.restoredFrom.includes('.1'), 'restored from newest backup');
    assert.equal(harness.isHealthy(harness.sqlDb), true, 'active database is healthy');
  });

  await t.test('a corrupt database with no backup quarantines the file', async () => {
    const quarantineDir = path.join(tmpDir, 'quarantine-test');
    fs.mkdirSync(quarantineDir, { recursive: true });
    const harness = new DurabilityHarness(quarantineDir);

    fs.writeFileSync(harness.dbPath, Buffer.from('CORRUPTED_RAW_CONTENT'));

    let caughtErr = null;
    try {
      await harness.init(SQL);
    } catch (e) {
      caughtErr = e;
    }

    assert.ok(caughtErr, 'init must fail');
    assert.equal(caughtErr.code, 'E_DB_CORRUPT');
    assert.ok(caughtErr.quarantinedAs, 'quarantine path returned');
    assert.ok(fs.existsSync(caughtErr.quarantinedAs), 'corrupt file was preserved for diagnosis');
    assert.equal(fs.existsSync(harness.dbPath), false, 'corrupt live file was moved to quarantine');
  });

  await t.test('unsent work survives a restart', async () => {
    const workDir = path.join(tmpDir, 'work-test');
    fs.mkdirSync(workDir, { recursive: true });
    const harness = new DurabilityHarness(workDir);
    const db = await harness.init(SQL);

    // Insert an unsent voucher write in pending_writes
    const payload = JSON.stringify({ voucherNo: 'INV-TEST-001', grand_total: 5000 });
    db.run("INSERT INTO pending_writes (company_id, kind, payload_json, status) VALUES (1, 'voucher', ?, 'PENDING')", [payload]);
    harness.save();

    // Simulate restart
    const db2 = await harness.init(SQL);
    const rows = db2.exec("SELECT kind, payload_json, status FROM pending_writes WHERE status = 'PENDING'");
    assert.equal(rows[0].values.length, 1);
    assert.equal(rows[0].values[0][0], 'voucher');
    assert.equal(rows[0].values[0][2], 'PENDING');
  });

  await t.test('recovered entries can be reviewed and discarded', async () => {
    const workDir = path.join(tmpDir, 'work-test');
    const harness = new DurabilityHarness(workDir);
    const db = await harness.init(SQL);

    // Discard the pending write
    db.run("UPDATE pending_writes SET status = 'DISCARDED' WHERE status = 'PENDING'");
    harness.save();

    const check = db.exec("SELECT COUNT(*) FROM pending_writes WHERE status = 'PENDING'");
    assert.equal(check[0].values[0][0], 0, 'No more pending writes remain');
  });

  await t.test('the encrypted database file is not readable SQLite', async () => {
    const harness = new DurabilityHarness(tmpDir);
    await harness.init(SQL);

    const fileOnDisk = fs.readFileSync(harness.dbPath);
    assert.ok(isEncrypted(fileOnDisk), 'File on disk has INVOIXDB1 header');
    assert.equal(isPlaintextSqlite(fileOnDisk), false, 'File on disk cannot be read as plaintext SQLite');
  });

  await t.test('a wrong key fails loudly, not silently', async () => {
    const badKeyHarness = new DurabilityHarness(tmpDir, 'COMPLETELY_WRONG_KEY_HERE_9999');
    // Try to decrypt or init with wrong key
    await assert.rejects(
      async () => {
        const raw = fs.readFileSync(badKeyHarness.dbPath);
        decryptDatabase(raw, badKeyHarness.key);
      },
      (err) => {
        assert.equal(err.code, 'E_DB_CORRUPT');
        return true;
      },
      'Wrong key must fail loudly with E_DB_CORRUPT'
    );
  });

  await t.test('a plaintext live database opens once and is rewritten encrypted', async () => {
    const dir = path.join(tmpDir, 'plaintext-live');
    fs.mkdirSync(dir, { recursive: true });
    const harness = new DurabilityHarness(dir);

    // A valid SQLite file sitting at the encrypted path, in the clear.
    const seed = new SQL.Database();
    seed.run('CREATE TABLE seed_marker (id INTEGER PRIMARY KEY)');
    seed.run('INSERT INTO seed_marker (id) VALUES (1)');
    fs.writeFileSync(harness.dbPath, Buffer.from(seed.export()));
    seed.close();
    assert.ok(isPlaintextSqlite(fs.readFileSync(harness.dbPath)));

    await harness.init(SQL);
    assert.equal(harness.openedWith, 'plaintext', 'the boot path reports how it opened');

    const live = fs.readFileSync(harness.dbPath);
    assert.ok(isEncrypted(live), 'the live file is rewritten as an envelope');
    assert.equal(isPlaintextSqlite(live), false, 'no plaintext SQLite remains on disk');
  });

  await t.test('a plaintext backup is rejected, never restored', async () => {
    const dir = path.join(tmpDir, 'plaintext-backup');
    fs.mkdirSync(dir, { recursive: true });
    const harness = new DurabilityHarness(dir);
    const db = await harness.init(SQL);

    // A backup that somehow landed on disk in the clear. Restoring it would
    // silently turn the live encrypted database back into plaintext SQLite.
    const plaintextBackup = harness.dbPath + '.plain';
    fs.writeFileSync(plaintextBackup, Buffer.from(db.export()));
    assert.ok(isPlaintextSqlite(fs.readFileSync(plaintextBackup)));

    assert.throws(
      () => harness.restoreBackup(plaintextBackup, SQL),
      (err) => {
        assert.match(err.message, /plaintext/i, 'the rejection names the reason');
        return true;
      },
      'A plaintext backup must be rejected'
    );

    // The live database is untouched by the failed restore.
    const live = fs.readFileSync(harness.dbPath);
    assert.ok(isEncrypted(live), 'the live database is still an envelope');
  });

  await t.test('a legacy-key backup is accepted once and rewritten with the current key', async () => {
    const dir = path.join(tmpDir, 'legacy-backup');
    fs.mkdirSync(dir, { recursive: true });
    const harness = new DurabilityHarness(dir);
    const db = await harness.init(SQL);

    const plaintext = Buffer.from(db.export());
    const legacyFile = harness.dbPath + '.legacy';
    fs.writeFileSync(legacyFile, encryptDatabase(plaintext, legacyMachineKey()));

    assert.equal(harness.restoreBackup(legacyFile, SQL), true, 'a legacy-key backup still restores');

    const live = fs.readFileSync(harness.dbPath);
    assert.ok(isEncrypted(live), 'the restored live file is an envelope');
    assert.equal(
      isPlaintextSqlite(live),
      false,
      'the restored live file is never a plaintext copy of the backup'
    );

    const opened = decryptDatabaseDetailed(live, harness.key, {
      allowPlaintext: false,
      allowLegacyKey: false
    });
    assert.equal(opened.keyKind, 'current', 'the live file is re-encrypted with the current key');
  });

  await t.test('with no key provider and no explicit key, encryption fails loudly', () => {
    setKeyProvider(null);
    assert.throws(
      () => encryptDatabase(Buffer.from('SQLite format 3\0', 'ascii'), null),
      (err) => {
        assert.equal(err.code, 'E_ENCRYPTION_KEY_MISSING');
        return true;
      },
      'There must be no silent machine-derived fallback'
    );
  });

  await t.test('the key provider is used when no explicit key is passed', () => {
    const provided = crypto.randomBytes(32);
    setKeyProvider(() => provided);
    try {
      const payload = Buffer.from('SQLite format 3\0provider-test', 'ascii');
      const envelope = encryptDatabase(payload, null);
      const opened = decryptDatabaseDetailed(envelope, null, {
        allowPlaintext: false,
        allowLegacyKey: false
      });
      assert.equal(opened.keyKind, 'current');
      assert.ok(opened.buffer.equals(payload));
    } finally {
      setKeyProvider(null);
    }
  });
});
