'use strict';

const crypto = require('crypto');
const os = require('os');

const MAGIC_HEADER = Buffer.from('INVOIXDB1', 'ascii'); // 9 bytes
const IV_LENGTH = 12; // 12 bytes for AES-GCM
const TAG_LENGTH = 16; // 16 bytes auth tag
const HEADER_LENGTH = MAGIC_HEADER.length + IV_LENGTH + TAG_LENGTH; // 37 bytes
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'ascii');

/**
 * The original v1 key derivation.
 *
 * This is NOT a secret, and must never be used to encrypt new data. The salt is
 * a constant compiled into the shipped bundle, and the remaining inputs
 * (hostname, username, platform, arch) are readable from the machine. Anyone
 * holding the installer and the machine can rebuild this key, so treating it as
 * encryption is a mistake.
 *
 * It is retained for exactly one purpose: to open databases written before the
 * keystore provider existed. The host must re-encrypt on the next save, and
 * `decryptDatabaseDetailed` reports `keyKind: 'legacy-machine'` so it can.
 *
 * @returns {Buffer} 32-byte key
 */
function legacyMachineKey() {
  const machineId = [
    process.env.COMPUTERNAME || os.hostname() || 'localhost',
    process.env.USERNAME || process.env.USER || 'invoix-user',
    os.platform(),
    os.arch()
  ].join('::');
  return crypto.createHash('sha256').update('INVOIX_MACHINE_SALT::' + machineId).digest();
}

/**
 * The host installs a provider that returns the current 32-byte key (or a
 * passphrase / base64 key string). The desktop supplies one backed by the OS
 * keystore (Electron `safeStorage` → DPAPI on Windows). Tests supply one
 * directly. There is deliberately no silent fallback: with no provider and no
 * explicit key, encryption and decryption fail loudly.
 *
 * @type {null | (() => (Buffer | string))}
 */
let keyProvider = null;

/** Install the key provider. Pass null to remove it. */
function setKeyProvider(fn) {
  keyProvider = typeof fn === 'function' ? fn : null;
}

/** @returns {null | (() => (Buffer | string))} */
function getKeyProvider() {
  return keyProvider;
}

/**
 * Normalise key material to a 32-byte Buffer.
 * @returns {Buffer|null} null when the material is unusable
 */
function normalizeKey(material) {
  if (Buffer.isBuffer(material) && material.length === 32) return material;
  if (typeof material === 'string' && material.length > 0) {
    return crypto.createHash('sha256').update(material).digest();
  }
  return null;
}

/**
 * Resolve the key to use: an explicit value wins, otherwise the installed
 * provider. Returns null when neither yields usable material — callers decide
 * whether that is fatal (it always is).
 *
 * @param {Buffer|string|null|undefined} explicit
 * @returns {Buffer|null}
 */
function deriveKey(explicit) {
  const fromExplicit = normalizeKey(explicit);
  if (fromExplicit) return fromExplicit;
  if (typeof keyProvider === 'function') {
    return normalizeKey(keyProvider());
  }
  return null;
}

function keyMissingError(purpose) {
  const err = new Error(
    `E_ENCRYPTION_KEY_MISSING: No encryption key is available to ${purpose}. ` +
      'The operating-system keystore did not supply one.'
  );
  err.code = 'E_ENCRYPTION_KEY_MISSING';
  return err;
}

function isEncrypted(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < MAGIC_HEADER.length) return false;
  return buffer.subarray(0, MAGIC_HEADER.length).equals(MAGIC_HEADER);
}

function isPlaintextSqlite(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < SQLITE_MAGIC.length) return false;
  return buffer.subarray(0, SQLITE_MAGIC.length).equals(SQLITE_MAGIC);
}

/**
 * Encrypt a plaintext SQLite export into the INVOIXDB1 envelope.
 *
 * @param {Buffer} plaintextBuffer
 * @param {Buffer|string|null} [passphraseOrKey] defaults to the installed provider
 * @returns {Buffer}
 * @throws {Error} E_ENCRYPTION_KEY_MISSING when no key can be resolved
 */
