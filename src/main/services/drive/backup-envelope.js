'use strict';

/**
 * Encrypted backup envelope for Google Drive snapshots.
 *
 * Two formats share the same framing:
 *
 *   magic          10 bytes  "INVOIXBAK1" (v1) or "INVOIXBAK2" (v2)
 *   headerLength    4 bytes  uint32
 *   header       N bytes     UTF-8 JSON (plaintext, authenticated)
 *   tag            16 bytes  AES-GCM auth tag
 *   ciphertext      …        AES-256-GCM payload
 *
 * v1 derives the payload key from a passphrase with scrypt. It is kept only to
 * migrate old snapshots.
 *
 * v2 uses the per-user 32-byte sync key directly. The header carries the
 * `keyId` and `keyFingerprint`, and the whole header prefix is authenticated as
 * additional data, so neither the metadata nor the key identity can be changed
 * without breaking decryption. Nothing in this file touches Electron or the
 * filesystem, so it can be tested directly.
 */

const crypto = require('crypto');
const { promisify } = require('util');
const { syncKeyFingerprint, syncKeyId } = require('./sync-key');

const scrypt = promisify(crypto.scrypt);

const MAGIC_V1 = Buffer.from('INVOIXBAK1', 'ascii');
const MAGIC_V2 = Buffer.from('INVOIXBAK2', 'ascii');
const MAGIC_CAT_V2 = Buffer.from('INVOIXCAT2', 'ascii');
const MAGIC = MAGIC_V1;
const MAGIC_TEXT = MAGIC_V1.toString('ascii');
const FORMAT_VERSION_V1 = 1;
const FORMAT_VERSION_V2 = 2;
const FORMAT_VERSION = FORMAT_VERSION_V2;
const TAG_LENGTH = 16;
const IV_LENGTH = 12;
const SALT_LENGTH = 32;
const KEY_BYTES = 32;
const MAX_HEADER_LENGTH = 64 * 1024;
const MIN_PASSPHRASE_LENGTH = 8;
const MAX_PASSPHRASE_LENGTH = 1024;

// Deliberately fixed for files we write. Readers accept a small, bounded range
// so a future format bump can raise the cost without breaking old backups.
const KDF = Object.freeze({ name: 'scrypt', N: 32768, r: 8, p: 1 });

function envelopeError(code, message, detail) {
  const err = new Error(message);
  err.code = code;
  if (detail !== undefined) err.detail = detail;
  return err;
}

function normalizePassphrase(passphrase) {
  if (typeof passphrase !== 'string') {
    throw envelopeError('E_BACKUP_PASSPHRASE', 'Enter the backup passphrase.');
  }
  // Unicode-normalise so the same phrase typed on another keyboard/OS opens
  // the same backup.
  return passphrase.normalize('NFKC');
}

function validatePassphraseForSeal(passphrase) {
  const value = normalizePassphrase(passphrase);
  if (value.length < MIN_PASSPHRASE_LENGTH) {
    throw envelopeError(
      'E_BACKUP_PASSPHRASE_WEAK',
      `Use a backup passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters.`
    );
  }
  if (value.length > MAX_PASSPHRASE_LENGTH) {
    throw envelopeError(
      'E_BACKUP_PASSPHRASE',
      `The backup passphrase must be at most ${MAX_PASSPHRASE_LENGTH} characters.`
    );
  }
  return value;
}

function validateSyncKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw envelopeError('E_SYNC_KEY_FORMAT', 'The sync key must be 32 bytes.');
  }
  return key;
}

function validateKdf(kdf) {
  if (!kdf || typeof kdf !== 'object' || kdf.name !== 'scrypt') {
    throw envelopeError('E_BACKUP_FORMAT', 'The backup uses an unsupported key-derivation method.');
  }
  const N = Number(kdf.N);
  const r = Number(kdf.r);
  const p = Number(kdf.p);

  // Bounds keep a corrupt or hostile header from asking for gigabytes of RAM.
  const powerOfTwo = Number.isInteger(N) && N >= 4096 && N <= 262144 && (N & (N - 1)) === 0;
  if (!powerOfTwo || !Number.isInteger(r) || r < 1 || r > 8 || !Number.isInteger(p) || p < 1 || p > 4) {
    throw envelopeError('E_BACKUP_FORMAT', 'The backup has invalid key-derivation parameters.');
  }
  return { name: 'scrypt', N, r, p };
}

