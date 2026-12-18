'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const updateSigner = require('../src/util/update-signer');
const {
  PINNED_PUBLIC_KEY,
  signManifest,
  verifyManifestSignature,
  verifyZipSha256,
  verifyUpdatePackage,
  compareSemver
} = updateSigner;

test('Update Signing & Verification suite (Wave 0, Item 12)', async (t) => {
  // Ephemeral key pair: production verification key stays pinned, but no
  // private key is ever shipped in source or tests.
  const { privateKey: testPrivateKey, publicKey: testPublicKey } = crypto.generateKeyPairSync('ed25519');
  const testPublicKeyPem = testPublicKey.export({ type: 'spki', format: 'pem' }).toString();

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

  const validSignature = signManifest(baseManifest, testPrivateKey);
  const signedManifest = { ...baseManifest, signature: validSignature };

  await t.test('no signing private key is exported by the core', () => {
    assert.equal('TEST_SIGNING_PRIVATE_KEY' in updateSigner, false);
    assert.match(PINNED_PUBLIC_KEY, /BEGIN PUBLIC KEY/);
    assert.equal(verifyManifestSignature(signedManifest, testPublicKey), true);
    assert.equal(verifyManifestSignature(signedManifest, PINNED_PUBLIC_KEY), false);
  });

  await t.test('valid manifest and zip pass verification', () => {
    assert.doesNotThrow(() => {
      verifyUpdatePackage({
        manifest: signedManifest,
        zipBuffer: sampleZip,
        currentVersion: '1.1.1',
        publicKey: testPublicKeyPem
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
          currentVersion: '1.1.1',
          publicKey: testPublicKeyPem
        });
      },
      /E_UPDATE_SIGNATURE.*hash does not match/i,
      'Tampered ZIP must throw E_UPDATE_SIGNATURE'
    );
  });

  await t.test('a manifest signed by the wrong key is rejected', () => {
    const { privateKey: roguePrivate } = crypto.generateKeyPairSync('ed25519');
    const rogueSignature = signManifest(baseManifest, roguePrivate);
    const rogueManifest = { ...baseManifest, signature: rogueSignature };

    assert.throws(
      () => {
        verifyUpdatePackage({
          manifest: rogueManifest,
          zipBuffer: sampleZip,
          currentVersion: '1.1.1',
          publicKey: testPublicKeyPem
        });
      },
      /E_UPDATE_SIGNATURE.*signature verification failed/i,
      'Manifest signed by unauthorized key must throw E_UPDATE_SIGNATURE'
    );
  });

  await t.test('a downgrade version is refused', () => {
    const downgradeManifest = { ...baseManifest, version: '1.0.9' };
    downgradeManifest.signature = signManifest(downgradeManifest, testPrivateKey);

    assert.throws(
      () => {
        verifyUpdatePackage({
          manifest: downgradeManifest,
          zipBuffer: sampleZip,
          currentVersion: '1.1.1',
          publicKey: testPublicKeyPem
        });
      },
      /E_UPDATE_DOWNGRADE.*Refusing to downgrade/i,
      'Downgrade version must be refused with E_UPDATE_DOWNGRADE'
    );
  });

  await t.test('strict SemVer 2.0.0 ordering, single-v normalization, build metadata, and prerelease channels', () => {
    const { tryParseSemver, evaluateUpdateEligibility } = require('../src/util/update-signer');

    assert.equal(compareSemver('2.10.0', '2.9.10'), 1);
    assert.equal(compareSemver('v2.1.5', '2.1.5+other'), 0);
    assert.equal(compareSemver('2.1.6-beta.10', '2.1.6-beta.2'), 1);
    assert.equal(compareSemver('2.1.6', '2.1.6-beta.10'), 1);
    assert.equal(tryParseSemver('vv2.1.5').ok, false);
    assert.equal(tryParseSemver('2.1').ok, false);
    assert.equal(tryParseSemver('02.1.5').ok, false);

    const makeSigned = (ver, extra = {}) => {
      const m = {
        ...baseManifest,
        version: ver,
        mandatory: extra.mandatory || false,
        channel: extra.channel,
        platform: extra.platform,
        arch: extra.arch,
        zip: { ...baseManifest.zip, url: '/api/download/installer/test.zip' },
      };
      m.signature = signManifest(m, testPrivateKey);
      return m;
    };

    const downg = evaluateUpdateEligibility({
      currentVersion: '2.2.0',
      manifest: makeSigned('2.1.5', { mandatory: true }),
      channel: 'stable',
      publicKey: testPublicKeyPem,
    });
    assert.equal(downg.eligible, false);
    assert.equal(downg.mandatory, false);
    assert.equal(downg.reason, 'ahead-of-release');

    const preview = evaluateUpdateEligibility({
      currentVersion: '2.1.5',
      manifest: makeSigned('2.1.6-beta.1', { channel: 'beta' }),
      channel: 'stable',
      publicKey: testPublicKeyPem,
    });
    assert.equal(preview.eligible, false);
    assert.equal(preview.reason, 'prerelease-excluded');

    const promo1 = evaluateUpdateEligibility({
      currentVersion: '2.1.6-beta.2',
      manifest: makeSigned('2.1.6-beta.10', { channel: 'beta' }),
      channel: 'beta',
      publicKey: testPublicKeyPem,
    });
    assert.equal(promo1.eligible, true);
    assert.equal(promo1.candidate, '2.1.6-beta.10');

    const promo2 = evaluateUpdateEligibility({
      currentVersion: '2.1.6-beta.10',
      manifest: makeSigned('2.1.6', { channel: 'stable' }),
      channel: 'beta',
      publicKey: testPublicKeyPem,
    });
    assert.equal(promo2.eligible, true);
    assert.equal(promo2.candidate, '2.1.6');
  });

  await t.test('embedded package version mismatch is rejected', () => {
    assert.throws(
      () => {
        verifyUpdatePackage({
          manifest: { ...signedManifest, version: '2.2.0', signature: signManifest({ ...baseManifest, version: '2.2.0' }, testPrivateKey) },
          zipBuffer: sampleZip,
          currentVersion: '2.1.5',
          embeddedVersion: '2.1.4',
          publicKey: testPublicKeyPem,
        });
      },
      /E_UPDATE_VERSION_MISMATCH/
    );
  });
});