function encryptDatabase(plaintextBuffer, passphraseOrKey) {
  const key = deriveKey(passphraseOrKey);
  if (!key) throw keyMissingError('encrypt the database');

  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);

  const ciphertext = Buffer.concat([cipher.update(plaintextBuffer), cipher.final()]);
  const tag = cipher.getAuthTag();

  return Buffer.concat([MAGIC_HEADER, iv, tag, ciphertext]);
}

/** Attempt a single decryption with one key. Throws on auth failure. */
function decryptWithKey(encryptedBuffer, key) {
  const iv = encryptedBuffer.subarray(MAGIC_HEADER.length, MAGIC_HEADER.length + IV_LENGTH);
  const tag = encryptedBuffer.subarray(MAGIC_HEADER.length + IV_LENGTH, HEADER_LENGTH);
  const ciphertext = encryptedBuffer.subarray(HEADER_LENGTH);

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (cipherErr) {
    const err = new Error(`E_DB_CORRUPT: Decryption failed (bad key or corrupt file: ${cipherErr.message})`);
    err.code = 'E_DB_CORRUPT';
    err.detail = cipherErr.message;
    throw err;
  }
}

/**
 * Decrypt and report which key opened the envelope.
 *
 * Defaults are deliberately strict: a plaintext SQLite file is rejected unless
 * the caller explicitly opts in, so a backup written in the clear can never be
 * mistaken for a healthy encrypted database and restored silently.
 *
 * @param {Buffer} encryptedBuffer
 * @param {Buffer|string|null} [passphraseOrKey]
 * @param {{allowPlaintext?: boolean, allowLegacyKey?: boolean}} [options]
 * @returns {{buffer: Buffer, keyKind: 'current'|'legacy-machine'|'plaintext'}}
 */
function decryptDatabaseDetailed(encryptedBuffer, passphraseOrKey, options = {}) {
  const { allowPlaintext = false, allowLegacyKey = false } = options;

  if (!Buffer.isBuffer(encryptedBuffer)) {
    const err = new Error('E_DB_CORRUPT: Invalid database buffer');
    err.code = 'E_DB_CORRUPT';
    throw err;
  }

  if (isPlaintextSqlite(encryptedBuffer)) {
    if (allowPlaintext) {
      return { buffer: encryptedBuffer, keyKind: 'plaintext' };
    }
    const err = new Error(
      'E_DB_CORRUPT: Database is unencrypted plaintext when encryption is required'
    );
    err.code = 'E_DB_CORRUPT';
    err.detail = 'plaintext-rejected';
    throw err;
  }

  if (!isEncrypted(encryptedBuffer)) {
    const err = new Error('E_DB_CORRUPT: Missing INVOIXDB1 magic header on encrypted file');
    err.code = 'E_DB_CORRUPT';
    throw err;
  }

  if (encryptedBuffer.length < HEADER_LENGTH) {
    const err = new Error('E_DB_CORRUPT: Encrypted file is truncated (smaller than envelope header)');
    err.code = 'E_DB_CORRUPT';
    throw err;
  }

  const candidates = [];
  const primary = deriveKey(passphraseOrKey);
  if (primary) candidates.push({ key: primary, keyKind: 'current' });
  if (allowLegacyKey) candidates.push({ key: legacyMachineKey(), keyKind: 'legacy-machine' });

  if (candidates.length === 0) throw keyMissingError('decrypt the database');

  let lastError = null;
  for (const candidate of candidates) {
    try {
      return { buffer: decryptWithKey(encryptedBuffer, candidate.key), keyKind: candidate.keyKind };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || keyMissingError('decrypt the database');
}

/**
 * Decrypt an INVOIXDB1 envelope.
 *
 * @param {Buffer} encryptedBuffer
 * @param {Buffer|string|null} [passphraseOrKey]
 * @param {{allowPlaintext?: boolean, allowLegacyKey?: boolean}} [options]
 * @returns {Buffer}
 */
function decryptDatabase(encryptedBuffer, passphraseOrKey, options = {}) {
  return decryptDatabaseDetailed(encryptedBuffer, passphraseOrKey, options).buffer;
}

module.exports = {
  MAGIC_HEADER,
  HEADER_LENGTH,
  isEncrypted,
  isPlaintextSqlite,
  setKeyProvider,
  getKeyProvider,
  deriveKey,
  legacyMachineKey,
  encryptDatabase,
  decryptDatabase,
  decryptDatabaseDetailed
};
