'use strict';

const { NodeType } = require('./types');
const { round2, toPaise, fromPaise } = require('../util/money');

/**
 * Pure, sandboxed TDL AST Evaluator.
 * No I/O, no network, no side effects, deterministic.
 */

const BUILTIN_FUNCTIONS = {
  round: (n, dec = 2) => {
    const factor = Math.pow(10, dec);
    return Math.round(((parseFloat(n) || 0) + Number.EPSILON) * factor) / factor;
  },
  round2: (n) => round2(parseFloat(n) || 0),
  abs: (n) => Math.abs(parseFloat(n) || 0),
  min: (...args) => Math.min(...args.map((x) => parseFloat(x) || 0)),
  max: (...args) => Math.max(...args.map((x) => parseFloat(x) || 0)),
  coalesce: (...args) => {
    for (const a of args) {
      if (a !== null && a !== undefined && a !== '') return a;
    }
    return null;
  },
  toPaise: (n) => toPaise(n),
  fromPaise: (n) => fromPaise(n),
  toWords: (n) => {
    // Basic number to words converter for pure evaluation
    const num = Math.round(parseFloat(n) || 0);
    return `Rupees ${num} Only`;
  },
};

function evaluate(node, context = {}) {
  if (!node) return null;

  switch (node.type) {
    case NodeType.LITERAL:
      return node.value;

    case NodeType.IDENTIFIER: {
      const name = node.name;
      if (name in context) return context[name];
      if (context.self && typeof context.self === 'object' && name in context.self) {
        return context.self[name];
      }
      if (name in BUILTIN_FUNCTIONS) return BUILTIN_FUNCTIONS[name];
      return undefined;
    }

    case NodeType.CONTEXT_VAR: {
      const name = node.name;
      const ctx = context.$ || context;
      return ctx[name];
    }

    case NodeType.LOCALE_STRING: {
      const name = node.name;
      const locales = context.locales || {};
      return locales[name] || name;
    }

    case NodeType.MEMBER_EXPR: {
      const obj = evaluate(node.object, context);
      if (obj === null || obj === undefined) return undefined;
      return obj[node.property];
    }

    case NodeType.CALL_EXPR: {
      const fn = evaluate(node.callee, context);
      if (typeof fn !== 'function') {
        throw new Error(`Callee '${node.callee.name || 'unknown'}' is not a callable function`);
      }
      const evaluatedArgs = node.arguments.map((arg) => evaluate(arg, context));
      return fn(...evaluatedArgs);
    }

    case NodeType.UNARY_EXPR: {
      const arg = evaluate(node.argument, context);
      if (node.operator === '-') return -arg;
      if (node.operator === 'NOT') return !arg;
      throw new Error(`Unsupported unary operator: ${node.operator}`);
    }

    case NodeType.BINARY_EXPR: {
      const left = evaluate(node.left, context);
      const right = evaluate(node.right, context);

      switch (node.operator) {
        case '+':
          if (typeof left === 'string' || typeof right === 'string') {
            return String(left ?? '') + String(right ?? '');
          }
          return (Number(left) || 0) + (Number(right) || 0);
        case '-':
          return (Number(left) || 0) - (Number(right) || 0);
        case '*':
          return (Number(left) || 0) * (Number(right) || 0);
        case '/':
          if (Number(right) === 0) return 0;
          return (Number(left) || 0) / Number(right);
        case '=':
          return left === right;
        case '!=':
        case '<>':
          return left !== right;
        case '>':
          return (left ?? 0) > (right ?? 0);
        case '>=':
          return (left ?? 0) >= (right ?? 0);
        case '<':
          return (left ?? 0) < (right ?? 0);
        case '<=':
          return (left ?? 0) <= (right ?? 0);
        case 'AND':
          return Boolean(left && right);
        case 'OR':
          return Boolean(left || right);
        default:
          throw new Error(`Unsupported binary operator: ${node.operator}`);
      }
    }

    case NodeType.CONDITIONAL_EXPR: {
      const test = evaluate(node.test, context);
      return test ? evaluate(node.consequent, context) : evaluate(node.alternate, context);
    }

    default:
      throw new Error(`Unknown AST node type: ${node.type}`);
  }
}

module.exports = {
  evaluate,
  BUILTIN_FUNCTIONS,
};
