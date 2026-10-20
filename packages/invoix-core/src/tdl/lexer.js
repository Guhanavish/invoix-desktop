'use strict';

/**
 * TDL DSL Lexer / Tokenizer.
 */

const TokenType = {
  NUMBER: 'NUMBER',
  STRING: 'STRING',
  BOOLEAN: 'BOOLEAN',
  NULL: 'NULL',
  IDENTIFIER: 'IDENTIFIER',
  CONTEXT_VAR: 'CONTEXT_VAR',
  LOCALE_STRING: 'LOCALE_STRING',
  OPERATOR: 'OPERATOR',
  KEYWORD: 'KEYWORD',
  PUNCTUATION: 'PUNCTUATION',
  EOF: 'EOF',
};

const KEYWORDS = new Set(['if', 'then', 'else', 'and', 'or', 'not', 'true', 'false', 'null']);

function tokenize(input) {
  const tokens = [];
  let pos = 0;
  const len = input.length;

  while (pos < len) {
    let char = input[pos];

    // Skip whitespace and line comments (# ...)
    if (/\s/.test(char)) {
      pos++;
      continue;
    }

    if (char === '#' || (char === '/' && input[pos + 1] === '/')) {
      while (pos < len && input[pos] !== '\n') pos++;
      continue;
    }

    // Two-character operators and symbols
    const next2 = input.slice(pos, pos + 2);
    if (next2 === ':=' || next2 === '<=' || next2 === '>=' || next2 === '!=' || next2 === '<>') {
      tokens.push({ type: TokenType.OPERATOR, value: next2, pos });
      pos += 2;
      continue;
    }

    // Locale String: $$name
    if (next2 === '$$') {
      pos += 2;
      const start = pos;
      while (pos < len && /[a-zA-Z0-9_]/.test(input[pos])) pos++;
      const name = input.slice(start, pos);
      tokens.push({ type: TokenType.LOCALE_STRING, value: name, pos: start - 2 });
      continue;
    }

    // Context Variable: $name
    if (char === '$') {
      pos++;
      const start = pos;
      while (pos < len && /[a-zA-Z0-9_]/.test(input[pos])) pos++;
      const name = input.slice(start, pos);
      tokens.push({ type: TokenType.CONTEXT_VAR, value: name, pos: start - 1 });
      continue;
    }

    // Numbers: 123, 123.45
    if (/[0-9]/.test(char)) {
      const start = pos;
      let hasDot = false;
      while (pos < len) {
        if (input[pos] === '.') {
          if (hasDot) break;
          hasDot = true;
          pos++;
        } else if (/[0-9]/.test(input[pos])) {
          pos++;
        } else {
          break;
        }
      }
      tokens.push({
        type: TokenType.NUMBER,
        value: parseFloat(input.slice(start, pos)),
        pos: start,
      });
      continue;
    }

    // Strings: '...' or "..."
    if (char === "'" || char === '"') {
      const quote = char;
      pos++;
      const start = pos;
      let str = '';
      while (pos < len && input[pos] !== quote) {
        if (input[pos] === '\\' && pos + 1 < len) {
          pos++;
          str += input[pos];
        } else {
          str += input[pos];
        }
        pos++;
      }
      pos++; // consume closing quote
      tokens.push({ type: TokenType.STRING, value: str, pos: start - 1 });
      continue;
    }

    // Identifiers and Keywords
    if (/[a-zA-Z_]/.test(char)) {
      const start = pos;
      while (pos < len && /[a-zA-Z0-9_]/.test(input[pos])) pos++;
      const word = input.slice(start, pos);
      const lower = word.toLowerCase();

      if (lower === 'true' || lower === 'false') {
        tokens.push({ type: TokenType.BOOLEAN, value: lower === 'true', pos: start });
      } else if (lower === 'null') {
        tokens.push({ type: TokenType.NULL, value: null, pos: start });
      } else if (KEYWORDS.has(lower)) {
        tokens.push({ type: TokenType.KEYWORD, value: lower, pos: start });
      } else {
        tokens.push({ type: TokenType.IDENTIFIER, value: word, pos: start });
      }
      continue;
    }

    // Single-character operators & punctuation
    if ('+-*/=<>?:.,()'.includes(char)) {
      const type = '(),.:?'.includes(char) ? TokenType.PUNCTUATION : TokenType.OPERATOR;
      tokens.push({ type, value: char, pos });
      pos++;
      continue;
    }

    throw new Error(`Unexpected character '${char}' at position ${pos}`);
  }

  tokens.push({ type: TokenType.EOF, value: '', pos });
  return tokens;
}

module.exports = {
  TokenType,
  tokenize,
};
