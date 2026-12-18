'use strict';

/**
 * Encrypted sync-key handoff file for Google Drive.
 *
 * The sync key itself never leaves the desktop in plaintext. It is wrapped with
 * a key-encryption key (KEK) derived from the Google ID token's stable `sub`
 * claim, so the web app can unwrap it after the same Google account signs in.
 *
 * File layout (JSON, UTF-8):
 *
 *   {
 *     "v": 1,
 *     "alg": "AES-256-GCM",
 *     "kdf": { "name": "HKDF-SHA256", "hash": "SHA-256", "salt": "base64" },
 *     "iv": "base64",
 *     "keyId": "16 hex",
 *     "keyFingerprint": "8 hex",
 *     "account": "user@example.com",
 *     "createdAt": "ISO",
 *     "updatedAt": "ISO",
 *     "wrappedKey": "base64(ciphertext || tag)"
 *   }
 *
 * The AES-GCM additional authenticated data is SHA-256(canonicalJson(header))
 * where the header is every field above except `wrappedKey`. `sub` is never
 * stored in the file. Both web and desktop can reproduce the header hash.
 */

const crypto = require('crypto');
const {
  KEY_BYTES,
  syncKeyFingerprint,
  syncKeyId,
  syncKeysEqual,
  normalizeRecoverySecret,
} = require('./sync-key');

const KEY_FILE_VERSION = 1;
const KEY_FILE_VERSION_V2 = 2;
const ALG = 'AES-256-GCM';
const KDF_NAME = 'HKDF-SHA256';
const KDF_NAME_V2 = 'PBKDF2-SHA256';
const KDF_HASH = 'SHA-256';
const KDF_INFO = 'invoix-sync-key-v1';
const KDF_ITERATIONS_V2 = 210000;
const SALT_LENGTH = 32;
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const WRAPPED_MIN_LENGTH = KEY_BYTES + TAG_LENGTH;
const MAX_KEY_FILE_BYTES = 32 * 1024;

function keyFileError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

/**
 * Stable JSON: object keys sorted recursively, no insignificant whitespace.
 * Must stay byte-for-byte compatible with `src/lib/syncCrypto.js` on the web.
 */
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  }
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
}

function headerForAad(file) {
  if (!file || typeof file !== 'object') {
    throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file could not be read.');
  }
  const { wrappedKey, ...header } = file;
  return header;
}

function headerHash(file) {
  return crypto.createHash('sha256').update(canonicalJson(headerForAad(file)), 'utf8').digest();
}

function decodeBase64(value, expectedLength, label) {
  if (typeof value !== 'string' || !value) {
    throw keyFileError('E_KEY_FILE_FORMAT', `The sync-key file is missing its ${label}.`);
  }
  let buffer;
  try {
    buffer = Buffer.from(value, 'base64');
  } catch (e) {
    throw keyFileError('E_KEY_FILE_FORMAT', `The sync-key file has an unreadable ${label}.`);
  }
  if (expectedLength && buffer.length !== expectedLength) {
    throw keyFileError('E_KEY_FILE_FORMAT', `The sync-key file has an invalid ${label}.`);
  }
  return buffer;
}

function deriveKek(sub, salt) {
  if (typeof sub !== 'string' || !sub.trim()) {
    throw keyFileError('E_KEY_FILE_SUB', 'Google did not return a stable account id.');
  }
  const derived = crypto.hkdfSync(
    'sha256',
    Buffer.from(sub.trim(), 'utf8'),
    salt,
    Buffer.from(KDF_INFO, 'utf8'),
    KEY_BYTES
  );
  return Buffer.from(derived);
}

