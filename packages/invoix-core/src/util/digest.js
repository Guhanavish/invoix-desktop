'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * Computes canonical SHA-256 over a sorted list of entries.
 * Format per entry: "<hex>  <posixRelativePath>\n"
 * Joined manifest is UTF-8 encoded and hashed with SHA-256.
 *
 * @param {Array<{ posixRel: string, sha: string }>} entries
 * @returns {{ digest: string, manifest: string }}
 */
function computeCanonicalDigest(entries) {
  const sorted = entries.slice().sort((a, b) =>
    a.posixRel < b.posixRel ? -1 : a.posixRel > b.posixRel ? 1 : 0
  );
  const manifest = sorted.map(e => `${e.sha}  ${e.posixRel}\n`).join('');
  const digest = crypto.createHash('sha256').update(manifest, 'utf8').digest('hex');
  return { digest, manifest };
}

/**
 * Canonical rule digest computation for a rules directory containing expected-files.json.
 * Validates that actual rule files match expected-files.json exactly.
 *
 * @param {string} rulesDir
 * @returns {{ digest: string, manifest: string, count: number }}
 */
function computeCanonicalRulesDigest(rulesDir) {
  const expectedPath = path.join(rulesDir, 'expected-files.json');
  if (!fs.existsSync(expectedPath)) {
    throw new Error(`Missing expected-files.json in ${rulesDir}`);
  }

  const expectedFiles = JSON.parse(fs.readFileSync(expectedPath, 'utf8'));
  const actualFiles = fs.readdirSync(rulesDir).filter(f =>
    f.endsWith('.json') && f !== 'expected-files.json'
  );

  const expectedSet = new Set(expectedFiles);
  const actualSet = new Set(actualFiles);

  const missing = expectedFiles.filter(f => !actualSet.has(f));
  const extra = actualFiles.filter(f => !expectedSet.has(f));

  if (missing.length > 0 || extra.length > 0) {
    throw new Error(
      `Rule files mismatch in ${rulesDir}. Missing: [${missing.join(', ')}]. Extra: [${extra.join(', ')}].`
    );
  }

  const entries = expectedFiles.map(file => {
    const fullPath = path.join(rulesDir, file);
    const content = fs.readFileSync(fullPath);
    const sha = crypto.createHash('sha256').update(content).digest('hex');
    const posixRel = file.split(path.sep).join('/');
    return { posixRel, sha };
  });

  const { digest, manifest } = computeCanonicalDigest(entries);
  return { digest, manifest, count: entries.length };
}

/**
 * Computes canonical digest of all files in a directory tree.
 *
 * @param {string} rootDir
 * @param {string[]} subDirs Relative subdirectories to traverse (e.g. ['src', 'tests'])
 * @param {Function} [filterFn] Optional filter: (relPath) => boolean
 * @returns {{ digest: string, manifest: string, fileCount: number }}
 */
function computeTreeDigest(rootDir, subDirs = ['src', 'tests'], filterFn = null) {
  const entries = [];

  function walk(currentDir, basePrefix) {
    // A missing directory must fail the digest rather than silently
    // shrinking the verified file set.
    if (!fs.existsSync(currentDir)) {
      throw new Error(`[digest] Missing directory: ${currentDir}`);
    }
    const items = fs.readdirSync(currentDir, { withFileTypes: true });
    for (const item of items) {
      const fullPath = path.join(currentDir, item.name);
      const relPath = path.join(basePrefix, item.name).split(path.sep).join('/');

      // Junctions/symlinks must not silently remove files from the gate.
      if (item.isSymbolicLink()) {
        throw new Error(`[digest] Symlink is not allowed in core tree: ${relPath}`);
      }
      if (item.isDirectory()) {
        walk(fullPath, relPath);
      } else if (item.isFile()) {
        if (!filterFn || filterFn(relPath)) {
          const content = fs.readFileSync(fullPath);
          const sha = crypto.createHash('sha256').update(content).digest('hex');
          entries.push({ posixRel: relPath, sha });
        }
      }
    }
  }

  for (const sub of subDirs) {
    walk(path.join(rootDir, sub), sub);
  }

  const { digest, manifest } = computeCanonicalDigest(entries);
  return { digest, manifest, fileCount: entries.length };
}

module.exports = {
  computeCanonicalDigest,
  computeCanonicalRulesDigest,
  computeTreeDigest,
};
