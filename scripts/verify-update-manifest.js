'use strict';
// Verifies an Invoix update manifest BEFORE it is published.
//
// Checks: SemVer, v2 metadata, complete artifacts (name/size/sha256/url),
// Ed25519 signature against the pinned public key, no downgrade vs the
// installed app, and (optionally) the SHA-256/size of the real artifact files.
//
// Usage:
//   node scripts/verify-update-manifest.js [manifest.json]
//        [--artifact-dir DIR] [--public-key PEM-OR-FILE]
//        [--current VERSION] [--allow-older]
//
// Exit code 0 = every check passed, 1 = at least one failed.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const signer = require('../packages/invoix-core/src/util/update-signer');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const positional = args.filter((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));

function defaultManifestPath() {
  const candidates = [
    path.join(ROOT, '..', 'web', 'server', 'version.json'),
    path.join(ROOT, 'dist', 'version.json'),
    path.join(ROOT, 'version.json'),
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function readPublicKey(raw) {
  if (!raw) {
    return { key: signer.PINNED_PUBLIC_KEY, source: 'pinned public key in update-signer.js' };
  }
  if (fs.existsSync(raw)) {
    return { key: fs.readFileSync(raw, 'utf8'), source: raw };
  }
  return { key: raw, source: 'command line' };
}

function main() {
  const manifestPath = positional[0] || defaultManifestPath();
  const checks = [];
  const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

  if (!manifestPath || !fs.existsSync(manifestPath)) {
    console.error('MANIFEST VERIFY FAILED - no manifest found. Pass a path or create web/server/version.json.');
    process.exit(1);
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    console.error(`MANIFEST VERIFY FAILED - ${manifestPath} is not valid JSON: ${e.message}`);
    process.exit(1);
  }

  console.log(`Verifying ${manifestPath}\n`);

  const parsed = signer.tryParseSemver(String(manifest.version || manifest.latest || ''));
  check('version is valid SemVer', parsed.ok, parsed.ok ? parsed.normalized : parsed.error);

  check('manifestFormat is 2 (signed v2)', Number(manifest.manifestFormat) >= 2, `got ${manifest.manifestFormat}`);
  check('channel is set', Boolean(String(manifest.channel || '').trim()), String(manifest.channel || ''));
  check('platform is set', Boolean(String(manifest.platform || '').trim()), String(manifest.platform || ''));
  check('arch is set', Boolean(String(manifest.arch || '').trim()), String(manifest.arch || ''));

  const norm = signer.normalizeManifest(manifest) || {};
  const assets = { zip: norm.zip, msi: norm.msi, exe: norm.exe };
  check('portable ZIP artifact is present', Boolean(assets.zip), assets.zip ? assets.zip.name : 'missing');
  for (const [kind, asset] of Object.entries(assets)) {
    if (!asset) continue;
    check(`${kind}: name`, Boolean(asset.name), asset.name || '');
    check(`${kind}: size > 0`, Number(asset.size) > 0, String(asset.size || 0));
    check(`${kind}: sha256 is 64 hex`, /^[0-9a-f]{64}$/.test(String(asset.sha256 || '')), String(asset.sha256 || '').slice(0, 16));
    check(`${kind}: url`, Boolean(asset.url), asset.url || '');
    if (kind === 'zip' && parsed.ok) {
      check('zip: version matches manifest', !asset.version || signer.compareSemver(asset.version, parsed.normalized) === 0, String(asset.version || '(unset)'));
      check('zip: platform matches', !asset.platform || asset.platform === manifest.platform, String(asset.platform || '(unset)'));
      check('zip: arch matches', !asset.arch || asset.arch === manifest.arch, String(asset.arch || '(unset)'));
    }
  }

  const { key, source } = readPublicKey(option('--public-key'));
  const signatureValid = signer.verifyManifestSignature(manifest, key);
  check('Ed25519 signature verifies', signatureValid, `key: ${source}`);

  const current = option('--current') || JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  if (parsed.ok && current) {
    const cmp = signer.compareSemver(parsed.normalized, current);
    if (flag('--allow-older')) {
      check('version vs installed (allowed older)', true, `${parsed.normalized} vs ${current}`);
    } else {
      check('version is not a downgrade', cmp >= 0, `${parsed.normalized} vs installed ${current}`);
    }
  }

  const artifactDir = option('--artifact-dir');
  if (artifactDir) {
    for (const [kind, asset] of Object.entries(assets)) {
      if (!asset || !asset.name) continue;
      const file = path.join(artifactDir, asset.name);
      if (!fs.existsSync(file)) {
        check(`${kind}: artifact file exists`, false, file);
        continue;
      }
      const buf = fs.readFileSync(file);
      const sha = crypto.createHash('sha256').update(buf).digest('hex');
      check(`${kind}: artifact sha256 matches`, sha === String(asset.sha256).toLowerCase(), `${sha.slice(0, 16)} vs ${String(asset.sha256).slice(0, 16)}`);
      check(`${kind}: artifact size matches`, buf.length === Number(asset.size), `${buf.length} vs ${asset.size}`);
    }
  }

  let failed = 0;
  for (const c of checks) {
    if (!c.ok) failed++;
    console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  [${c.detail}]` : ''}`);
  }
  console.log(`\n${checks.length - failed}/${checks.length} checks passed.`);
  if (failed > 0) {
    console.error('MANIFEST VERIFY FAILED - do not publish this manifest.');
    process.exit(1);
  }
  console.log('MANIFEST VERIFIED - safe to publish.');
}

main();
