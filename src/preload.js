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
  createProduct: (data) => ipcRenderer.invoke('products:create', data),
  updateProduct: (id, data) => ipcRenderer.invoke('products:update', id, data),
  deleteProduct: (id) => ipcRenderer.invoke('products:delete', id),
  updateProductStock: (productId, quantityChange) => ipcRenderer.invoke('products:updateStock', productId, quantityChange),

  // Invoices
  getInvoices: (filters) => ipcRenderer.invoke('invoices:getAll', filters),
  getInvoice: (id) => ipcRenderer.invoke('invoices:get', id),
  createInvoice: (data) => ipcRenderer.invoke('invoices:create', data),
  updateInvoicePayment: (id, paidAmount) => ipcRenderer.invoke('invoices:updatePayment', id, paidAmount),
  deleteInvoice: (id) => ipcRenderer.invoke('invoices:delete', id),
  getNextInvoiceNo: (companyId) => ipcRenderer.invoke('invoices:nextNo', companyId),

  // Reports
  getDashboardData: (companyId) => ipcRenderer.invoke('reports:dashboard', companyId),
  getGSTR1: (from, to, companyId) => ipcRenderer.invoke('reports:gstr1', from, to, companyId),
  getGSTR3B: (from, to, companyId) => ipcRenderer.invoke('reports:gstr3b', from, to, companyId),
  getAgingReport: (companyId) => ipcRenderer.invoke('reports:aging', companyId),

  // PDF
  generateInvoicePdf: (invoiceId) => ipcRenderer.invoke('pdf:generateInvoice', invoiceId),
  printInvoicePdf: (invoiceId) => ipcRenderer.invoke('pdf:printInvoice', invoiceId),

  // Bill theme (per-company invoice colors + section layout)
  getBillThemeMeta: () => ipcRenderer.invoke('billTheme:getMeta'),
  billThemeTokens: (theme) => ipcRenderer.invoke('billTheme:tokens', theme),

  // Backup & Restore
  exportBackup: (companyId) => ipcRenderer.invoke('backup:export', companyId),
  importBackup: () => ipcRenderer.invoke('backup:import'),

  // Ledger
  getLedgerEntries: (filters) => ipcRenderer.invoke('ledger:getAll', filters),
  getLedgerBalances: (companyId) => ipcRenderer.invoke('ledger:getBalances', companyId),
  addLedgerEntry: (data) => ipcRenderer.invoke('ledger:addEntry', data),

  // Import / Export Excel
  importCustomers: () => ipcRenderer.invoke('import:customers'),
  exportCustomers: () => ipcRenderer.invoke('export:customers'),
  importProducts: () => ipcRenderer.invoke('import:products'),
  exportProducts: () => ipcRenderer.invoke('export:products'),

  // Portal auth gate (login once, powers sync + updates + web connections)
  authLogin: (data) => ipcRenderer.invoke('auth:login', data),
  authStatus: () => ipcRenderer.invoke('auth:status'),
  authLogout: () => ipcRenderer.invoke('auth:logout'),
  authSetRemember: (remember, credentials) => ipcRenderer.invoke('auth:setRemember', { remember, credentials }),
  authGoogle: (remember) => ipcRenderer.invoke('auth:google', { remember: remember !== false }),
  authSignup: (page) => ipcRenderer.invoke('auth:signup', { page: page || 'register' }),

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
});
