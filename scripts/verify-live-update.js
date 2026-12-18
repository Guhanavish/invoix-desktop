'use strict';
// Live update-feed doctor: checks whether the deployed update endpoint can
// actually update the installed app, and explains exactly what is wrong.
//
// Usage:
//   node scripts/verify-live-update.js [--base URL] [--current VERSION]
//        [--channel stable] [--expect-update]
//
// The /api/version/check response IS the manifest consumed by the desktop
// updater. It must therefore contain the signed v2 fields verbatim, including
// `signature` and per-artifact `sha256`. Exit 0 only when the feed is healthy.

const fs = require('fs');
const path = require('path');
const signer = require('../packages/invoix-core/src/util/update-signer');

const ROOT = path.join(__dirname, '..');
const PRODUCTION_BASE = 'https://invoixweb.vercel.app';
const args = process.argv.slice(2);
const option = (name, fallback = null) => {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};

const base = String(option('--base', process.env.INVOIX_UPDATE_FEED_URL || PRODUCTION_BASE)).replace(/\/+$/, '');
const channel = option('--channel', 'stable');
const current = option('--current') || JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const expectUpdate = args.includes('--expect-update');

async function main() {
  const url = `${base}/api/version/check?current=${encodeURIComponent(current)}&channel=${encodeURIComponent(channel)}&platform=win32&arch=x64`;
  console.log(`Checking ${url}\n`);

  const checks = [];
  const check = (name, ok, detail = '') => checks.push({ name, ok: Boolean(ok), detail });

  let res;
  let body = '';
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    body = await res.text();
  } catch (e) {
    check('endpoint reachable', false, e.message);
    return report(checks);
  }
  check('HTTP 200', res.status === 200, `HTTP ${res.status}`);

  let manifest;
  try {
    manifest = JSON.parse(body);
  } catch (e) {
    check('response is JSON', false, e.message);
    return report(checks);
  }
  check('response is JSON', true);
  check('success is not false', manifest.success !== false);

  const parsed = signer.tryParseSemver(String(manifest.version || manifest.latest || ''));
  check('manifest version is valid SemVer', parsed.ok, parsed.ok ? parsed.normalized : parsed.error);

  check('signature field is present', Boolean(manifest.signature), manifest.signature ? 'present' : 'MISSING - the updater rejects unsigned manifests');
  if (manifest.signature) {
    check('signature verifies against the pinned key', signer.verifyManifestSignature(manifest), 'Ed25519');
  }

  const norm = signer.normalizeManifest(manifest) || {};
  const assets = { zip: norm.zip, msi: norm.msi, exe: norm.exe };
  const anyAsset = Object.values(assets).some(Boolean);
  check('at least one artifact is advertised', anyAsset, Object.entries(assets).filter(([, a]) => a).map(([k]) => k).join(', ') || 'none');
  for (const [kind, asset] of Object.entries(assets)) {
    if (!asset) continue;
    check(`${kind}: sha256 present`, /^[0-9a-f]{64}$/.test(String(asset.sha256 || '')), String(asset.sha256 || 'MISSING'));
    check(`${kind}: url present`, Boolean(asset.url), asset.url || 'MISSING');
  }

  if (parsed.ok) {
    const cmp = signer.compareSemver(parsed.normalized, current);
    if (cmp < 0) {
      check('feed is not older than the installed app', false, `feed ${parsed.normalized} < installed ${current} - stale deployment`);
    } else if (cmp === 0) {
      check('feed matches the installed app (up to date)', true, parsed.normalized);
    } else {
      check('feed has a newer release', true, `${parsed.normalized} > ${current}`);
    }
  }

  const updateAvailable = Boolean(manifest.updateAvailable);
  if (expectUpdate) {
    check('updateAvailable is true', updateAvailable, String(manifest.updateAvailable));
  }

  // Artifact reachability only when the feed actually advertises one.
  if (assets.zip && assets.zip.url) {
    const artifactUrl = /^https?:\/\//i.test(assets.zip.url) ? assets.zip.url : `${base}${assets.zip.url.startsWith('/') ? '' : '/'}${assets.zip.url}`;
    try {
      const head = await fetch(artifactUrl, { method: 'HEAD', signal: AbortSignal.timeout(20000) });
      check('zip artifact is reachable', head.ok, `HTTP ${head.status}`);
      const len = Number(head.headers.get('content-length') || 0);
      if (len && assets.zip.size) check('zip content-length matches size', len === Number(assets.zip.size), `${len} vs ${assets.zip.size}`);
    } catch (e) {
      check('zip artifact is reachable', false, e.message);
    }
  }

  return report(checks);
}

function report(checks) {
  let failed = 0;
  for (const c of checks) {
    if (!c.ok) failed++;
    console.log(`${c.ok ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  [${c.detail}]` : ''}`);
  }
  console.log(`\n${checks.length - failed}/${checks.length} checks passed.`);
  if (failed > 0) {
    console.error('LIVE UPDATE FEED UNHEALTHY - the in-app updater cannot install updates from this endpoint.');
    process.exit(1);
  }
  console.log('LIVE UPDATE FEED HEALTHY.');
}

main().catch((e) => {
  console.error('LIVE UPDATE CHECK CRASHED:', e.message);
  process.exit(1);
});
