'use strict';
// Canonical release build. Rebuilds EXE + ZIP from the SAME source in one run,
// so the zip can never be stale when the exe is updated:
//   1. vite build (renderer)
//   2. electron-packager  -> dist/Invoix-win32-x64  (portable)
//   3. make-zip           -> dist/Invoix-v<version>.zip
//   4. electron-builder   -> dist-installer/Invoix Setup <version>.exe
//   5. copy BOTH to web server/downloads + write server/version.json
//   6. verify both artifacts exist (fail loudly otherwise)
//
// Usage: npm run release [-- --notes "..." --mandatory]
// Then:  node <web>/scripts/publish-update.js --notes "..."  (uploads + emails)

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const WEB_DIR = path.join(ROOT, '..', 'web');
const WEB_DOWNLOADS = path.join(WEB_DIR, 'server', 'downloads');
const WEB_VERSION_FILE = path.join(WEB_DIR, 'server', 'version.json');

function sh(cmd, opts) {
  console.log('\n$ ' + cmd);
  execSync(cmd, { stdio: 'inherit', cwd: ROOT, ...(opts || {}) });
}

function parseArgs() {
  const args = process.argv.slice(2);
  const out = { notes: '', mandatory: false };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--notes') out.notes = args[++i] || '';
    if (args[i] === '--mandatory') out.mandatory = true;
  }
  return out;
}

function main() {
  const opts = parseArgs();
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const version = String(pkg.version).replace(/^v/i, '');
  console.log(`Building release v${version} ...`);

  // 1+2. renderer + portable (packager falls back to package.json version)
  sh('npx vite build');
  sh('npx electron-packager . "Invoix" --platform=win32 --arch=x64 --out=dist --overwrite --executable-name=Invoix --icon=build/icon.ico --ignore="dist-installer|^/dist$"');

  // 3. versioned zip from the same tree
  sh(`"${process.execPath}" scripts/make-zip.js`);

  // 4. MSI installer (reads version from package.json)
  sh('npx electron-builder --win msi');

  const zipName = `Invoix-v${version}.zip`;
  const msiName = `Invoix ${version}.msi`;
  const zipSrc = path.join(ROOT, 'dist', zipName);
  const msiSrc = path.join(ROOT, 'dist-installer', msiName);
  const vDir = path.join(ROOT, 'dist', `v${version}`);

  // 5+6. HARD GATE: both must exist — never ship one without the other
  const missing = [];
  if (!fs.existsSync(zipSrc)) missing.push(zipSrc);
  if (!fs.existsSync(msiSrc)) missing.push(msiSrc);
  if (missing.length) {
    console.error('RELEASE FAILED — missing artifact(s):\n  ' + missing.join('\n  '));
    process.exit(1);
  }

  // Also stage in dist/v<version>
  fs.mkdirSync(vDir, { recursive: true });
  fs.copyFileSync(zipSrc, path.join(vDir, zipName));
  fs.copyFileSync(msiSrc, path.join(vDir, msiName));

  fs.mkdirSync(WEB_DOWNLOADS, { recursive: true });
  fs.copyFileSync(zipSrc, path.join(WEB_DOWNLOADS, zipName));
  fs.copyFileSync(msiSrc, path.join(WEB_DOWNLOADS, msiName));

  const payload = {
    version,
    notes: opts.notes || '',
    mandatory: !!opts.mandatory,
    publishedAt: new Date().toISOString(),
    msi: { name: msiName, size: fs.statSync(msiSrc).size, url: `/api/download/installer/${encodeURIComponent(msiName)}` },
    zip: { name: zipName, size: fs.statSync(zipSrc).size, url: `/api/download/installer/${encodeURIComponent(zipName)}` },
  };
  fs.writeFileSync(WEB_VERSION_FILE, JSON.stringify(payload, null, 2));

  console.log('\nRelease v' + version + ' built + staged:');
  console.log('  ' + zipSrc + ` (${(payload.zip.size / 1048576).toFixed(1)} MB)`);
  console.log('  ' + msiSrc + ` (${(payload.msi.size / 1048576).toFixed(1)} MB)`);
  console.log('  staged in ' + vDir);
  console.log('  copied to ' + WEB_DOWNLOADS + ' + server/version.json written');
  console.log('\nNext: cd "G:\\Business - Integrated" && node scripts/publish-update.js --notes "..."');
}

main();