function decodeBase64(value, expectedLength, label) {
  if (typeof value !== 'string' || !value) {
    throw envelopeError('E_BACKUP_FORMAT', `The backup header is missing its ${label}.`);
  }
  let buffer;
  try {
    buffer = Buffer.from(value, 'base64');
  } catch (e) {
    throw envelopeError('E_BACKUP_FORMAT', `The backup header has an unreadable ${label}.`);
  }
  if (expectedLength && buffer.length !== expectedLength) {
    throw envelopeError('E_BACKUP_FORMAT', `The backup header has an invalid ${label}.`);
  }
  return buffer;
}

function scryptOptions(N, r, p) {
  // 128 * N * r is the working memory; leave headroom for Node's overhead.
  return { N, r, p, maxmem: 128 * N * r + 16 * 1024 * 1024 };
}

async function derivePayloadKey(passphrase, salt, kdf) {
  return scrypt(passphrase, salt, 32, scryptOptions(kdf.N, kdf.r, kdf.p));
}

function baseMeta(meta = {}) {
  const {
    createdAt,
    appVersion,
    schemaVersion,
    deviceId,
    deviceName,
    payload,
    kind,
    parentSnapshotId,
    ...extra
  } = meta;
  return {
    createdAt: createdAt || new Date().toISOString(),
    appVersion: String(appVersion || ''),
    schemaVersion: Number.isInteger(schemaVersion) ? schemaVersion : null,
    deviceId: String(deviceId || ''),
    deviceName: String(deviceName || ''),
    payload: 'sqlite',
    ...(kind ? { kind: String(kind) } : {}),
    ...(parentSnapshotId ? { parentSnapshotId: String(parentSnapshotId) } : {}),
    ...extra,
  };
}

function buildHeaderV1({ salt, iv, meta, kdf }) {
  return Buffer.from(
    JSON.stringify({
      v: FORMAT_VERSION_V1,
      alg: 'AES-256-GCM',
      kdf: {
        name: 'scrypt',
        N: kdf.N,
        r: kdf.r,
        p: kdf.p,
        salt: salt.toString('base64'),
      },
      iv: iv.toString('base64'),
      ...baseMeta(meta),
    }),
    'utf8'
  );
}

function buildHeaderV2({ iv, meta, key }) {
  return Buffer.from(
    JSON.stringify({
      v: FORMAT_VERSION_V2,
      alg: 'AES-256-GCM',
      keyId: syncKeyId(key),
      keyFingerprint: syncKeyFingerprint(key),
      iv: iv.toString('base64'),
      ...baseMeta(meta),
    }),
    'utf8'
  );
}

function frame(magic, headerBytes, iv, key, plaintext) {
  if (headerBytes.length > MAX_HEADER_LENGTH) {
    throw envelopeError('E_BACKUP_FORMAT', 'The backup header is too large.');
  }
  const length = Buffer.alloc(4);
  length.writeUInt32BE(headerBytes.length, 0);
  const prefix = Buffer.concat([magic, length, headerBytes]);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(prefix);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();

  return Buffer.concat([prefix, tag, ciphertext]);
}

/**
 * Encrypt a plaintext SQLite export.
 *
 * Pass `key` for the current v2 format. `passphrase` remains for v1 migration
 * and for opening old snapshots. Supplying both is a programming error.
 *
 * @param {object} options
 * @param {Buffer} options.plaintext
 * @param {string} [options.passphrase]
 * @param {Buffer} [options.key] 32-byte per-user sync key
 * @param {object} [options.meta] createdAt/appVersion/schemaVersion/deviceId/deviceName
 * @returns {Promise<Buffer>}
 */
async function sealBackup({ plaintext, passphrase, key, meta = {} } = {}) {
  if (!Buffer.isBuffer(plaintext) || plaintext.length === 0) {
    throw envelopeError('E_BACKUP_EMPTY', 'There is no database data to back up.');
  }
  if (key && passphrase) {
    throw envelopeError('E_BACKUP_KEY_CONFLICT', 'Use either the sync key or the legacy passphrase, not both.');
  }

  if (key) {
    validateSyncKey(key);
    const iv = crypto.randomBytes(IV_LENGTH);
    const headerBytes = buildHeaderV2({ iv, meta, key });
    return frame(MAGIC_V2, headerBytes, iv, key, plaintext);
  }

  const phrase = validatePassphraseForSeal(passphrase);
  const salt = crypto.randomBytes(SALT_LENGTH);
  const iv = crypto.randomBytes(IV_LENGTH);
  const derived = await derivePayloadKey(phrase, salt, KDF);
  const headerBytes = buildHeaderV1({ salt, iv, meta, kdf: KDF });
  return frame(MAGIC_V1, headerBytes, iv, derived, plaintext);
}

