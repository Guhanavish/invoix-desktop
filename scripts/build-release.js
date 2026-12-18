'use strict';
// Canonical release build. Rebuilds EXE + ZIP from the SAME source in one run,
// so the zip can never be stale when the exe is updated:
//   1. vite build (renderer)
//   2. electron-packager  -> dist/Invoix-win32-x64  (portable)
//   3. make-zip           -> dist/Invoix-v<version>.zip
//   4. electron-builder   -> dist-installer/Invoix <version>.msi  (primary installer)
//   5. copy artifacts to web server/downloads + write a SIGNED web/server/version.json
//   6. verify artifacts + signature + staged hashes (fail loudly otherwise)
//
// NOTE: MSI is the only installer produced here. NSIS remains an OPTIONAL manual
// step (`npx electron-builder --win nsis`); release.yml uploads this build's
// portable ZIP + MSI. The manifest is always Ed25519-signed with the private key
// supplied via INVOIX_UPDATE_PRIVATE_KEY — unsigned manifests are never written.
//
// Usage: npm run release [-- --notes "..." --mandatory [--channel stable]]
// Then:  node <web>/scripts/publish-update.js --notes "..."  (uploads + emails)

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WEB_DIR = path.join(ROOT, '..', 'web');
const WEB_DOWNLOADS = path.join(WEB_DIR, 'server', 'downloads');
const WEB_VERSION_FILE = path.join(WEB_DIR, 'server', 'version.json');
const { tryParseSemver, signManifest, verifyManifestSignature } = require(path.join(
  ROOT, 'packages', 'invoix-core', 'src', 'util', 'update-signer'
));

// Universal packager exclusion shared with desktop/package.json `build`/`pack`
// scripts. Secrets, smoke-test user data, fixture databases and debug logs must
// never ship in either the portable ZIP or an installer.
const PACKAGER_IGNORE = [
  'dist-installer',
  '^/dist$',
  'src/main/services/drive/oauth-config\\.json',
  '\\.tmp-smoke-userdata',
  'packages/invoix-core/tests/fixtures/.*\\.db',
  '(^|/)debug\\.log$',
  'installer-build.*\\.log$',
].join('|');

function sh(cmd, opts) {
  console.log('\n$ ' + cmd);
  execSync(cmd, { stdio: 'inherit', cwd: ROOT, ...(opts || {}) });
}

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { notes: '', mandatory: false, channel: 'stable' };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--notes') out.notes = args[++i] || '';
    if (args[i] === '--mandatory') out.mandatory = true;
    if (args[i] === '--channel') out.channel = args[++i] || 'stable';
  }
  return out;
}

