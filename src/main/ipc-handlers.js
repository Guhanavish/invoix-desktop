const electron = require('electron');
const { dialog } = electron;
const path = require('path');
const database = require('./database');
const { getDatabase, saveDatabase } = database;

const DEV_ORIGINS = Object.freeze(['http://127.0.0.1:5173', 'http://localhost:5173']);

/**
 * IPC calls may only come from the app's own renderer. A remote frame that ends
 * up in a BrowserWindow must never be able to invoke privileged handlers.
 * `file://` covers the packaged app, the dev origins cover Vite. about:blank is
 * only a transient frame (popups created by the app) and never a remote origin.
 */
function isTrustedIpcUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return false;
  const url = rawUrl.trim();
  if (url === 'about:blank') return true;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:') return true;
    if (parsed.protocol === 'http:') {
      return DEV_ORIGINS.some((origin) => {
        try {
          const allowed = new URL(origin);
          return parsed.hostname.toLowerCase() === allowed.hostname.toLowerCase() && parsed.port === allowed.port;
        } catch (_) {
          return false;
        }
      });
    }
  } catch (_) {}
  return false;
}

function senderUrlFromEvent(event) {
  try {
    const frameUrl = event && event.senderFrame && event.senderFrame.url;
    if (typeof frameUrl === 'string') return frameUrl;
  } catch (_) {}
  try {
    const webContentsUrl = event && event.sender && typeof event.sender.getURL === 'function'
      ? event.sender.getURL()
      : '';
    return typeof webContentsUrl === 'string' ? webContentsUrl : '';
  } catch (_) {
    return '';
  }
}

function isTrustedIpcSender(event) {
  return isTrustedIpcUrl(senderUrlFromEvent(event));
}

/**
 * Wrap every ipcMain.handle registration in one place, so no handler can forget
 * to validate the invoking frame.
 */
function createGuardedIpcMain(base) {
  const target = base && typeof base.handle === 'function' ? base : { handle: () => {} };
  return {
    handle(channel, listener) {
      return target.handle(channel, (event, ...args) => {
        if (!isTrustedIpcSender(event)) {
          const err = new Error(`IPC channel ${channel} rejected: untrusted sender origin`);
          err.code = 'E_IPC_FORBIDDEN_ORIGIN';
          throw err;
        }
        return listener(event, ...args);
      });
    },
  };
}

const ipcMain = createGuardedIpcMain(electron.ipcMain);

function pathForbidden(message = 'Path is outside the application data directory') {
  const err = new Error(message);
  err.code = 'E_IPC_PATH_FORBIDDEN';
  return err;
}

function isPathInside(candidate, root) {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === '' || (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative));
}

/** Resolve a renderer-supplied path and require it to stay under `root`. */
function resolveUnder(root, candidate, label) {
  if (typeof candidate !== 'string' || !candidate.trim()) throw pathForbidden(`${label} is required`);
  const resolved = path.resolve(candidate);
  if (!isPathInside(resolved, root)) throw pathForbidden(`${label} is outside the application data directory`);
  return resolved;
}

function isLiveDatabasePath(resolvedPath) {
  try {
    const live = path.resolve(database.getDbPath());
    return resolvedPath.toLowerCase() === live.toLowerCase();
  } catch (_) {
    return false;
  }
}

/** Only real Invoix backup frames are accepted from an arbitrary user-chosen path. */
function isRealBackupFile(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(16);
    let read = 0;
    try {
      read = fs.readSync(fd, head, 0, head.length, 0);
    } finally {
      fs.closeSync(fd);
    }
    const magic = head.subarray(0, read).toString('ascii');
    return magic.startsWith('INVOIXBAK1') || magic.startsWith('INVOIXBAK2') || magic.startsWith('INVOIXDB1');
  } catch (_) {
    return false;
  }
}

function resolveRestoreSource(file) {
  if (typeof file !== 'string' || !file.trim()) throw pathForbidden('A backup file is required');
  const resolved = path.resolve(file);
  const userData = path.resolve(database.getUserDataDir());
  if (isPathInside(resolved, userData)) {
    if (isLiveDatabasePath(resolved)) throw pathForbidden('The live database cannot be used as a restore source');
    if (!/\.(db|db\.enc|invb|zip|json)(?:\.\d+)?$/i.test(path.basename(resolved))) {
      throw pathForbidden('Unsupported backup file type');
    }
    return resolved;
  }
  // A user-chosen file from a native dialog may live anywhere, but only real
  // Invoix backup envelopes with a backup extension may reach the restore path.
  // Loose .db paths are never accepted outside the app's own data directory.
  if (!/\.(invb|zip)$/i.test(path.basename(resolved))) {
    throw pathForbidden('Unsupported backup file type');
  }
  if (!fs.existsSync(resolved) || !isRealBackupFile(resolved)) {
    throw pathForbidden('The selected file is not an Invoix backup');
  }
  return resolved;
}

function resolveDiagnosticsDestination(outPath) {
  if (!outPath) return ''; // the diagnostics service uses its own trusted default
  const userData = path.resolve(database.getUserDataDir());
  const resolved = resolveUnder(userData, outPath, 'Diagnostics output path');
  if (isLiveDatabasePath(resolved) || !/\.(zip|json)$/i.test(resolved)) {
    throw pathForbidden('Diagnostics output must be a zip/json file outside the live database');
  }
  return resolved;
}

function resolveCrashPath(filePath) {
  if (!filePath) return '';
  const userData = path.resolve(database.getUserDataDir());
  const resolved = path.resolve(filePath);
  const allowedRoots = [
    path.join(userData, 'logs'),
    path.join(userData, 'Crashpad', 'pending'),
  ];
  if (!allowedRoots.some((root) => isPathInside(resolved, root))) {
    throw pathForbidden('Crash report path is outside the application log directory');
  }
  return resolved;
}

const invoiceService = require('./services/invoice-service');
const draftService = require('./services/draft-service');
const pdfGenerator = require('./services/pdf-generator');
const backupService = require('./services/backup-service');
const syncService = require('./services/sync-service');
const driveService = require('./services/drive/drive-service');
const pendingService = require('./services/pending-service');
const approvalsService = require('./services/approvals-service');
const updateService = require('./services/update-service');
const accountingService = require('./services/accounting-service');
const diagnosticsService = require('./services/diagnostics-service');
const { listBackups, restoreBackup, restorePremigrationSnapshot } = require('./database');
const core = require('../../packages/invoix-core/src');
const XLSX = require('xlsx');
const fs = require('fs');

