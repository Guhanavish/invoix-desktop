'use strict';

const fs = require('fs');
const path = require('path');
const { computeTreeDigest } = require('../packages/invoix-core/src/util/digest');

function main() {
  const args = process.argv.slice(2);
  const writeFlag = args.includes('--write');

  const rootDir = path.resolve(__dirname, '..');
  const coreDir = path.resolve(rootDir, 'packages/invoix-core');
  const parityFile = path.resolve(coreDir, 'PARITY.txt');

  if (!fs.existsSync(coreDir)) {
    console.error(`[check-core-parity] Core package directory not found at: ${coreDir}`);
    process.exit(1);
  }

  // Version alignment check (D11)
  const rootPkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const corePkg = JSON.parse(fs.readFileSync(path.join(coreDir, 'package.json'), 'utf8'));

  if (rootPkg.version !== corePkg.version) {
    console.error(`[check-core-parity] Version mismatch!`);
    console.error(`  App version:  ${rootPkg.version} (${rootPkg.name})`);
    console.error(`  Core version: ${corePkg.version} (@invoix/core)`);
    process.exit(1);
  }

  const result = computeTreeDigest(coreDir, ['src', 'tests'], (rel) => !rel.endsWith('PARITY.txt'));
  const currentDigest = result.digest;

  if (writeFlag) {
    fs.writeFileSync(parityFile, currentDigest.trim() + '\n', 'utf8');
    console.log(`[check-core-parity] Updated PARITY.txt (${result.fileCount} files): ${currentDigest}`);
    process.exit(0);
  }

  if (!fs.existsSync(parityFile)) {
    console.error(`[check-core-parity] PARITY.txt missing at: ${parityFile}. Run with --write to generate.`);
    process.exit(1);
  }

  const pinnedDigest = fs.readFileSync(parityFile, 'utf8').trim();

  if (currentDigest !== pinnedDigest) {
    console.error(`[check-core-parity] PARITY GATE FAILED! Current core tree differs from pinned PARITY.txt`);
    console.error(`  Current digest: ${currentDigest}`);
    console.error(`  Pinned digest:  ${pinnedDigest}`);
    process.exit(1);
  }

  // If the sibling repository exists on disk, verify cross-repo parity
  const candidateDirs = rootPkg.name === 'invoix-app'
    ? [
        path.resolve(rootDir, '../Business - Integrated/packages/invoix-core'),
        path.resolve(rootDir, '../../Business - Integrated/packages/invoix-core')
      ]
    : [
        path.resolve(rootDir, '../Business Software Development/Business Software Development/packages/invoix-core'),
        path.resolve(rootDir, '../Business Software Development/packages/invoix-core')
      ];
  const siblingCoreDir = candidateDirs.find(d => fs.existsSync(d));

  if (siblingCoreDir) {
    const siblingResult = computeTreeDigest(siblingCoreDir, ['src', 'tests'], (rel) => !rel.endsWith('PARITY.txt'));
    if (siblingResult.digest !== currentDigest) {
      console.error(`[check-core-parity] CROSS-REPO PARITY MISMATCH!`);
      console.error(`  This repo (${rootPkg.name}):   ${currentDigest}`);
      console.error(`  Sibling repo:                   ${siblingResult.digest}`);
      process.exit(1);
    }
  }

  console.log(`[check-core-parity] Parity check PASSED. ${result.fileCount} core files verified (${currentDigest.slice(0, 16)}...).`);
  process.exit(0);
}

if (require.main === module) {
  main();
}

module.exports = { main };
