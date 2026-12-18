const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // App
  getAppVersion: () => ipcRenderer.invoke('app:getVersion'),

  // Company
  getCompany: (id) => ipcRenderer.invoke('company:get', id),
  getCompanies: () => ipcRenderer.invoke('company:getAll'),
  createCompany: (data) => ipcRenderer.invoke('company:create', data),
  updateCompany: (data) => ipcRenderer.invoke('company:update', data),
  deleteCompany: (id) => ipcRenderer.invoke('company:delete', id),
  selectFolder: () => ipcRenderer.invoke('dialog:selectFolder'),
  selectFile: (filters) => ipcRenderer.invoke('dialog:selectFile', filters),

  // Customers
  getCustomers: (search) => ipcRenderer.invoke('customers:getAll', search),
  getCustomer: (id) => ipcRenderer.invoke('customers:get', id),
  createCustomer: (data) => ipcRenderer.invoke('customers:create', data),
  updateCustomer: (id, data) => ipcRenderer.invoke('customers:update', id, data),
  deleteCustomer: (id) => ipcRenderer.invoke('customers:delete', id),

  // Products
  getProducts: (search) => ipcRenderer.invoke('products:getAll', search),
  getProduct: (id) => ipcRenderer.invoke('products:get', id),
  getProductByBarcode: (barcode) => ipcRenderer.invoke('products:byBarcode', barcode),
  createProduct: (data) => ipcRenderer.invoke('products:create', data),
  updateProduct: (id, data) => ipcRenderer.invoke('products:update', id, data),
  deleteProduct: (id) => ipcRenderer.invoke('products:delete', id),
  updateProductStock: (productId, quantityChange) => ipcRenderer.invoke('products:updateStock', productId, quantityChange),

  // Invoices
  getInvoices: (filters) => ipcRenderer.invoke('invoices:getAll', filters),
  getInvoice: (id) => ipcRenderer.invoke('invoices:get', id),
  quoteCounterSale: (data) => ipcRenderer.invoke('invoices:quoteCounterSale', data),
  createInvoice: (data) => ipcRenderer.invoke('invoices:create', data),
  updateInvoicePayment: (id, paidAmount) => ipcRenderer.invoke('invoices:updatePayment', id, paidAmount),
  deleteInvoice: (id) => ipcRenderer.invoke('invoices:delete', id),
  getNextInvoiceNo: (companyId) => ipcRenderer.invoke('invoices:nextNo', companyId),
  getInvoiceDraft: (companyId, options) => ipcRenderer.invoke('invoices:getDraft', companyId, options),
  saveInvoiceDraft: (companyId, data, options) => ipcRenderer.invoke('invoices:saveDraft', { companyId, data, options }),
  clearInvoiceDraft: (companyId, options) => ipcRenderer.invoke('invoices:clearDraft', companyId, options),

  // Reports
  getDashboardData: (companyId) => ipcRenderer.invoke('reports:dashboard', companyId),
  getGSTR1: (from, to, companyId) => ipcRenderer.invoke('reports:gstr1', from, to, companyId),
  getGSTR3B: (from, to, companyId) => ipcRenderer.invoke('reports:gstr3b', from, to, companyId),
  getAgingReport: (companyId) => ipcRenderer.invoke('reports:aging', companyId),

  // PDF
  generateInvoicePdf: (invoiceId, options) => ipcRenderer.invoke('pdf:generateInvoice', invoiceId, options),
  printInvoicePdf: (invoiceId, options) => ipcRenderer.invoke('pdf:printInvoice', invoiceId, options),

  // Bill theme (per-company invoice colors + section layout)
  getBillThemeMeta: () => ipcRenderer.invoke('billTheme:getMeta'),
  billThemeTokens: (theme) => ipcRenderer.invoke('billTheme:tokens', theme),

  // Wave 0 Durability & Diagnostics
  getBackupHealth: () => ipcRenderer.invoke('backup:health'),
  backupNow: () => ipcRenderer.invoke('backup:now'),
  listBackups: () => ipcRenderer.invoke('backup:list'),
  restoreBackup: (file) => ipcRenderer.invoke('backup:restore', { file }),
  collectDiagnostics: (opts) => ipcRenderer.invoke('diagnostics:collect', opts || {}),
  exportDiagnostics: (opts) => ipcRenderer.invoke('diagnostics:export', opts || {}),
  listCrashReports: () => ipcRenderer.invoke('crash:list'),
  openCrashLocation: (filePath) => ipcRenderer.invoke('crash:openLocation', { filePath }),
  getStartupState: () => ipcRenderer.invoke('startup:getState'),
  restorePremigration: () => ipcRenderer.invoke('startup:restorePremigration'),
  listPendingWrites: (companyId) => ipcRenderer.invoke('workQueue:list', { companyId: companyId || 1 }),
  discardPendingWrite: (id) => ipcRenderer.invoke('workQueue:discard', { id }),

  // Backup & Restore
  exportBackup: (companyId) => ipcRenderer.invoke('backup:export', companyId),
  importBackup: (opts) => ipcRenderer.invoke('backup:import', opts || {}),
  restoreCompanyBackup: (opts) => ipcRenderer.invoke('backup:restoreCompany', opts || {}),

  // Ledger
  getLedgerEntries: (filters) => ipcRenderer.invoke('ledger:getAll', filters),
  getLedgerBalances: (companyId) => ipcRenderer.invoke('ledger:getBalances', companyId),
  addLedgerEntry: (data) => ipcRenderer.invoke('ledger:addEntry', data),

  // Import / Export Excel
  importCustomers: () => ipcRenderer.invoke('import:customers'),
  exportCustomers: () => ipcRenderer.invoke('export:customers'),
  importProducts: () => ipcRenderer.invoke('import:products'),
  exportProducts: () => ipcRenderer.invoke('export:products'),
  importSelectAndParseFile: () => ipcRenderer.invoke('import:selectAndParseFile'),
  importExecuteBatch: (data) => ipcRenderer.invoke('import:executeBatch', data),

  // Recurring invoices (§Feature H)
  recurringListSchedules: (params) => ipcRenderer.invoke('recurring:listSchedules', params),
  recurringCreateSchedule: (data) => ipcRenderer.invoke('recurring:createSchedule', data),
  recurringUpdateSchedule: (id, data) => ipcRenderer.invoke('recurring:updateSchedule', id, data),
  recurringPauseResume: (id, isPaused) => ipcRenderer.invoke('recurring:pauseResume', id, isPaused),
  recurringDeleteSchedule: (id) => ipcRenderer.invoke('recurring:deleteSchedule', id),
  recurringListOccurrences: (params) => ipcRenderer.invoke('recurring:listOccurrences', params),
  recurringGenerateDrafts: (params) => ipcRenderer.invoke('recurring:generateDrafts', params),
  recurringUpdateOccurrenceStatus: (id, status) => ipcRenderer.invoke('recurring:updateOccurrenceStatus', id, status),

  // Collections Workspace (§Feature J)
  collectionsGetWorkspace: (params) => ipcRenderer.invoke('collections:getWorkspace', params),
  collectionsGetCustomerStatement: (params) => ipcRenderer.invoke('collections:getCustomerStatement', params),

  // Identity & Workspace entry (Google OAuth + Offline Guest)
  authStatus: () => ipcRenderer.invoke('auth:status'),
  authLogout: () => ipcRenderer.invoke('auth:logout'),
  authSetRemember: (remember, credentials) => ipcRenderer.invoke('auth:setRemember', { remember, credentials }),
  authGoogle: (remember) => ipcRenderer.invoke('auth:google', { remember: remember !== false }),
  authContinueOffline: () => ipcRenderer.invoke('auth:continueOffline'),
  authLinkWorkspaceChoice: (choice) => ipcRenderer.invoke('auth:linkWorkspaceChoice', { choice }),

  // Google Drive backup
  driveStatus: () => ipcRenderer.invoke('drive:status'),
  driveHealth: () => ipcRenderer.invoke('drive:health'),
  driveConnect: (data) => ipcRenderer.invoke('drive:connect', data || {}),
  driveCancelConnect: () => ipcRenderer.invoke('drive:cancelConnect'),
  driveDisconnect: (data) => ipcRenderer.invoke('drive:disconnect', data || {}),
  driveList: () => ipcRenderer.invoke('drive:list'),
  driveBackup: () => ipcRenderer.invoke('drive:backup'),
  driveCancelBackup: () => ipcRenderer.invoke('drive:cancelBackup'),
  driveRestore: (data) => ipcRenderer.invoke('drive:restore', data || {}),
  drivePreviewRestore: (data) => ipcRenderer.invoke('drive:previewRestore', data || {}),
  driveListSafetyCopies: () => ipcRenderer.invoke('drive:listSafetyCopies'),
  showSafetyCopyLocation: (file) => ipcRenderer.invoke('drive:showSafetyCopyLocation', { file }),
  deleteSafetyCopy: (file) => ipcRenderer.invoke('drive:deleteSafetyCopy', { file }),
  driveListProposals: () => ipcRenderer.invoke('drive:listProposals'),
  driveFetchProposal: (data) => ipcRenderer.invoke('drive:fetchProposal', data || {}),
  driveAcceptProposal: (data) => ipcRenderer.invoke('drive:acceptProposal', data || {}),
  driveRejectProposal: (data) => ipcRenderer.invoke('drive:rejectProposal', data || {}),
  driveSetAutoBackup: (enabled) => ipcRenderer.invoke('drive:setAutoBackup', Boolean(enabled)),
  driveGetSyncKey: () => ipcRenderer.invoke('drive:getSyncKey'),
  driveGetSyncKeyInfo: () => ipcRenderer.invoke('drive:getSyncKeyInfo'),
  driveSetRequireSyncKeyOnLaunch: (enabled) =>
    ipcRenderer.invoke('drive:setRequireSyncKeyOnLaunch', Boolean(enabled)),
  driveRotateSyncKey: (data) => ipcRenderer.invoke('drive:rotateSyncKey', data || {}),
  driveResolveKeyConflict: (data) => ipcRenderer.invoke('drive:resolveKeyConflict', data || {}),
  driveMigrateLegacyBackup: (data) => ipcRenderer.invoke('drive:migrateLegacyBackup', data || {}),
  driveResolveConflict: (action) => ipcRenderer.invoke('drive:resolveConflict', action),
  driveUnlockVault: (data) => ipcRenderer.invoke('drive:unlockVault', data || {}),
  driveInitializeVault: (data) => ipcRenderer.invoke('drive:initializeVault', data || {}),
  driveCancelVaultSetup: () => ipcRenderer.invoke('drive:cancelVaultSetup'),
  driveSetupRecoveryKey: (data) => ipcRenderer.invoke('drive:setupRecoveryKey', data || {}),
  driveRetryPendingPublish: () => ipcRenderer.invoke('drive:retryPendingPublish'),
  driveGetCatalog: () => ipcRenderer.invoke('drive:getCatalog'),
  driveUpdateCatalogProfile: (data) => ipcRenderer.invoke('drive:updateCatalogProfile', data || {}),
  driveRestart: () => ipcRenderer.invoke('drive:restart'),
  driveSetCustomClientConfig: (data) => ipcRenderer.invoke('drive:setCustomClientConfig', data || {}),
  driveClearCustomClientConfig: () => ipcRenderer.invoke('drive:clearCustomClientConfig'),
  onDriveEvent: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('drive:event', listener);
    return () => ipcRenderer.removeListener('drive:event', listener);
  },

  // Web Sync
  getSyncConfig: () => ipcRenderer.invoke('sync:getConfig'),
  saveSyncConfig: (data) => ipcRenderer.invoke('sync:saveConfig', data),
  syncNow: () => ipcRenderer.invoke('sync:now'),
  googleLogin: () => ipcRenderer.invoke('sync:googleLogin'),
  signOut: () => ipcRenderer.invoke('sync:signOut'),
  getSyncStatus: () => ipcRenderer.invoke('sync:status'),

  // Pending invoices from the web portal
  getPendingInvoices: () => ipcRenderer.invoke('pending:list'),
  approvePendingInvoice: (id) => ipcRenderer.invoke('pending:approve', id),
  rejectPendingInvoice: (id) => ipcRenderer.invoke('pending:reject', id),

  // Profile approvals from the web portal
  getApprovals: () => ipcRenderer.invoke('approvals:list'),
  approveApproval: (id) => ipcRenderer.invoke('approvals:approve', id),
  rejectApproval: (id) => ipcRenderer.invoke('approvals:reject', id),

  // In-place auto-update
  getUpdateStatus: () => ipcRenderer.invoke('update:status'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  applyUpdate: () => ipcRenderer.invoke('update:apply'),
  setUpdateChannel: (channel) => ipcRenderer.invoke('update:setChannel', channel),
  dismissUpdate: (version) => ipcRenderer.invoke('update:dismiss', version),
  onUpdateEvent: (cb) => {
    const listener = (_e, payload) => { try { cb(payload); } catch (err) {} };
    ipcRenderer.on('update:event', listener);
    return () => ipcRenderer.removeListener('update:event', listener);
  },

  // Full Accounting & Statutory Suite
  getVoucherTypes: (companyId) => ipcRenderer.invoke('voucherTypes:getAll', companyId),
  createVoucher: (data) => ipcRenderer.invoke('vouchers:create', data),
  getVouchers: (filters) => ipcRenderer.invoke('vouchers:getAll', filters),
  getVoucher: (id) => ipcRenderer.invoke('vouchers:get', id),
  cancelVoucher: (data) => ipcRenderer.invoke('vouchers:cancel', data),

  getChartOfAccounts: (companyId) => ipcRenderer.invoke('ledgers:getChart', companyId),
  createLedger: (data) => ipcRenderer.invoke('ledgers:create', data),
  updateLedger: (id, data) => ipcRenderer.invoke('ledgers:update', { id, data }),
  deleteLedger: (id) => ipcRenderer.invoke('ledgers:delete', id),

  getGodowns: (companyId) => ipcRenderer.invoke('godowns:getAll', companyId),
  createGodown: (data) => ipcRenderer.invoke('godowns:create', data),
  getBatches: (companyId, itemId) => ipcRenderer.invoke('batches:getByItem', { companyId, itemId }),

  getTrialBalance: (data) => ipcRenderer.invoke('reports:trialBalance', data),
  getDayBook: (data) => ipcRenderer.invoke('reports:dayBook', data),
  listReports: () => ipcRenderer.invoke('reports:list'),
  executeReport: (data) => ipcRenderer.invoke('reports:execute', data),
  exportReport: (data) => ipcRenderer.invoke('reports:export', data),

  getGstr1Report: (data) => ipcRenderer.invoke('returns:gstr1', data),
  exportGstr1: (data) => ipcRenderer.invoke('returns:gstr1Export', data),
  getGstr3bReport: (data) => ipcRenderer.invoke('returns:gstr3b', data),
  reconcileGstr2a: (data) => ipcRenderer.invoke('returns:gstr2aReconcile', data),

  applyEwayBill: (data) => ipcRenderer.invoke('returns:ewaybillApply', data),
  generateEinvoice: (invoiceId) => ipcRenderer.invoke('returns:einvoiceGenerate', invoiceId),

  importBankStatement: (data) => ipcRenderer.invoke('banking:importStatement', data),
  getBankStatementLines: (data) => ipcRenderer.invoke('banking:getStatementLines', data),
  reconcileBank: (data) => ipcRenderer.invoke('banking:reconcile', data),

  importLegacyXml: (data) => ipcRenderer.invoke('interop:importLegacyXml', data),
  exportLegacyXml: (data) => ipcRenderer.invoke('interop:exportLegacyXml', data),

  syncGetDelta: (data) => ipcRenderer.invoke('sync:getDelta', data),
  syncApplyDelta: (data) => ipcRenderer.invoke('sync:applyDelta', data),

  // Wave 1: Accounting Depth
  allocatePayment: (data) => ipcRenderer.invoke('settlements:allocate', data || {}),
  unallocatePayment: (settlementId) => ipcRenderer.invoke('settlements:unallocate', { settlementId }),
  getOpenInvoices: (companyId, partyId) => ipcRenderer.invoke('settlements:getOpenInvoices', { companyId, partyId }),
  getPartySettlements: (companyId, partyId) => ipcRenderer.invoke('settlements:getPartySettlements', { companyId, partyId }),

  listBankAccounts: (companyId) => ipcRenderer.invoke('bankRecon:listAccounts', { companyId }),
  createBankAccount: (data) => ipcRenderer.invoke('bankRecon:createAccount', data || {}),
  importBankStatementLines: (data) => ipcRenderer.invoke('bankRecon:importStatement', data || {}),
  reconcileBankAssistant: (data) => ipcRenderer.invoke('bankRecon:reconcile', data || {}),

  listPdcCheques: (data) => ipcRenderer.invoke('pdc:list', data || {}),
  updateChequeStatus: (data) => ipcRenderer.invoke('pdc:updateStatus', data || {}),
  printChequePdf: (settlement) => ipcRenderer.invoke('pdc:printCheque', { settlement }),
  generateChequePdf: (settlement) => ipcRenderer.invoke('pdc:generateCheque', { settlement }),

  listVoucherTemplates: (companyId) => ipcRenderer.invoke('voucherTemplates:list', { companyId }),
  saveVoucherTemplate: (data) => ipcRenderer.invoke('voucherTemplates:save', data || {}),
  getVoucherTemplate: (companyId, templateId) => ipcRenderer.invoke('voucherTemplates:get', { companyId, templateId }),
  deleteVoucherTemplate: (companyId, templateId) => ipcRenderer.invoke('voucherTemplates:delete', { companyId, templateId }),
  parseTsvLines: (tsvText) => ipcRenderer.invoke('voucherTemplates:parseTsv', { tsvText }),

  searchGlobal: (companyId, query) => ipcRenderer.invoke('search:global', { companyId, query }),

  queryAuditLog: (data) => ipcRenderer.invoke('audit:query', data || {}),
  recordAudit: (data) => ipcRenderer.invoke('audit:record', data || {}),

  listTaxUnits: (companyId) => ipcRenderer.invoke('taxUnits:list', { companyId }),
  listTaxRates: (companyId) => ipcRenderer.invoke('taxRates:list', { companyId }),
  resolveTaxRate: (data) => ipcRenderer.invoke('taxRates:resolve', data || {}),
  createTaxRate: (data) => ipcRenderer.invoke('taxRates:create', data || {}),
  closeTaxRate: (data) => ipcRenderer.invoke('taxRates:close', data || {}),
  deleteTaxRate: (id, companyId) => ipcRenderer.invoke('taxRates:delete', { id, companyId }),
  createTaxUnit: (data) => ipcRenderer.invoke('taxUnits:create', data || {}),
  updateTaxUnit: (data) => ipcRenderer.invoke('taxUnits:update', data || {}),
  deleteTaxUnit: (id) => ipcRenderer.invoke('taxUnits:delete', { id }),
  getGstStates: () => ipcRenderer.invoke('taxUnits:getStates'),

  // Wave 2: GST & Compliance Depth
  getGstr1PortalPayload: (data) => ipcRenderer.invoke('statutory:getGstr1PortalPayload', data || {}),
  validateGstr1Payload: (data) => ipcRenderer.invoke('statutory:validateGstr1Payload', data || {}),
  reconcileGstr2a: (data) => ipcRenderer.invoke('statutory:reconcileGstr2a', data || {}),
  getGstr2aLines: (data) => ipcRenderer.invoke('statutory:getGstr2aLines', data || {}),
  get26qSummary: (data) => ipcRenderer.invoke('statutory:get26qSummary', data || {}),
  generateEwayBill: (data) => ipcRenderer.invoke('statutory:generateEwayBill', data || {}),
  getStatutoryPortalCalls: (data) => ipcRenderer.invoke('statutory:getStatutoryPortalCalls', data || {}),

  // Wave 3: Inventory, Print & Workforce
  listBatches: (companyId, itemId) => ipcRenderer.invoke('inventory:listBatches', { companyId, itemId }),
  createBatch: (data) => ipcRenderer.invoke('inventory:createBatch', data || {}),
  listGodowns: (companyId) => ipcRenderer.invoke('inventory:listGodowns', { companyId }),
  createGodown: (data) => ipcRenderer.invoke('inventory:createGodown', data || {}),
  getStockLedger: (data) => ipcRenderer.invoke('inventory:getStockLedger', data || {}),
  postStockJournal: (data) => ipcRenderer.invoke('inventory:postStockJournal', data || {}),

  listCostCentres: (companyId) => ipcRenderer.invoke('costCentres:list', { companyId }),
  createCostCentre: (data) => ipcRenderer.invoke('costCentres:create', data || {}),
  listCapitalLedgers: (companyId) => ipcRenderer.invoke('capitalLedgers:list', { companyId }),
  createCapitalLedger: (data) => ipcRenderer.invoke('capitalLedgers:create', data || {}),

  getPrintTemplateForVoucherType: (companyId, voucherTypeId) => ipcRenderer.invoke('printTemplates:getForVoucherType', { companyId, voucherTypeId }),
  savePrintTemplateForVoucherType: (data) => ipcRenderer.invoke('printTemplates:saveForVoucherType', data || {}),
  listPrintTemplates: (companyId) => ipcRenderer.invoke('printTemplates:list', { companyId }),
  updateCompanyValuationPolicy: (data) => ipcRenderer.invoke('company:updateValuationPolicy', data || {}),
  // Wave 4: Web Platform, Roles, Public API & Webhooks
  createPaymentLink: (data) => ipcRenderer.invoke('paymentLinks:create', data || {}),
  listPaymentLinks: (companyId) => ipcRenderer.invoke('paymentLinks:list', { companyId }),
  getPaymentLink: (token) => ipcRenderer.invoke('paymentLinks:get', { token }),
  getPermissionsMatrix: () => ipcRenderer.invoke('permissions:getMatrix'),
  listApiKeys: (companyId) => ipcRenderer.invoke('apiKeys:list', { companyId }),
  generateApiKey: (data) => ipcRenderer.invoke('apiKeys:generate', data || {}),
  revokeApiKey: (keyId, companyId) => ipcRenderer.invoke('apiKeys:revoke', { keyId, companyId }),
  listWebhooks: (companyId) => ipcRenderer.invoke('webhooks:list', { companyId }),
  createWebhook: (data) => ipcRenderer.invoke('webhooks:create', data || {}),
  deleteWebhook: (id, companyId) => ipcRenderer.invoke('webhooks:delete', { id, companyId }),
  getWebhookDeliveries: (limit) => ipcRenderer.invoke('webhooks:getDeliveries', { limit }),
  sendMessage: (data) => ipcRenderer.invoke('messaging:send', data || {}),
  getMessageLogs: (companyId, limit) => ipcRenderer.invoke('messaging:getLogs', { companyId, limit }),
  listNotifications: (companyId, unreadOnly, limit) => ipcRenderer.invoke('notifications:list', { companyId, unreadOnly, limit }),
  markNotificationRead: (id) => ipcRenderer.invoke('notifications:markRead', { id }),
  generateSystemAlerts: (companyId) => ipcRenderer.invoke('notifications:generateAlerts', { companyId }),
  // Wave 5: Differentiation (Items 43-50)
  tallyImportLive: (options) => ipcRenderer.invoke('tally:importLive', options || {}),
  tallyExportXml: (options) => ipcRenderer.invoke('tally:exportXml', options || {}),
  scanAnomalies: (options) => ipcRenderer.invoke('anomalies:scan', options || {}),
  askNlReport: (options) => ipcRenderer.invoke('nlReport:query', options || {}),
  extractDocumentAi: (options) => ipcRenderer.invoke('docAi:extract', options || {}),
  listExtensions: () => ipcRenderer.invoke('extensions:list'),
  registerExtension: (manifest) => ipcRenderer.invoke('extensions:register', manifest || {}),
  processCounterBatch: (options) => ipcRenderer.invoke('counter:processBatch', options || {}),
  listSyncConflicts: (options) => ipcRenderer.invoke('conflicts:list', options || {}),
  resolveSyncConflict: (options) => ipcRenderer.invoke('conflicts:resolve', options || {}),
});