function toPositiveInt(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

/**
 * Mutations must name their company. There is no "active workspace" in the main
 * process, so silently falling back to company 1 would write into the wrong books.
 */
function requireCompanyId(value, channel) {
  const id = toPositiveInt(value);
  if (!id) {
    const err = new Error(`${channel}: companyId is required.`);
    err.code = 'E_COMPANY_REQUIRED';
    throw err;
  }
  return id;
}

/** Accepts is_default or isDefault (1/0, true/false, "1"/"0"). null = not supplied. */
function normalizeDefaultFlag(data = {}) {
  const raw = data.is_default !== undefined ? data.is_default : data.isDefault;
  if (raw === undefined || raw === null || raw === '') return null;
  return raw === true || raw === 1 || raw === '1' || String(raw).toLowerCase() === 'true' ? 1 : 0;
}

const IMPORT_ENTITY_TYPES = new Set(['customers', 'products']);

function importBatchError(rowNumber, identifier, message) {
  return { rowNumber, identifier, message };
}

/**
 * Applies a planned customer/product import as one SQLite transaction.
 * Every row is validated before the transaction starts, and any SQL failure
 * rolls the whole batch back - the caller never sees a partial commit.
 */
function executeImportBatch(db, { entityType, planned = [] } = {}) {
  const errors = [];
  const failedResult = () => ({
    success: false,
    created: 0,
    updated: 0,
    skipped: 0,
    failed: errors.length || 1,
    errors,
  });

  if (!IMPORT_ENTITY_TYPES.has(entityType)) {
    errors.push(importBatchError(0, 'Batch', `Unsupported entity type: ${entityType}`));
    return failedResult();
  }
  if (!Array.isArray(planned)) {
    errors.push(importBatchError(0, 'Batch', 'planned must be an array of rows.'));
    return failedResult();
  }
  if (planned.length === 0) {
    return { success: true, created: 0, updated: 0, skipped: 0, failed: 0, errors: [] };
  }

  const prepared = [];
  planned.forEach((item, index) => {
    const rowNumber = Number(item?.rowNumber) || index + 1;
    const action = item?.action === 'skip' ? 'skip' : item?.action === 'update' ? 'update' : 'create';
    const data = item?.data || {};

    if (action === 'skip') {
      prepared.push({ action, rowNumber });
      return;
    }
    if (!String(data.name || '').trim()) {
      errors.push(importBatchError(rowNumber, `Row ${rowNumber}`, 'Name is required.'));
      return;
    }
    if (action === 'update' && !toPositiveInt(item?.existing?.id)) {
      errors.push(importBatchError(rowNumber, data.name, 'Update row is missing the existing record id.'));
      return;
    }
    if (entityType === 'products') {
      const priceText = String(data.price == null ? '' : data.price).trim();
      const price = Number(priceText);
      if (!priceText || isNaN(price) || price < 0) {
        errors.push(importBatchError(rowNumber, data.name, 'A valid non-negative unit price is required.'));
        return;
      }
    }
    prepared.push({
      action,
      rowNumber,
      data,
      existingId: action === 'update' ? Number(item.existing.id) : 0,
    });
  });

  if (errors.length > 0) return failedResult();

  let created = 0;
  let updated = 0;
  let skipped = 0;
  let inTransaction = false;

  try {
    db.exec('BEGIN');
    inTransaction = true;
    for (const item of prepared) {
      if (item.action === 'skip') {
        skipped++;
        continue;
      }
      const d = item.data;
      if (entityType === 'customers') {
        if (item.action === 'update') {
          db.prepare(`
            UPDATE customers SET
              name = ?, gstin = ?, address = ?, city = ?, state = ?, state_code = ?,
              pincode = ?, phone = ?, email = ?, bank_name = ?, bank_account = ?, bank_ifsc = ?
            WHERE id = ?
          `).run(
            d.name, d.gstin || '', d.address || '', d.city || '', d.state || '', Number(d.state_code) || 0,
            d.pincode || '', d.phone || '', d.email || '', d.bank_name || '', d.bank_account || '', d.bank_ifsc || '',
            item.existingId
          );
          updated++;
        } else {
          db.prepare(`
            INSERT INTO customers (name, gstin, address, city, state, state_code, pincode, phone, email, bank_name, bank_account, bank_ifsc)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(
            d.name, d.gstin || '', d.address || '', d.city || '', d.state || '', Number(d.state_code) || 0,
            d.pincode || '', d.phone || '', d.email || '', d.bank_name || '', d.bank_account || '', d.bank_ifsc || ''
          );
          created++;
        }
      } else if (item.action === 'update') {
        db.prepare(`
          UPDATE products SET
            name = ?, description = ?, hsn_code = ?, barcode = ?, unit = ?, price = ?,
            gst_rate = ?, cess = ?, stock_quantity = ?
          WHERE id = ?
        `).run(
          d.name, d.description || '', d.hsn_code || '', d.barcode || '', d.unit || 'Nos',
          Number(d.price) || 0, Number(d.gst_rate) || 0, Number(d.cess) || 0, Number(d.stock_quantity) || 0,
          item.existingId
        );
        updated++;
      } else {
        db.prepare(`
          INSERT INTO products (name, description, hsn_code, barcode, unit, price, gst_rate, cess, is_service, stock_quantity)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          d.name, d.description || '', d.hsn_code || '', d.barcode || '', d.unit || 'Nos',
          Number(d.price) || 0, Number(d.gst_rate) || 0, Number(d.cess) || 0, 0, Number(d.stock_quantity) || 0
        );
        created++;
      }
    }
    db.exec('COMMIT');
    inTransaction = false;
  } catch (err) {
    if (inTransaction) {
      try { db.exec('ROLLBACK'); } catch (_) {}
    }
    errors.push(importBatchError(0, 'Batch', err.message));
    return failedResult();
  }

  return { success: true, created, updated, skipped, failed: 0, errors: [] };
}

/**
 * Runs `fn` inside one SQLite transaction; rolls back and rethrows on any error.
 */
function withTransaction(db, fn) {  let inTransaction = false;
  try {
    db.exec('BEGIN');
    inTransaction = true;
    const result = fn();
    db.exec('COMMIT');
    inTransaction = false;
    return result;
  } catch (err) {
    if (inTransaction) {
      try { db.exec('ROLLBACK'); } catch (_) {}
    }
    throw err;
  }
}

/**
 * Makes one tax unit the company default (or clears it) and un-defaults every
 * sibling in the same company. Caller owns the surrounding transaction.
 */
function setTaxUnitDefault(db, { id, companyId, isDefault }) {
  const unitId = toPositiveInt(id);
  const cid = toPositiveInt(companyId);
  if (!unitId || !cid) throw new Error('setTaxUnitDefault requires a tax unit id and companyId.');
  if (isDefault) {
    db.prepare('UPDATE tax_units SET is_default = 0 WHERE company_id = ? AND id <> ?').run(cid, unitId);
  }
  db.prepare('UPDATE tax_units SET is_default = ? WHERE id = ? AND company_id = ?')
    .run(isDefault ? 1 : 0, unitId, cid);
  return db.prepare('SELECT * FROM tax_units WHERE company_id = ? ORDER BY id ASC').all(cid);
}

/**
 * Resolves a GST state code for a tax unit.
 * - undefined: the caller did not send the field -> fall back to the supplied state
 * - '' / null / blank: explicitly unset -> stored as NULL
 * - 1..99: validated and stored
 * Anything else (0, 100+, decimals, non-numeric) is rejected.
 */
function resolveStateCode(value, fallback = null) {
  if (value === undefined) {
    if (fallback === undefined || fallback === null || String(fallback).trim() === '') return null;
    const fb = Number(fallback);
    return Number.isInteger(fb) && fb >= 1 && fb <= 99 ? fb : null;
  }
  const raw = String(value == null ? '' : value).trim();
  if (raw === '') return null;
  const code = Number(raw);
  if (!Number.isInteger(code) || code < 1 || code > 99) {
    throw new Error(`Invalid state code: "${value}". Expected a GST state code between 1 and 99, or blank to leave it unset.`);
  }
  return code;
}

/** Inserts a tax unit; an omitted state_code inherits the company state, '' stays unset. */
function createTaxUnit(db, { companyId, data = {} } = {}) {
  const cid = requireCompanyId(companyId, 'taxUnits:create');
  const name = String(data.name || '').trim();
  if (!name) throw new Error('Tax unit name is required.');
  const company = db.prepare('SELECT state_code FROM company WHERE id = ?').get(cid) || {};
  const stateCode = resolveStateCode(data.state_code, company.state_code);
  const defaultFlag = normalizeDefaultFlag(data) === 1 ? 1 : 0;

  return withTransaction(db, () => {
    db.prepare(`
      INSERT INTO tax_units (
        company_id, name, gstin, pan, state_code, address, city, district, state, pincode, is_default, is_active,
        portal_base_url, portal_auth_mode, portal_app_key, portal_sandbox, valid_from, valid_to
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `).run(
      cid,
      name,
      data.gstin || '',
      data.pan || '',
      stateCode,
      data.address || '',
      data.city || '',
      data.district || '',
      data.state || '',
      data.pincode || '',
      defaultFlag,
      data.portal_base_url || '',
      data.portal_auth_mode || '',
      data.portal_app_key || '',
      data.portal_sandbox !== undefined ? (data.portal_sandbox ? 1 : 0) : 1,
      data.valid_from || '',
      data.valid_to || ''
    );
    const id = db.prepare('SELECT last_insert_rowid() AS id').get()?.id || 0;
    if (defaultFlag === 1) {
      setTaxUnitDefault(db, { id, companyId: cid, isDefault: 1 });
    }
    return { id, unit: db.prepare('SELECT * FROM tax_units WHERE id = ?').get(id) || null };
  });
}

/** Updates a tax unit; an omitted state_code keeps the unit/company state, '' clears it. */
function updateTaxUnit(db, { id, data = {} } = {}) {
  const unitId = toPositiveInt(id);
  if (!unitId) throw new Error('Tax unit id is required.');
  const unit = db.prepare('SELECT * FROM tax_units WHERE id = ?').get(unitId);
  if (!unit) throw new Error(`Tax unit #${unitId} not found.`);

  const requestedCompany = toPositiveInt(data.companyId !== undefined ? data.companyId : data.company_id);
  const companyId = requestedCompany || Number(unit.company_id) || 0;
  if (!companyId) throw new Error('Unable to determine the company for this tax unit.');
  if (Number(unit.company_id) !== companyId) throw new Error('Tax unit does not belong to the selected company.');
  const company = db.prepare('SELECT state_code FROM company WHERE id = ?').get(companyId) || {};

  const stateCode = resolveStateCode(data.state_code, unit.state_code || company.state_code);
  const defaultFlag = normalizeDefaultFlag(data);

  return withTransaction(db, () => {
    db.prepare(`
      UPDATE tax_units
      SET name = ?, gstin = ?, pan = ?, state_code = ?, address = ?, city = ?, district = ?, state = ?, pincode = ?, valid_from = ?, valid_to = ?
      WHERE id = ? AND company_id = ?
    `).run(
      data.name !== undefined ? data.name : unit.name,
      data.gstin !== undefined ? (data.gstin || '') : (unit.gstin || ''),
      data.pan !== undefined ? (data.pan || '') : (unit.pan || ''),
      stateCode,
      data.address !== undefined ? (data.address || '') : (unit.address || ''),
      data.city !== undefined ? (data.city || '') : (unit.city || ''),
      data.district !== undefined ? (data.district || '') : (unit.district || ''),
      data.state !== undefined ? (data.state || '') : (unit.state || ''),
      data.pincode !== undefined ? (data.pincode || '') : (unit.pincode || ''),
      data.valid_from !== undefined ? data.valid_from : (unit.valid_from || ''),
      data.valid_to !== undefined ? data.valid_to : (unit.valid_to || ''),
      unitId,
      companyId
    );
    if (defaultFlag !== null) {
      setTaxUnitDefault(db, { id: unitId, companyId, isDefault: defaultFlag });
    }
    const units = db.prepare('SELECT * FROM tax_units WHERE company_id = ? ORDER BY id ASC').all(companyId);
    return { unit: units.find((u) => Number(u.id) === unitId) || null, units };
  });
}

/**
 * Parses MT940 / CSV statement text into the line shape the accounting service
 * accepts (statement_date, description, reference, debit, credit, balance).
 */
function parseStatementText(fileContent, format = 'MT940') {
  const text = String(fileContent || '');
  const fmt = String(format || 'MT940').toUpperCase();
  const parsed = fmt.includes('MT') || fmt === '940' ? core.parseMT940(text) : core.parseBankCsv(text);
  const lines = (parsed.lines || []).map((l) => ({
    statement_date: l.statement_date || l.statementDate || l.date || '',
    value_date: l.value_date || l.valueDate || '',
    description: l.description || l.narration || '',
    reference: l.reference || l.ref || '',
    debit: Number(l.debit) || 0,
    credit: Number(l.credit) || 0,
    balance: Number(l.balance) || 0,
  }));
  return { format: fmt, lines, errors: parsed.errors || [] };
}

function registerIpcHandlers() {
  const { app } = require('electron');
  ipcMain.handle('app:getVersion', () => {
    return String(app?.getVersion?.() || require('../../package.json').version);
  });
  registerCompanyHandlers();
  registerCustomerHandlers();
  registerProductHandlers();
  registerInvoiceHandlers();
  registerReportHandlers();
  registerPdfHandlers();
  registerSyncHandlers();
  registerDriveHandlers();
  registerApprovalHandlers();
  registerLedgerHandlers();
  registerAccountingHandlers();
  registerBackupHandlers();
  registerImportExportHandlers();
  registerDiagnosticsHandlers();
  registerStartupHandlers();
  registerWorkQueueHandlers();
  registerPlatformHandlers();
  registerDifferentiationHandlers();
  registerRecurringHandlers();
  registerCollectionsHandlers();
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

  ipcMain.handle('backup:import', async (_, opts = {}) => {
    const result = await dialog.showOpenDialog({
      title: 'Restore Company Backup',
      properties: ['openFile'],
      filters: [{ name: 'Invoix Backup', extensions: ['zip', 'json'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false, canceled: true };
    return backupService.importCompany(result.filePaths[0], opts);
  });

  ipcMain.handle('backup:restoreCompany', async (_, opts = {}) => {
    const result = await dialog.showOpenDialog({
      title: 'Restore Single-Company Backup (Preserves Other Companies)',
      properties: ['openFile'],
      filters: [{ name: 'Invoix Company Zip', extensions: ['zip', 'json'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false, canceled: true };
    return backupService.restoreCompany(result.filePaths[0], { mode: 'replace', ...opts });
  });

  ipcMain.handle('backup:health', async () => {
    return driveService.getBackupHealth();
  });

  ipcMain.handle('backup:list', async () => {
    return listBackups();
  });

  ipcMain.handle('backup:restore', async (_, { file } = {}) => {
    // restoreBackup validates the file, keeps a pre-restore safety copy and
    // discards the in-memory database so a pending save cannot write the old
    // books back over the restored file.
    restoreBackup(resolveRestoreSource(file));
    const electronApp = electron.app;
    const canRelaunch = electronApp && typeof electronApp.relaunch === 'function';
    if (canRelaunch) {
      // Restart from the main process instead of trusting a renderer timer.
      setTimeout(() => {
        try {
          electronApp.relaunch();
          electronApp.exit(0);
        } catch (_) {}
      }, 250);
    }
    return { success: true, restarting: canRelaunch };
  });

  ipcMain.handle('backup:now', async () => {
    try {
      const { saveDatabase } = require('./database');
      saveDatabase();
      return await driveService.backupNow({ reason: 'manual' });
    } catch (err) {
      return { success: false, error: err.message };
    }
  });
}

function registerDiagnosticsHandlers() {
  ipcMain.handle('diagnostics:collect', async (_, { companyId = 1, redact = true } = {}) => {
    return diagnosticsService.collectDiagnostics({ companyId, redact });
  });

  ipcMain.handle('diagnostics:export', async (_, { outPath = '', companyId = 1, redact = true } = {}) => {
    return diagnosticsService.exportDiagnostics(resolveDiagnosticsDestination(outPath), { companyId, redact });
  });

  ipcMain.handle('crash:list', async () => {
    return diagnosticsService.listCrashReports();
  });

  ipcMain.handle('crash:openLocation', async (_, { filePath } = {}) => {
    const { shell } = require('electron');
    const { app } = require('electron');
    const resolved = resolveCrashPath(filePath);
    if (resolved && fs.existsSync(resolved)) {
      shell.showItemInFolder(resolved);
      return true;
    }
    const pendingDir = path.join(app.getPath('userData'), 'Crashpad', 'pending');
    if (fs.existsSync(pendingDir)) {
      shell.openPath(pendingDir);
      return true;
    }
    return false;
  });
}

function registerStartupHandlers() {
  ipcMain.handle('startup:getState', async () => {
    const main = require('./main');
    return main.getStartupState();
  });

  ipcMain.handle('startup:restorePremigration', async () => {
    return restorePremigrationSnapshot();
  });
}

function registerWorkQueueHandlers() {
  ipcMain.handle('workQueue:list', async (_, { companyId = 1 } = {}) => {
    return accountingService.getPendingWrites(companyId);
  });

  ipcMain.handle('workQueue:discard', async (_, { id } = {}) => {
    return accountingService.discardPendingWrite(id);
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
    let skipped = 0;
    const errors = [];
    let inTransaction = false;
    try {
      db.exec('BEGIN');
      inTransaction = true;
      rows.forEach((row, idx) => {
        const name = String(row.name || '').trim();
        if (!name) { skipped++; return; }
        try {
          db.prepare(`
            INSERT INTO customers (name, gstin, address, city, state, state_code, pincode, phone, email)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(name, String(row.gstin || ''), String(row.address || ''), String(row.city || ''),
            String(row.state || ''), Number(row.state_code) || 0, String(row.pincode || ''),
            String(row.phone || ''), String(row.email || ''));
          imported++;
        } catch (err) {
          errors.push({ rowNumber: idx + 2, identifier: name, message: err.message });
        }
      });
      if (errors.length > 0) {
        db.exec('ROLLBACK');
        inTransaction = false;
        return { success: false, imported: 0, skipped, failed: errors.length, errors };
      }
      db.exec('COMMIT');
      inTransaction = false;
    } catch (err) {
      if (inTransaction) {
        try { db.exec('ROLLBACK'); } catch (_) {}
      }
      return { success: false, imported: 0, skipped, failed: 1, errors: [{ message: err.message }] };
    }
    saveDatabase();
    return { success: true, imported, skipped, failed: 0, errors: [] };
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
    let skipped = 0;
    const errors = [];
    let inTransaction = false;
    try {
      db.exec('BEGIN');
      inTransaction = true;
      rows.forEach((row, idx) => {
        const name = String(row.name || '').trim();
        if (!name) { skipped++; return; }
        try {
          db.prepare(`
            INSERT INTO products (name, description, hsn_code, unit, price, gst_rate, cess, is_service, stock_quantity)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `).run(name, String(row.description || ''), String(row.hsn_code || row.hsn || ''),
            String(row.unit || 'Nos'), Number(row.price) || 0, Number(row.gst_rate || row.gst) || 0,
            Number(row.cess) || 0, String(row.is_service).toLowerCase() === 'yes' || row.is_service === 1 ? 1 : 0,
            Number(row.stock_quantity || row.stock) || 0);
          imported++;
        } catch (err) {
          errors.push({ rowNumber: idx + 2, identifier: name, message: err.message });
        }
      });
      if (errors.length > 0) {
        db.exec('ROLLBACK');
        inTransaction = false;
        return { success: false, imported: 0, skipped, failed: errors.length, errors };
      }
      db.exec('COMMIT');
      inTransaction = false;
    } catch (err) {
      if (inTransaction) {
        try { db.exec('ROLLBACK'); } catch (_) {}
      }
      return { success: false, imported: 0, skipped, failed: 1, errors: [{ message: err.message }] };
    }
    saveDatabase();
    return { success: true, imported, skipped, failed: 0, errors: [] };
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

  ipcMain.handle('import:selectAndParseFile', async () => {
    const result = await dialog.showOpenDialog({
      title: 'Select Spreadsheet to Import',
      properties: ['openFile'],
      filters: [{ name: 'Spreadsheet', extensions: ['xlsx', 'xls', 'csv'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return { success: false, canceled: true };
    const filePath = result.filePaths[0];
    const wb = XLSX.readFile(filePath);
    const sheetName = wb.SheetNames[0];
    const rawRows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { defval: '' });
    const headers = rawRows.length > 0 ? Object.keys(rawRows[0]) : [];
    return {
      success: true,
      fileName: path.basename(filePath),
      headers,
      rows: rawRows.slice(0, 5000),
      totalRows: rawRows.length,
      truncated: rawRows.length > 5000,
    };
  });

  ipcMain.handle('import:executeBatch', async (_, payload = {}) => {
    const result = executeImportBatch(getDatabase(), payload || {});
    if (result.success) saveDatabase();
    return result;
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
    return driveService.backupNow({ reason: 'manual' });
  });

  ipcMain.handle('sync:googleLogin', async () => {
    return syncService.googleLogin();
  });

  // Startup login gate (CompanySwitcher): portal credentials, remember-me,
  // logout and signup redirect. Powers sync + updates + all web connections.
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
    const result = await syncService.googleLogin(!data || data.remember !== false);
    return result;
  });

  ipcMain.handle('auth:continueOffline', async () => {
    return syncService.continueOffline();
  });

  ipcMain.handle('auth:linkWorkspaceChoice', async (_, data) => {
    return syncService.resolveWorkspaceLinkChoice(data && data.choice);
  });

  // Legacy User-ID auth handlers (auth:login, auth:googleIdToken, auth:signup)
  // were removed: signup is retired and the other two were never exposed in
  // preload. Account entry is auth:google / auth:continueOffline above.

  ipcMain.handle('sync:signOut', async () => {
    return syncService.signOut();
  });

  ipcMain.handle('sync:status', () => {
    return syncService.getStatus();
  });

  ipcMain.handle('pending:list', async () => []);

  ipcMain.handle('pending:approve', async () => {
    throw new Error('Portal pending invoices have been retired. Review Drive proposals in Backup Centre.');
  });

  ipcMain.handle('pending:reject', async () => {
    throw new Error('Portal pending invoices have been retired. Review Drive proposals in Backup Centre.');
  });

  ipcMain.handle('approvals:list', async () => {
    const result = await approvalsService.listApprovals();
    return result.success ? result.approvals : [];
  });

  ipcMain.handle('approvals:approve', async (_, id) => {
    if (!toPositiveInt(id)) throw new Error('An approval id is required.');
    const result = await approvalsService.approveApproval(id);
    // Surface failures as errors so no UI can mistake them for success.
    if (!result.success || result.status !== 'approved') {
      throw new Error(result.error || `Approval was not applied (status: ${result.status}).`);
    }
    return result;
  });

  ipcMain.handle('approvals:reject', async (_, id) => {
    if (!toPositiveInt(id)) throw new Error('An approval id is required.');
    const result = await approvalsService.rejectApproval(id);
    if (!result.success || result.status !== 'rejected') {
      throw new Error(result.error || `Rejection was not applied (status: ${result.status}).`);
    }
    return result;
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

  ipcMain.handle('update:setChannel', async (_, channel) => {
    return updateService.setChannel(channel);
  });
}

function registerDriveHandlers() {
  ipcMain.handle('drive:status', () => driveService.getStatus());
  ipcMain.handle('drive:health', () => driveService.getBackupHealth());
  ipcMain.handle('drive:connect', async (_, data) => driveService.connect(data || {}));
  ipcMain.handle('drive:cancelConnect', () => driveService.cancelConnect());
  ipcMain.handle('drive:disconnect', async (_, data) => driveService.disconnect(data || {}));
  ipcMain.handle('drive:list', async () => {
    try {
      return await driveService.listSnapshots();
    } catch (err) {
      return { success: false, code: err.code, error: err.message };
    }
  });
  ipcMain.handle('drive:backup', async () => {
    try {
      const { saveDatabase } = require('./database');
      saveDatabase();
    } catch (e) {}
    return driveService.backupNow({ reason: 'manual' });
  });
  ipcMain.handle('drive:cancelBackup', () => driveService.cancelBackup());
  ipcMain.handle('drive:restore', async (_, data) => driveService.restore(data || {}));
  ipcMain.handle('drive:previewRestore', async (_, data) => driveService.previewRestore(data || {}));
  ipcMain.handle('drive:listSafetyCopies', () => database.listSafetyCopies());

  // Safety copies are the rollback path after a bad restore. Deleting one is
  // irreversible, so only exact pre-restore generations inside userData may be
  // touched, never an arbitrary renderer-supplied path.
  const resolveSafetyCopy = (file) => {
    const fs = require('fs');
    const pathMod = require('path');
    const userData = pathMod.resolve(database.getUserDataDir());
    const resolved = pathMod.resolve(String(file || ''));
    if (pathMod.dirname(resolved) !== userData) {
      throw new Error('Safety copy must live in the Invoix data folder.');
    }
    if (!/^pre-restore-.*\.db\.enc$/.test(pathMod.basename(resolved))) {
      throw new Error('Not a pre-restore safety copy.');
    }
    if (!fs.existsSync(resolved)) throw new Error('Safety copy no longer exists.');
    return resolved;
  };

  ipcMain.handle('drive:showSafetyCopyLocation', (_, { file } = {}) => {
    try {
      const { shell } = require('electron');
      shell.showItemInFolder(resolveSafetyCopy(file));
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });

  ipcMain.handle('drive:deleteSafetyCopy', (_, { file } = {}) => {
    try {
      const fs = require('fs');
      const resolved = resolveSafetyCopy(file);
      fs.unlinkSync(resolved);
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  });
  ipcMain.handle('drive:listProposals', async () => driveService.listProposals());
  ipcMain.handle('drive:fetchProposal', async (_, data) => driveService.fetchProposal(data || {}));
  ipcMain.handle('drive:acceptProposal', async (_, data) => driveService.acceptProposal(data || {}));
  ipcMain.handle('drive:rejectProposal', async (_, data) => driveService.rejectProposal(data || {}));
  ipcMain.handle('drive:setAutoBackup', (_, enabled) => driveService.setAutoBackup(Boolean(enabled)));
  ipcMain.handle('drive:getSyncKey', () => driveService.getSyncKey());
  ipcMain.handle('drive:getSyncKeyInfo', () => driveService.getSyncKeyInfo());
  ipcMain.handle('drive:setRequireSyncKeyOnLaunch', (_, enabled) =>
    driveService.setRequireSyncKeyOnLaunch(Boolean(enabled))
  );
  ipcMain.handle('drive:rotateSyncKey', async (_, data) => driveService.rotateSyncKey(data || {}));
  ipcMain.handle('drive:resolveKeyConflict', async (_, data) => driveService.resolveKeyConflict(data || {}));
  ipcMain.handle('drive:migrateLegacyBackup', async (_, data) => driveService.migrateLegacyBackup(data || {}));
  ipcMain.handle('drive:resolveConflict', (_, action) => driveService.resolveConflict(action));
  ipcMain.handle('drive:unlockVault', async (_, data) => driveService.unlockVault(data || {}));
  ipcMain.handle('drive:initializeVault', async (_, data) => driveService.initializeVault(data || {}));
  ipcMain.handle('drive:cancelVaultSetup', async () => driveService.cancelVaultSetup());
  ipcMain.handle('drive:setupRecoveryKey', async (_, data) => driveService.setupRecoveryKey(data || {}));
  ipcMain.handle('drive:retryPendingPublish', async () => driveService.retryPendingPublish());
  ipcMain.handle('drive:getCatalog', async () => driveService.getCatalog());
  ipcMain.handle('drive:updateCatalogProfile', async (_, data) => driveService.updateCatalogProfile(data || {}));
  ipcMain.handle('drive:setCustomClientConfig', async (_, data) => driveService.setCustomClientConfig(data || {}));
  ipcMain.handle('drive:clearCustomClientConfig', async () => driveService.clearCustomClientConfig());
  ipcMain.handle('drive:restart', () => driveService.restartApp());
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
    const st = syncService.getStatus();
    if (st.mode === 'unset' && st.boundSub) return null;
    const db = getDatabase();
    if (id) return db.prepare('SELECT * FROM company WHERE id = ?').get(id);
    return db.prepare('SELECT * FROM company ORDER BY id LIMIT 1').get();
  });

  ipcMain.handle('company:getAll', () => {
    const st = syncService.getStatus();
    if (st.mode === 'unset' && st.boundSub) return [];
    const db = getDatabase();
    return db.prepare('SELECT * FROM company ORDER BY name').all();
  });

  ipcMain.handle('company:create', (_, data) => {
    const db = getDatabase();
    const logoData = data.logo_data || backupService.readLogoDataFallback(data);
    const result = db.prepare(`
      INSERT INTO company (name, gstin, pan, address, city, state, state_code, pincode,
        phone, email, website, bank_name, bank_account, bank_branch, bank_ifsc,
        logo_path, logo_data, invoice_prefix, invoice_last_number, pdf_path)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      data.name || 'New Company', data.gstin || '', data.pan || '',
      data.address || '', data.city || '', data.state || '', data.state_code || 0,
      data.pincode || '', data.phone || '', data.email || '', data.website || '',
      data.bank_name || '', data.bank_account || '', data.bank_branch || '', data.bank_ifsc || '',
      data.logo_path || '', logoData || '',
      data.invoice_prefix || 'INV-', data.invoice_last_number || 0, data.pdf_path || ''
    );
    db.exec(`UPDATE company SET stable_uid = 'cmp-' || id || '-' || lower(hex(randomblob(6))) WHERE id = ${Number(result.lastInsertRowid)} AND (stable_uid IS NULL OR stable_uid = '')`);
    saveDatabase();
    return db.prepare('SELECT * FROM company WHERE id = ?').get(result.lastInsertRowid);
  });

  ipcMain.handle('company:update', (_, data) => {
    const db = getDatabase();
    const id = data.id || 1;
    const payload = { ...data };
    if (payload.logo_path && !payload.logo_data) {
      const embedded = backupService.readLogoDataFallback(payload);
      if (embedded) payload.logo_data = embedded;
    } else if (payload.logo_path === '' && payload.logo_data === undefined) {
      payload.logo_data = '';
    }
    const cols = new Set(db.prepare('PRAGMA table_info(company)').all().map((c) => c.name));
    const fields = Object.keys(payload).filter((k) => k !== 'id' && cols.has(k));
    if (fields.length > 0) {
      const setClause = fields.map((f) => `${f} = ?`).join(', ');
      const values = fields.map((f) => payload[f]);
      db.prepare(`UPDATE company SET ${setClause} WHERE id = ?`).run(...values, id);
    }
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
    const cols = new Set(db.prepare('PRAGMA table_info(customers)').all().map((c) => c.name));
    const fields = ['name', 'gstin', 'address', 'city', 'district', 'state', 'state_code', 'pincode',
      'phone', 'alt_phone', 'email', 'bank_name', 'bank_account', 'bank_branch', 'bank_ifsc',
      'shipping_name', 'shipping_gstin', 'shipping_address', 'shipping_city', 'shipping_district',
      'shipping_state', 'shipping_state_code', 'shipping_pincode'].filter((f) => cols.has(f));
    const vals = fields.map((f) => (f === 'state_code' || f === 'shipping_state_code' ? (Number(data[f]) || 0) : (data[f] || '')));
    const result = db.prepare(
      `INSERT INTO customers (${fields.join(', ')}) VALUES (${fields.map(() => '?').join(', ')})`
    ).run(...vals);
    saveDatabase();
    return db.prepare('SELECT * FROM customers WHERE id = ?').get(result.lastInsertRowid);
  });

  ipcMain.handle('customers:update', (_, id, data) => {
    const db = getDatabase();
    const cols = new Set(db.prepare('PRAGMA table_info(customers)').all().map((c) => c.name));
    const allowed = ['name', 'gstin', 'address', 'city', 'district', 'state', 'state_code', 'pincode',
      'phone', 'alt_phone', 'email', 'bank_name', 'bank_account', 'bank_branch', 'bank_ifsc',
      'shipping_name', 'shipping_gstin', 'shipping_address', 'shipping_city', 'shipping_district',
      'shipping_state', 'shipping_state_code', 'shipping_pincode'].filter((f) => cols.has(f) && data[f] !== undefined);
    if (allowed.length > 0) {
      const setClause = allowed.map((f) => `${f} = ?`).join(', ');
      const vals = allowed.map((f) => (f === 'state_code' || f === 'shipping_state_code' ? (Number(data[f]) || 0) : data[f]));
      db.prepare(`UPDATE customers SET ${setClause} WHERE id = ?`).run(...vals, id);
      saveDatabase();
    }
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

  ipcMain.handle('products:byBarcode', (_, barcode) => {
    const db = getDatabase();
    if (!barcode) return null;
    return db.prepare('SELECT * FROM products WHERE barcode = ? LIMIT 1').get(barcode) || null;
  });

  ipcMain.handle('products:get', (_, id) => {
    const db = getDatabase();
    return db.prepare('SELECT * FROM products WHERE id = ?').get(id);
  });

  ipcMain.handle('products:create', (_, data) => {
    const db = getDatabase();
    const result = db.prepare(
      `INSERT INTO products (name, description, hsn_code, unit, price, gst_rate, cess, is_service, stock_quantity, barcode, mrp_marginal)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(data.name, data.description || '', data.hsn_code || '', data.unit || 'Nos', data.price || 0, data.gst_rate || 0, data.cess || 0, data.is_service ? 1 : 0, data.stock_quantity || 0, data.barcode || '', data.mrp_marginal || '');
    saveDatabase();
    return db.prepare('SELECT * FROM products WHERE id = ?').get(result.lastInsertRowid);
  });

  ipcMain.handle('products:update', (_, id, data) => {
    const db = getDatabase();
    db.prepare(
      `UPDATE products SET name=?, description=?, hsn_code=?, unit=?, price=?, gst_rate=?, cess=?, is_service=?, stock_quantity=?, barcode=?, mrp_marginal=? WHERE id=?`
    ).run(data.name, data.description || '', data.hsn_code || '', data.unit || 'Nos', data.price || 0, data.gst_rate || 0, data.cess || 0, data.is_service ? 1 : 0, data.stock_quantity || 0, data.barcode || '', data.mrp_marginal || '', id);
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

/** Latest e-way row, preferring a real portal number over an empty placeholder. */
function getPreferredEwayBill(db, invoiceId) {
  return db.prepare(`
    SELECT * FROM eway_bills
    WHERE invoice_id = ?
    ORDER BY (CASE WHEN COALESCE(eway_bill_no, '') <> '' THEN 0 ELSE 1 END), id DESC
    LIMIT 1
  `).get(invoiceId) || null;
}

/**
 * Upsert the single e-way row for an invoice.
 *
 * A row is only ever created with a real portal-issued number: an offline
 * attempt lives in statutory_jobs and must not insert an empty placeholder
 * that shadows the real row for `ORDER BY id DESC LIMIT 1` readers.
 */
function upsertEwayBillForInvoice(db, invoiceId, data = {}) {
  const id = toPositiveInt(invoiceId);
  if (!id) throw new Error('Invoice id is required.');
  const ewayNo = String(data.eway_bill_no || '').trim();
  const existing = getPreferredEwayBill(db, id);

  if (existing) {
    db.prepare(`
      UPDATE eway_bills SET
        eway_bill_no = COALESCE(NULLIF(?, ''), eway_bill_no),
        eway_bill_date = COALESCE(NULLIF(?, ''), eway_bill_date),
        valid_from = COALESCE(NULLIF(?, ''), valid_from),
        valid_to = COALESCE(NULLIF(?, ''), valid_to),
        part_a_json = COALESCE(NULLIF(?, ''), part_a_json),
        part_b_json = COALESCE(NULLIF(?, ''), part_b_json),
        transporter_name = COALESCE(NULLIF(?, ''), transporter_name),
        transporter_id = COALESCE(NULLIF(?, ''), transporter_id),
        vehicle_no = COALESCE(NULLIF(?, ''), vehicle_no),
        distance = CASE WHEN ? > 0 THEN ? ELSE distance END
      WHERE id = ?
    `).run(
      ewayNo,
      String(data.eway_bill_date || ''),
      String(data.valid_from || ''),
      String(data.valid_to || ''),
      String(data.part_a_json || ''),
      String(data.part_b_json || ''),
      String(data.transporter_name || ''),
      String(data.transporter_id || ''),
      String(data.vehicle_no || ''),
      Number(data.distance) || 0,
      Number(data.distance) || 0,
      existing.id
    );
    // Empty placeholders must never shadow a real number for id-desc readers.
    if (ewayNo) {
      db.prepare("DELETE FROM eway_bills WHERE invoice_id = ? AND id <> ? AND COALESCE(eway_bill_no, '') = ''").run(id, existing.id);
    }
    return existing.id;
  }

  if (!ewayNo) return null;
  const res = db.prepare(`
    INSERT INTO eway_bills (
      invoice_id, eway_bill_no, eway_bill_date, valid_from, valid_to,
      part_a_json, part_b_json, transporter_name, transporter_id, vehicle_no, distance
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    ewayNo,
    String(data.eway_bill_date || ''),
    String(data.valid_from || ''),
    String(data.valid_to || ''),
    String(data.part_a_json || ''),
    String(data.part_b_json || ''),
    String(data.transporter_name || ''),
    String(data.transporter_id || ''),
    String(data.vehicle_no || ''),
    Number(data.distance) || 0
  );
  return res.lastInsertRowid;
}

/**
 * Delete an invoice and everything derived from it in one transaction.
 *
 * eway_bills is removed first (FK to invoices), ledger projections by their
 * invoice-owned reference types, product stock is restored, then the items and
 * the invoice itself. Allocations/settlements block the delete: removing them
 * silently would corrupt the payment history.
 */
function deleteInvoiceCascade(db, id) {
  const invoiceId = toPositiveInt(id);
  if (!invoiceId) throw new Error('Invoice id is required.');
  const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  if (!invoice) throw new Error(`Invoice #${invoiceId} not found.`);

  const settled = db.prepare('SELECT COUNT(*) as c FROM settlements WHERE invoice_id = ?').get(invoiceId);
  const settlementCount = Number(settled?.c) || 0;
  if (settlementCount > 0) {
    throw new Error(
      `Invoice #${invoiceId} has ${settlementCount} settlement(s) allocated to it. Unallocate them before deleting the invoice.`
    );
  }

  const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(invoiceId);
  const isPurchase = String(invoice.type || '').toLowerCase() === 'purchase';

  let inTransaction = false;
  try {
    db.exec('BEGIN');
    inTransaction = true;

    // 1. Statutory artefacts. eway_bills has a FK to invoices and would
    // otherwise abort the delete; queued jobs are keyed by local_ref (and the
    // legacy payload shape) so no portal retry can resurrect the invoice.
    db.prepare('DELETE FROM eway_bills WHERE invoice_id = ?').run(invoiceId);
    try {
      const marker = `"invoiceId":${invoiceId}`;
      db.prepare(
        `DELETE FROM statutory_jobs
         WHERE local_ref = ? OR payload_json LIKE ? OR payload_json LIKE ?`
      ).run(`invoice:${invoiceId}`, `%${marker}}%`, `%${marker},%`);
    } catch (_) {}

    // 2. Ledger projections written for this invoice (sale + counter payment).
    // Only invoice-owned reference types are touched: voucher entries reuse
    // reference_id for voucher ids and must never be deleted here.
    db.prepare(
      "DELETE FROM ledger_entries WHERE reference_id = ? AND reference_type IN ('invoice', 'payment')"
    ).run(invoiceId);

    // 3. Stock. Invoice creation adjusts products.stock_quantity directly and
    // never writes stock_ledger/batches (those are voucher-owned), so the
    // product balance is the only invoice-owned stock state to restore.
    for (const item of items) {
      const productId = toPositiveInt(item.product_id);
      const qty = Number(item.quantity) || 0;
      if (!productId || !qty) continue;
      const undo = isPurchase ? -qty : qty;
      db.prepare('UPDATE products SET stock_quantity = COALESCE(stock_quantity, 0) + ? WHERE id = ?').run(undo, productId);
    }

    db.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').run(invoiceId);
    db.prepare('DELETE FROM invoices WHERE id = ?').run(invoiceId);
    db.exec('COMMIT');
    inTransaction = false;
  } catch (err) {
    if (inTransaction) {
      try { db.exec('ROLLBACK'); } catch (_) {}
    }
    throw err;
  }
  return { success: true, id: invoiceId };
}

/** Invoice row plus its line items for the statutory portal handlers. */
function getInvoiceRecord(db, invoiceId) {
  const id = toPositiveInt(invoiceId);
  if (!id) throw new Error('Invoice id is required.');
  const invoice = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id);
  if (!invoice) throw new Error('Invoice not found');
  invoice.items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(id);
  return invoice;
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
       c.city as customer_city, c.district as customer_district, c.state as customer_state, c.state_code as customer_state_code,
       c.pincode as customer_pincode, c.phone as customer_phone, c.alt_phone as customer_alt_phone, c.email as customer_email
       FROM invoices i LEFT JOIN customers c ON i.customer_id = c.id WHERE i.id = ?`
    ).get(id);
    if (invoice) {
      invoice.items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(id);
      invoice.company = invoice.company_id
        ? db.prepare('SELECT * FROM company WHERE id = ?').get(invoice.company_id) || null
        : null;
      try {
        invoice.eway_bill = getPreferredEwayBill(db, id);
      } catch (e) {
        invoice.eway_bill = null;
      }
    }
    return invoice;
  });

  ipcMain.handle('invoices:quoteCounterSale', (_, data) => invoiceService.quoteCounterSale(data));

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
    const invoiceId = toPositiveInt(id);
    if (!invoiceId) throw new Error('Invoice id is required.');
    const paid = Number(paidAmount);
    if (!Number.isFinite(paid) || paid < 0) throw new Error('paidAmount must be a non-negative number.');
    const result = db.prepare('UPDATE invoices SET paid_amount = ? WHERE id = ?').run(paid, invoiceId);
    if (result.changes === 0) throw new Error(`Invoice #${invoiceId} not found.`);
    saveDatabase();
    return db.prepare('SELECT * FROM invoices WHERE id = ?').get(invoiceId);
  });

  ipcMain.handle('invoices:delete', (_, id) => {
    const db = getDatabase();
    const result = deleteInvoiceCascade(db, id);
    saveDatabase();
    return result;
  });

  ipcMain.handle('invoices:getDraft', (_, companyId, options) => {
    return draftService.getDraft(companyId, options);
  });

  ipcMain.handle('invoices:saveDraft', (_, { companyId, data, options } = {}) => {
    const cid = toPositiveInt(companyId);
    if (!cid) return { success: false, error: 'COMPANY_REQUIRED', message: 'companyId is required to save a draft.' };
    return draftService.saveDraft(cid, data || {}, options || {});
  });

  // Accepts the legacy (companyId, options) call and the newer ({ userId }) shape.
  ipcMain.handle('invoices:clearDraft', (_, companyIdOrOptions, maybeOptions) => {
    let companyId = companyIdOrOptions;
    let options = maybeOptions || {};
    if (companyIdOrOptions && typeof companyIdOrOptions === 'object') {
      options = companyIdOrOptions;
      companyId = options.companyId !== undefined ? options.companyId : options.company_id;
    }
    let cid = toPositiveInt(companyId);
    if (!cid && options.userId !== undefined && options.userId !== null) {
      // Only the user is known: resolve the per-user draft file(s) on disk.
      const matches = draftService.listDraftsForUser(options.userId);
      if (matches.length === 1) {
        cid = matches[0].companyId;
      } else if (matches.length > 1) {
        return {
          success: false,
          error: 'COMPANY_REQUIRED',
          message: 'Multiple company drafts exist for this user; pass companyId.',
          companies: matches.map((m) => m.companyId),
        };
      } else {
        return { success: true, removed: [], note: 'No draft found for this user.' };
      }
    }
    if (!cid) return { success: false, error: 'COMPANY_REQUIRED', message: 'companyId is required to clear a draft.' };
    return draftService.clearDraft(cid, options);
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
    const monthlyRows = db.prepare(
      `SELECT strftime('%Y-%m', invoice_date) as month, COALESCE(SUM(grand_total), 0) as total
       FROM invoices WHERE company_id = ? AND invoice_date IS NOT NULL AND invoice_date != ''
       GROUP BY month ORDER BY month DESC LIMIT 12`
    ).all(cid);
    const monthlyByMonth = new Map(monthlyRows.map((row) => [row.month, Number(row.total) || 0]));
    const latestMonth = monthlyRows[0]?.month || currentMonth;
    const monthlyAnchor = new Date(`${latestMonth}-01T00:00:00Z`);
    const monthlyData = Array.from({ length: 12 }, (_, index) => {
      const offset = 11 - index;
      const date = new Date(Date.UTC(monthlyAnchor.getUTCFullYear(), monthlyAnchor.getUTCMonth() - offset, 1));
      const month = date.toISOString().slice(0, 7);
      return { month, total: monthlyByMonth.get(month) || 0 };
    });

    const dueInvoices = db.prepare(
      `SELECT COUNT(*) as cnt FROM invoices WHERE company_id = ? AND type='Sales' AND due_date != '' AND due_date < date('now') AND COALESCE(paid_amount, 0) < grand_total`
    ).get(cid).cnt;
    const totalDue = db.prepare(
      `SELECT COALESCE(SUM(grand_total - COALESCE(paid_amount, 0)), 0) as total FROM invoices WHERE company_id = ? AND type='Sales' AND due_date != '' AND due_date < date('now') AND COALESCE(paid_amount, 0) < grand_total`
    ).get(cid).total;
    const totalPending = db.prepare(
      `SELECT COALESCE(SUM(grand_total - COALESCE(paid_amount, 0)), 0) as total FROM invoices WHERE company_id = ? AND type='Sales' AND COALESCE(paid_amount, 0) < grand_total`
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
  ipcMain.handle('pdf:generateInvoice', async (_, invoiceId, options) => {
    return pdfGenerator.generateInvoice(invoiceId, options);
  });
  ipcMain.handle('pdf:printInvoice', async (_, invoiceId, options) => {
    return pdfGenerator.printInvoice(invoiceId, options);
  });
}

/**
 * Merge portal-issued e-invoice identifiers into the invoice.
 *
 * Only fields the portal actually returned are written: an unavailable portal
 * must never wipe an IRN/ack/QR that is already registered. Returns the merged
 * identifiers so the caller can report them.
 */
function mergeEinvoiceIdentifiers(db, invoiceId, portalResult = {}) {
  const id = toPositiveInt(invoiceId);
  if (!id) throw new Error('Invoice id is required.');
  const existing = db.prepare('SELECT irn, ack_no, ack_date, signed_qr FROM invoices WHERE id = ?').get(id);
  if (!existing) throw new Error(`Invoice #${id} not found.`);

  const incoming = {
    irn: String(portalResult.irn || ''),
    ack_no: String(portalResult.ackNo || ''),
    ack_date: String(portalResult.ackDate || ''),
    signed_qr: String(portalResult.signedQr || '')
  };
  const columns = Object.keys(incoming).filter((col) => incoming[col]);
  if (columns.length) {
    db.prepare(`UPDATE invoices SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`)
      .run(...columns.map((c) => incoming[c]), id);
  }
  const merged = {};
  for (const col of Object.keys(incoming)) merged[col] = incoming[col] || existing[col] || '';
  return merged;
}

/** GSTR-1 data for the portal payload, using the real company table and report engine. */
function buildGstr1PortalPayload(db, { companyId = 1, period = '062026', from = '', to = '' } = {}) {
  const company = db.prepare('SELECT * FROM company WHERE id = ?').get(companyId) || {};
  const defaultTaxUnit = db.prepare('SELECT * FROM tax_units WHERE company_id = ? AND is_default = 1').get(companyId);
  const gstin = defaultTaxUnit?.gstin || company.gstin || '';

  // ReportEngine.generateGstr1Report is the real method (generateGstr1 does not exist on the engine).
  const reportRes = core.reportEngine.generateGstr1Report(db, { companyId, fp: period, from, to });
  const payload = core.buildPortalGstr1(reportRes.data, { gstin, fp: period });
  const validation = core.validateGstr1PortalPayload(payload);
  return { payload, validation, gstin, period };
}

function registerAccountingHandlers() {
  // Voucher Types
  ipcMain.handle('voucherTypes:getAll', (_, companyId) => {
    const db = getDatabase();
    return db.prepare('SELECT * FROM voucher_types WHERE company_id = ? AND is_active = 1 ORDER BY id ASC').all(companyId || 1);
  });

  // Vouchers
  ipcMain.handle('vouchers:create', (_, data = {}) => {
    if (!data || typeof data !== 'object') throw new Error('Voucher payload is required.');
    const db = getDatabase();
    const companyId = requireCompanyId(data.company_id, 'vouchers:create');
    if (!data.voucher_type_id && !data.voucher_type_key) {
      throw new Error('voucher_type_id or voucher_type_key is required.');
    }
    const payload = { ...data, company_id: companyId };

    // Resolve the voucher type key from the id when the caller only sent an id.
    let voucherTypeKey = String(payload.voucher_type_key || '').toUpperCase();
    if (!voucherTypeKey && payload.voucher_type_id) {
      const vt = db.prepare('SELECT internal_key FROM voucher_types WHERE id = ? AND company_id = ?')
        .get(payload.voucher_type_id, companyId);
      voucherTypeKey = vt ? String(vt.internal_key || '').toUpperCase() : '';
    }

    // Journals accept journal_entries OR items OR entries, but never zero lines.
    if (voucherTypeKey === 'JOURNAL') {
      const rawLines = payload.journal_entries || payload.items || payload.entries || [];
      const lines = (Array.isArray(rawLines) ? rawLines : []).filter((line) =>
        line && toPositiveInt(line.ledger_id) && (Number(line.debit) > 0 || Number(line.credit) > 0)
      );
      if (lines.length === 0) {
        throw new Error('A journal voucher needs at least one line with a ledger and a debit or credit amount.');
      }
      const debit = lines.reduce((sum, l) => sum + (Number(l.debit) || 0), 0);
      const credit = lines.reduce((sum, l) => sum + (Number(l.credit) || 0), 0);
      if (Math.abs(debit - credit) > 0.01) {
        throw new Error(`Journal is not balanced: debits ${debit.toFixed(2)} != credits ${credit.toFixed(2)}.`);
      }
      payload.journal_entries = lines;
    }

    const result = accountingService.createVoucher(payload);
    // id is canonical; voucher_id is kept for existing callers.
    return { ...result, voucher_id: result.id };
  });
  ipcMain.handle('vouchers:getAll', (_, filters) => {
    return accountingService.getVouchers(filters);
  });
  ipcMain.handle('vouchers:get', (_, id) => {
    return accountingService.getVoucherById(id);
  });
  ipcMain.handle('vouchers:cancel', (_, { voucherId, reason } = {}) => {
    if (!toPositiveInt(voucherId)) throw new Error('voucherId is required to cancel a voucher.');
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

  ipcMain.handle('ledgers:update', (_, { id, data } = {}) => {
    const db = getDatabase();
    if (!toPositiveInt(id)) throw new Error('Ledger id is required.');
    if (!data || typeof data !== 'object') throw new Error('Ledger update payload is required.');
    const result = db.prepare(`
      UPDATE ledgers SET name = ?, group_id = ?, kind = ?, opening_balance = ?
      WHERE id = ? AND is_system = 0
    `).run(data.name, data.group_id, data.kind || 'GENERAL', data.opening_balance || 0, id);
    saveDatabase();
    return { success: result.changes > 0, id };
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

  ipcMain.handle('godowns:create', (_, data = {}) => {
    const db = getDatabase();
    const companyId = requireCompanyId(data.company_id, 'godowns:create');
    if (!String(data.name || '').trim()) throw new Error('Godown name is required.');
    const result = db.prepare(`
      INSERT INTO godowns (company_id, name, location, is_default, is_active)
      VALUES (?, ?, ?, ?, 1)
    `).run(companyId, String(data.name).trim(), data.location || '', data.is_default ? 1 : 0);
    saveDatabase();
    return { success: true, id: result.lastInsertRowid, company_id: companyId };
  });

  ipcMain.handle('batches:getByItem', (_, { companyId, itemId } = {}) => {
    const db = getDatabase();
    return db.prepare('SELECT * FROM batches WHERE company_id = ? AND item_id = ? AND is_active = 1').all(companyId || 1, itemId);
  });

  // Financial & Statutory Reports
  ipcMain.handle('reports:list', () => {
    return accountingService.listReports();
  });

  ipcMain.handle('reports:execute', (_, { reportId, options } = {}) => {
    return accountingService.executeReport(reportId, options);
  });

  ipcMain.handle('reports:export', (_, { reportId, options, format } = {}) => {
    return accountingService.exportReport(reportId, options, format);
  });

  ipcMain.handle('reports:trialBalance', (_, { companyId, asOfDate } = {}) => {
    return accountingService.getTrialBalance(companyId, asOfDate);
  });

  ipcMain.handle('reports:dayBook', (_, { companyId, date, voucherTypeId } = {}) => {
    return accountingService.getDayBook(companyId, date, voucherTypeId);
  });

  ipcMain.handle('returns:gstr1', (_, { companyId, from, to, gstin, fp } = {}) => {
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

  ipcMain.handle('returns:gstr1Export', (_, { companyId, from, to, gstin, fp, format = 'csv' } = {}) => {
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

  ipcMain.handle('returns:gstr3b', (_, { companyId, from, to } = {}) => {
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

  ipcMain.handle('returns:gstr2aReconcile', (_, { companyId, from, to, portalJson } = {}) => {
    const db = getDatabase();
    const cid = companyId || 1;
    const purchaseVouchers = accountingService.getVouchers({ company_id: cid, from, to, voucher_type_key: 'PURCHASE' });
    const fullPurchases = purchaseVouchers.map(v => accountingService.getVoucherById(v.id));
    return core.reconcileGstr2A(fullPurchases, portalJson);
  });

  ipcMain.handle('returns:ewaybillApply', async (_, { invoiceId, transporterDetails }) => {
    const db = getDatabase();
    const invoice = getInvoiceRecord(db, invoiceId);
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

    upsertEwayBillForInvoice(db, invoiceId, {
      eway_bill_no: ewbNo,
      eway_bill_date: ewbNo ? now.slice(0, 10) : '',
      valid_from: ewbPayload.validFrom || '',
      valid_to: ewbPayload.validTo || '',
      part_a_json: JSON.stringify(ewbPayload.partA),
      part_b_json: JSON.stringify(ewbPayload.partB),
      transporter_name: (transporterDetails && transporterDetails.transporterName) || '',
      transporter_id: (transporterDetails && transporterDetails.transporterId) || '',
      vehicle_no: (transporterDetails && transporterDetails.vehicleNo) || '',
      distance: ewbPayload.distance
    });

    if (ewbNo) {
      db.prepare('UPDATE invoices SET eway_bill_no = ?, eway_bill_date = ? WHERE id = ?')
        .run(ewbNo, now.slice(0, 10), invoiceId);
    }

    // Queue in statutory_jobs if offline
    if (!ewbNo) {
      try {
        db.prepare("DELETE FROM statutory_jobs WHERE local_ref = ? AND status = 'QUEUED'").run(`invoice:${invoiceId}`);
        db.prepare(`
          INSERT INTO statutory_jobs (company_id, voucher_id, kind, payload_json, local_ref, status)
          VALUES (?, 0, 'EWAY_BILL', ?, ?, 'QUEUED')
        `).run(invoice.company_id || 1, JSON.stringify({ ...ewbPayload, invoiceId }), `invoice:${invoiceId}`);
      } catch (e) {}
    }

    saveDatabase();
    return { eway_bill_no: ewbNo, status, valid_to: ewbPayload.validTo, payload: ewbPayload };
  });

  ipcMain.handle('returns:einvoiceGenerate', async (_, invoiceId) => {
    const db = getDatabase();
    const invoice = getInvoiceRecord(db, invoiceId);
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
    const existing = db.prepare('SELECT irn, ack_no, ack_date, signed_qr FROM invoices WHERE id = ?').get(invoiceId) || {};

    let portalResult = null;
    let portalError = null;
    const portalConfigured = Boolean(process.env.INVOIX_PORTAL_USER && process.env.INVOIX_PORTAL_PASS);
    if (portalConfigured && core.StatutoryPortalClient) {
      try {
        const portal = new core.StatutoryPortalClient();
        const portalRes = await portal.registerEinvoice(einvResult.payload);
        if (portalRes && portalRes.irn) {
          portalResult = portalRes;
        } else {
          portalError = 'The portal did not return an IRN.';
        }
      } catch (err) {
        portalError = err.message || String(err);
        console.warn('[returns:einvoiceGenerate] Portal call failed, keeping existing identifiers:', portalError);
      }
    }

    // Only successfully obtained fields are written; existing identifiers survive.
    const identifiers = mergeEinvoiceIdentifiers(db, invoiceId, portalResult || {});
    const status = portalResult ? 'REGISTERED' : (portalConfigured ? 'FAILED' : 'QUEUED');

    // Queue job if offline / not registered
    if (!identifiers.irn) {
      try {
        db.prepare("DELETE FROM statutory_jobs WHERE local_ref = ? AND status = 'QUEUED'").run(`invoice:${invoiceId}`);
        db.prepare(`
          INSERT INTO statutory_jobs (company_id, voucher_id, kind, payload_json, local_ref, status)
          VALUES (?, 0, 'EINVOICE_REGISTRATION', ?, ?, 'QUEUED')
        `).run(invoice.company_id || 1, JSON.stringify({ ...einvResult.payload, invoiceId }), `invoice:${invoiceId}`);
      } catch (e) {}
    }

    saveDatabase();
    return {
      ...einvResult,
      irn: identifiers.irn,
      ackNo: identifiers.ack_no,
      ackDate: identifiers.ack_date,
      qrString: identifiers.signed_qr,
      status,
      error: portalError,
      preservedExisting: Boolean(existing.irn)
    };
  });

  // Banking & Reconciliation
  ipcMain.handle('banking:importStatement', (_, payload = {}) => {
    const db = getDatabase();
    const { companyId, bankAccountId, fileContent, format = 'MT940' } = payload || {};
    const cid = requireCompanyId(companyId, 'banking:importStatement');
    const accountId = toPositiveInt(bankAccountId);
    if (!accountId) throw new Error('bankAccountId is required.');
    const account = db.prepare('SELECT id FROM bank_accounts WHERE id = ? AND company_id = ?').get(accountId, cid);
    if (!account) return { ok: false, imported: 0, parsed: 0, error: `Bank account #${accountId} not found for this company.` };

    const { lines, errors } = parseStatementText(fileContent, format);
    if (!lines.length) {
      return { ok: false, imported: 0, parsed: 0, error: errors[0] || 'No statement lines could be parsed.' };
    }

    const today = new Date().toISOString().slice(0, 10);
    const stmt = db.prepare(`
      INSERT INTO bank_statement_lines (
        company_id, bank_account_id, statement_date, description, reference,
        debit, credit, balance, source
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let count = 0;
    let inTransaction = false;
    try {
      db.exec('BEGIN');
      inTransaction = true;
      for (const l of lines) {
        stmt.run(
          cid,
          accountId,
          l.statement_date || today,
          l.description || '',
          l.reference || '',
          l.debit || 0,
          l.credit || 0,
          l.balance || 0,
          format
        );
        count++;
      }
      db.exec('COMMIT');
      inTransaction = false;
    } catch (err) {
      if (inTransaction) {
        try { db.exec('ROLLBACK'); } catch (_) {}
      }
      return { ok: false, imported: 0, parsed: lines.length, error: err.message };
    }
    saveDatabase();
    return { ok: true, imported: count, parsed: lines.length, error: null };
  });

  ipcMain.handle('banking:getStatementLines', (_, { companyId, bankAccountId } = {}) => {
    const db = getDatabase();
    return db.prepare(`
      SELECT * FROM bank_statement_lines
      WHERE company_id = ? AND bank_account_id = ?
      ORDER BY statement_date ASC, id ASC
    `).all(companyId || 1, bankAccountId || 1);
  });

  ipcMain.handle('banking:reconcile', (_, { companyId, bankAccountId } = {}) => {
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
  ipcMain.handle('interop:importLegacyXml', (_, { companyId, xmlContent } = {}) => {
    const db = getDatabase();
    const cid = requireCompanyId(companyId, 'interop:importLegacyXml');
    const parsed = core.parseLegacyXml(xmlContent);
    if (!parsed || !parsed.root) throw new Error('Invalid XML format');

    const ledgers = core.mapLegacyLedgers(parsed.root, cid);
    const products = core.mapLegacyStockItems(parsed.root, cid);
    const godowns = core.mapLegacyGodowns(parsed.root, cid);
    const vouchers = core.mapLegacyVouchers(parsed.root, cid);

    const result = withTransaction(db, () => {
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

      return {
        jobId,
        ledgersCount: ledgers.length,
        productsCount: products.length,
        godownsCount: godowns.length,
        vouchersCount: vouchers.length,
        createdCount
      };
    });

    saveDatabase();
    return result;
  });

  ipcMain.handle('interop:exportLegacyXml', (_, { companyId, entity = 'ledgers' } = {}) => {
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
  ipcMain.handle('sync:getDelta', (_, { companyId, sinceSeq } = {}) => {
    const db = getDatabase();
    return core.getDelta(db, companyId || 1, sinceSeq || 0);
  });

  ipcMain.handle('sync:applyDelta', (_, { companyId, ops } = {}) => {
    const db = getDatabase();
    const res = core.applyDelta(db, companyId || 1, ops, core.ruleDigest);
    saveDatabase();
    return res;
  });

  // ==========================================
  // Wave 1: Accounting Depth Handlers
  // ==========================================

  // Settlements & Invoice Allocations
  ipcMain.handle('settlements:allocate', (_, params = {}) => {
    const companyId = requireCompanyId(params.companyId, 'settlements:allocate');
    return accountingService.allocatePayment(companyId, { ...params, companyId });
  });
  ipcMain.handle('settlements:unallocate', (_, { settlementId } = {}) => {
    return accountingService.unallocate(settlementId);
  });
  ipcMain.handle('settlements:getOpenInvoices', (_, { companyId = 1, partyId } = {}) => {
    return accountingService.getOpenInvoices(companyId, partyId);
  });
  ipcMain.handle('settlements:getPartySettlements', (_, { companyId = 1, partyId } = {}) => {
    return accountingService.getPartySettlements(companyId, partyId);
  });

  // Bank Reconciliation Assistant
  ipcMain.handle('bankRecon:listAccounts', (_, { companyId = 1 } = {}) => {
    return accountingService.listBankAccounts(companyId);
  });
  ipcMain.handle('bankRecon:createAccount', (_, { companyId, ...data } = {}) => {
    const cid = requireCompanyId(companyId, 'bankRecon:createAccount');
    return accountingService.createBankAccount(cid, data);
  });
  // Accepts { companyId, bankAccountId, lines } AND { companyId, bankAccountId, fileContent, format }.
  ipcMain.handle('bankRecon:importStatement', (_, payload = {}) => {
    const db = getDatabase();
    const { companyId, bankAccountId, lines, fileContent, format } = payload || {};
    let cid;
    try {
      cid = requireCompanyId(companyId, 'bankRecon:importStatement');
    } catch (err) {
      return { ok: false, imported: 0, parsed: 0, error: err.message };
    }
    const accountId = toPositiveInt(bankAccountId);
    if (!accountId) return { ok: false, imported: 0, parsed: 0, error: 'bankAccountId is required.' };
    const account = db.prepare('SELECT id FROM bank_accounts WHERE id = ? AND company_id = ?').get(accountId, cid);
    if (!account) return { ok: false, imported: 0, parsed: 0, error: `Bank account #${accountId} not found for this company.` };

    let normalizedLines = Array.isArray(lines) ? lines : [];
    let parseErrors = [];
    if (normalizedLines.length === 0 && typeof fileContent === 'string' && fileContent.trim()) {
      const parsed = parseStatementText(fileContent, format);
      normalizedLines = parsed.lines;
      parseErrors = parsed.errors;
    }
    if (normalizedLines.length === 0) {
      return { ok: false, imported: 0, parsed: 0, error: parseErrors[0] || 'No statement lines to import.' };
    }

    const result = accountingService.importBankStatement(cid, accountId, normalizedLines);
    return {
      ok: result?.ok !== false,
      imported: Number(result?.imported) || 0,
      parsed: normalizedLines.length,
      error: result?.error || null,
    };
  });
  ipcMain.handle('bankRecon:reconcile', (_, { companyId, bankAccountId, from, to } = {}) => {
    const cid = requireCompanyId(companyId, 'bankRecon:reconcile');
    return accountingService.reconcileBank(cid, { bankAccountId, from, to });
  });

  // PDC Register & Cheques
  ipcMain.handle('pdc:list', (_, { companyId, status = '', from = '', to = '' } = {}) => {
    const cid = requireCompanyId(companyId, 'pdc:list');
    return accountingService.listPdcCheques(cid, { status, from, to });
  });
  ipcMain.handle('pdc:updateStatus', (_, { companyId, settlementId, status, clearedDate = '' } = {}) => {
    const db = getDatabase();
    const sid = toPositiveInt(settlementId);
    if (!sid) throw new Error('settlementId is required.');
    const settlement = db.prepare('SELECT id, company_id FROM settlements WHERE id = ?').get(sid);
    if (!settlement) throw new Error(`Cheque settlement #${sid} not found.`);
    const requested = toPositiveInt(companyId);
    if (requested && requested !== Number(settlement.company_id)) {
      throw new Error('Cheque settlement does not belong to the selected company.');
    }
    // Company comes from the settlement record - never from a company-1 default.
    return accountingService.updateChequeStatus(Number(settlement.company_id), sid, status, clearedDate);
  });
  ipcMain.handle('pdc:printCheque', async (_, { settlement } = {}) => {
    return pdfGenerator.printCheque(settlement);
  });
  ipcMain.handle('pdc:generateCheque', async (_, { settlement } = {}) => {
    return pdfGenerator.generateChequePdf(settlement);
  });

  // Voucher Templates & Copy/Paste
  ipcMain.handle('voucherTemplates:list', (_, { companyId = 1 } = {}) => {
    return accountingService.listVoucherTemplates(companyId);
  });
  ipcMain.handle('voucherTemplates:save', (_, { companyId, ...data } = {}) => {
    const cid = requireCompanyId(companyId, 'voucherTemplates:save');
    return accountingService.saveVoucherTemplate(cid, data);
  });
  ipcMain.handle('voucherTemplates:get', (_, { companyId = 1, templateId } = {}) => {
    return accountingService.getVoucherTemplate(companyId, templateId);
  });
  ipcMain.handle('voucherTemplates:delete', (_, { companyId = 1, templateId } = {}) => {
    return accountingService.deleteVoucherTemplate(companyId, templateId);
  });
  ipcMain.handle('voucherTemplates:parseTsv', (_, { tsvText = '' } = {}) => {
    return accountingService.parseTsvLines(tsvText);
  });

  // Universal Global Search
  ipcMain.handle('search:global', (_, { companyId = 1, query = '' } = {}) => {
    return accountingService.searchGlobal(companyId, query);
  });

  // Audit Trail
  ipcMain.handle('audit:query', (_, { companyId = 1, ...params } = {}) => {
    return accountingService.queryAuditLog(companyId, params);
  });
  ipcMain.handle('audit:record', (_, params = {}) => {
    return accountingService.recordAudit(params);
  });

  // Tax Units & Multi-GSTIN
  ipcMain.handle('taxRates:list', (_, { companyId = 1 } = {}) => core.listTaxRates(getDatabase(), companyId));
  ipcMain.handle('taxRates:resolve', (_, { companyId = 1, hsnSac = '', date = '' } = {}) => core.resolveTaxRate(getDatabase(), { companyId, hsnSac, date }));
  ipcMain.handle('taxRates:create', (_, data = {}) => {
    const result = core.createTaxRate(getDatabase(), data, { autoClosePrevious: Boolean(data && data.autoClosePrevious) });
    saveDatabase();
    return result;
  });
  ipcMain.handle('taxRates:close', (_, data = {}) => {
    const result = core.closeTaxRate(getDatabase(), data);
    saveDatabase();
    return result;
  });
  ipcMain.handle('taxRates:delete', (_, { id, companyId = 1 } = {}) => {
    const result = core.deleteTaxRate(getDatabase(), id, companyId);
    saveDatabase();
    return result;
  });

  ipcMain.handle('taxUnits:list', (_, { companyId = 1 } = {}) => {
    const db = getDatabase();
    return db.prepare('SELECT * FROM tax_units WHERE company_id = ? ORDER BY id ASC').all(companyId);
  });
  ipcMain.handle('taxUnits:create', (_, { companyId, ...data } = {}) => {
    const db = getDatabase();
    const result = createTaxUnit(db, { companyId, data });
    saveDatabase();
    return { ok: true, id: result.id, unit: result.unit, ...(result.unit || {}) };
  });
  ipcMain.handle('taxUnits:update', (_, { id, ...data } = {}) => {
    const db = getDatabase();
    const result = updateTaxUnit(db, { id, data });
    saveDatabase();
    return {
      ok: true,
      id: toPositiveInt(id),
      is_default: result.unit ? result.unit.is_default : 0,
      unit: result.unit,
      units: result.units,
    };
  });
  ipcMain.handle('taxUnits:delete', (_, { id } = {}) => {
    const db = getDatabase();
    const unitId = toPositiveInt(id);
    if (!unitId) throw new Error('Tax unit id is required.');
    const unit = db.prepare('SELECT * FROM tax_units WHERE id = ?').get(unitId);
    if (!unit) throw new Error(`Tax unit #${unitId} not found.`);
    db.prepare('DELETE FROM tax_units WHERE id = ?').run(unitId);
    saveDatabase();
    return { ok: true, id: unitId, companyId: unit.company_id };
  });
  ipcMain.handle('taxUnits:getStates', () => {
    return core.INDIAN_STATES;
  });

  // Wave 2: Statutory & Compliance IPC handlers (§25-29)
  ipcMain.handle('statutory:getGstr1PortalPayload', (_, { companyId = 1, period = '062026', from = '', to = '' } = {}) => {
    const db = getDatabase();
    return buildGstr1PortalPayload(db, { companyId, period, from, to });
  });

  ipcMain.handle('statutory:validateGstr1Payload', (_, { payload = {} } = {}) => {
    return core.validateGstr1PortalPayload(payload);
  });

  ipcMain.handle('statutory:reconcileGstr2a', (_, { companyId = 1, period = '062026', portalLines = [], portalData = null } = {}) => {
    const db = getDatabase();
    const results = core.matchGstr2a(db, {
      companyId,
      period,
      portalLines: portalLines.length > 0 ? portalLines : portalData,
      persist: true,
    });
    saveDatabase();
    return results;
  });

  ipcMain.handle('statutory:getGstr2aLines', (_, { companyId = 1, period = '' } = {}) => {
    const db = getDatabase();
    let query = 'SELECT * FROM gstr2a_lines WHERE company_id = ?';
    const params = [companyId];
    if (period) {
      query += ' AND period = ?';
      params.push(period);
    }
    query += ' ORDER BY id DESC';
    return db.prepare(query).all(...params);
  });

  ipcMain.handle('statutory:get26qSummary', (_, { companyId = 1, period = '', quarter = 'Q1', from = '', to = '' } = {}) => {
    const db = getDatabase();
    return core.get26qQuarterlySummary(db, { companyId, period, quarter, from, to });
  });

  ipcMain.handle('statutory:generateEwayBill', (_, { invoice = {}, transporter = {} } = {}) => {
    return core.generateEwayBillPayload(invoice, transporter);
  });

  ipcMain.handle('statutory:getStatutoryPortalCalls', (_, { limit = 50 } = {}) => {
    const db = getDatabase();
    try {
      return db.prepare('SELECT * FROM statutory_portal_calls ORDER BY id DESC LIMIT ?').all(limit);
    } catch {
      return [];
    }
  });

  // Wave 3: Inventory, Print & Workforce
  ipcMain.handle('inventory:listBatches', (_, { companyId = 1, itemId = null } = {}) => {
    const db = getDatabase();
    return core.getBatches(db, { companyId, itemId });
  });

  ipcMain.handle('inventory:createBatch', (_, data = {}) => {
    const db = getDatabase();
    const res = core.createBatch(db, data);
    saveDatabase();
    return res;
  });

  ipcMain.handle('inventory:listGodowns', (_, { companyId = 1 } = {}) => {
    const db = getDatabase();
    return db.prepare('SELECT * FROM godowns WHERE company_id = ? ORDER BY is_default DESC, name ASC').all(companyId);
  });

  ipcMain.handle('inventory:createGodown', (_, { companyId, name = '', location = '', isDefault = 0 } = {}) => {
    const db = getDatabase();
    const cid = requireCompanyId(companyId, 'inventory:createGodown');
    if (!String(name).trim()) throw new Error('Godown name is required.');
    const res = db.prepare(`
      INSERT INTO godowns (company_id, name, location, is_default, is_active)
      VALUES (?, ?, ?, ?, 1)
    `).run(cid, String(name).trim(), location, isDefault ? 1 : 0);
    saveDatabase();
    return { id: res.lastInsertRowid, company_id: cid, name, location };
  });

  ipcMain.handle('inventory:getStockLedger', (_, { companyId = 1, itemId = null, godownId = null, limit = 100 } = {}) => {
    const db = getDatabase();
    let query = `
      SELECT sl.*, p.name as product_name, p.unit, g.name as godown_name, b.batch_no
      FROM stock_ledger sl
      JOIN products p ON sl.item_id = p.id
      LEFT JOIN godowns g ON sl.godown_id = g.id
      LEFT JOIN batches b ON sl.batch_id = b.id
      WHERE sl.company_id = ?
    `;
    const params = [companyId];
    if (itemId) {
      query += ' AND sl.item_id = ?';
      params.push(itemId);
    }
    if (godownId) {
      query += ' AND sl.godown_id = ?';
      params.push(godownId);
    }
    query += ' ORDER BY sl.id DESC LIMIT ?';
    params.push(limit);
    return db.prepare(query).all(...params);
  });

  ipcMain.handle('inventory:postStockJournal', (_, data = {}) => {
    const db = getDatabase();
    const res = core.postStockJournal(db, data);
    saveDatabase();
    return res;
  });

  ipcMain.handle('costCentres:list', (_, { companyId = 1 } = {}) => {
    const db = getDatabase();
    return core.listCostCentres(db, companyId);
  });

  ipcMain.handle('costCentres:create', (_, data = {}) => {
    const db = getDatabase();
    const res = core.createCostCentre(db, data);
    saveDatabase();
    return res;
  });

  ipcMain.handle('capitalLedgers:list', (_, { companyId = 1 } = {}) => {
    const db = getDatabase();
    return core.listCapitalLedgers(db, companyId);
  });

  ipcMain.handle('capitalLedgers:create', (_, data = {}) => {
    const db = getDatabase();
    const res = core.createCapitalLedger(db, data);
    saveDatabase();
    return res;
  });

  ipcMain.handle('printTemplates:getForVoucherType', (_, { companyId = 1, voucherTypeId = null } = {}) => {
    const db = getDatabase();
    return core.getThemeForVoucherType(db, companyId, voucherTypeId);
  });

  ipcMain.handle('printTemplates:saveForVoucherType', (_, data = {}) => {
    const db = getDatabase();
    const res = core.saveThemeForVoucherType(db, data);
    saveDatabase();
    return res;
  });

  ipcMain.handle('printTemplates:list', (_, { companyId = 1 } = {}) => {
    const db = getDatabase();
    return core.listPrintTemplates(db, companyId);
  });

  ipcMain.handle('company:updateValuationPolicy', (_, { companyId, valuationMethod = 'FIFO', allowNegativeStock = 0 } = {}) => {
    const db = getDatabase();
    const cid = requireCompanyId(companyId, 'company:updateValuationPolicy');
    const result = db.prepare(`
      UPDATE company
      SET valuation_method = ?, allow_negative_stock = ?
      WHERE id = ?
    `).run(valuationMethod, allowNegativeStock ? 1 : 0, cid);
    if (result.changes === 0) throw new Error(`Company #${cid} not found.`);
    saveDatabase();
    return { companyId: cid, valuationMethod, allowNegativeStock };
  });
}


function registerPlatformHandlers() {
  // Wave 4: Payment Links
  ipcMain.handle('paymentLinks:create', (_, data = {}) => {
    const db = getDatabase();
    const res = core.createPaymentLink(db, data);
    saveDatabase();
    return res;
  });

  ipcMain.handle('paymentLinks:list', (_, { companyId = 1 } = {}) => {
    const db = getDatabase();
    try {
      return db.prepare(`
        SELECT pl.*, i.invoice_no, i.grand_total, c.name as customer_name
        FROM payment_links pl
        JOIN invoices i ON i.id = pl.invoice_id
        LEFT JOIN customers c ON c.id = i.customer_id
        WHERE pl.company_id = ?
        ORDER BY pl.id DESC
      `).all(companyId);
    } catch {
      return [];
    }
  });

  ipcMain.handle('paymentLinks:get', (_, { token = '' } = {}) => {
    const db = getDatabase();
    return core.getPaymentLink(db, token);
  });

  // Wave 4: Roles & Permissions Matrix
  ipcMain.handle('permissions:getMatrix', () => {
    return {
      roles: core.ROLES,
      matrix: core.DEFAULT_PERMISSIONS
    };
  });

  // Wave 4: API Keys
  ipcMain.handle('apiKeys:list', (_, { companyId = 1 } = {}) => {
    const db = getDatabase();
    return core.listApiKeys(db, companyId);
  });

  ipcMain.handle('apiKeys:generate', (_, data = {}) => {
    const db = getDatabase();
    const res = core.generateApiKey(db, data);
    saveDatabase();
    return res;
  });

  ipcMain.handle('apiKeys:revoke', (_, { keyId = 0, companyId = 1 } = {}) => {
    const db = getDatabase();
    const res = core.revokeApiKey(db, keyId, companyId);
    saveDatabase();
    return res;
  });

  // Wave 4: Webhooks
  ipcMain.handle('webhooks:list', (_, { companyId = 1 } = {}) => {
    const db = getDatabase();
    try {
      return db.prepare('SELECT * FROM webhook_endpoints WHERE company_id = ? ORDER BY id DESC').all(companyId);
    } catch {
      return [];
    }
  });

  ipcMain.handle('webhooks:create', (_, data = {}) => {
    const db = getDatabase();
    const res = core.createWebhookEndpoint(db, data);
    saveDatabase();
    return res;
  });

  ipcMain.handle('webhooks:delete', (_, { id, companyId } = {}) => {
    const db = getDatabase();
    const res = core.deleteWebhookEndpoint(db, id, companyId);
    saveDatabase();
    return res;
  });

  ipcMain.handle('webhooks:getDeliveries', (_, { limit = 50 } = {}) => {
    const db = getDatabase();
    try {
      return db.prepare('SELECT * FROM webhook_deliveries ORDER BY id DESC LIMIT ?').all(limit);
    } catch {
      return [];
    }
  });

  // Wave 4: Messaging & Audit
  ipcMain.handle('messaging:send', (_, data = {}) => {
    const db = getDatabase();
    const res = core.sendMessage(db, data);
    saveDatabase();
    return res;
  });

  ipcMain.handle('messaging:getLogs', (_, { companyId = 1, limit = 50 } = {}) => {
    const db = getDatabase();
    try {
      return db.prepare('SELECT * FROM message_log WHERE company_id = ? ORDER BY id DESC LIMIT ?').all(companyId, limit);
    } catch {
      return [];
    }
  });

  // Wave 4: In-App Notifications
  ipcMain.handle('notifications:list', (_, { companyId = 1, unreadOnly = false, limit = 50 } = {}) => {
    const db = getDatabase();
    return core.listNotifications(db, { companyId, unreadOnly, limit });
  });

  ipcMain.handle('notifications:markRead', (_, { id = 0 } = {}) => {
    const db = getDatabase();
    const res = core.markNotificationRead(db, id);
    saveDatabase();
    return res;
  });

  ipcMain.handle('notifications:generateAlerts', (_, { companyId = 1 } = {}) => {
    const db = getDatabase();
    const res = core.generateSystemAlerts(db, companyId);
    saveDatabase();
    return res;
  });
}


function registerDifferentiationHandlers() {
  // Wave 5: Tally Bridge (§43, §44)
  ipcMain.handle('tally:importLive', async (_, { companyId = 1, xmlData = '', host = '127.0.0.1', port = 9000 } = {}) => {
    const db = getDatabase();
    const res = await core.importTallyData(db, { companyId, xmlData, host, port });
    saveDatabase();
    return res;
  });

  ipcMain.handle('tally:exportXml', (_, { companyId = 1 } = {}) => {
    const db = getDatabase();
    return core.exportCompanyToTallyXml(db, companyId);
  });

  // Wave 5: Anomaly & Risk Detection (§45)
  ipcMain.handle('anomalies:scan', (_, { companyId = 1 } = {}) => {
    const db = getDatabase();
    return core.scanAnomalies(db, companyId);
  });

  // Wave 5: Natural Language Reporting (§46)
  ipcMain.handle('nlReport:query', (_, { companyId = 1, query = '' } = {}) => {
    const db = getDatabase();
    const plan = core.createReportPlan(query);
    const result = core.executeReportPlan(db, plan, companyId);
    return { plan, result };
  });

  // Wave 5: Document Intelligence (§47)
  ipcMain.handle('docAi:extract', (_, { companyId = 1, text = '', autoCreateDraft = true } = {}) => {
    const db = getDatabase();
    const extracted = core.extractDocumentData(text);
    let draft = null;
    if (autoCreateDraft) {
      draft = core.createDraftVoucherFromDocument(db, extracted, companyId);
      saveDatabase();
    }
    return { extracted, draft };
  });

  // Wave 5: Open Extension API (§48)
  ipcMain.handle('extensions:list', () => {
    return core.extensionManager.listExtensions();
  });

  ipcMain.handle('extensions:register', (_, manifest = {}) => {
    core.extensionManager.register(manifest);
    return { ok: true, name: manifest.name };
  });

  // Wave 5: Counter PWA (§49)
  ipcMain.handle('counter:processBatch', (_, { companyId, batch = [] } = {}) => {
    const db = getDatabase();
    const cid = requireCompanyId(companyId, 'counter:processBatch');
    const res = core.processCounterBatch(db, cid, batch);
    saveDatabase();
    return res;
  });

  // Wave 5: Conflict Resolution for Concurrent Edits (§50)
  ipcMain.handle('conflicts:list', (_, { companyId = 1, status = 'PENDING' } = {}) => {
    const db = getDatabase();
    return core.listConflicts(db, companyId, status);
  });

  ipcMain.handle('conflicts:resolve', (_, { conflictId, resolution = 'REMOTE', mergedData = null } = {}) => {
    const db = getDatabase();
    const res = core.resolveConflict(db, conflictId, { resolution, mergedData });
    saveDatabase();
    return res;
  });
}

function registerRecurringHandlers() {
  ipcMain.handle('recurring:listSchedules', (_, { companyId = 1 } = {}) => {
    const db = getDatabase();
    return db.prepare(`
      SELECT rs.*, c.name as customer_name
      FROM recurring_schedules rs
      LEFT JOIN customers c ON rs.customer_id = c.id
      WHERE rs.company_id = ?
      ORDER BY rs.id DESC
    `).all(companyId);
  });

  ipcMain.handle('recurring:createSchedule', (_, data) => {
    const db = getDatabase();
    const cid = requireCompanyId(data.company_id, 'recurring:createSchedule');
    const templateJson = typeof data.template === 'string'
      ? data.template
      : JSON.stringify(data.template || {});
    const result = db.prepare(`
      INSERT INTO recurring_schedules (
        company_id, customer_id, name, template_json, frequency,
        interval_value, start_date, end_date, next_occurrence, is_paused
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      cid,
      data.customer_id || null,
      data.name || 'Recurring Schedule',
      templateJson,
      data.frequency || 'monthly',
      data.interval_value || 1,
      data.start_date,
      data.end_date || '',
      data.next_occurrence || data.start_date,
      data.is_paused ? 1 : 0
    );
    saveDatabase();
    return db.prepare('SELECT * FROM recurring_schedules WHERE id = ?').get(result.lastInsertRowid);
  });

  ipcMain.handle('recurring:updateSchedule', (_, id, data) => {
    const db = getDatabase();
    const existing = db.prepare('SELECT * FROM recurring_schedules WHERE id = ?').get(id);
    if (!existing) throw new Error('Recurring schedule not found');
    const templateJson = data.template
      ? (typeof data.template === 'string' ? data.template : JSON.stringify(data.template))
      : existing.template_json;

    db.prepare(`
      UPDATE recurring_schedules
      SET name = ?, customer_id = ?, template_json = ?, frequency = ?,
          interval_value = ?, start_date = ?, end_date = ?, next_occurrence = ?, is_paused = ?
      WHERE id = ?
    `).run(
      data.name !== undefined ? data.name : existing.name,
      data.customer_id !== undefined ? data.customer_id : existing.customer_id,
      templateJson,
      data.frequency !== undefined ? data.frequency : existing.frequency,
      data.interval_value !== undefined ? data.interval_value : existing.interval_value,
      data.start_date !== undefined ? data.start_date : existing.start_date,
      data.end_date !== undefined ? data.end_date : existing.end_date,
      data.next_occurrence !== undefined ? data.next_occurrence : existing.next_occurrence,
      data.is_paused !== undefined ? (data.is_paused ? 1 : 0) : existing.is_paused,
      id
    );
    saveDatabase();
    return db.prepare('SELECT * FROM recurring_schedules WHERE id = ?').get(id);
  });

  ipcMain.handle('recurring:pauseResume', (_, id, isPaused) => {
    const db = getDatabase();
    db.prepare('UPDATE recurring_schedules SET is_paused = ? WHERE id = ?').run(isPaused ? 1 : 0, id);
    saveDatabase();
    return { success: true, is_paused: isPaused ? 1 : 0 };
  });

  ipcMain.handle('recurring:deleteSchedule', (_, id) => {
    const db = getDatabase();
    db.prepare('DELETE FROM recurring_occurrences WHERE schedule_id = ?').run(id);
    db.prepare('DELETE FROM recurring_schedules WHERE id = ?').run(id);
    saveDatabase();
    return { success: true };
  });

  ipcMain.handle('recurring:listOccurrences', (_, { companyId, scheduleId, status } = {}) => {
    const db = getDatabase();
    let sql = `SELECT ro.*, rs.name as schedule_name
               FROM recurring_occurrences ro
               JOIN recurring_schedules rs ON ro.schedule_id = rs.id
               WHERE 1=1`;
    const params = [];
    if (companyId) { sql += ' AND rs.company_id = ?'; params.push(companyId); }
    if (scheduleId) { sql += ' AND ro.schedule_id = ?'; params.push(scheduleId); }
    if (status) { sql += ' AND ro.status = ?'; params.push(status); }
    sql += ' ORDER BY ro.occurrence_date DESC, ro.id DESC';
    return db.prepare(sql).all(...params);
  });

  ipcMain.handle('recurring:generateDrafts', (_, { companyId, asOfDate } = {}) => {
    const db = getDatabase();
    const cid = requireCompanyId(companyId, 'recurring:generateDrafts');
    const dateToCheck = asOfDate || new Date().toISOString().slice(0, 10);
    const schedules = db.prepare('SELECT * FROM recurring_schedules WHERE company_id = ? AND is_paused = 0').all(cid);
    const generated = [];

    for (const sched of schedules) {
      const existingRows = db.prepare('SELECT occurrence_key FROM recurring_occurrences WHERE schedule_id = ?').all(sched.id);
      const existingKeys = new Set(existingRows.map(r => r.occurrence_key));
      const pending = core.findPendingOccurrences({
        schedule: sched,
        asOfDate: dateToCheck,
        existingKeys
      });

      let latestDate = sched.next_occurrence;
      for (const occ of pending) {
        const payload = core.generateDraftPayload({
          schedule: sched,
          occurrenceDate: occ.occurrenceDate,
          occurrenceKey: occ.occurrenceKey
        });

        db.prepare(`
          INSERT OR IGNORE INTO recurring_occurrences (schedule_id, occurrence_key, occurrence_date, status, draft_payload)
          VALUES (?, ?, ?, 'drafted', ?)
        `).run(sched.id, occ.occurrenceKey, occ.occurrenceDate, JSON.stringify(payload));

        generated.push({
          scheduleId: sched.id,
          scheduleName: sched.name,
          occurrenceKey: occ.occurrenceKey,
          occurrenceDate: occ.occurrenceDate,
          draftPayload: payload
        });

        const targetDay = parseInt(String(sched.start_date).slice(8, 10), 10);
        latestDate = core.computeNextOccurrence(occ.occurrenceDate, sched.frequency, sched.interval_value || 1, targetDay);
      }

      if (pending.length > 0) {
        db.prepare('UPDATE recurring_schedules SET next_occurrence = ? WHERE id = ?').run(latestDate, sched.id);
      }
    }

    if (generated.length > 0) {
      saveDatabase();
    }
    return { success: true, count: generated.length, generated };
  });

  ipcMain.handle('recurring:updateOccurrenceStatus', (_, id, status) => {
    const db = getDatabase();
    db.prepare('UPDATE recurring_occurrences SET status = ? WHERE id = ?').run(status, id);
    saveDatabase();
    return { success: true };
  });
}

function registerCollectionsHandlers() {
  ipcMain.handle('collections:getWorkspace', (_, { companyId = 1, asOfDate } = {}) => {
    const db = getDatabase();
    const today = asOfDate || new Date().toISOString().slice(0, 10);
    const todayMs = new Date(today).getTime();

    // Re-use core reportEngine to guarantee exact formula parity
    let reportData = { total_outstanding: 0, buckets: { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 }, parties: [] };
    try {
      const rep = core.reportEngine.generateOutstanding(db, { companyId, kind: 'RECEIVABLE', asOnDate: today });
      if (rep && rep.data) reportData = rep.data;
    } catch (_) {
      // Fallback
    }

    // Detailed open invoices for customer drilldown
    const openInvoices = db.prepare(`
      SELECT i.id, i.invoice_no, i.invoice_date, i.due_date, i.customer_id,
             c.name as customer_name, c.phone as customer_phone, c.email as customer_email,
             COALESCE(i.grand_total, 0) as grand_total,
             COALESCE(i.paid_amount, 0) as paid_amount,
             ROUND(COALESCE(i.grand_total, 0) - COALESCE(i.paid_amount, 0), 2) as balance
      FROM invoices i
      JOIN customers c ON i.customer_id = c.id
      WHERE i.company_id = ?
        AND i.type = 'Sales'
        AND (COALESCE(i.grand_total, 0) - COALESCE(i.paid_amount, 0)) > 0.005
      ORDER BY i.due_date ASC, i.invoice_date ASC
    `).all(companyId);

    const invoicesWithAging = openInvoices.map((inv) => {
      const dueDateStr = inv.due_date || inv.invoice_date || today;
      const dueMs = new Date(dueDateStr).getTime();
      const diffDays = Math.max(0, Math.floor((todayMs - dueMs) / (1000 * 60 * 60 * 24)));
      let bucket = '0-30';
      if (diffDays > 90) bucket = '90+';
      else if (diffDays > 60) bucket = '61-90';
      else if (diffDays > 30) bucket = '31-60';

      return {
        ...inv,
        days_overdue: diffDays,
        bucket,
        is_overdue: diffDays > 0,
      };
    });

    const company = db.prepare('SELECT * FROM company WHERE id = ?').get(companyId) || {};

    return {
      success: true,
      asOfDate: today,
      summary: reportData,
      invoices: invoicesWithAging,
      company,
    };
  });

  ipcMain.handle('collections:getCustomerStatement', (_, { companyId = 1, customerId, from = '', to = '' } = {}) => {
    const db = getDatabase();
    const customer = db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
    if (!customer) throw new Error('Customer not found');

    let query = `
      SELECT l.* FROM ledger_entries l
      WHERE l.company_id = ? AND l.customer_id = ?
    `;
    const params = [companyId, customerId];
    if (from) { query += ' AND l.entry_date >= ?'; params.push(from); }
    if (to) { query += ' AND l.entry_date <= ?'; params.push(to); }
    query += ' ORDER BY l.entry_date ASC, l.id ASC';

    const entries = db.prepare(query).all(...params);

    const openInvoices = db.prepare(`
      SELECT i.id, i.invoice_no, i.invoice_date, i.due_date,
             COALESCE(i.grand_total, 0) as grand_total,
             COALESCE(i.paid_amount, 0) as paid_amount,
             ROUND(COALESCE(i.grand_total, 0) - COALESCE(i.paid_amount, 0), 2) as balance
      FROM invoices i
      WHERE i.company_id = ? AND i.customer_id = ?
        AND i.type = 'Sales'
        AND (COALESCE(i.grand_total, 0) - COALESCE(i.paid_amount, 0)) > 0.005
      ORDER BY i.invoice_date ASC
    `).all(companyId, customerId);

    const company = db.prepare('SELECT * FROM company WHERE id = ?').get(companyId) || {};

    return {
      success: true,
      customer,
      company,
      entries,
      openInvoices,
    };
  });
}

module.exports = {
  registerIpcHandlers,
  isTrustedIpcUrl,
  isTrustedIpcSender,
  isPathInside,
  resolveRestoreSource,
  resolveDiagnosticsDestination,
  resolveCrashPath,
  // Exported for regression tests (pure helpers over an injected sql.js db).
  executeImportBatch,
  withTransaction,
  setTaxUnitDefault,
  resolveStateCode,
  createTaxUnit,
  updateTaxUnit,
  parseStatementText,
  requireCompanyId,
  normalizeDefaultFlag,
  deleteInvoiceCascade,
  upsertEwayBillForInvoice,
  getPreferredEwayBill,
  mergeEinvoiceIdentifiers,
  buildGstr1PortalPayload,
};

