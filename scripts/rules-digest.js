'use strict';

const fs = require('fs');
const path = require('path');
const { computeCanonicalRulesDigest } = require('../packages/invoix-core/src/util/digest');

function main() {
  const args = process.argv.slice(2);
  const printFlag = args.includes('--print');
  const checkFlag = args.includes('--check');
  const writeFlag = args.includes('--write');

  const rulesDir = path.resolve(__dirname, '../packages/invoix-core/src/rules');
  const expectedDigestPath = path.join(rulesDir, 'expected-digest.txt');

  let result;
  try {
    result = computeCanonicalRulesDigest(rulesDir);
  } catch (err) {
    console.error(`[rules-digest] Error: ${err.message}`);
    process.exit(1);
  }

  const { digest, count } = result;

  if (writeFlag) {
    fs.writeFileSync(expectedDigestPath, digest.trim() + '\n', 'utf8');
    console.log(`[rules-digest] Wrote expected digest (${count} rules): ${digest}`);
  }

  if (checkFlag) {
    if (!fs.existsSync(expectedDigestPath)) {
      console.error(`[rules-digest] expected-digest.txt not found at ${expectedDigestPath}`);
      process.exit(1);
    }
    const expected = fs.readFileSync(expectedDigestPath, 'utf8').trim();
    if (expected !== digest) {
      console.error(`[rules-digest] Digest mismatch!`);
      console.error(`  Expected: ${expected}`);
      console.error(`  Actual:   ${digest}`);
      process.exit(1);
    }
  }

  if (printFlag || (!checkFlag && !writeFlag)) {
    process.stdout.write(digest + '\n');
  }

  process.exit(0);
}

if (require.main === module) {
  main();
}

module.exports = { main };
