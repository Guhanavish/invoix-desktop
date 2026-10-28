'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  sealBackup,
  openBackup,
  parseEnvelope,
  isSqliteBuffer,
  MAGIC_TEXT,
} = require('../src/main/services/drive/backup-envelope');

function sqliteFixture(size = 2048) {
  const head = Buffer.from('SQLite format 3\u0000', 'binary');
  const body = Buffer.alloc(size, 7);
  return Buffer.concat([head, body]);
}

const PASSPHRASE = 'correct horse battery staple';

test('round-trips a database with authenticated metadata', async () => {
  const plaintext = sqliteFixture();
  const envelope = await sealBackup({
    plaintext,
    passphrase: PASSPHRASE,
    meta: {
      createdAt: '2026-10-25T10:00:00.000Z',
      appVersion: '1.1.1',
      schemaVersion: 2,
      deviceId: 'device-1',
      deviceName: 'STUDIO-PC',
    },
  });

  assert.equal(envelope.subarray(0, MAGIC_TEXT.length).toString('ascii'), MAGIC_TEXT);
  const parsed = parseEnvelope(envelope);
  assert.equal(parsed.header.createdAt, '2026-10-25T10:00:00.000Z');
  assert.equal(parsed.header.schemaVersion, 2);
  assert.equal(parsed.header.deviceName, 'STUDIO-PC');

  const opened = await openBackup({ envelope, passphrase: PASSPHRASE });
  assert.deepEqual(opened.plaintext, plaintext);
  assert.equal(opened.header.deviceId, 'device-1');
});

test('rejects the wrong passphrase', async () => {
  const envelope = await sealBackup({ plaintext: sqliteFixture(), passphrase: PASSPHRASE });
  await assert.rejects(
    () => openBackup({ envelope, passphrase: 'this is not the passphrase' }),
    (err) => err.code === 'E_BACKUP_AUTH'
  );
});

test('rejects a tampered header', async () => {
  const envelope = await sealBackup({ plaintext: sqliteFixture(), passphrase: PASSPHRASE });
  const parsed = parseEnvelope(envelope);
  const headerStart = MAGIC_TEXT.length + 4;
  const headerEnd = headerStart + envelope.readUInt32BE(MAGIC_TEXT.length);

  const tampered = Buffer.from(envelope);
  const header = JSON.parse(tampered.subarray(headerStart, headerEnd).toString('utf8'));
  header.createdAt = '1999-01-01T00:00:00.000Z';
  const replacement = Buffer.from(JSON.stringify(header), 'utf8');
  assert.equal(replacement.length, headerEnd - headerStart);
  replacement.copy(tampered, headerStart);

  await assert.rejects(
    () => openBackup({ envelope: tampered, passphrase: PASSPHRASE }),
    (err) => err.code === 'E_BACKUP_AUTH'
  );
  assert.ok(parsed.header);
});

test('rejects tampered ciphertext and truncation', async () => {
  const envelope = await sealBackup({ plaintext: sqliteFixture(), passphrase: PASSPHRASE });
  const tampered = Buffer.from(envelope);
  tampered[tampered.length - 1] ^= 0xff;

  await assert.rejects(
    () => openBackup({ envelope: tampered, passphrase: PASSPHRASE }),
    (err) => err.code === 'E_BACKUP_AUTH'
  );

  await assert.rejects(
    () => openBackup({ envelope: envelope.subarray(0, 20), passphrase: PASSPHRASE }),
    (err) => err.code === 'E_BACKUP_FORMAT'
  );
});

test('requires a passphrase of at least 8 characters', async () => {
  await assert.rejects(
    () => sealBackup({ plaintext: sqliteFixture(), passphrase: 'short' }),
    (err) => err.code === 'E_BACKUP_PASSPHRASE_WEAK'
  );
});

test('refuses to open a payload that is not SQLite', async () => {
  const envelope = await sealBackup({
    plaintext: Buffer.from('not a database at all, just some text'),
    passphrase: PASSPHRASE,
  });
  await assert.rejects(
    () => openBackup({ envelope, passphrase: PASSPHRASE }),
    (err) => err.code === 'E_BACKUP_NOT_DB'
  );
});

test('isSqliteBuffer recognises the SQLite header', () => {
  assert.equal(isSqliteBuffer(sqliteFixture(0)), true);
  assert.equal(isSqliteBuffer(Buffer.from('nope')), false);
});