async function sealBackupWithKey({ plaintext, key, meta } = {}) {
  return sealBackup({ plaintext, key, meta });
}

function parseEnvelope(envelope) {
  if (!Buffer.isBuffer(envelope)) {
    throw envelopeError('E_BACKUP_FORMAT', 'The backup file could not be read.');
  }
  if (envelope.length < MAGIC_V1.length + 4 + TAG_LENGTH + 1) {
    throw envelopeError('E_BACKUP_FORMAT', 'The backup file is too small to be an Invoix backup.');
  }

  let version;
  if (envelope.subarray(0, MAGIC_V2.length).equals(MAGIC_V2)) {
    version = FORMAT_VERSION_V2;
  } else if (envelope.subarray(0, MAGIC_V1.length).equals(MAGIC_V1)) {
    version = FORMAT_VERSION_V1;
  } else {
    throw envelopeError('E_BACKUP_FORMAT', 'This is not an Invoix backup file.');
  }

  const lengthOffset = MAGIC_V1.length;
  const headerLength = envelope.readUInt32BE(lengthOffset);
  if (headerLength < 2 || headerLength > MAX_HEADER_LENGTH) {
    throw envelopeError('E_BACKUP_FORMAT', 'The backup header is invalid.');
  }

  const headerStart = lengthOffset + 4;
  const headerEnd = headerStart + headerLength;
  const tagEnd = headerEnd + TAG_LENGTH;
  if (envelope.length <= tagEnd) {
    throw envelopeError('E_BACKUP_FORMAT', 'The backup file is truncated.');
  }

  const headerBytes = envelope.subarray(headerStart, headerEnd);
  let header;
  try {
    header = JSON.parse(headerBytes.toString('utf8'));
  } catch (e) {
    throw envelopeError('E_BACKUP_FORMAT', 'The backup header could not be read.');
  }
  if (!header || header.v !== version) {
    throw envelopeError(
      'E_BACKUP_FORMAT',
      'This backup was created by a different version of Invoix.'
    );
  }
  if (header.alg !== 'AES-256-GCM') {
    throw envelopeError('E_BACKUP_FORMAT', 'The backup uses an unsupported encryption method.');
  }
  if (header.payload !== 'sqlite') {
    throw envelopeError('E_BACKUP_FORMAT', 'The backup does not contain an Invoix database.');
  }

  const iv = decodeBase64(header.iv, IV_LENGTH, 'initialisation vector');
  const tag = envelope.subarray(headerEnd, tagEnd);
  const ciphertext = envelope.subarray(tagEnd);

  if (version === FORMAT_VERSION_V2) {
    if (typeof header.keyId !== 'string' || !/^[0-9a-f]{16}$/i.test(header.keyId)) {
      throw envelopeError('E_BACKUP_FORMAT', 'The backup header has an invalid key id.');
    }
    if (typeof header.keyFingerprint !== 'string' || !/^[0-9a-f]{8}$/i.test(header.keyFingerprint)) {
      throw envelopeError('E_BACKUP_FORMAT', 'The backup header has an invalid key fingerprint.');
    }
    return {
      version,
      header,
      iv,
      tag,
      ciphertext,
      aad: envelope.subarray(0, headerEnd),
    };
  }

  const kdf = validateKdf(header.kdf);
  const salt = decodeBase64(header.kdf.salt, null, 'salt');
  if (salt.length < 16 || salt.length > 64) {
    throw envelopeError('E_BACKUP_FORMAT', 'The backup header has an invalid salt.');
  }
  return {
    version,
    header,
    kdf,
    salt,
    iv,
    tag,
    ciphertext,
    aad: envelope.subarray(0, headerEnd),
  };
}

function decryptFrame(parsed, key, wrongKeyCode, wrongKeyMessage) {
  let plaintext;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, parsed.iv);
    decipher.setAAD(parsed.aad);
    decipher.setAuthTag(parsed.tag);
    plaintext = Buffer.concat([decipher.update(parsed.ciphertext), decipher.final()]);
  } catch (e) {
    throw envelopeError(wrongKeyCode, wrongKeyMessage);
  }

  if (!isSqliteBuffer(plaintext)) {
    throw envelopeError('E_BACKUP_NOT_DB', 'The backup does not contain an Invoix database.');
  }
  return plaintext;
}

