'use strict';

/**
 * Per-user sync key.
 *
 * The key is 32 random bytes used directly as an AES-256-GCM key. It is shown
 * to the user as `INVX-` + RFC 4648 Base32 (52 characters, grouped in fours)
 * and is never derived from a passphrase. Nothing in this file touches Electron
 * or the filesystem, so it can be tested directly.
 */

const crypto = require('crypto');

const PREFIX = 'INVX-';
const RECOVERY_PREFIX = 'INVR-';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const KEY_BYTES = 32;
const RECOVERY_BYTES = 20;
const BASE32_LENGTH = 52;
const RECOVERY_BASE32_LENGTH = 32;
const GROUP_SIZE = 4;

function syncKeyError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function base32Encode(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(text) {
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of text) {
    const index = ALPHABET.indexOf(char);
    if (index === -1) {
      throw syncKeyError('E_SYNC_KEY_FORMAT', 'The sync key contains an invalid character.');
    }
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  if (bits >= 5 || (value & ((1 << bits) - 1)) !== 0) {
    throw syncKeyError('E_SYNC_KEY_FORMAT', 'The sync key has invalid padding.');
  }
  return Buffer.from(bytes);
}

function generateSyncKey() {
  return crypto.randomBytes(KEY_BYTES);
}

function assertKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) {
    throw syncKeyError('E_SYNC_KEY_FORMAT', 'The sync key must be 32 bytes.');
  }
  return key;
}

function formatSyncKey(key) {
  const encoded = base32Encode(assertKey(key));
  const groups = encoded.match(new RegExp(`.{1,${GROUP_SIZE}}`, 'g')) || [];
  return PREFIX + groups.join('-');
}

function parseSyncKey(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw syncKeyError('E_SYNC_KEY_REQUIRED', 'Enter your Invoix sync key.');
  }
  let value = text.trim().toUpperCase().replace(/\s+/g, '');
  if (value.startsWith(PREFIX)) value = value.slice(PREFIX.length);
  else if (value.startsWith('INVX')) value = value.slice(4);
  value = value.replace(/-/g, '');
  if (value.length !== BASE32_LENGTH) {
    throw syncKeyError('E_SYNC_KEY_FORMAT', 'That is not a complete Invoix sync key.');
  }
  const key = base32Decode(value);
  if (key.length !== KEY_BYTES) {
    throw syncKeyError('E_SYNC_KEY_FORMAT', 'That is not a valid Invoix sync key.');
  }
  return key;
}

function sha256Hex(key) {
  return crypto.createHash('sha256').update(assertKey(key)).digest('hex');
}

function syncKeyFingerprint(key) {
  return sha256Hex(key).slice(0, 8);
}

function syncKeyId(key) {
  return sha256Hex(key).slice(0, 16);
}

function syncKeysEqual(a, b) {
  if (!Buffer.isBuffer(a) || !Buffer.isBuffer(b) || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function maskSyncKey(key) {
  const formatted = formatSyncKey(key);
  return `${formatted.slice(0, 9)}••••-••••-••••-••••${formatted.slice(-4)}`;
}

function generateRecoveryKey() {
  const raw = crypto.randomBytes(RECOVERY_BYTES);
  const encoded = base32Encode(raw);
  const groups = encoded.match(new RegExp(`.{1,${GROUP_SIZE}}`, 'g')) || [];
  return RECOVERY_PREFIX + groups.join('-');
}

function normalizeRecoverySecret(secret) {
  if (typeof secret !== 'string' || !secret.trim()) {
    throw syncKeyError('E_VAULT_RECOVERY_REQUIRED', 'Enter your Invoix Recovery Key or passphrase.');
  }
  const trimmed = secret.normalize('NFKC').trim();
  const compact = trimmed.toUpperCase().replace(/[\s-]+/g, '');
  if (compact.startsWith('INVR') && compact.length === 4 + RECOVERY_BASE32_LENGTH) {
    const body = compact.slice(4);
    const decoded = base32Decode(body);
    if (decoded.length === RECOVERY_BYTES) {
      const groups = body.match(new RegExp(`.{1,${GROUP_SIZE}}`, 'g')) || [];
      return RECOVERY_PREFIX + groups.join('-');
    }
  }
  return trimmed;
}

module.exports = {
  PREFIX,
  RECOVERY_PREFIX,
  ALPHABET,
  KEY_BYTES,
  RECOVERY_BYTES,
  BASE32_LENGTH,
  RECOVERY_BASE32_LENGTH,
  base32Encode,
  base32Decode,
  generateSyncKey,
  formatSyncKey,
  parseSyncKey,
  syncKeyFingerprint,
  syncKeyId,
  syncKeysEqual,
  maskSyncKey,
  generateRecoveryKey,
  normalizeRecoverySecret,
};