function deriveKekV2(recoveryKey, sub, salt, iterations = KDF_ITERATIONS_V2) {
  if (typeof sub !== 'string' || !sub.trim()) {
    throw keyFileError('E_KEY_FILE_SUB', 'Google did not return a stable account id.');
  }
  const secret = normalizeRecoverySecret(recoveryKey);
  const iters = Number(iterations);
  if (!Number.isInteger(iters) || iters < 10000 || iters > 2000000) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file has invalid key-derivation iterations.');
  }
  return crypto.pbkdf2Sync(
    Buffer.from(`${secret}\u0000${sub.trim()}`, 'utf8'),
    salt,
    iters,
    KEY_BYTES,
    'sha256'
  );
}

function validateKeyFile(file) {
  if (!file || typeof file !== 'object' || Array.isArray(file)) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file could not be read.');
  }
  if (file.v !== KEY_FILE_VERSION && file.v !== KEY_FILE_VERSION_V2) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'This sync-key file was created by a different version of Invoix.');
  }
  if (file.alg !== ALG) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file uses an unsupported encryption method.');
  }
  if (file.v === KEY_FILE_VERSION_V2) {
    if (!file.kdf || file.kdf.name !== KDF_NAME_V2 || file.kdf.hash !== KDF_HASH) {
      throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file uses an unsupported key-derivation method.');
    }
    const iters = Number(file.kdf.iterations);
    if (!Number.isInteger(iters) || iters < 10000 || iters > 2000000) {
      throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file has invalid key-derivation iterations.');
    }
  } else if (!file.kdf || file.kdf.name !== KDF_NAME || file.kdf.hash !== KDF_HASH) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file uses an unsupported key-derivation method.');
  }
  const salt = decodeBase64(file.kdf.salt, null, 'salt');
  if (salt.length !== SALT_LENGTH) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file has an invalid salt.');
  }
  const iv = decodeBase64(file.iv, IV_LENGTH, 'initialisation vector');
  if (typeof file.keyId !== 'string' || !/^[0-9a-f]{16}$/i.test(file.keyId)) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file has an invalid key id.');
  }
  if (typeof file.keyFingerprint !== 'string' || !/^[0-9a-f]{8}$/i.test(file.keyFingerprint)) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file has an invalid fingerprint.');
  }
  const wrappedKey = decodeBase64(file.wrappedKey, null, 'wrapped key');
  if (wrappedKey.length < WRAPPED_MIN_LENGTH) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file has an invalid wrapped key.');
  }
  return { salt, iv, wrappedKey };
}

/**
 * Wrap a 32-byte sync key for a Google account.
 *
 * @param {object} options
 * @param {Buffer} options.key
 * @param {string} options.sub Google ID-token subject
 * @param {string} [options.account] email, informational only
 * @param {string} [options.createdAt] preserve when re-wrapping
 * @param {string} [options.now] deterministic tests
 * @returns {object} the JSON key file
 */
function wrapSyncKey({ key, sub, account = '', createdAt, now } = {}) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw keyFileError('E_SYNC_KEY_FORMAT', 'The sync key must be 32 bytes.');
  }
  const salt = crypto.randomBytes(SALT_LENGTH);
  const iv = crypto.randomBytes(IV_LENGTH);
  const timestamp = now || new Date().toISOString();
  const file = {
    v: KEY_FILE_VERSION,
    alg: ALG,
    kdf: { name: KDF_NAME, hash: KDF_HASH, salt: salt.toString('base64') },
    iv: iv.toString('base64'),
    keyId: syncKeyId(key),
    keyFingerprint: syncKeyFingerprint(key),
    account: String(account || ''),
    createdAt: createdAt || timestamp,
    updatedAt: timestamp,
  };
  const kek = deriveKek(sub, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv);
  cipher.setAAD(headerHash(file));
  const ciphertext = Buffer.concat([cipher.update(key), cipher.final()]);
  const tag = cipher.getAuthTag();
  file.wrappedKey = Buffer.concat([ciphertext, tag]).toString('base64');
  return file;
}

/**
 * Unwrap a sync key with the Google subject. Throws a typed error on tampering,
 * a wrong account, or a key/fingerprint mismatch.
 *
 * @param {object} options
 * @param {object|string} options.file parsed key file or its JSON text
 * @param {string} options.sub Google ID-token subject
 * @returns {Buffer} 32-byte sync key
 */
