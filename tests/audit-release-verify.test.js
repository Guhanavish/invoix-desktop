'use strict';

/**
 * Release-manifest verifier regressions.
 *
 * Ensures the standard release gate fails closed: an unsigned, tampered,
 * incomplete or downgrading manifest must never be reported as publishable.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const signer = require('../packages/invoix-core/src/util/update-signer');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'verify-update-manifest.js');

function run(args) {
  const res = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, encoding: 'utf8' });
  return { status: res.status, out: `${res.stdout || ''}${res.stderr || ''}` };
}

function makeKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return {
    privateKey,
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
}

function makeManifest(privateKey, overrides = {}) {
  const artifact = Buffer.from('fake-portable-artifact-bytes');
  const base = {
    manifestFormat: 2,
    version: '9.9.9',
    channel: 'stable',
    platform: 'win32',
    arch: 'x64',
    notes: 'Test release',
    mandatory: false,
    publishedAt: '2026-12-16T00:00:00.000Z',
    zip: {
      name: 'Invoix-v9.9.9.zip',
      size: artifact.length,
      sha256: crypto.createHash('sha256').update(artifact).digest('hex'),
      url: '/api/download/installer/Invoix-v9.9.9.zip',
      version: '9.9.9',
      platform: 'win32',
      arch: 'x64',
      format: 'zip',
    },
    ...overrides,
  };
  base.signature = signer.signManifest(base, privateKey);
  return { manifest: base, artifact };
}

test('Release manifest verifier is a fail-closed standard gate', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-release-verify-'));
  const { privateKey, publicPem } = makeKeyPair();
  const pubPath = path.join(dir, 'public.pem');
  fs.writeFileSync(pubPath, publicPem);
  const write = (name, manifest) => {
    const p = path.join(dir, name);
    fs.writeFileSync(p, JSON.stringify(manifest, null, 2));
    return p;
  };

  t.after(() => {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
  });

  await t.test('a correctly signed v2 manifest passes', () => {
    const { manifest } = makeManifest(privateKey);
    const res = run([write('good.json', manifest), '--public-key', pubPath]);
    assert.equal(res.status, 0, res.out);
    assert.match(res.out, /MANIFEST VERIFIED/);
  });

  await t.test('a tampered manifest fails signature verification', () => {
    const { manifest } = makeManifest(privateKey);
    manifest.notes = 'tampered after signing';
    const res = run([write('tampered.json', manifest), '--public-key', pubPath]);
    assert.equal(res.status, 1);
    assert.match(res.out, /FAIL {2}Ed25519 signature verifies/);
  });

  await t.test('a manifest without artifact sha256 fails', () => {
    const { manifest } = makeManifest(privateKey);
    delete manifest.zip.sha256;
    manifest.signature = signer.signManifest(manifest, privateKey);
    const res = run([write('nohash.json', manifest), '--public-key', pubPath]);
    assert.equal(res.status, 1);
    assert.match(res.out, /zip: sha256 is 64 hex/);
  });

  await t.test('a downgrade fails unless explicitly allowed', () => {
    const { manifest } = makeManifest(privateKey, { version: '0.0.1' });
    manifest.zip.version = '0.0.1';
    manifest.signature = signer.signManifest(manifest, privateKey);
    const p = write('old.json', manifest);
    assert.equal(run([p, '--public-key', pubPath]).status, 1);
    assert.equal(run([p, '--public-key', pubPath, '--allow-older']).status, 0);
  });

  await t.test('artifact hashes are checked when a directory is supplied', () => {
    const { manifest, artifact } = makeManifest(privateKey);
    const p = write('artifact.json', manifest);
    const artDir = path.join(dir, 'artifacts');
    fs.mkdirSync(artDir, { recursive: true });
    const artPath = path.join(artDir, manifest.zip.name);

    fs.writeFileSync(artPath, Buffer.from('different-bytes'));
    assert.equal(run([p, '--public-key', pubPath, '--artifact-dir', artDir]).status, 1);

    fs.writeFileSync(artPath, artifact);
    const ok = run([p, '--public-key', pubPath, '--artifact-dir', artDir]);
    assert.equal(ok.status, 0, ok.out);
  });

  await t.test('the pinned production key never verifies a test-signed manifest', () => {
    const { manifest } = makeManifest(privateKey);
    const res = run([write('pinned.json', manifest)]);
    assert.equal(res.status, 1);
    assert.match(res.out, /Ed25519 signature verifies/);
  });
});
