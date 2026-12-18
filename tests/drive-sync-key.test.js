'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  generateSyncKey,
  formatSyncKey,
  parseSyncKey,
  syncKeyFingerprint,
  syncKeyId,
  base32Encode,
  base32Decode,
  generateRecoveryKey,
  normalizeRecoverySecret,
  PREFIX,
  RECOVERY_PREFIX,
} = require('../src/main/services/drive/sync-key');
const {
  wrapSyncKey,
  unwrapSyncKey,
  wrapSyncKeyV2,
  unwrapSyncKeyV2,
  unwrapSyncKeyAny,
  parseKeyFile,
  serializeKeyFile,
  keyFileName,
  canonicalJson,
  KDF_INFO,
} = require('../src/main/services/drive/key-file');
const {
  sealBackup,
  openBackup,
  sealCatalog,
  openCatalog,
  isCatalogEnvelope,
  parseEnvelope,
  isV2Envelope,
  MAGIC_V2,
} = require('../src/main/services/drive/backup-envelope');

const SUB = '117000000000000000001';
const ACCOUNT = 'owner@example.com';

function sqliteFixture(size = 2048) {
  const head = Buffer.from('SQLite format 3\u0000', 'binary');
  return Buffer.concat([head, Buffer.alloc(size, 7)]);
}

test('Base32 matches the RFC 4648 test vector', () => {
  assert.equal(base32Encode(Buffer.from('foo')), 'MZXW6');
  assert.deepEqual(base32Decode('MZXW6'), Buffer.from('foo'));
});

test('generates a 32-byte key with a stable display format', () => {
  const key = generateSyncKey();
  assert.equal(key.length, 32);
  const formatted = formatSyncKey(key);
  assert.ok(formatted.startsWith(PREFIX));
  const body = formatted.slice(PREFIX.length);
  assert.equal(body.length, 52 + 12); // 52 chars + 12 grouping dashes
  assert.equal(body.split('-').length, 13);
  assert.deepEqual(parseSyncKey(formatted), key);
  assert.deepEqual(parseSyncKey(formatted.toLowerCase().replace(/-/g, ' ')), key);
});

test('rejects malformed sync keys', () => {
  assert.throws(() => parseSyncKey(''), (err) => err.code === 'E_SYNC_KEY_REQUIRED');
  assert.throws(() => parseSyncKey('INVX-ABCD'), (err) => err.code === 'E_SYNC_KEY_FORMAT');
  assert.throws(
    () => parseSyncKey('INVX-' + 'A'.repeat(51) + 'B'),
    (err) => err.code === 'E_SYNC_KEY_FORMAT'
  );
});

test('fingerprint is the first 8 hex of SHA-256 and key id is 16 hex', () => {
  const key = Buffer.alloc(32, 1);
  assert.match(syncKeyFingerprint(key), /^[0-9a-f]{8}$/);
  assert.match(syncKeyId(key), /^[0-9a-f]{16}$/);
  assert.ok(syncKeyId(key).startsWith(syncKeyFingerprint(key)));
});

test('canonical JSON is stable regardless of key order', () => {
  assert.equal(canonicalJson({ b: 1, a: { d: 2, c: [3, { f: 4, e: 5 }] } }), '{"a":{"c":[3,{"e":5,"f":4}],"d":2},"b":1}');
  assert.equal(canonicalJson({ a: 1, b: 2 }), canonicalJson({ b: 2, a: 1 }));
});

test('wraps and unwraps a sync key for the same Google subject', () => {
  const key = generateSyncKey();
  const file = wrapSyncKey({ key, sub: SUB, account: ACCOUNT, now: '2026-10-26T10:00:00.000Z' });
  assert.equal(file.v, 1);
  assert.equal(file.keyId, syncKeyId(key));
  assert.equal(file.keyFingerprint, syncKeyFingerprint(key));
  assert.equal(file.account, ACCOUNT);
  assert.equal(file.kdf.name, 'HKDF-SHA256');
  assert.equal(file.kdf.hash, 'SHA-256');
  assert.equal(KDF_INFO, 'invoix-sync-key-v1');
  assert.ok(!JSON.stringify(file).includes(SUB));
  assert.deepEqual(unwrapSyncKey({ file, sub: SUB }), key);
  assert.deepEqual(unwrapSyncKey({ file: serializeKeyFile(file), sub: SUB }), key);
});

test('rejects the wrong Google subject and tampered key files', () => {
  const key = generateSyncKey();
  const file = wrapSyncKey({ key, sub: SUB, account: ACCOUNT });
  assert.throws(
    () => unwrapSyncKey({ file, sub: '999999999999999999999' }),
    (err) => err.code === 'E_KEY_FILE_AUTH'
  );

  const tampered = { ...file, account: 'attacker@example.com' };
  assert.throws(
    () => unwrapSyncKey({ file: tampered, sub: SUB }),
    (err) => err.code === 'E_KEY_FILE_AUTH'
  );

  const wrapped = Buffer.from(file.wrappedKey, 'base64');
  wrapped[0] ^= 0xff;
  assert.throws(
    () => unwrapSyncKey({ file: { ...file, wrappedKey: wrapped.toString('base64') }, sub: SUB }),
    (err) => err.code === 'E_KEY_FILE_AUTH'
  );
});