function unwrapSyncKey({ file, sub } = {}) {
  const parsed = typeof file === 'string' ? parseKeyFile(file) : file;
  const { salt, iv, wrappedKey } = validateKeyFile(parsed);
  const kek = deriveKek(sub, salt);
  const tag = wrappedKey.subarray(wrappedKey.length - TAG_LENGTH);
  const ciphertext = wrappedKey.subarray(0, wrappedKey.length - TAG_LENGTH);

  let key;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', kek, iv);
    decipher.setAAD(headerHash(parsed));
    decipher.setAuthTag(tag);
    key = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (e) {
    throw keyFileError(
      'E_KEY_FILE_AUTH',
      'This sync-key file does not belong to the signed-in Google account, or it has been tampered with.'
    );
  }

  if (key.length !== KEY_BYTES) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file contains an invalid key.');
  }
  if (syncKeyId(key) !== String(parsed.keyId).toLowerCase()) {
    throw keyFileError('E_KEY_FILE_MISMATCH', 'The sync-key file key id does not match its contents.');
  }
  if (syncKeyFingerprint(key) !== String(parsed.keyFingerprint).toLowerCase()) {
    throw keyFileError('E_KEY_FILE_MISMATCH', 'The sync-key file fingerprint does not match its contents.');
  }
  return key;
}

function parseKeyFile(input) {
  let value = input;
  if (Buffer.isBuffer(value)) {
    if (value.length > MAX_KEY_FILE_BYTES) {
      throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file is too large.');
    }
    value = value.toString('utf8');
  }
  if (typeof value === 'string') {
    if (Buffer.byteLength(value, 'utf8') > MAX_KEY_FILE_BYTES) {
      throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file is too large.');
    }
    try {
      value = JSON.parse(value);
    } catch (e) {
      throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file is not valid JSON.');
    }
  }
  validateKeyFile(value);
  return value;
}

function serializeKeyFile(file) {
  validateKeyFile(file);
  return `${JSON.stringify(file, null, 2)}\n`;
}

function keyFileName(keyId) {
  if (!/^[0-9a-f]{16}$/i.test(String(keyId || ''))) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'A valid key id is required.');
  }
  return `invoix-key-${String(keyId).toLowerCase()}.json`;
}

function keyFileMatches(file, key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) return false;
  return (
    String((file && file.keyId) || '').toLowerCase() === syncKeyId(key) &&
    String((file && file.keyFingerprint) || '').toLowerCase() === syncKeyFingerprint(key)
  );
}

/**
 * Wrap a 32-byte sync key using v2 Recovery Key + Google `sub` (PBKDF2-SHA256).
 * Omits raw email/account PII from the file.
 */
function wrapSyncKeyV2({ key, sub, recoveryKey, vaultId = '', createdAt, now } = {}) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw keyFileError('E_SYNC_KEY_FORMAT', 'The sync key must be 32 bytes.');
  }
  const salt = crypto.randomBytes(SALT_LENGTH);
  const iv = crypto.randomBytes(IV_LENGTH);
  const timestamp = now || new Date().toISOString();
  const keyId = syncKeyId(key);
  const file = {
    v: KEY_FILE_VERSION_V2,
    alg: ALG,
    kdf: {
      name: KDF_NAME_V2,
      hash: KDF_HASH,
      iterations: KDF_ITERATIONS_V2,
      salt: salt.toString('base64'),
    },
    iv: iv.toString('base64'),
    keyId,
    keyFingerprint: syncKeyFingerprint(key),
    keyRef: keyId,
    ...(vaultId ? { vaultId: String(vaultId) } : {}),
    createdAt: createdAt || timestamp,
    updatedAt: timestamp,
  };
  const kek = deriveKekV2(recoveryKey, sub, salt, KDF_ITERATIONS_V2);
  const cipher = crypto.createCipheriv('aes-256-gcm', kek, iv);
  cipher.setAAD(headerHash(file));
  const ciphertext = Buffer.concat([cipher.update(key), cipher.final()]);
  const tag = cipher.getAuthTag();
  file.wrappedKey = Buffer.concat([ciphertext, tag]).toString('base64');
  return file;
}

