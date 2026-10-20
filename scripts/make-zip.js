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
//      entry count + key files (Invoix.exe) are verified. A corrupt zip
//      fails loudly here instead of shipping to users.
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = String(pkg.version).replace(/^v/i, '');
const folderName = 'Invoix-win32-x64';
const src = path.join(ROOT, 'dist', folderName);
const out = path.join(ROOT, 'dist', `Invoix-v${version}.zip`);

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
const size = fs.statSync(out).size;
console.log(`Wrote ${out} (${(size / 1048576).toFixed(1)} MB) — verified OK`);
