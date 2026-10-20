'use strict';

const crypto = require('crypto');
const { tokenize } = require('./lexer');
const { parse } = require('./parser');
const { evaluate } = require('./evaluate');

/**
 * TDL Rule Registry.
 * Holds parsed declarative rules and computes deterministic SHA-256 digests.
 */

class RuleRegistry {
  constructor() {
    this.rules = new Map(); // key -> rule object
    this.astCache = new Map(); // expression -> AST
  }

  register(key, ruleDef, { validate = false } = {}) {
    if (validate) {
      const { validateRuleDef } = require('../rules/validate');
      validateRuleDef(key, ruleDef);
    }
    this._cachedDigest = null;
    this.rules.set(key, ruleDef);
  }

  listRules() {
    return Array.from(this.rules.keys()).sort();
  }

  get(key) {
    return this.rules.get(key) || null;
  }

  has(key) {
    return this.rules.has(key);
  }

  evalExpr(expressionStr, context = {}) {
    if (!expressionStr) return null;
    let ast = this.astCache.get(expressionStr);
    if (!ast) {
      const tokens = tokenize(expressionStr);
      ast = parse(tokens);
      this.astCache.set(expressionStr, ast);
    }
    return evaluate(ast, context);
  }

  /**
   * Deterministic SHA-256 digest of all registered rules using canonical digest algorithm.
   * Format: "<fileSha256>  <posixRelativePath>\n" sorted, UTF-8 joined, SHA-256 hashed.
   */
  getDigest() {
    if (this._cachedDigest) return this._cachedDigest;
    try {
      const path = require('path');
      const { computeCanonicalRulesDigest } = require('../util/digest');
      const rulesDir = path.resolve(__dirname, '../rules');
      const { digest } = computeCanonicalRulesDigest(rulesDir);
      this._cachedDigest = digest;
      return digest;
    } catch {
      const { computeCanonicalDigest } = require('../util/digest');
      const keys = Array.from(this.rules.keys()).sort();
      const entries = keys.map(k => {
        const str = JSON.stringify(this.rules.get(k));
        const sha = crypto.createHash('sha256').update(str).digest('hex');
        return { posixRel: `${k}.json`, sha };
      });
      const { digest } = computeCanonicalDigest(entries);
      return digest;
    }
  }
}

const defaultRegistry = new RuleRegistry();

module.exports = {
  RuleRegistry,
  defaultRegistry,
};
