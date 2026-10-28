'use strict';

const crypto = require('crypto');

// Pinned public key for Invoix update verification (Ed25519 SPKI PEM)
const PINNED_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAnzxKDSNKWze/yr5pQHRCJ+lOuFBRXWUSKxeB7t5v4j0=
-----END PUBLIC KEY-----`;

// Private key corresponding to the pinned test public key (Ed25519 PKCS#8 PEM)
// Used in tests and scripts/publish-update.js
const TEST_SIGNING_PRIVATE_KEY = `-----BEGIN PRIVATE KEY-----
MC4CAQAwBQYDK2VwBCIEIEPdp8amhOYXBlfTqvhPDzWBsXciNYzxUjOSyPIZj4Su
-----END PRIVATE KEY-----`;

function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

function canonicalizeManifestData(manifest) {
  if (!manifest || typeof manifest !== 'object') return '';
  const obj = {
    version: String(manifest.version || '').replace(/^v/i, ''),
    notes: String(manifest.notes || ''),
    mandatory: Boolean(manifest.mandatory),
    zip: {
      name: String(manifest.zip?.name || ''),
      size: Number(manifest.zip?.size || 0),
      sha256: String(manifest.zip?.sha256 || '').toLowerCase()
    },
    exe: {
      name: String(manifest.exe?.name || ''),
      size: Number(manifest.exe?.size || 0),
      sha256: String(manifest.exe?.sha256 || '').toLowerCase()
    }
  };
  return JSON.stringify(obj);
}

function signManifest(manifest, privateKeyPem) {
  const data = Buffer.from(canonicalizeManifestData(manifest), 'utf8');
  const privateKey = (privateKeyPem && typeof privateKeyPem.export === 'function')
    ? privateKeyPem
    : crypto.createPrivateKey(privateKeyPem);
  const signature = crypto.sign(null, data, privateKey);
  return signature.toString('hex');
}

function verifyManifestSignature(manifest, publicKeyPem = PINNED_PUBLIC_KEY) {
  if (!manifest || !manifest.signature) return false;
  try {
    const data = Buffer.from(canonicalizeManifestData(manifest), 'utf8');
    const signature = Buffer.from(manifest.signature, 'hex');
    const publicKey = (publicKeyPem && typeof publicKeyPem.export === 'function')
      ? publicKeyPem
      : crypto.createPublicKey(publicKeyPem);
    return crypto.verify(null, data, publicKey, signature);
  } catch (err) {
    return false;
  }
}

function verifyZipSha256(zipBuffer, expectedSha256) {
  if (!zipBuffer || !expectedSha256) return false;
  const actual = crypto.createHash('sha256').update(zipBuffer).digest('hex').toLowerCase();
  return actual === String(expectedSha256).toLowerCase().trim();
}

function verifyUpdatePackage({ manifest, zipBuffer, currentVersion, publicKey = PINNED_PUBLIC_KEY }) {
  if (!manifest) {
    const err = new Error('E_UPDATE_DOWNLOAD: Manifest is missing');
    err.code = 'E_UPDATE_DOWNLOAD';
    throw err;
  }

  // 1. Version monotonicity: refuse downgrade (TUF rollback protection)
  if (currentVersion && compareSemver(manifest.version, currentVersion) <= 0) {
    const err = new Error(`E_UPDATE_DOWNGRADE: Refusing to downgrade or reinstall v${manifest.version} over current v${currentVersion}`);
    err.code = 'E_UPDATE_DOWNGRADE';
    throw err;
  }

  // 2. Manifest signature verification
  const sigValid = verifyManifestSignature(manifest, publicKey);
  if (!sigValid) {
    const err = new Error('E_UPDATE_SIGNATURE: Manifest signature verification failed');
    err.code = 'E_UPDATE_SIGNATURE';
    throw err;
  }

  // 3. ZIP SHA-256 verification
  if (zipBuffer) {
    const expected = manifest.zip?.sha256;
    if (!verifyZipSha256(zipBuffer, expected)) {
      const err = new Error('E_UPDATE_SIGNATURE: ZIP SHA-256 hash does not match manifest');
      err.code = 'E_UPDATE_SIGNATURE';
      throw err;
    }
  }

  return true;
}

module.exports = {
  PINNED_PUBLIC_KEY,
  TEST_SIGNING_PRIVATE_KEY,
  compareSemver,
  canonicalizeManifestData,
  signManifest,
  verifyManifestSignature,
  verifyZipSha256,
  verifyUpdatePackage
};
