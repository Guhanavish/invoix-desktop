'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const {
  PINNED_PUBLIC_KEY,
  TEST_SIGNING_PRIVATE_KEY,
  signManifest,
  verifyManifestSignature,
  verifyZipSha256,
  verifyUpdatePackage,
  compareSemver
} = require('../src/util/update-signer');

test('Update Signing & Verification suite (§Wave 0, Item 12)', async (t) => {
  const sampleZip = Buffer.from('FAKE-ZIP-CONTENT-FOR-TESTING-1.1.2');
  const zipSha256 = crypto.createHash('sha256').update(sampleZip).digest('hex');

  const baseManifest = {
    version: '1.1.2',
    notes: 'Bug fixes and performance improvements',
    mandatory: false,
    zip: {
      name: 'Invoix-v1.1.2.zip',
      size: sampleZip.length,
      sha256: zipSha256
    },
    exe: {
      name: 'Invoix Setup 1.1.2.exe',
      size: 100000,
      sha256: 'abc123'
    }
  };

  const validSignature = signManifest(baseManifest, TEST_SIGNING_PRIVATE_KEY);
  const signedManifest = { ...baseManifest, signature: validSignature };

  await t.test('valid manifest and zip pass verification', () => {
    assert.doesNotThrow(() => {
      verifyUpdatePackage({
        manifest: signedManifest,
        zipBuffer: sampleZip,
        currentVersion: '1.1.1'
      });
    });
  });

  await t.test('a modified zip is rejected', () => {
    const tamperedZip = Buffer.from('TAMPERED-ZIP-PAYLOAD');
    assert.throws(
      () => {
        verifyUpdatePackage({
          manifest: signedManifest,
          zipBuffer: tamperedZip,
          currentVersion: '1.1.1'
        });
      },
      /E_UPDATE_SIGNATURE.*hash does not match/i,
      'Tampered ZIP must throw E_UPDATE_SIGNATURE'
    );
  });

  await t.test('a manifest signed by the wrong key is rejected', () => {
    // Generate a rogue keypair
    const { privateKey: roguePrivate } = crypto.generateKeyPairSync('ed25519');
    const rogueSignature = signManifest(baseManifest, roguePrivate);
    const rogueManifest = { ...baseManifest, signature: rogueSignature };

    assert.throws(
      () => {
        verifyUpdatePackage({
          manifest: rogueManifest,
          zipBuffer: sampleZip,
          currentVersion: '1.1.1'
        });
      },
      /E_UPDATE_SIGNATURE.*signature verification failed/i,
      'Manifest signed by unauthorized key must throw E_UPDATE_SIGNATURE'
    );
  });

  await t.test('a downgrade version is refused', () => {
    const downgradeManifest = {
      ...baseManifest,
      version: '1.0.9'
    };
    downgradeManifest.signature = signManifest(downgradeManifest, TEST_SIGNING_PRIVATE_KEY);

    assert.throws(
      () => {
        verifyUpdatePackage({
          manifest: downgradeManifest,
          zipBuffer: sampleZip,
          currentVersion: '1.1.1'
        });
      },
      /E_UPDATE_DOWNGRADE.*Refusing to downgrade/i,
      'Downgrade version must be refused with E_UPDATE_DOWNGRADE'
    );
  });
});
