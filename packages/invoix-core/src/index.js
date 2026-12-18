'use strict';

const money = require('./util/money');
const clock = require('./util/clock');
const date = require('./util/date');
const period = require('./util/period');
const tdl = require('./tdl');
const logger = require('./util/logger');
const encryption = require('./util/encryption');
const updateSigner = require('./util/update-signer');
const diagnosticsUtil = require('./util/diagnostics');
const syncHealth = require('./util/sync-health');

// Tax & VAT
const gst = require('./vat/gst');
const rcm = require('./vat/rcm');
const tds = require('./vat/tds');
const tcs = require('./vat/tcs');
const gccVat = require('./vat/gcc-vat');
const taxRates = require('./accounting/tax-rates');

// Accounting Engine
const posting = require('./accounting/posting');
const valuation = require('./accounting/valuation');
const stock = require('./accounting/stock');
const billTheme = require('./accounting/bill-theme');
const preflight = require('./accounting/invoice-preflight');
const importEngine = require('./accounting/import-engine');
const recurringEngine = require('./accounting/recurring-engine');
const costCentres = require('./accounting/cost-centres');
const paymentLinks = require('./accounting/payment-links');
const permissions = require('./accounting/permissions');
const apiWebhooks = require('./accounting/api-webhooks');
const messaging = require('./accounting/messaging');
const notifications = require('./accounting/notifications');
const numbering = require('./accounting/numbering');
const settlement = require('./accounting/settlement');
const pdc = require('./accounting/pdc');
const templates = require('./accounting/templates');
const search = require('./accounting/search');
const audit = require('./accounting/audit');
const commands = require('./util/commands');
const { ReportEngine, defaultReportEngine } = require('./reports/engine');
const exportUtil = require('./reports/export');

// Returns & Statutory
const gstr1 = require('./returns/gstr1');
const gstr3b = require('./returns/gstr3b');
const gstr2a = require('./returns/gstr2a');
const portalPayload = require('./returns/portal-payload');
const gstr2aMatcher = require('./returns/gstr2a-matcher');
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
const tallyClient = require('./interop/tally-client');
const tallyWriter = require('./interop/tally-writer');
const counterPwa = require('./sync/counter-pwa');
const conflicts = require('./sync/conflicts');
const diff = require('./sync/diff');
const catalog = require('./sync/catalog');
const invoicePdf = require('./pdf/invoice-pdf');

// Analysis & Intelligence (§Wave 5)
const anomalies = require('./analysis/anomalies');
const nlPlanner = require('./analysis/nl/nl-planner');
const docIntelligence = require('./analysis/doc-intelligence');

// Extensions (§Wave 5)
const extensions = require('./extensions/extension-manager');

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
  ...clock,
  ...date,
  ...period,
  logger,
  encryption,
  updateSigner,
  diagnosticsUtil,
  syncHealth,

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
  ...taxRates,

  // Accounting Engine
  ...posting,
  ...valuation,
  ...stock,
  ...billTheme,
  ...preflight,
  ...importEngine,
  ...recurringEngine,
  ...costCentres,
  ...paymentLinks,
  ...permissions,
  ...apiWebhooks,
  ...messaging,
  ...notifications,
  ...numbering,
  ...settlement,
  ...pdc,
  ...templates,
  ...search,
  ...audit,
  ...commands,

  // Reports
  ReportEngine,
  reportEngine: defaultReportEngine,
  ...exportUtil,

  // Returns & Compliance
  ...gstr1,
  ...gstr3b,
  ...gstr2a,
  ...portalPayload,
  ...gstr2aMatcher,
  ...ewaybill,
  ...einvoice,
  ...portalClient,

  // Banking
  ...mt940,
  ...reconciliation,

  // Interop & Sync
  ...legacyXml,
  ...mappers,
  ...opLog,
  ...tallyClient,
  ...tallyWriter,
  ...counterPwa,
  ...conflicts,
  diff,
  ...diff,
  catalog,
  ...catalog,
  invoicePdf,
  ...invoicePdf,

  // Analysis & Intelligence (§Wave 5)
  ...anomalies,
  ...nlPlanner,
  ...docIntelligence,

  // Extensions (§Wave 5)
  ...extensions
};
