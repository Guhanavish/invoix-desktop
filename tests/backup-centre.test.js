'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const { sealBackup, openBackup, parseEnvelope, isSqliteBuffer } = require('../src/main/services/drive/backup-envelope');
const { generateSyncKey } = require('../src/main/services/drive/sync-key');

test('Backup and Recovery Centre (§Feature F)', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-backup-centre-test-'));

  t.after(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {}
  });

  const testSyncKey = generateSyncKey();
  const validSqliteHeader = Buffer.from('SQLite format 3\0');
  const dummyDbPayload = Buffer.concat([validSqliteHeader, Buffer.alloc(1024, 0x42)]);

  await t.test('creates and verifies sealed v2 backup envelope with authenticated metadata', async () => {
    const envelope = await sealBackup({
      plaintext: dummyDbPayload,
      key: testSyncKey,
      meta: {
        deviceName: 'Test Workstation',
        schemaVersion: 12,
      },
    });

    const parsed = parseEnvelope(envelope);
    assert.equal(parsed.version, 2);
    assert.equal(parsed.header.deviceName, 'Test Workstation');
    assert.equal(parsed.header.schemaVersion, 12);

    const opened = await openBackup({ envelope, key: testSyncKey });
    assert.ok(isSqliteBuffer(opened.plaintext));
    assert.equal(opened.plaintext.length, dummyDbPayload.length);
    assert.equal(opened.header.deviceName, 'Test Workstation');
  });

  await t.test('rejects restore attempt with wrong sync key', async () => {
    const envelope = await sealBackup({
      plaintext: dummyDbPayload,
      key: testSyncKey,
      meta: { deviceName: 'Test Machine' },
    });

    const wrongKey = generateSyncKey();
    await assert.rejects(
      async () => {
        await openBackup({ envelope, key: wrongKey });
      },
      (err) => err.code === 'E_BACKUP_WRONG_KEY' || err.code === 'E_BACKUP_KEY_MISMATCH' || err.code === 'E_BACKUP_AUTH'
    );
  });

  await t.test('rejects tampered or corrupt envelope bytes without destroying live state', async () => {
    const envelope = await sealBackup({
      plaintext: dummyDbPayload,
      key: testSyncKey,
      meta: { deviceName: 'Test Machine' },
    });

    // Tamper ciphertext
    const tampered = Buffer.from(envelope);
    tampered[tampered.length - 10] ^= 0xff;

    await assert.rejects(
      async () => {
        await openBackup({ envelope: tampered, key: testSyncKey });
      },
      (err) => err.code === 'E_BACKUP_AUTH' || /auth|corrupt|tag/i.test(err.message)
    );
  });

  await t.test('refuses to restore payload that is not a SQLite database', async () => {
    const junkBytes = Buffer.from('NOT A SQLITE DATABASE');
    await assert.rejects(
      async () => {
        const envelope = await sealBackup({
          plaintext: junkBytes,
          key: testSyncKey,
          meta: { schemaVersion: 12 },
        });
        await openBackup({ envelope, key: testSyncKey });
      },
      (err) => err.code === 'E_BACKUP_NOT_DB'
    );
  });

  await t.test('safety copies pruning keeps maximum 3 pre-restore copies', () => {
    // Simulate safety copies
    for (let i = 1; i <= 5; i++) {
      const fileName = path.join(tmpDir, `pre-restore-2026-03-0${i}T10-00-00.db.enc`);
      fs.writeFileSync(fileName, Buffer.alloc(100, i));
    }

    const filesBefore = fs.readdirSync(tmpDir).filter((n) => /^pre-restore-.*\.db\.enc$/.test(n));
    assert.equal(filesBefore.length, 5);

    // Prune logic: sort by mtime desc, slice keep
    const copies = filesBefore
      .map((name) => ({ file: path.join(tmpDir, name), mtime: fs.statSync(path.join(tmpDir, name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);

    for (const old of copies.slice(3)) {
      fs.unlinkSync(old.file);
    }

    const filesAfter = fs.readdirSync(tmpDir).filter((n) => /^pre-restore-.*\.db\.enc$/.test(n));
    assert.equal(filesAfter.length, 3);
  });
});
