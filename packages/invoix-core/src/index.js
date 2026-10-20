'use strict';

const money = require('./util/money');
const date = require('./util/date');
const period = require('./util/period');
const tdl = require('./tdl');

// Tax & VAT
const gst = require('./vat/gst');
const rcm = require('./vat/rcm');
const tds = require('./vat/tds');
const tcs = require('./vat/tcs');
const gccVat = require('./vat/gcc-vat');

// Accounting Engine
const posting = require('./accounting/posting');
const valuation = require('./accounting/valuation');
const numbering = require('./accounting/numbering');
const { ReportEngine, defaultReportEngine } = require('./reports/engine');
const exportUtil = require('./reports/export');

// Returns & Statutory
const gstr1 = require('./returns/gstr1');
const gstr3b = require('./returns/gstr3b');
const gstr2a = require('./returns/gstr2a');
const ewaybill = require('./returns/ewaybill');
const einvoice = require('./returns/einvoice');
const portalClient = require('./returns/portal-client');

// Banking
const mt940 = require('./banking/mt940');
const reconciliation = require('./banking/reconciliation');

// Interop & Sync
const legacyXml = require('./interop/legacy-xml');
const mappers = require('./interop/mappers');
const opLog = require('./sync/op-log');

// Register all rules in registry
const voucherTypesRule = require('./rules/voucher-types.json');
const ledgerGroupsRule = require('./rules/ledger-groups.json');
const taxGstRule = require('./rules/tax.gst.json');
const reportsRule = require('./rules/reports.json');
const taxRcmRule = require('./rules/tax.rcm.json');
const taxTdsRule = require('./rules/tax.tds.json');
const taxTcsRule = require('./rules/tax.tcs.json');
const taxExciseRule = require('./rules/tax.excise.json');
const taxVatGccRule = require('./rules/tax.vat-gcc.json');
const gstHsnSummaryRule = require('./rules/gst.hsn-summary.json');
const gstGstr1Rule = require('./rules/gst.gstr1.json');
const gstGstr3bRule = require('./rules/gst.gstr3b.json');
const gstGstr2aRule = require('./rules/gst.gstr2a-reconciliation.json');
const numberingRule = require('./rules/numbering.json');
const bankReconRule = require('./rules/bank-reconciliation.json');

tdl.defaultRegistry.register('voucher-types', voucherTypesRule);
tdl.defaultRegistry.register('ledger-groups', ledgerGroupsRule);
tdl.defaultRegistry.register('tax-gst', taxGstRule);
tdl.defaultRegistry.register('reports', reportsRule);
tdl.defaultRegistry.register('tax-rcm', taxRcmRule);
tdl.defaultRegistry.register('tax-tds', taxTdsRule);
tdl.defaultRegistry.register('tax-tcs', taxTcsRule);
tdl.defaultRegistry.register('tax-excise', taxExciseRule);
tdl.defaultRegistry.register('tax-vat-gcc', taxVatGccRule);
tdl.defaultRegistry.register('gst-hsn-summary', gstHsnSummaryRule);
tdl.defaultRegistry.register('gst-gstr1', gstGstr1Rule);
tdl.defaultRegistry.register('gst-gstr3b', gstGstr3bRule);
tdl.defaultRegistry.register('gst-gstr2a-reconciliation', gstGstr2aRule);
tdl.defaultRegistry.register('numbering', numberingRule);
tdl.defaultRegistry.register('bank-reconciliation', bankReconRule);

module.exports = {
  // Utilities
  ...money,
  ...date,
  ...period,

  // TDL & Rules
  tdl,
  registry: tdl.defaultRegistry,
  get ruleDigest() {
    return tdl.defaultRegistry.getDigest();
  },

  // Tax & VAT
  ...gst,
  ...rcm,
  ...tds,
  ...tcs,
  ...gccVat,

  // Accounting Engine
  ...posting,
  ...valuation,
  ...numbering,

  // Reports
  ReportEngine,
  reportEngine: defaultReportEngine,
  ...exportUtil,

  // Returns & Compliance
  ...gstr1,
  ...gstr3b,
  ...gstr2a,
  ...ewaybill,
  ...einvoice,
  ...portalClient,

  // Banking
  ...mt940,
  ...reconciliation,

  // Interop & Sync
  ...legacyXml,
  ...mappers,
  ...opLog
};
