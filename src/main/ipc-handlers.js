const { ipcMain, dialog } = require('electron');
const { getDatabase, saveDatabase } = require('./database');
const invoiceService = require('./services/invoice-service');
const pdfGenerator = require('./services/pdf-generator');
const backupService = require('./services/backup-service');
const syncService = require('./services/sync-service');
const pendingService = require('./services/pending-service');
const approvalsService = require('./services/approvals-service');
const updateService = require('./services/update-service');
const accountingService = require('./services/accounting-service');
const core = require('../../packages/invoix-core/src');
const XLSX = require('xlsx');
const fs = require('fs');

function registerIpcHandlers() {
  const { app } = require('electron');
  ipcMain.handle('app:getVersion', () => {
    try { return String(app.getVersion() || require('../../package.json').version); } catch (e) { return '1.0.0'; }
  });
  registerCompanyHandlers();
  registerCustomerHandlers();
  registerProductHandlers();
  registerInvoiceHandlers();
  registerReportHandlers();
  registerPdfHandlers();
  registerSyncHandlers();
  registerApprovalHandlers();
  registerLedgerHandlers();
  registerAccountingHandlers();
  registerBackupHandlers();
  registerImportExportHandlers();
}

function registerLedgerHandlers() {
  ipcMain.handle('ledger:getBalances', (_, companyId) => {
    const db = getDatabase();
    const cid = companyId || 1;
    return db.prepare(`
      SELECT c.id, c.name, c.gstin,
        COALESCE((SELECT balance FROM ledger_entries WHERE customer_id = c.id AND company_id = ? ORDER BY id DESC LIMIT 1), 0) as balance,
        COALESCE((SELECT SUM(debit) FROM ledger_entries WHERE customer_id = c.id AND company_id = ?), 0) as total_debit,
        COALESCE((SELECT SUM(credit) FROM ledger_entries WHERE customer_id = c.id AND company_id = ?), 0) as total_credit
      FROM customers c
      WHERE c.id IN (SELECT DISTINCT customer_id FROM ledger_entries WHERE company_id = ?)
      ORDER BY c.name
    `).all(cid, cid, cid, cid);
  });

  ipcMain.handle('ledger:getAll', (_, filters) => {
    const db = getDatabase();
    let query = `SELECT l.*, c.name as customer_name, c.gstin as customer_gstin
                 FROM ledger_entries l JOIN customers c ON l.customer_id = c.id WHERE 1=1`;
    const params = [];
    if (filters?.company_id) { query += ` AND l.company_id = ?`; params.push(Number(filters.company_id)); }
    if (filters?.customer_id) { query += ` AND l.customer_id = ?`; params.push(Number(filters.customer_id)); }
    if (filters?.from) { query += ` AND l.entry_date >= ?`; params.push(filters.from); }
    if (filters?.to) { query += ` AND l.entry_date <= ?`; params.push(filters.to); }
    if (filters?.search) { query += ` AND (l.particulars LIKE ? OR c.name LIKE ?)`; params.push(`%${filters.search}%`, `%${filters.search}%`); }
    query += ' ORDER BY l.entry_date ASC, l.id ASC';
    return db.prepare(query).all(...params);
  });

  ipcMain.handle('ledger:addEntry', (_, data) => {
    const db = getDatabase();
    const last = db.prepare(
      `SELECT balance FROM ledger_entries WHERE customer_id = ? AND company_id = ? ORDER BY id DESC LIMIT 1`
    ).get(data.customer_id, data.company_id);
    const prevBalance = last ? Number(last.balance) || 0 : 0;
    const balance = prevBalance + (Number(data.debit) || 0) - (Number(data.credit) || 0);
    const result = db.prepare(`
      INSERT INTO ledger_entries (company_id, customer_id, entry_date, particulars, debit, credit, balance, reference_type, reference_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.company_id,
      data.customer_id,
      data.entry_date,
      data.particulars || '',
      data.debit || 0,
      data.credit || 0,
      balance,
      data.reference_type || '',
      data.reference_id || 0
    );
    saveDatabase();
    return db.prepare('SELECT * FROM ledger_entries WHERE id = ?').get(result.lastInsertRowid);
  });
}

function registerBackupHandlers() {
  ipcMain.handle('backup:export', async (_, companyId) => {
    const result = await dialog.showSaveDialog({
      title: 'Export Company Backup',
      defaultPath: `invoix-backup-${new Date().toISOString().slice(0, 10)}.zip`,
      filters: [{ name: 'Zip Backup', extensions: ['zip'] }],
    });
    if (result.canceled || !result.filePath) return { success: false, canceled: true };
    return backupService.exportCompany(companyId, result.filePath);
  });

  ipcMain.handle('backup:import', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Restore Company Backup',
      properties: ['openFile'],
      filters: [{ name: 'Invoix Backup', extensions: ['zip', 'json'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false, canceled: true };
    return backupService.importCompany(result.filePaths[0]);
  });
}

function registerImportExportHandlers() {
  const normalizeKeys = (rows) => rows.map((row) => {
    const out = {};
    for (const key of Object.keys(row)) out[String(key).trim().toLowerCase().replace(/\s+/g, '_')] = row[key];
    return out;
  });

  ipcMain.handle('import:customers', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Import Customers',
      properties: ['openFile'],
      filters: [{ name: 'Spreadsheet', extensions: ['xlsx', 'xls', 'csv'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false, canceled: true };
    const wb = XLSX.readFile(result.filePaths[0]);
    const rows = normalizeKeys(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]));
    const db = getDatabase();
    let imported = 0;
    for (const row of rows) {
      const name = String(row.name || '').trim();
      if (!name) continue;
      db.prepare(`
        INSERT INTO customers (name, gstin, address, city, state, state_code, pincode, phone, email)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(name, String(row.gstin || ''), String(row.address || ''), String(row.city || ''),
        String(row.state || ''), Number(row.state_code) || 0, String(row.pincode || ''),
        String(row.phone || ''), String(row.email || ''));
      imported++;
    }
    saveDatabase();
    return { success: true, imported };
  });

  ipcMain.handle('export:customers', async () => {
    const result = await dialog.showSaveDialog({
      title: 'Export Customers',
      defaultPath: 'customers.xlsx',
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
    });
    if (result.canceled || !result.filePath) return { success: false, canceled: true };
    const db = getDatabase();
    const customers = db.prepare('SELECT name, gstin, address, city, state, state_code, pincode, phone, email FROM customers ORDER BY name').all();
    const ws = XLSX.utils.json_to_sheet(customers.map((c) => ({
      Name: c.name, GSTIN: c.gstin, Address: c.address, City: c.city, State: c.state,
      'State Code': c.state_code, Pincode: c.pincode, Phone: c.phone, Email: c.email,
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Customers');
    XLSX.writeFile(wb, result.filePath);
    return { success: true, count: customers.length };
  });

  ipcMain.handle('import:products', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Import Products',
      properties: ['openFile'],
      filters: [{ name: 'Spreadsheet', extensions: ['xlsx', 'xls', 'csv'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false, canceled: true };
    const wb = XLSX.readFile(result.filePaths[0]);
    const rows = normalizeKeys(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]));
    const db = getDatabase();
    let imported = 0;
    for (const row of rows) {
      const name = String(row.name || '').trim();
      if (!name) continue;
      db.prepare(`
        INSERT INTO products (name, description, hsn_code, unit, price, gst_rate, cess, is_service, stock_quantity)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(name, String(row.description || ''), String(row.hsn_code || row.hsn || ''),
        String(row.unit || 'Nos'), Number(row.price) || 0, Number(row.gst_rate || row.gst) || 0,
        Number(row.cess) || 0, String(row.is_service).toLowerCase() === 'yes' || row.is_service === 1 ? 1 : 0,
        Number(row.stock_quantity || row.stock) || 0);
      imported++;
    }
    saveDatabase();
    return { success: true, imported };
  });

  ipcMain.handle('export:products', async () => {
    const result = await dialog.showSaveDialog({
      title: 'Export Products',
      defaultPath: 'products.xlsx',
      filters: [{ name: 'Excel Workbook', extensions: ['xlsx'] }],
    });
    if (result.canceled || !result.filePath) return { success: false, canceled: true };
    const db = getDatabase();
    const products = db.prepare('SELECT name, description, hsn_code, unit, price, gst_rate, cess, is_service, stock_quantity FROM products ORDER BY name').all();
    const ws = XLSX.utils.json_to_sheet(products.map((p) => ({
      Name: p.name, Description: p.description, HSN: p.hsn_code, Unit: p.unit,
      Price: p.price, 'GST Rate': p.gst_rate, Cess: p.cess,
      'Is Service': p.is_service ? 'Yes' : 'No', Stock: p.stock_quantity,
    })));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Products');
    XLSX.writeFile(wb, result.filePath);
    return { success: true, count: products.length };
  });
}

function registerSyncHandlers() {
  ipcMain.handle('sync:getConfig', () => {
    const s = syncService.getStatus();
    return { ...s };
  });

  ipcMain.handle('sync:saveConfig', (_, data) => {
    return syncService.saveSyncConfig(data || {});
  });

  ipcMain.handle('sync:now', async () => {
    return syncService.performSync();
  });

  ipcMain.handle('sync:googleLogin', async () => {
    return syncService.googleLogin();
  });

  // Startup login gate (CompanySwitcher): portal credentials, remember-me,
  // logout and signup redirect. Powers sync + updates + all web connections.
  ipcMain.handle('auth:login', async (_, data) => {
    return syncService.loginWithPassword(data || {});
  });

  ipcMain.handle('auth:status', async () => {
    return syncService.getStatus();
  });

  ipcMain.handle('auth:logout', async () => {
    return syncService.logout();
  });

  ipcMain.handle('auth:setRemember', async (_, data) => {
    return syncService.setRemember(Boolean(data && data.remember), data && data.credentials);
  });

  ipcMain.handle('auth:google', async (_, data) => {
    return syncService.googleLogin(!data || data.remember !== false);
  });

  ipcMain.handle('auth:signup', async (_, data) => {
    const { shell } = require('electron');
    const page = data && data.page === 'login' ? 'login' : 'register';
    const portal = (syncService.loadConfig().serverUrl || syncService.PRODUCTION_PORTAL || 'https://invoixweb.vercel.app').replace(/\/+$/, '');
    await shell.openExternal(`${portal}/${page}`);
    return { success: true };
  });

  ipcMain.handle('sync:signOut', async () => {
    return syncService.signOut();
  });

  ipcMain.handle('sync:status', () => {
    return syncService.getStatus();
  });

  ipcMain.handle('pending:list', async () => {
    return pendingService.listPending();
  });

  ipcMain.handle('pending:approve', async (_, id) => {
    return pendingService.approvePending(id);
  });

  ipcMain.handle('pending:reject', async (_, id) => {
    return pendingService.rejectPending(id);
  });

  ipcMain.handle('approvals:list', async () => {
    return approvalsService.listApprovals();
  });

  ipcMain.handle('approvals:approve', async (_, id) => {
    return approvalsService.approveApproval(id);
  });

  ipcMain.handle('approvals:reject', async (_, id) => {
    return approvalsService.rejectApproval(id);
  });

  ipcMain.handle('update:status', async () => {
    return updateService.status();
  });

  ipcMain.handle('update:check', async () => {
    return updateService.checkForUpdates();
  });

  ipcMain.handle('update:download', async () => {
    return updateService.downloadUpdate();
  });

  ipcMain.handle('update:apply', async () => {
    return updateService.applyUpdate();
  });

  ipcMain.handle('update:dismiss', async (_, version) => {
    return updateService.dismissVersion(version);
  });
}

function registerApprovalHandlers() {
  // keep legacy alias for Settings page pending invoices
}

function registerCompanyHandlers() {
  ipcMain.handle('billTheme:getMeta', () => {
    const { SECTION_DEFS, LOCKED_VISIBLE, HEADER_STYLES, PRESETS, defaultTheme } = require('./services/bill-theme');
    return { sections: SECTION_DEFS, locked: LOCKED_VISIBLE, headerStyles: HEADER_STYLES, presets: PRESETS, defaults: defaultTheme() };
  });
  // The renderer deliberately does NOT re-derive colors: it asks the main
  // process, which owns the canonical module, so the editor preview, the PDF
  // and the web paper can never drift apart.
  ipcMain.handle('billTheme:tokens', (_, theme) => {
    const { themeColors } = require('./services/bill-theme');
    return themeColors(theme);
  });
  ipcMain.handle('company:get', (_, id) => {
    const db = getDatabase();
    if (id) return db.prepare('SELECT * FROM company WHERE id = ?').get(id);
    return db.prepare('SELECT * FROM company ORDER BY id LIMIT 1').get();
  });

  ipcMain.handle('company:getAll', () => {
    const db = getDatabase();
    return db.prepare('SELECT * FROM company ORDER BY name').all();
  });

  ipcMain.handle('company:create', (_, data) => {
    const db = getDatabase();
    const result = db.prepare(`
      INSERT INTO company (name, gstin, pan, address, city, state, state_code, pincode,
        phone, email, website, bank_name, bank_account, bank_branch, bank_ifsc,
        invoice_prefix, invoice_last_number, pdf_path)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.name || 'New Company', data.gstin || '', data.pan || '',
      data.address || '', data.city || '', data.state || '', data.state_code || 0,
      data.pincode || '', data.phone || '', data.email || '', data.website || '',
      data.bank_name || '', data.bank_account || '', data.bank_branch || '', data.bank_ifsc || '',
      data.invoice_prefix || 'INV-', data.invoice_last_number || 0, data.pdf_path || ''
    );
    saveDatabase();
    return db.prepare('SELECT * FROM company WHERE id = ?').get(result.lastInsertRowid);
  });

  ipcMain.handle('company:update', (_, data) => {
    const db = getDatabase();
    const id = data.id || 1;
    const fields = Object.keys(data).filter(k => k !== 'id');
    const setClause = fields.map(f => `${f} = ?`).join(', ');
    const values = fields.map(f => data[f]);
    db.prepare(`UPDATE company SET ${setClause} WHERE id = ?`).run(...values, id);
    saveDatabase();
    return db.prepare('SELECT * FROM company WHERE id = ?').get(id);
  });

  ipcMain.handle('company:delete', (_, id) => {
    const db = getDatabase();
    db.prepare('DELETE FROM company WHERE id = ?').run(id);
    saveDatabase();
    return { success: true };
  });

  ipcMain.handle('dialog:selectFolder', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (!result.canceled && result.filePaths.length > 0) {
      return result.filePaths[0];
    }
    return null;
  });

  ipcMain.handle('dialog:selectFile', async (_, filters) => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: filters || [{ name: 'All Files', extensions: ['*'] }],
    });
    if (!result.canceled && result.filePaths.length > 0) {
      return result.filePaths[0];
    }
    return null;
  });
}

