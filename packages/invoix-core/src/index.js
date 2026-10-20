'use strict';

const money = require('./util/money');
const date = require('./util/date');
const period = require('./util/period');
const tdl = require('./tdl');
const gst = require('./vat/gst');
const posting = require('./accounting/posting');
const valuation = require('./accounting/valuation');
const numbering = require('./accounting/numbering');
const { ReportEngine, defaultReportEngine } = require('./reports/engine');

// Load default rules into registry
const voucherTypesRule = require('./rules/voucher-types.json');
const ledgerGroupsRule = require('./rules/ledger-groups.json');
const taxGstRule = require('./rules/tax.gst.json');
const reportsRule = require('./rules/reports.json');

tdl.defaultRegistry.register('voucher-types', voucherTypesRule);
tdl.defaultRegistry.register('ledger-groups', ledgerGroupsRule);
tdl.defaultRegistry.register('tax-gst', taxGstRule);
tdl.defaultRegistry.register('reports', reportsRule);

module.exports = {
  // Utilities
  ...money,
  ...date,
  ...period,

  // TDL & Rules
  tdl,
  registry: tdl.defaultRegistry,
  ruleDigest: tdl.defaultRegistry.getDigest(),

  // VAT & GST
  ...gst,

  // Accounting Engine
  ...posting,
  ...valuation,
  ...numbering,

  // Reports
  ReportEngine,
  reportEngine: defaultReportEngine,
};