function sha256File(file) {
  const buf = fs.readFileSync(file);
  return { size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function main() {
  const opts = parseArgs();
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const versionRaw = String(pkg.version).replace(/^v/i, '');
  const parsed = tryParseSemver(versionRaw);
  if (!parsed.ok) fail(`RELEASE FAILED — invalid SemVer version in package.json: ${versionRaw}`);
  const version = parsed.normalized;

  // HARD GATE: no private key, no release. Fail before building anything.
  const privateKey = process.env.INVOIX_UPDATE_PRIVATE_KEY;
  if (!privateKey) {
    fail('RELEASE FAILED — INVOIX_UPDATE_PRIVATE_KEY is not set. Refusing to build/publish an unsigned update manifest. Set the Ed25519 private key in the environment before running `npm run release`.');
  }
  // Never echo the key itself. Validate only its parseability.
  try {
    crypto.createPrivateKey(privateKey);
  } catch (err) {
    fail(`RELEASE FAILED — INVOIX_UPDATE_PRIVATE_KEY is not a valid private key (${err.message}).`);
  }

  console.log(`Building release v${version} ...`);

  // 1+2. renderer + portable (packager falls back to package.json version)
  sh('npx vite build');
  sh(`npx electron-packager . "Invoix" --platform=win32 --arch=x64 --out=dist --overwrite --executable-name=Invoix --icon=build/icon.ico --ignore="${PACKAGER_IGNORE}"`);

  // 3. versioned zip from the same tree (make-zip re-verifies its contents)
  sh(`"${process.execPath}" scripts/make-zip.js`);

  // 4. MSI installer (the primary installer; NSIS is a separate optional step)
  sh('npx electron-builder --win msi');

  const zipName = `Invoix-v${version}.zip`;
  const msiName = `Invoix ${version}.msi`;
  const exeName = `Invoix Setup ${version}.exe`;
  const zipSrc = path.join(ROOT, 'dist', zipName);
  const msiSrc = path.join(ROOT, 'dist-installer', msiName);
  const exeSrc = path.join(ROOT, 'dist-installer', exeName);
  const vDir = path.join(ROOT, 'dist', `v${version}`);

  // 5+6. HARD GATE: the ZIP and MSI must exist — never ship one without the other.
  const missing = [];
  if (!fs.existsSync(zipSrc)) missing.push(zipSrc);
  if (!fs.existsSync(msiSrc)) missing.push(msiSrc);
  if (missing.length) fail('RELEASE FAILED — missing artifact(s):\n  ' + missing.join('\n  '));

  // Stage in dist/v<version> and in the web download directory.
  fs.mkdirSync(vDir, { recursive: true });
  fs.mkdirSync(WEB_DOWNLOADS, { recursive: true });
  const staged = [];
  for (const [src, name] of [[zipSrc, zipName], [msiSrc, msiName]]) {
    const stagedPath = path.join(vDir, name);
    fs.copyFileSync(src, stagedPath);
    fs.copyFileSync(src, path.join(WEB_DOWNLOADS, name));
    const a = sha256File(src);
    const b = sha256File(stagedPath);
    if (a.sha256 !== b.sha256 || a.size !== b.size) {
      fail(`RELEASE FAILED — staged copy hash mismatch for ${name}. Refusing to publish.`);
    }
    staged.push({ name, size: a.size, sha256: a.sha256 });
  }
  fs.writeFileSync(path.join(vDir, 'SHA256SUMS.json'), JSON.stringify({ version, staged }, null, 2) + '\n');

  // Build the v2 manifest from the SAME bytes that were staged.
  const zip = {
    name: zipName,
    size: staged[0].size,
    sha256: staged[0].sha256,
    version,
    platform: 'win32',
    arch: 'x64',
    format: 'zip',
    url: `/api/download/installer/${encodeURIComponent(zipName)}`,
  };
  const msi = {
    name: msiName,
    size: staged[1].size,
    sha256: staged[1].sha256,
    version,
    platform: 'win32',
    arch: 'x64',
    format: 'msi',
    url: `/api/download/installer/${encodeURIComponent(msiName)}`,
  };
  const manifest = {
    manifestFormat: 2,
    version,
    channel: opts.channel,
    platform: 'win32',
    arch: 'x64',
    notes: opts.notes || '',
    mandatory: Boolean(opts.mandatory),
    publishedAt: new Date().toISOString(),
    zip,
    msi,
    ...(fs.existsSync(exeSrc) ? (() => {
      const e = sha256File(exeSrc);
      return {
        exe: {
          name: exeName,
          size: e.size,
          sha256: e.sha256,
          version,
          platform: 'win32',
          arch: 'x64',
          format: 'exe',
          url: `/api/download/installer/${encodeURIComponent(exeName)}`,
        },
      };
    })() : {}),
  };
  manifest.signature = signManifest(manifest, privateKey);
  if (!verifyManifestSignature(manifest)) {
    fail('RELEASE FAILED — generated manifest did not pass signature verification. Nothing written.');
  }
  fs.writeFileSync(WEB_VERSION_FILE, JSON.stringify(manifest, null, 2) + '\n');

  console.log('\nRelease v' + version + ' built + staged with a signed v2 manifest:');
  console.log('  ' + zipSrc + ` (${(zip.size / 1048576).toFixed(1)} MB, sha256 ${zip.sha256.slice(0, 16)}...)`);
  console.log('  ' + msiSrc + ` (${(msi.size / 1048576).toFixed(1)} MB, sha256 ${msi.sha256.slice(0, 16)}...)`);
  console.log('  staged in ' + vDir + ' (SHA256SUMS.json written)');
  console.log('  copied to ' + WEB_DOWNLOADS + ' + signed server/version.json written');
  console.log('\nNext: cd "G:\\Business - Integrated" && node scripts/publish-update.js --notes "..."');
  console.log('Optional NSIS installer (not part of this release): npx electron-builder --win nsis');
}

main();