test('parses and names key files', () => {
  const key = generateSyncKey();
  const file = wrapSyncKey({ key, sub: SUB });
  assert.deepEqual(parseKeyFile(JSON.stringify(file)), file);
  assert.equal(keyFileName(file.keyId), `invoix-key-${file.keyId}.json`);
  assert.throws(() => keyFileName('nope'), (err) => err.code === 'E_KEY_FILE_FORMAT');
  assert.throws(() => parseKeyFile('{'), (err) => err.code === 'E_KEY_FILE_FORMAT');
});

test('v2 envelope round-trips with the sync key and authenticates the header', async () => {
  const key = generateSyncKey();
  const plaintext = sqliteFixture();
  const envelope = await sealBackup({
    plaintext,
    key,
    meta: { createdAt: '2026-10-26T10:00:00.000Z', schemaVersion: 3, deviceName: 'STUDIO-PC' },
  });

  assert.ok(envelope.subarray(0, MAGIC_V2.length).equals(MAGIC_V2));
  assert.equal(isV2Envelope(envelope), true);
  const parsed = parseEnvelope(envelope);
  assert.equal(parsed.version, 2);
  assert.equal(parsed.header.keyId, syncKeyId(key));
  assert.equal(parsed.header.keyFingerprint, syncKeyFingerprint(key));

  const opened = await openBackup({ envelope, key });
  assert.deepEqual(opened.plaintext, plaintext);
  assert.equal(opened.version, 2);
  assert.equal(opened.header.deviceName, 'STUDIO-PC');
});

test('v2 envelope rejects the wrong key and tampering', async () => {
  const key = generateSyncKey();
  const other = generateSyncKey();
  const envelope = await sealBackup({ plaintext: sqliteFixture(), key });

  await assert.rejects(
    () => openBackup({ envelope, key: other }),
    (err) => err.code === 'E_BACKUP_WRONG_KEY'
  );

  await assert.rejects(
    () => openBackup({ envelope }),
    (err) => err.code === 'E_BACKUP_KEY_REQUIRED'
  );

  const tampered = Buffer.from(envelope);
  tampered[tampered.length - 1] ^= 0xff;
  await assert.rejects(
    () => openBackup({ envelope: tampered, key }),
    (err) => err.code === 'E_BACKUP_AUTH'
  );
});

test('v1 passphrase snapshots still open for migration', async () => {
  const envelope = await sealBackup({
    plaintext: sqliteFixture(),
    passphrase: 'correct horse battery staple',
  });
  const opened = await openBackup({ envelope, passphrase: 'correct horse battery staple' });
  assert.equal(opened.version, 1);
  await assert.rejects(
    () => openBackup({ envelope, key: generateSyncKey() }),
    (err) => err.code === 'E_BACKUP_FORMAT'
  );
});

test('v2 recovery-key wrapping omits email PII, requires recovery key, and round-trips', () => {
  const key = generateSyncKey();
  const recoveryKey = generateRecoveryKey();
  assert.ok(recoveryKey.startsWith(RECOVERY_PREFIX));
  assert.equal(
    normalizeRecoverySecret(recoveryKey.toLowerCase().replace(/-/g, ' ')),
    recoveryKey
  );

  const v2File = wrapSyncKeyV2({ key, sub: SUB, recoveryKey, vaultId: 'vault-abc' });
  assert.equal(v2File.v, 2);
  assert.equal(v2File.kdf.name, 'PBKDF2-SHA256');
  assert.equal(v2File.kdf.iterations, 210000);
  assert.equal('account' in v2File, false, 'v2 key file must not store raw Google email PII');

  assert.throws(
    () => unwrapSyncKeyAny({ file: v2File, sub: SUB }),
    (err) => err.code === 'E_VAULT_RECOVERY_REQUIRED'
  );
  assert.throws(
    () => unwrapSyncKeyAny({ file: v2File, sub: SUB, recoveryKey: generateRecoveryKey() }),
    (err) => err.code === 'E_KEY_FILE_AUTH'
  );
  assert.deepEqual(
    unwrapSyncKeyAny({ file: v2File, sub: SUB, recoveryKey: recoveryKey.toLowerCase() }),
    key
  );
  assert.deepEqual(
    unwrapSyncKeyV2({ file: serializeKeyFile(v2File), sub: SUB, recoveryKey }),
    key
  );
});

test('encrypted catalog envelope seals, detects, and opens without mixing with SQLite snapshots', async () => {
  const key = generateSyncKey();
  const catalog = { v: 2, vaultId: 'vault-xyz', revision: 5, appProfile: { displayName: 'Acme' } };
  const envelope = await sealCatalog({ catalog, key });
  assert.equal(isCatalogEnvelope(envelope), true);
  assert.equal(isV2Envelope(envelope), false);

  const opened = await openCatalog({ envelope, key });
  assert.deepEqual(opened.catalog, catalog);
  await assert.rejects(
    () => openBackup({ envelope, key }),
    (err) => err.code === 'E_BACKUP_FORMAT'
  );
});
