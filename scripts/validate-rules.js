'use strict';

const path = require('path');
const { validateRuleDef, validateAllRules } = require('../packages/invoix-core/src/rules/validate');

function main() {
  const rulesDir = path.resolve(__dirname, '../packages/invoix-core/src/rules');
  try {
    const { passed, total } = validateAllRules(rulesDir);
    console.log(`[validate-rules] All ${passed}/${total} rule schemas validated successfully.`);
    process.exit(0);
  } catch (err) {
    console.error(`[validate-rules] FAILED: ${err.message}`);
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  validateRuleDef,
  validateAllRules,
  main,
};
