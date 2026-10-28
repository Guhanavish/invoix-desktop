'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const {
  MAGIC_HEADER,
  isEncrypted,
  isPlaintextSqlite,
  encryptDatabase,
  decryptDatabase
} = require('../src/util/encryption');

test('Envelope Encryption suite (§Wave 0, Item 15)', async (t) => {
  const dummyPlaintextDb = Buffer.concat([
    Buffer.from('SQLite format 3\0', 'ascii'),
    Buffer.alloc(512, 0xAA)
  ]);
  const sampleKey = crypto.randomBytes(32);

  await t.test('the encrypted database file is not readable SQLite', () => {
    assert.ok(isPlaintextSqlite(dummyPlaintextDb), 'original is recognized as SQLite format 3');

    const encrypted = encryptDatabase(dummyPlaintextDb, sampleKey);
    assert.ok(isEncrypted(encrypted), 'encrypted buffer has INVOIXDB1 magic header');
    assert.ok(!isPlaintextSqlite(encrypted), 'encrypted buffer is NOT recognized as SQLite format 3');
    assert.equal(encrypted.subarray(0, MAGIC_HEADER.length).toString('ascii'), 'INVOIXDB1');
  });

  await t.test('decryption restores the exact plaintext', () => {
    const encrypted = encryptDatabase(dummyPlaintextDb, sampleKey);
    const decrypted = decryptDatabase(encrypted, sampleKey);

    assert.equal(decrypted.length, dummyPlaintextDb.length);
    assert.ok(decrypted.equals(dummyPlaintextDb), 'decrypted matches plaintext byte-for-byte');
  });

  await t.test('a wrong key fails loudly, not silently', () => {
    const encrypted = encryptDatabase(dummyPlaintextDb, sampleKey);
    const wrongKey = crypto.randomBytes(32);

    assert.throws(
      () => {
        decryptDatabase(encrypted, wrongKey);
      },
      (err) => {
        assert.ok(err.code === 'E_DB_CORRUPT' || err.message.includes('Decryption failed'));
        return true;
      },
      'Decryption with wrong key must throw E_DB_CORRUPT / fail loudly'
    );
  });

  await t.test('tampered ciphertext fails auth tag verification', () => {
    const encrypted = encryptDatabase(dummyPlaintextDb, sampleKey);
    // Tamper with one byte in the ciphertext payload
    encrypted[encrypted.length - 1] ^= 0xFF;

    assert.throws(
      () => {
        decryptDatabase(encrypted, sampleKey);
      },
      (err) => {
        assert.ok(err.code === 'E_DB_CORRUPT');
        return true;
      },
      'Tampered encrypted file must fail auth tag check and throw E_DB_CORRUPT'
    );
  });
});
