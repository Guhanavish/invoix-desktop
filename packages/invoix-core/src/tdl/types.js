'use strict';

/**
 * TDL AST Node Types and Construct Definitions.
 */

const NodeType = {
  LITERAL: 'Literal',
  IDENTIFIER: 'Identifier',
  CONTEXT_VAR: 'ContextVar',
  LOCALE_STRING: 'LocaleString',
  MEMBER_EXPR: 'MemberExpression',
  BINARY_EXPR: 'BinaryExpression',
  UNARY_EXPR: 'UnaryExpression',
  CALL_EXPR: 'CallExpression',
  CONDITIONAL_EXPR: 'ConditionalExpression',
  OBJECT_DEF: 'ObjectDefinition',
  REPORT_DEF: 'ReportDefinition',
  METHOD_DEF: 'MethodDefinition',
};

module.exports = {
  NodeType,
};
