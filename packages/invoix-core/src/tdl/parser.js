'use strict';

const { TokenType } = require('./lexer');
const { NodeType } = require('./types');

/**
 * TDL Recursive-Descent Parser.
 */

class Parser {
  constructor(tokens) {
    this.tokens = tokens;
    this.current = 0;
  }

  peek() {
    return this.tokens[this.current] || { type: TokenType.EOF, value: '' };
  }

  previous() {
    return this.tokens[this.current - 1];
  }

  isAtEnd() {
    return this.peek().type === TokenType.EOF;
  }

  advance() {
    if (!this.isAtEnd()) this.current++;
    return this.previous();
  }

  check(type, val) {
    if (this.isAtEnd()) return false;
    const t = this.peek();
    if (t.type !== type) return false;
    if (val !== undefined && t.value !== val) return false;
    return true;
  }

  match(type, ...values) {
    if (values.length === 0) {
      if (this.check(type)) {
        this.advance();
        return true;
      }
      return false;
    }
    for (const val of values) {
      if (this.check(type, val)) {
        this.advance();
        return true;
      }
    }
    return false;
  }

  consume(type, val, msg) {
    if (this.check(type, val)) return this.advance();
    const cur = this.peek();
    throw new Error(`${msg} (got '${cur.value}' at position ${cur.pos})`);
  }

  parseExpression() {
    return this.parseConditional();
  }

  parseConditional() {
    // Check for 'if' expr 'then' expr 'else' expr
    if (this.check(TokenType.KEYWORD, 'if')) {
      this.advance(); // consume 'if'
      const test = this.parseExpression();
      this.consume(TokenType.KEYWORD, 'then', "Expected 'then' after if condition");
      const consequent = this.parseExpression();
      this.consume(TokenType.KEYWORD, 'else', "Expected 'else' in conditional expression");
      const alternate = this.parseExpression();
      return {
        type: NodeType.CONDITIONAL_EXPR,
        test,
        consequent,
        alternate,
      };
    }

    const expr = this.parseLogicalOr();

    // Ternary operator: expr ? a : b
    if (this.match(TokenType.PUNCTUATION, '?')) {
      const consequent = this.parseExpression();
      this.consume(TokenType.PUNCTUATION, ':', "Expected ':' in ternary expression");
      const alternate = this.parseExpression();
      return {
        type: NodeType.CONDITIONAL_EXPR,
        test: expr,
        consequent,
        alternate,
      };
    }

    return expr;
  }

  parseLogicalOr() {
    let expr = this.parseLogicalAnd();
    while (this.match(TokenType.KEYWORD, 'or')) {
      const right = this.parseLogicalAnd();
      expr = {
        type: NodeType.BINARY_EXPR,
        operator: 'OR',
        left: expr,
        right,
      };
    }
    return expr;
  }

  parseLogicalAnd() {
    let expr = this.parseEquality();
    while (this.match(TokenType.KEYWORD, 'and')) {
      const right = this.parseEquality();
      expr = {
        type: NodeType.BINARY_EXPR,
        operator: 'AND',
        left: expr,
        right,
      };
    }
    return expr;
  }

  parseEquality() {
    let expr = this.parseComparison();
    while (this.match(TokenType.OPERATOR, '=', '!=', '<>')) {
      const operator = this.previous().value === '<>' ? '!=' : this.previous().value;
      const right = this.parseComparison();
      expr = {
        type: NodeType.BINARY_EXPR,
        operator,
        left: expr,
        right,
      };
    }
    return expr;
  }

  parseComparison() {
    let expr = this.parseAdditive();
    while (this.match(TokenType.OPERATOR, '<', '<=', '>', '>=')) {
      const operator = this.previous().value;
      const right = this.parseAdditive();
      expr = {
        type: NodeType.BINARY_EXPR,
        operator,
        left: expr,
        right,
      };
    }
    return expr;
  }

  parseAdditive() {
    let expr = this.parseMultiplicative();
    while (this.match(TokenType.OPERATOR, '+', '-')) {
      const operator = this.previous().value;
      const right = this.parseMultiplicative();
      expr = {
        type: NodeType.BINARY_EXPR,
        operator,
        left: expr,
        right,
      };
    }
    return expr;
  }

  parseMultiplicative() {
    let expr = this.parseUnary();
    while (this.match(TokenType.OPERATOR, '*', '/')) {
      const operator = this.previous().value;
      const right = this.parseUnary();
      expr = {
        type: NodeType.BINARY_EXPR,
        operator,
        left: expr,
        right,
      };
    }
    return expr;
  }

  parseUnary() {
    if (this.match(TokenType.KEYWORD, 'not') || this.match(TokenType.OPERATOR, '-')) {
      const operator = this.previous().value.toUpperCase();
      const right = this.parseUnary();
      return {
        type: NodeType.UNARY_EXPR,
        operator,
        argument: right,
      };
    }
    return this.parseMemberOrCall();
  }

  parseMemberOrCall() {
    let expr = this.parsePrimary();

    while (true) {
      if (this.match(TokenType.PUNCTUATION, '.')) {
        const prop = this.consume(TokenType.IDENTIFIER, undefined, 'Expected property identifier after .');
        expr = {
          type: NodeType.MEMBER_EXPR,
          object: expr,
          property: prop.value,
        };
      } else if (this.match(TokenType.PUNCTUATION, '(')) {
        const args = [];
        if (!this.check(TokenType.PUNCTUATION, ')')) {
          do {
            args.push(this.parseExpression());
          } while (this.match(TokenType.PUNCTUATION, ','));
        }
        this.consume(TokenType.PUNCTUATION, ')', "Expected ')' after function arguments");
        expr = {
          type: NodeType.CALL_EXPR,
          callee: expr,
          arguments: args,
        };
      } else {
        break;
      }
    }

    return expr;
  }

  parsePrimary() {
    if (this.match(TokenType.NUMBER)) {
      return { type: NodeType.LITERAL, value: this.previous().value, raw: String(this.previous().value) };
    }
    if (this.match(TokenType.STRING)) {
      return { type: NodeType.LITERAL, value: this.previous().value, raw: JSON.stringify(this.previous().value) };
    }
    if (this.match(TokenType.BOOLEAN)) {
      return { type: NodeType.LITERAL, value: this.previous().value, raw: String(this.previous().value) };
    }
    if (this.match(TokenType.NULL)) {
      return { type: NodeType.LITERAL, value: null, raw: 'null' };
    }
    if (this.match(TokenType.CONTEXT_VAR)) {
      return { type: NodeType.CONTEXT_VAR, name: this.previous().value };
    }
    if (this.match(TokenType.LOCALE_STRING)) {
      return { type: NodeType.LOCALE_STRING, name: this.previous().value };
    }
    if (this.match(TokenType.IDENTIFIER)) {
      return { type: NodeType.IDENTIFIER, name: this.previous().value };
    }
    if (this.match(TokenType.PUNCTUATION, '(')) {
      const expr = this.parseExpression();
      this.consume(TokenType.PUNCTUATION, ')', "Expected ')' after expression");
      return expr;
    }

    const cur = this.peek();
    throw new Error(`Unexpected token '${cur.value}' (${cur.type}) at position ${cur.pos}`);
  }
}

function parse(tokens) {
  const parser = new Parser(tokens);
  return parser.parseExpression();
}

module.exports = {
  Parser,
  parse,
};