function unwrapSyncKeyV2({ file, sub, recoveryKey } = {}) {
  const parsed = typeof file === 'string' ? parseKeyFile(file) : file;
  if (!parsed || parsed.v !== KEY_FILE_VERSION_V2) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'Expected a v2 recovery-key wrapped key file.');
  }
  const { salt, iv, wrappedKey } = validateKeyFile(parsed);
  if (typeof recoveryKey !== 'string' || !recoveryKey.trim()) {
    throw keyFileError(
      'E_VAULT_RECOVERY_REQUIRED',
      'This Drive vault is protected by a Recovery Key. Enter your Recovery Key to unlock this device.'
    );
  }
  const kek = deriveKekV2(recoveryKey, sub, salt, parsed.kdf.iterations);
  const tag = wrappedKey.subarray(wrappedKey.length - TAG_LENGTH);
  const ciphertext = wrappedKey.subarray(0, wrappedKey.length - TAG_LENGTH);

  let key;
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', kek, iv);
    decipher.setAAD(headerHash(parsed));
    decipher.setAuthTag(tag);
    key = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (e) {
    throw keyFileError(
      'E_KEY_FILE_AUTH',
      'The Recovery Key is incorrect, or this key file does not belong to the signed-in Google account.'
    );
  }

  if (key.length !== KEY_BYTES) {
    throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file contains an invalid key.');
  }
  if (syncKeyId(key) !== String(parsed.keyId).toLowerCase()) {
    throw keyFileError('E_KEY_FILE_MISMATCH', 'The sync-key file key id does not match its contents.');
  }
  if (syncKeyFingerprint(key) !== String(parsed.keyFingerprint).toLowerCase()) {
    throw keyFileError('E_KEY_FILE_MISMATCH', 'The sync-key file fingerprint does not match its contents.');
  }
  return key;
}

/**
 * Unwrap a key file. `allowLegacy === false` blocks the old sub-only v1 KEK,
 * which must never be used to downgrade a vault that already has v2 key files.
 */
function unwrapSyncKeyAny({ file, sub, recoveryKey, allowLegacy = true } = {}) {
  const parsed = typeof file === 'string' ? parseKeyFile(file) : file;
  if (!parsed || typeof parsed !== 'object') {
    throw keyFileError('E_KEY_FILE_FORMAT', 'The sync-key file could not be read.');
  }
  if (parsed.v === KEY_FILE_VERSION_V2) {
    return unwrapSyncKeyV2({ file: parsed, sub, recoveryKey });
  }
  if (!allowLegacy) {
    throw keyFileError(
      'E_VAULT_RECOVERY_REQUIRED',
      'This vault is protected by a Recovery Key. Enter it to unlock this device.'
    );
  }
  return unwrapSyncKey({ file: parsed, sub });
}

function keysMatch(a, b) {
  return syncKeysEqual(a, b);
}

module.exports = {
  KEY_FILE_VERSION,
  KEY_FILE_VERSION_V2,
  ALG,
  KDF_NAME,
  KDF_NAME_V2,
  KDF_HASH,
  KDF_INFO,
  KDF_ITERATIONS_V2,
  SALT_LENGTH,
  IV_LENGTH,
  TAG_LENGTH,
  canonicalJson,
  headerForAad,
  headerHash,
  deriveKek,
  deriveKekV2,
  wrapSyncKey,
  unwrapSyncKey,
  wrapSyncKeyV2,
  unwrapSyncKeyV2,
  unwrapSyncKeyAny,
  parseKeyFile,
  serializeKeyFile,
  keyFileName,
  keyFileMatches,
  keysMatch,
};