function registerCustomerHandlers() {
  ipcMain.handle('customers:getAll', (_, search) => {
    const db = getDatabase();
    if (search) {
      return db.prepare(
        `SELECT * FROM customers WHERE name LIKE ? OR gstin LIKE ? OR phone LIKE ? ORDER BY name`
      ).all(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    return db.prepare('SELECT * FROM customers ORDER BY name').all();
  });

  ipcMain.handle('customers:get', (_, id) => {
    const db = getDatabase();
    return db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  });

  ipcMain.handle('customers:create', (_, data) => {
    const db = getDatabase();
    const result = db.prepare(
      `INSERT INTO customers (name, gstin, address, city, state, state_code, pincode, phone, email)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(data.name, data.gstin, data.address, data.city, data.state, data.state_code, data.pincode, data.phone, data.email);
    saveDatabase();
    return db.prepare('SELECT * FROM customers WHERE id = ?').get(result.lastInsertRowid);
  });

  ipcMain.handle('customers:update', (_, id, data) => {
    const db = getDatabase();
    db.prepare(
      `UPDATE customers SET name=?, gstin=?, address=?, city=?, state=?, state_code=?, pincode=?, phone=?, email=? WHERE id=?`
    ).run(data.name, data.gstin, data.address, data.city, data.state, data.state_code, data.pincode, data.phone, data.email, id);
    saveDatabase();
    return db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
  });

  ipcMain.handle('customers:delete', (_, id) => {
    const db = getDatabase();
    db.prepare('DELETE FROM customers WHERE id = ?').run(id);
    saveDatabase();
    return { success: true };
  });
}

function registerProductHandlers() {
  ipcMain.handle('products:getAll', (_, search) => {
    const db = getDatabase();
    if (search) {
      return db.prepare(
        `SELECT * FROM products WHERE name LIKE ? OR hsn_code LIKE ? ORDER BY name`
      ).all(`%${search}%`, `%${search}%`);
    }
    return db.prepare('SELECT * FROM products ORDER BY name').all();
  });

  ipcMain.handle('products:get', (_, id) => {
    const db = getDatabase();
    return db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  });

  ipcMain.handle('products:create', (_, data) => {
    const db = getDatabase();
    const result = db.prepare(
      `INSERT INTO products (name, description, hsn_code, unit, price, gst_rate, cess, is_service, stock_quantity)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(data.name, data.description, data.hsn_code, data.unit, data.price, data.gst_rate, data.cess, data.is_service ? 1 : 0, data.stock_quantity || 0);
    saveDatabase();
    return db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid);
  });

  ipcMain.handle('products:update', (_, id, data) => {
    const db = getDatabase();
    db.prepare(
      `UPDATE products SET name=?, description=?, hsn_code=?, unit=?, price=?, gst_rate=?, cess=?, is_service=?, stock_quantity=? WHERE id=?`
    ).run(data.name, data.description, data.hsn_code, data.unit, data.price, data.gst_rate, data.cess, data.is_service ? 1 : 0, data.stock_quantity || 0, id);
    saveDatabase();
    return db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  });

  ipcMain.handle('products:delete', (_, id) => {
    const db = getDatabase();
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
    saveDatabase();
    return { success: true };
  });

  ipcMain.handle('products:updateStock', (_, productId, quantityChange) => {
    const db = getDatabase();
    const product = db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(productId);
    if (!product) throw new Error('Product not found');
    const newQty = (product.stock_quantity || 0) + quantityChange;
    if (newQty < 0) {
      console.warn(`[stock] Negative stock recorded for product ID ${productId}: new balance ${newQty}`);
    }
    db.prepare('UPDATE products SET stock_quantity = ? WHERE id = ?').run(newQty, productId);
    saveDatabase();
    return { success: true, stock_quantity: newQty };
  });
}

function registerInvoiceHandlers() {
  ipcMain.handle('invoices:getAll', (_, filters) => {
    const db = getDatabase();
    let query = `SELECT i.*, c.name as customer_name, c.gstin as customer_gstin
                 FROM invoices i JOIN customers c ON i.customer_id = c.id WHERE 1=1`;
    const params = [];
    if (filters?.search) {
      query += ` AND (i.invoice_no LIKE ? OR c.name LIKE ?)`;
      params.push(`%${filters.search}%`, `%${filters.search}%`);
    }
    if (filters?.from) {
      query += ` AND i.invoice_date >= ?`;
      params.push(filters.from);
    }
    if (filters?.to) {
      query += ` AND i.invoice_date <= ?`;
      params.push(filters.to);
    }
    if (filters?.type) {
      query += ` AND i.type = ?`;
      params.push(filters.type);
    }
    if (filters?.company_id) {
      query += ` AND i.company_id = ?`;
      params.push(filters.company_id);
    }
    if (filters?.overdue === 'yes') {
      query += ` AND i.due_date != '' AND i.due_date < date('now') AND i.paid_amount < i.grand_total`;
    }
    query += ' ORDER BY i.id DESC';
    return db.prepare(query).all(...params);
  });

  ipcMain.handle('invoices:get', (_, id) => {
    const db = getDatabase();
    const invoice = db.prepare(
      `SELECT i.*, c.name as customer_name, c.gstin as customer_gstin, c.address as customer_address,
       c.city as customer_city, c.state as customer_state, c.state_code as customer_state_code,
       c.pincode as customer_pincode, c.phone as customer_phone, c.email as customer_email
       FROM invoices i JOIN customers c ON i.customer_id = c.id WHERE i.id = ?`
    ).get(id);
    if (invoice) {
      invoice.items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(id);
    }
    return invoice;
  });

  ipcMain.handle('invoices:create', (_, data) => {
    try {
      return invoiceService.createInvoice(data);
    } catch (e) {
      console.error('Error creating invoice:', e);
      throw e;
    }
  });

  ipcMain.handle('invoices:updatePayment', (_, id, paidAmount) => {
    const db = getDatabase();
    db.prepare('UPDATE invoices SET paid_amount = ? WHERE id = ?').run(paidAmount, id);
    saveDatabase();
    return db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
  });

  ipcMain.handle('invoices:delete', (_, id) => {
    const db = getDatabase();
    db.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').run(id);
    db.prepare('DELETE FROM invoices WHERE id = ?').run(id);
    saveDatabase();
    return { success: true };
  });

  ipcMain.handle('invoices:nextNo', (_, companyId) => {
    const db = getDatabase();
    const company = db.prepare('SELECT invoice_prefix, invoice_last_number FROM company WHERE id = ?').get(companyId || 1);
    if (!company) return { invoiceNo: 'INV-0001', nextNum: 1 };
    const nextNum = (company.invoice_last_number || 0) + 1;
    const invoiceNo = `${company.invoice_prefix}${String(nextNum).padStart(4, '0')}`;
    return { invoiceNo, nextNum };
  });
}

function registerReportHandlers() {
  ipcMain.handle('reports:dashboard', (_, companyId) => {
    const db = getDatabase();
    const cid = companyId || 1;
    const totalCustomers = db.prepare('SELECT COUNT(*) as cnt FROM customers').get().cnt;
    const totalProducts = db.prepare('SELECT COUNT(*) as cnt FROM products').get().cnt;
    const totalInvoices = db.prepare('SELECT COUNT(*) as cnt FROM invoices WHERE company_id = ?').get(cid).cnt;
    const totalRevenue = db.prepare('SELECT COALESCE(SUM(grand_total), 0) as total FROM invoices WHERE company_id = ?').get(cid).total;
    const currentMonth = new Date().toISOString().slice(0, 7);
    const monthlyRevenue = db.prepare(
      `SELECT COALESCE(SUM(grand_total), 0) as total FROM invoices WHERE company_id = ? AND strftime('%Y-%m', invoice_date) = ?`
    ).get(cid, currentMonth).total;
    const salesRevenue = db.prepare(
      `SELECT COALESCE(SUM(grand_total), 0) as total FROM invoices WHERE company_id = ? AND type='Sales'`
    ).get(cid).total;
    const purchaseTotal = db.prepare(
      `SELECT COALESCE(SUM(grand_total), 0) as total FROM invoices WHERE company_id = ? AND type='Purchase'`
    ).get(cid).total;
    const recentInvoices = db.prepare(
      `SELECT i.*, c.name as customer_name FROM invoices i JOIN customers c ON i.customer_id = c.id WHERE i.company_id = ? ORDER BY i.id DESC LIMIT 5`
    ).all(cid);
    const monthlyData = db.prepare(
      `SELECT strftime('%Y-%m', invoice_date) as month, COALESCE(SUM(grand_total), 0) as total
       FROM invoices WHERE company_id = ? GROUP BY month ORDER BY month DESC LIMIT 12`
    ).all(cid).reverse();

    const dueInvoices = db.prepare(
      `SELECT COUNT(*) as cnt FROM invoices WHERE company_id = ? AND type='Sales' AND due_date != '' AND due_date < date('now') AND paid_amount < grand_total`
    ).get(cid).cnt;
    const totalDue = db.prepare(
      `SELECT COALESCE(SUM(grand_total - paid_amount), 0) as total FROM invoices WHERE company_id = ? AND type='Sales' AND due_date != '' AND due_date < date('now') AND paid_amount < grand_total`
    ).get(cid).total;
    const totalPending = db.prepare(
      `SELECT COALESCE(SUM(grand_total - paid_amount), 0) as total FROM invoices WHERE company_id = ? AND type='Sales' AND paid_amount < grand_total`
    ).get(cid).total;

    return {
      totalCustomers, totalProducts, totalInvoices, totalRevenue, monthlyRevenue,
      salesRevenue, purchaseTotal, recentInvoices, monthlyData,
      dueInvoices, totalDue, totalPending,
    };
  });

  ipcMain.handle('reports:gstr1', (_, from, to, companyId) => {
    const db = getDatabase();
    const cid = companyId || 1;
    const sales = db.prepare(`
      SELECT i.invoice_no, i.invoice_date, c.name as customer_name, c.gstin as customer_gstin,
        i.sub_total, i.cgst_total, i.sgst_total, i.igst_total, i.grand_total, i.supply_type,
        i.place_of_supply
      FROM invoices i JOIN customers c ON i.customer_id = c.id
      WHERE i.company_id = ? AND i.type = 'Sales' AND i.invoice_date >= ? AND i.invoice_date <= ?
      ORDER BY i.invoice_date
    `).all(cid, from, to);

    const b2b = sales.filter(s => s.supply_type === 'B2B');
    const b2c = sales.filter(s => s.supply_type === 'B2C');
    const totalTaxable = sales.reduce((s, i) => s + (i.sub_total || 0), 0);
    const totalCgst = sales.reduce((s, i) => s + (i.cgst_total || 0), 0);
    const totalSgst = sales.reduce((s, i) => s + (i.sgst_total || 0), 0);
    const totalIgst = sales.reduce((s, i) => s + (i.igst_total || 0), 0);
    const totalInvoiceValue = sales.reduce((s, i) => s + (i.grand_total || 0), 0);

    return { sales, b2b, b2c, totalTaxable, totalCgst, totalSgst, totalIgst, totalInvoiceValue, count: sales.length };
  });

  ipcMain.handle('reports:gstr3b', (_, from, to, companyId) => {
    const db = getDatabase();
    const cid = companyId || 1;
    const sales = db.prepare(`
      SELECT i.invoice_no, i.invoice_date, c.name as customer_name, c.gstin as customer_gstin,
        i.sub_total, i.cgst_total, i.sgst_total, i.igst_total, i.grand_total,
        i.place_of_supply, i.supply_type
      FROM invoices i JOIN customers c ON i.customer_id = c.id
      WHERE i.company_id = ? AND i.type = 'Sales' AND i.invoice_date >= ? AND i.invoice_date <= ?
      ORDER BY i.invoice_date
    `).all(cid, from, to);

    const purchases = db.prepare(`
      SELECT i.invoice_no, i.invoice_date, c.name as supplier_name, c.gstin as supplier_gstin,
        i.sub_total, i.cgst_total, i.sgst_total, i.igst_total, i.grand_total,
        i.place_of_supply
      FROM invoices i JOIN customers c ON i.customer_id = c.id
      WHERE i.company_id = ? AND i.type = 'Purchase' AND i.invoice_date >= ? AND i.invoice_date <= ?
      ORDER BY i.invoice_date
    `).all(cid, from, to);

    const salesTaxable = sales.reduce((s, i) => s + (i.sub_total || 0), 0);
    const salesCgst = sales.reduce((s, i) => s + (i.cgst_total || 0), 0);
    const salesSgst = sales.reduce((s, i) => s + (i.sgst_total || 0), 0);
    const salesIgst = sales.reduce((s, i) => s + (i.igst_total || 0), 0);

    const purchaseTaxable = purchases.reduce((s, i) => s + (i.sub_total || 0), 0);
    const purchaseCgst = purchases.reduce((s, i) => s + (i.cgst_total || 0), 0);
    const purchaseSgst = purchases.reduce((s, i) => s + (i.sgst_total || 0), 0);
    const purchaseIgst = purchases.reduce((s, i) => s + (i.igst_total || 0), 0);

    const totalOutwardTax = salesCgst + salesSgst + salesIgst;
    const totalInwardTax = purchaseCgst + purchaseSgst + purchaseIgst;
    const netTaxLiability = totalOutwardTax - totalInwardTax;

    return {
      sales: { count: sales.length, taxable: salesTaxable, cgst: salesCgst, sgst: salesSgst, igst: salesIgst, totalTax: totalOutwardTax },
      salesList: sales,
      purchases: { count: purchases.length, taxable: purchaseTaxable, cgst: purchaseCgst, sgst: purchaseSgst, igst: purchaseIgst, totalTax: totalInwardTax },
      purchasesList: purchases,
      netTaxLiability,
    };
  });

  ipcMain.handle('reports:aging', (_, companyId) => {
    const db = getDatabase();
    const cid = companyId || 1;
    const today = new Date().toISOString().slice(0, 10);
    const overdue = db.prepare(`
      SELECT i.*, c.name as customer_name, c.gstin as customer_gstin,
        (i.grand_total - i.paid_amount) as outstanding,
        CAST(julianday(?) - julianday(i.due_date) AS INTEGER) as days_overdue
      FROM invoices i JOIN customers c ON i.customer_id = c.id
      WHERE i.company_id = ? AND i.type='Sales' AND i.due_date != '' AND i.due_date < ? AND i.paid_amount < i.grand_total
      ORDER BY i.due_date ASC
    `).all(today, cid, today);

    const buckets = {
      '0-30': [], '31-60': [], '61-90': [], '90+': [],
    };
    let totalOutstanding = 0;
    overdue.forEach(inv => {
      const d = inv.days_overdue || 0;
      totalOutstanding += inv.outstanding;
      if (d <= 30) buckets['0-30'].push(inv);
      else if (d <= 60) buckets['31-60'].push(inv);
      else if (d <= 90) buckets['61-90'].push(inv);
      else buckets['90+'].push(inv);
    });

    return { overdue, buckets, totalOutstanding, count: overdue.length };
  });
}

function registerPdfHandlers() {
  ipcMain.handle('pdf:generateInvoice', async (_, invoiceId) => {
    return pdfGenerator.generateInvoice(invoiceId);
  });
  ipcMain.handle('pdf:printInvoice', async (_, invoiceId) => {
    return pdfGenerator.printInvoice(invoiceId);
  });
}

function registerAccountingHandlers() {
  // Voucher Types
  ipcMain.handle('voucherTypes:getAll', (_, companyId) => {
    const db = getDatabase();
    return db.prepare('SELECT * FROM voucher_types WHERE company_id = ? AND is_active = 1 ORDER BY id ASC').all(companyId || 1);
  });

  // Vouchers
  ipcMain.handle('vouchers:create', (_, data) => {
    return accountingService.createVoucher(data);
  });
  ipcMain.handle('vouchers:getAll', (_, filters) => {
    return accountingService.getVouchers(filters);
  });
  ipcMain.handle('vouchers:get', (_, id) => {
    return accountingService.getVoucherById(id);
  });
  ipcMain.handle('vouchers:cancel', (_, { voucherId, reason }) => {
    return accountingService.cancelVoucher(voucherId, reason);
  });

  // Ledgers (Chart of Accounts)
  ipcMain.handle('ledgers:getChart', (_, companyId) => {
    const db = getDatabase();
    const cid = companyId || 1;
    const groups = db.prepare('SELECT * FROM ledger_groups WHERE company_id = ? ORDER BY parent_id ASC, id ASC').all(cid);
    const ledgers = db.prepare(`
      SELECT l.*, lg.name as group_name, lg.code as group_code,
             COALESCE((SELECT SUM(debit) - SUM(credit) FROM voucher_entries WHERE ledger_id = l.id), 0) as current_balance
      FROM ledgers l
      JOIN ledger_groups lg ON l.group_id = lg.id
      WHERE l.company_id = ?
      ORDER BY l.name ASC
    `).all(cid);
    return { groups, ledgers };
  });

  ipcMain.handle('ledgers:create', (_, data) => {
    const db = getDatabase();
    const cid = data.company_id || 1;
    db.prepare(`
      INSERT INTO ledgers (company_id, name, group_id, is_group, kind, party_id, opening_balance, is_system)
      VALUES (?, ?, ?, ?, ?, ?, ?, 0)
    `).run(cid, data.name, data.group_id, data.is_group || 0, data.kind || 'GENERAL', data.party_id || 0, data.opening_balance || 0);
    saveDatabase();
    const id = db.prepare('SELECT last_insert_rowid() AS id').get().id;
    return { id, ...data };
  });

  ipcMain.handle('ledgers:update', (_, { id, data }) => {
    const db = getDatabase();
    db.prepare(`
      UPDATE ledgers SET name = ?, group_id = ?, kind = ?, opening_balance = ?
      WHERE id = ? AND is_system = 0
    `).run(data.name, data.group_id, data.kind || 'GENERAL', data.opening_balance || 0, id);
    saveDatabase();
    return { success: true };
  });

  ipcMain.handle('ledgers:delete', (_, id) => {
    const db = getDatabase();
    const usage = db.prepare('SELECT COUNT(*) as count FROM voucher_entries WHERE ledger_id = ?').get(id);
    if (usage && usage.count > 0) {
      throw new Error('Cannot delete ledger: transactions exist for this account.');
    }
    db.prepare('DELETE FROM ledgers WHERE id = ? AND is_system = 0').run(id);
    saveDatabase();
    return { success: true };
  });

  // Godowns & Batches
  ipcMain.handle('godowns:getAll', (_, companyId) => {
    const db = getDatabase();
    return db.prepare('SELECT * FROM godowns WHERE company_id = ? AND is_active = 1').all(companyId || 1);
  });

  ipcMain.handle('godowns:create', (_, data) => {
    const db = getDatabase();
    db.prepare(`
      INSERT INTO godowns (company_id, name, location, is_default, is_active)
      VALUES (?, ?, ?, ?, 1)
    `).run(data.company_id || 1, data.name, data.location || '', data.is_default ? 1 : 0);
    saveDatabase();
    return { success: true };
  });

  ipcMain.handle('batches:getByItem', (_, { companyId, itemId }) => {
    const db = getDatabase();
    return db.prepare('SELECT * FROM batches WHERE company_id = ? AND item_id = ? AND is_active = 1').all(companyId || 1, itemId);
  });

  // Financial & Statutory Reports
  ipcMain.handle('reports:list', () => {
    return accountingService.listReports();
  });

  ipcMain.handle('reports:execute', (_, { reportId, options }) => {
    return accountingService.executeReport(reportId, options);
  });

  ipcMain.handle('reports:export', (_, { reportId, options, format }) => {
    return accountingService.exportReport(reportId, options, format);
  });

  ipcMain.handle('reports:trialBalance', (_, { companyId, asOfDate }) => {
    return accountingService.getTrialBalance(companyId, asOfDate);
  });

  ipcMain.handle('reports:dayBook', (_, { companyId, date, voucherTypeId }) => {
    return accountingService.getDayBook(companyId, date, voucherTypeId);
  });

  ipcMain.handle('returns:gstr1', (_, { companyId, from, to, gstin, fp }) => {
    const db = getDatabase();
    const cid = companyId || 1;
    const comp = db.prepare('SELECT * FROM company WHERE id = ?').get(cid) || {};
    const vouchers = accountingService.getVouchers({ company_id: cid, from, to });
    const fullVouchers = vouchers.map(v => accountingService.getVoucherById(v.id));
    return core.generateGstr1({
      gstin: gstin || comp.gstin || '',
      fp: fp || '062026',
      vouchers: fullVouchers
    });
  });

  ipcMain.handle('returns:gstr1Export', (_, { companyId, from, to, gstin, fp, format = 'csv' }) => {
    const db = getDatabase();
    const cid = companyId || 1;
    const comp = db.prepare('SELECT * FROM company WHERE id = ?').get(cid) || {};
    const vouchers = accountingService.getVouchers({ company_id: cid, from, to });
    const fullVouchers = vouchers.map(v => accountingService.getVoucherById(v.id));
    const payload = core.generateGstr1({
      gstin: gstin || comp.gstin || '',
      fp: fp || '062026',
      vouchers: fullVouchers
    });
    if (format === 'json') return JSON.stringify(payload, null, 2);
    return core.generateGstr1B2BCsv(payload);
  });

  ipcMain.handle('returns:gstr3b', (_, { companyId, from, to }) => {
    const db = getDatabase();
    const cid = companyId || 1;
    const comp = db.prepare('SELECT * FROM company WHERE id = ?').get(cid) || {};
    const vouchers = accountingService.getVouchers({ company_id: cid, from, to });
    const fullVouchers = vouchers.map(v => accountingService.getVoucherById(v.id));
    return core.generateGstr3B({
      vouchers: fullVouchers,
      taxUnitStateCode: comp.state_code || '27'
    });
  });

  ipcMain.handle('returns:gstr2aReconcile', (_, { companyId, from, to, portalJson }) => {
    const db = getDatabase();
    const cid = companyId || 1;
    const purchaseVouchers = accountingService.getVouchers({ company_id: cid, from, to, voucher_type_key: 'PURCHASE' });
    const fullPurchases = purchaseVouchers.map(v => accountingService.getVoucherById(v.id));
    return core.reconcileGstr2A(fullPurchases, portalJson);
  });

  ipcMain.handle('returns:ewaybillApply', async (_, { invoiceId, transporterDetails }) => {
    const db = getDatabase();
    const invoice = invoiceService.getInvoiceById(invoiceId);
    if (!invoice) throw new Error('Invoice not found');
    const comp = db.prepare('SELECT * FROM company WHERE id = ?').get(invoice.company_id || 1) || {};
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(invoice.customer_id) || {};
    const merged = {
      ...invoice,
      company_gstin: comp.gstin,
      company_name: comp.name,
      company_address: comp.address,
      company_city: comp.city,
      company_pincode: comp.pincode,
      company_state_code: comp.state_code,
      party_gstin: customer.gstin,
      party_name: customer.name,
      customer_address: customer.address,
      customer_city: customer.city,
      customer_pincode: customer.pincode,
      place_of_supply_code: invoice.place_of_supply || customer.state_code
    };
    const ewbPayload = core.generateEwayBillPayload(merged, transporterDetails || {});
    // Statutory honesty: EWB numbers are strictly issued by the NIC portal / GSP.
    // Zero local fabrication. If offline or portal not reached, status is QUEUED.
    let ewbNo = '';
    let status = 'QUEUED';
    const portalConfigured = Boolean(process.env.INVOIX_PORTAL_USER && process.env.INVOIX_PORTAL_PASS);
    if (portalConfigured && core.StatutoryPortalClient) {
      try {
        const portal = new core.StatutoryPortalClient();
        const portalRes = await portal.generateEwaybill(ewbPayload);
        if (portalRes && portalRes.ewbNo) {
          ewbNo = portalRes.ewbNo;
          status = 'REGISTERED';
        }
      } catch (portalErr) {
        console.warn('[returns:ewaybillApply] Portal call failed, queueing offline:', portalErr.message);
      }
    }

    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO eway_bills (
        invoice_id, eway_bill_no, eway_bill_date, valid_from, valid_to,
        part_a_json, part_b_json, transporter_name, transporter_id, vehicle_no, distance
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      invoiceId,
      ewbNo,
      ewbNo ? now.slice(0, 10) : '',
      ewbPayload.validFrom,
      ewbPayload.validTo,
      JSON.stringify(ewbPayload.partA),
      JSON.stringify(ewbPayload.partB),
      (transporterDetails && transporterDetails.transporterName) || '',
      (transporterDetails && transporterDetails.transporterId) || '',
      (transporterDetails && transporterDetails.vehicleNo) || '',
      ewbPayload.distance
    );

    if (ewbNo) {
      db.prepare('UPDATE invoices SET eway_bill_no = ?, eway_bill_date = ? WHERE id = ?')
        .run(ewbNo, now.slice(0, 10), invoiceId);
    }

    // Queue in statutory_jobs if offline
    if (!ewbNo) {
      try {
        db.prepare(`
          INSERT INTO statutory_jobs (company_id, job_type, entity_id, payload_json, status)
          VALUES (?, 'EWAY_BILL', ?, ?, 'QUEUED')
        `).run(invoice.company_id || 1, invoiceId, JSON.stringify(ewbPayload));
      } catch (e) {}
    }

    saveDatabase();
    return { eway_bill_no: ewbNo, status, valid_to: ewbPayload.validTo, payload: ewbPayload };
  });

  ipcMain.handle('returns:einvoiceGenerate', async (_, invoiceId) => {
    const db = getDatabase();
    const invoice = invoiceService.getInvoiceById(invoiceId);
    if (!invoice) throw new Error('Invoice not found');
    const comp = db.prepare('SELECT * FROM company WHERE id = ?').get(invoice.company_id || 1) || {};
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(invoice.customer_id) || {};
    const merged = {
      ...invoice,
      voucher_no: invoice.invoice_no,
      voucher_date: invoice.invoice_date,
      company_gstin: comp.gstin,
      company_name: comp.name,
      company_address: comp.address,
      company_city: comp.city,
      company_pincode: comp.pincode,
      company_state_code: comp.state_code,
      party_gstin: customer.gstin,
      party_name: customer.name,
      customer_address: customer.address,
      customer_city: customer.city,
      customer_pincode: customer.pincode,
      place_of_supply_code: invoice.place_of_supply || customer.state_code
    };
    const einvResult = core.generateEinvoicePayload(merged, comp);
    let finalIrn = einvResult.irn || '';
    let finalAckNo = einvResult.ackNo || '';
    let finalAckDate = einvResult.ackDate || '';
    let finalQr = einvResult.qrString || '';
    let status = 'QUEUED';

    const portalConfigured = Boolean(process.env.INVOIX_PORTAL_USER && process.env.INVOIX_PORTAL_PASS);
    if (portalConfigured && core.StatutoryPortalClient) {
      try {
        const portal = new core.StatutoryPortalClient();
        const portalRes = await portal.registerEinvoice(einvResult.payload);
        if (portalRes && portalRes.irn) {
          finalIrn = portalRes.irn;
          finalAckNo = portalRes.ackNo;
          finalAckDate = portalRes.ackDate;
          finalQr = portalRes.signedQr;
          status = 'REGISTERED';
        }
      } catch (err) {
        console.warn('[returns:einvoiceGenerate] Portal call failed, queueing offline:', err.message);
      }
    }

    db.prepare(`
      UPDATE invoices
      SET irn = ?, ack_no = ?, ack_date = ?, signed_qr = ?
      WHERE id = ?
    `).run(finalIrn, finalAckNo, finalAckDate, finalQr, invoiceId);

    // Queue job if offline / not registered
    if (!finalIrn) {
      try {
        db.prepare(`
          INSERT INTO statutory_jobs (company_id, job_type, entity_id, payload_json, status)
          VALUES (?, 'EINVOICE_REGISTRATION', ?, ?, 'QUEUED')
        `).run(invoice.company_id || 1, invoiceId, JSON.stringify(einvResult.payload));
      } catch (e) {}
    }

    saveDatabase();
    return {
      ...einvResult,
      irn: finalIrn,
      ackNo: finalAckNo,
      ackDate: finalAckDate,
      qrString: finalQr,
      status
    };
  });

  // Banking & Reconciliation
  ipcMain.handle('banking:importStatement', (_, { companyId, bankAccountId, fileContent, format = 'MT940' }) => {
    const db = getDatabase();
    const cid = companyId || 1;
    let parsedLines = [];
    if (format === 'MT940') {
      const parsed = core.parseMT940(fileContent);
      parsedLines = parsed.lines;
    } else {
      const parsed = core.parseBankCsv(fileContent);
      parsedLines = parsed.lines;
    }

    const stmt = db.prepare(`
      INSERT INTO bank_statement_lines (
        company_id, bank_account_id, statement_date, description, reference,
        debit, credit, balance, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let count = 0;
    for (const l of parsedLines) {
      stmt.run(
        cid,
        bankAccountId,
        l.statementDate,
        l.description || '',
        l.reference || '',
        l.debit || 0,
        l.credit || 0,
        l.balance || 0,
        format
      );
      count++;
    }
    saveDatabase();
    return { importedCount: count };
  });

  ipcMain.handle('banking:getStatementLines', (_, { companyId, bankAccountId }) => {
    const db = getDatabase();
    return db.prepare(`
      SELECT * FROM bank_statement_lines
      WHERE company_id = ? AND bank_account_id = ?
      ORDER BY statement_date ASC, id ASC
    `).all(companyId || 1, bankAccountId || 1);
  });

  ipcMain.handle('banking:reconcile', (_, { companyId, bankAccountId }) => {
    const db = getDatabase();
    const cid = companyId || 1;
    const statementLines = db.prepare(`
      SELECT * FROM bank_statement_lines
      WHERE company_id = ? AND bank_account_id = ?
      ORDER BY statement_date ASC
    `).all(cid, bankAccountId || 1);

    const bankAcc = db.prepare('SELECT * FROM bank_accounts WHERE id = ?').get(bankAccountId || 1);
    const ledgerId = bankAcc ? bankAcc.ledger_id : 7;

    const bookEntries = db.prepare(`
      SELECT ve.*, v.voucher_no, v.reference_no, c.name as party_name
      FROM voucher_entries ve
      JOIN vouchers v ON ve.voucher_id = v.id
      LEFT JOIN customers c ON ve.party_id = c.id
      WHERE ve.company_id = ? AND ve.ledger_id = ?
      ORDER BY ve.entry_date ASC
    `).all(cid, ledgerId);

    return core.reconcileBankStatements(statementLines, bookEntries);
  });

  // Legacy XML Interoperability
  ipcMain.handle('interop:importLegacyXml', (_, { companyId, xmlContent }) => {
    const db = getDatabase();
    const cid = companyId || 1;
    const parsed = core.parseLegacyXml(xmlContent);
    if (!parsed || !parsed.root) throw new Error('Invalid XML format');

    const ledgers = core.mapLegacyLedgers(parsed.root, cid);
    const products = core.mapLegacyStockItems(parsed.root, cid);
    const godowns = core.mapLegacyGodowns(parsed.root, cid);
    const vouchers = core.mapLegacyVouchers(parsed.root, cid);

    db.prepare(`
      INSERT INTO import_jobs (company_id, source, status, total_rows, started_at)
      VALUES (?, 'TALLY', 'RUNNING', ?, datetime('now','localtime'))
    `).run(cid, ledgers.length + products.length + vouchers.length);
    const jobId = db.prepare('SELECT last_insert_rowid() AS id').get().id;

    let createdCount = 0;
    for (const l of ledgers) {
      const existing = db.prepare('SELECT id FROM ledgers WHERE company_id = ? AND name = ?').get(cid, l.name);
      if (!existing) {
        db.prepare(`
          INSERT INTO ledgers (company_id, name, group_id, is_group, kind, opening_balance, is_system)
          VALUES (?, ?, 1, ?, ?, ?, 0)
        `).run(cid, l.name, l.is_group, l.kind, l.opening_balance);
        createdCount++;
      }
    }

    for (const p of products) {
      const existing = db.prepare('SELECT id FROM products WHERE name = ?').get(p.name);
      if (!existing) {
        db.prepare(`
          INSERT INTO products (name, description, hsn_code, unit, price, gst_rate, cess, is_service, stock_quantity)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(p.name, p.description, p.hsn_code, p.unit, p.price, p.gst_rate, p.cess, p.is_service, p.stock_quantity);
        createdCount++;
      }
    }

    db.prepare(`
      UPDATE import_jobs
      SET status = 'COMPLETED', processed_rows = ?, created_rows = ?, finished_at = datetime('now','localtime')
      WHERE id = ?
    `).run(ledgers.length + products.length, createdCount, jobId);

    saveDatabase();
    return {
      jobId,
      ledgersCount: ledgers.length,
      productsCount: products.length,
      godownsCount: godowns.length,
      vouchersCount: vouchers.length,
      createdCount
    };
  });

  ipcMain.handle('interop:exportLegacyXml', (_, { companyId, entity = 'ledgers' }) => {
    const db = getDatabase();
    const cid = companyId || 1;
    if (entity === 'products') {
      const products = db.prepare('SELECT * FROM products').all();
      return core.exportProductsToXml(products);
    } else {
      const ledgers = db.prepare('SELECT l.*, lg.name as group_name FROM ledgers l LEFT JOIN ledger_groups lg ON l.group_id = lg.id WHERE l.company_id = ?').all(cid);
      return core.exportLedgersToXml(ledgers);
    }
  });

  // Sync Delta IPC Handlers
  ipcMain.handle('sync:getDelta', (_, { companyId, sinceSeq }) => {
    const db = getDatabase();
    return core.getDelta(db, companyId || 1, sinceSeq || 0);
  });

  ipcMain.handle('sync:applyDelta', (_, { companyId, ops }) => {
    const db = getDatabase();
    const res = core.applyDelta(db, companyId || 1, ops, core.ruleDigest);
    saveDatabase();
    return res;
  });
}

module.exports = { registerIpcHandlers };
