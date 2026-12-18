'use strict';
// Creates dist/Invoix-v<version>.zip from dist/Invoix-win32-x64 (same source as the installer).
// Version is read from package.json so EXE + ZIP can never drift apart.
//
// Explorer-safe rules (fixes "zip invalid" + scattered-DLL complaints):
//   1. Built with PowerShell Compress-Archive (.NET Deflate) — the same engine
//      Windows Explorer uses to extract, so Extract All always works.
//      (The old bsdtar `tar -a` zips used ./ prefixes + pax headers that
//      Explorer chokes on, extracting partially or reporting "invalid".)
//   2. The zip contains ONE top-level folder (Invoix-win32-x64/) so a single
//      Extract All produces a self-contained folder with Invoix.exe sitting
//      next to all its DLLs — never a spray of loose files, never an exe
//      separated from its DLLs.
//   3. HARD GATE: the zip is reopened with .NET ZipFile after creation and
//      entry count + key files (Invoix.exe, renderer index.html) are verified.
//      Secrets, smoke-test user data, fixture DBs and debug logs are rejected.
//   4. A SHA-256 manifest is written next to the zip, and any staged copy in
//      dist/v<version>/ must have the same CONTENT fingerprint. Raw ZIP bytes
//      are not stable (Compress-Archive embeds timestamps), so byte-hash
//      comparison falsely failed on every rebuild; names + sizes + CRCs detect
//      real drift without depending on compression metadata.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');
const AdmZip = require('adm-zip');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = String(pkg.version).replace(/^v/i, '');
const folderName = 'Invoix-win32-x64';
const src = path.join(ROOT, 'dist', folderName);
const out = path.join(ROOT, 'dist', `Invoix-v${version}.zip`);
const hashManifest = path.join(ROOT, 'dist', `Invoix-v${version}.sha256.json`);

if (!fs.existsSync(src)) {
  console.error(`Missing ${src}. Run electron-packager first (npm run pack).`);
  process.exit(1);
}
if (!fs.existsSync(path.join(src, 'Invoix.exe'))) {
  console.error(`Missing ${path.join(src, 'Invoix.exe')}. Packager output incomplete — refusing to zip.`);
  process.exit(1);
}
try { fs.unlinkSync(out); } catch (e) {}

console.log(`Zipping ${src} -> ${out} ...`);
// Compress the FOLDER (not its contents) so the zip has one top-level dir.
execSync(
  `powershell -NoProfile -Command "Compress-Archive -LiteralPath '${src}' -DestinationPath '${out}' -CompressionLevel Optimal"`,
  { stdio: 'inherit', cwd: ROOT }
);

// Verify: reopen with .NET, count entries, confirm the exe is inside
// (entry separators can be / or \; match the tail only).
const check = execSync(
  `powershell -NoProfile -Command "Add-Type -AssemblyName System.IO.Compression.FileSystem; $z=[IO.Compression.ZipFile]::OpenRead('${out}'); $e=@($z.Entries); $hasExe=@($e | Where-Object { $_.FullName -like '*Invoix.exe' -and $_.Length -gt 1000000 }).Count; $top=@($e | Where-Object { $_.FullName -like '${folderName}*' }).Count; Write-Output \\"entries=$($e.Count) hasExe=$hasExe top=$top\\"; $z.Dispose()"`,
  { cwd: ROOT }
).toString().trim();
console.log(`Verify: ${check}`);
const m = check.match(/entries=(\d+)\s+hasExe=(\d+)\s+top=(\d+)/);
if (!m || parseInt(m[1], 10) < 1000 || parseInt(m[2], 10) !== 1 || parseInt(m[3], 10) < 1000) {
  console.error('ZIP VERIFICATION FAILED — archive is incomplete or corrupt. Not shipping.');
  try { fs.unlinkSync(out); } catch (e) {}
  process.exit(1);
}

// Content gate: exactly one exe, packaged renderer HTML, and no secret/test data.
const archive = new AdmZip(out);
const entries = archive.getEntries();
const names = entries.map((e) => String(e.entryName).replace(/\\/g, '/'));

/**
 * Stable fingerprint of the archive CONTENTS. Compress-Archive is not
 * byte-deterministic, but entry names, uncompressed sizes and CRC32 values
 * are, so this still detects a stale or secret-bearing staged copy.
 */
function contentFingerprint(zip) {
  const rows = zip.getEntries()
    .map((e) => {
      const h = e.header || {};
      return `${String(e.entryName).replace(/\\/g, '/')}:${h.size || 0}:${h.crc || 0}`;
    })
    .sort();
  return crypto.createHash('sha256').update(rows.join('\n')).digest('hex');
}
const exes = names.filter((n) => /(^|\/)Invoix\.exe$/i.test(n));
const hasIndex = names.some((n) => /(^|\/)resources\/app\/src\/dist\/index\.html$/i.test(n));
const forbidden = names.filter((n) =>
  /\/src\/main\/services\/drive\/oauth-config\.json$/i.test(n) ||         // OAuth client secret
  /\.tmp-smoke-userdata/i.test(n) ||                                      // smoke-test profile
  /\/packages\/invoix-core\/tests\/fixtures\/[^/]+\.db$/i.test(n) ||      // test databases
  /\/(debug|installer-build[^/]*)\.log$/i.test(n)                         // debug logs
);
if (exes.length !== 1 || !hasIndex || forbidden.length > 0) {
  console.error('ZIP CONTENT GATE FAILED:');
  console.error(`  Invoix.exe entries: ${exes.length} (expected exactly 1)`);
  console.error(`  renderer index.html present: ${hasIndex}`);
  if (forbidden.length) console.error('  forbidden entries: ' + forbidden.slice(0, 10).join(', '));
  try { fs.unlinkSync(out); } catch (e) {}
  process.exit(1);
}

const buf = fs.readFileSync(out);
const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
const stagedPath = path.join(ROOT, 'dist', `v${version}`, `Invoix-v${version}.zip`);
const contentSha256 = contentFingerprint(archive);
let stagedHash = null;
let stagedContentSha256 = null;
if (fs.existsSync(stagedPath)) {
  stagedHash = crypto.createHash('sha256').update(fs.readFileSync(stagedPath)).digest('hex').toUpperCase();
  const stagedArchive = new AdmZip(stagedPath);
  stagedContentSha256 = contentFingerprint(stagedArchive);
  if (stagedContentSha256 !== contentSha256) {
    console.error(`ZIP CONTENT DRIFT — staged copy ${stagedPath} differs from the fresh archive. Not shipping.`);
    process.exit(1);
  }
}
fs.writeFileSync(hashManifest, JSON.stringify({
  version, name: path.basename(out), size: buf.length, sha256,
  contentSha256,
  stagedPath: fs.existsSync(stagedPath) ? stagedPath : null,
  stagedSha256: stagedHash,
  stagedContentSha256,
  entries: names.length,
  verifiedAt: new Date().toISOString(),
}, null, 2) + '\n');

const size = buf.length;
console.log(`Wrote ${out} (${(size / 1048576).toFixed(1)} MB) — verified OK`);
console.log(`  sha256 ${sha256}`);
console.log(`  content fingerprint ${contentSha256.slice(0, 16)}`);
console.log(`  staged copy ${fs.existsSync(stagedPath) ? 'content matches' : 'not present yet'}; manifest: ${hashManifest}`);
