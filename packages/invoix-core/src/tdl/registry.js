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

  register(key, ruleDef) {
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
   * Deterministic SHA-256 digest of all registered rules.
   * Sorted keys guarantee that the same rules produce byte-identical digests
   * across both desktop and web platforms.
   */
  getDigest() {
    const keys = Array.from(this.rules.keys()).sort();
    const sortedData = {};
    for (const k of keys) {
      sortedData[k] = this.rules.get(k);
    }
    const jsonStr = JSON.stringify(sortedData);
    return crypto.createHash('sha256').update(jsonStr).digest('hex');
  }
}

const defaultRegistry = new RuleRegistry();

module.exports = {
  RuleRegistry,
  defaultRegistry,
};