/**
 * Decrypt an Invoix backup envelope.
 *
 * @param {object} options
 * @param {Buffer} options.envelope
 * @param {string} [options.passphrase] for v1 snapshots
 * @param {Buffer} [options.key] for v2 snapshots
 * @returns {Promise<{plaintext: Buffer, header: object, version: number}>}
 */
async function openBackup({ envelope, passphrase, key } = {}) {
  const parsed = parseEnvelope(envelope);

  if (parsed.version === FORMAT_VERSION_V2) {
    if (!key) {
      throw envelopeError('E_BACKUP_KEY_REQUIRED', 'Enter your Invoix sync key to open this backup.');
    }
    validateSyncKey(key);
    if (
      syncKeyId(key) !== String(parsed.header.keyId).toLowerCase() ||
      syncKeyFingerprint(key) !== String(parsed.header.keyFingerprint).toLowerCase()
    ) {
      throw envelopeError(
        'E_BACKUP_WRONG_KEY',
        'This backup was encrypted with a different sync key. Use the key that was active when it was created.'
      );
    }
    const plaintext = decryptFrame(
      parsed,
      key,
      'E_BACKUP_AUTH',
      'Wrong sync key, or the backup file is corrupted.'
    );
    return { plaintext, header: parsed.header, version: parsed.version };
  }

  if (key) {
    throw envelopeError('E_BACKUP_FORMAT', 'This is an older passphrase-protected backup. Enter its passphrase.');
  }
  const phrase = normalizePassphrase(passphrase);
  if (!phrase) throw envelopeError('E_BACKUP_PASSPHRASE', 'Enter the backup passphrase.');
  const derived = await derivePayloadKey(phrase, parsed.salt, parsed.kdf);
  const plaintext = decryptFrame(
    parsed,
    derived,
    'E_BACKUP_AUTH',
    'Wrong backup passphrase, or the backup file is corrupted.'
  );
  return { plaintext, header: parsed.header, version: parsed.version };
}

async function openBackupWithKey({ envelope, key } = {}) {
  return openBackup({ envelope, key });
}

function isSqliteBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) return false;
  return buffer.subarray(0, 16).toString('binary') === 'SQLite format 3\u0000';
}

function isV2Envelope(envelope) {
  return (
    Buffer.isBuffer(envelope) &&
    envelope.length >= MAGIC_V2.length &&
    envelope.subarray(0, MAGIC_V2.length).equals(MAGIC_V2)
  );
}

function isCatalogEnvelope(envelope) {
  return (
    Buffer.isBuffer(envelope) &&
    envelope.length >= MAGIC_CAT_V2.length &&
    envelope.subarray(0, MAGIC_CAT_V2.length).equals(MAGIC_CAT_V2)
  );
}

async function sealCatalog({ catalog, key, meta = {} } = {}) {
  validateSyncKey(key);
  const payloadText = typeof catalog === 'string' ? catalog : JSON.stringify(catalog);
  const plaintext = Buffer.from(payloadText, 'utf8');
  if (!plaintext.length) {
    throw envelopeError('E_CATALOG_FORMAT', 'There is no catalog data to seal.');
  }
  const iv = crypto.randomBytes(IV_LENGTH);
  const headerBytes = Buffer.from(
    JSON.stringify({
      v: FORMAT_VERSION_V2,
      alg: 'AES-256-GCM',
      payload: 'catalog',
      keyId: syncKeyId(key),
      keyFingerprint: syncKeyFingerprint(key),
      iv: iv.toString('base64'),
      vaultId: String((catalog && catalog.vaultId) || meta.vaultId || ''),
      revision: Number((catalog && catalog.revision) || meta.revision || 1),
      updatedAt: String((catalog && catalog.updatedAt) || meta.updatedAt || new Date().toISOString()),
    }),
    'utf8'
  );
  return frame(MAGIC_CAT_V2, headerBytes, iv, key, plaintext);
}

function parseCatalogEnvelope(envelope) {
  if (!Buffer.isBuffer(envelope) || envelope.length < MAGIC_CAT_V2.length + 4 + TAG_LENGTH + 2) {
    throw envelopeError('E_CATALOG_FORMAT', 'The catalog file is invalid or truncated.');
  }
  if (!isCatalogEnvelope(envelope)) {
    throw envelopeError('E_CATALOG_FORMAT', 'This file is not an Invoix encrypted catalog.');
  }
  const headerLength = envelope.readUInt32BE(MAGIC_CAT_V2.length);
  if (headerLength < 2 || headerLength > MAX_HEADER_LENGTH) {
    throw envelopeError('E_CATALOG_FORMAT', 'The catalog header is invalid.');
  }
  const headerStart = MAGIC_CAT_V2.length + 4;
  const headerEnd = headerStart + headerLength;
  const tagEnd = headerEnd + TAG_LENGTH;
  if (envelope.length <= tagEnd) {
    throw envelopeError('E_CATALOG_FORMAT', 'The catalog file is truncated.');
  }
  let header;
  try {
    header = JSON.parse(envelope.subarray(headerStart, headerEnd).toString('utf8'));
  } catch (e) {
    throw envelopeError('E_CATALOG_FORMAT', 'The catalog header could not be read.');
  }
  if (!header || header.v !== FORMAT_VERSION_V2 || header.alg !== 'AES-256-GCM' || header.payload !== 'catalog') {
    throw envelopeError('E_CATALOG_FORMAT', 'This catalog was created by an unsupported version of Invoix.');
  }
  if (typeof header.keyId !== 'string' || !/^[0-9a-f]{16}$/i.test(header.keyId)) {
    throw envelopeError('E_CATALOG_FORMAT', 'The catalog header has an invalid key id.');
  }
  if (typeof header.keyFingerprint !== 'string' || !/^[0-9a-f]{8}$/i.test(header.keyFingerprint)) {
    throw envelopeError('E_CATALOG_FORMAT', 'The catalog header has an invalid key fingerprint.');
  }
  return {
    version: header.v,
    header,
    iv: decodeBase64(header.iv, IV_LENGTH, 'initialisation vector'),
    tag: envelope.subarray(headerEnd, tagEnd),
    ciphertext: envelope.subarray(tagEnd),
    aad: envelope.subarray(0, headerEnd),
  };
}

async function openCatalog({ envelope, key } = {}) {
  const parsed = parseCatalogEnvelope(envelope);
  if (!key) {
    throw envelopeError('E_BACKUP_KEY_REQUIRED', 'Enter your Invoix sync key to unlock the catalog.');
  }
  validateSyncKey(key);
  if (
    syncKeyId(key) !== String(parsed.header.keyId).toLowerCase() ||
    syncKeyFingerprint(key) !== String(parsed.header.keyFingerprint).toLowerCase()
  ) {
    throw envelopeError(
      'E_BACKUP_WRONG_KEY',
      'This catalog was encrypted with a different sync key.'
    );
  }
  let plaintext;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, parsed.iv);
    decipher.setAAD(parsed.aad);
    decipher.setAuthTag(parsed.tag);
    plaintext = Buffer.concat([decipher.update(parsed.ciphertext), decipher.final()]);
  } catch (e) {
    throw envelopeError('E_BACKUP_AUTH', 'Wrong sync key, or the catalog file is corrupted.');
  }
  let catalog;
  try {
    catalog = JSON.parse(plaintext.toString('utf8'));
  } catch (e) {
    throw envelopeError('E_CATALOG_FORMAT', 'The decrypted catalog JSON could not be parsed.');
  }
  return { catalog, header: parsed.header };
}

module.exports = {
  MAGIC,
  MAGIC_TEXT,
  MAGIC_V1,
  MAGIC_V2,
  MAGIC_CAT_V2,
  FORMAT_VERSION,
  FORMAT_VERSION_V1,
  FORMAT_VERSION_V2,
  TAG_LENGTH,
  IV_LENGTH,
  SALT_LENGTH,
  KEY_BYTES,
  MIN_PASSPHRASE_LENGTH,
  MAX_PASSPHRASE_LENGTH,
  KDF,
  sealBackup,
  sealBackupWithKey,
  openBackup,
  openBackupWithKey,
  sealCatalog,
  openCatalog,
  parseEnvelope,
  parseCatalogEnvelope,
  isSqliteBuffer,
  isV2Envelope,
  isCatalogEnvelope,
  normalizePassphrase,
  validatePassphraseForSeal,
  validateSyncKey,
};
