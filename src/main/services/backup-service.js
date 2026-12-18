'use strict';

const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const { getDatabase, saveDatabase } = require('../database');

// A backup is parsed into memory as JSON, so an oversized (or zip-bombed) file
// is a denial-of-service vector before any validation can run. 512 MB is far
// beyond a real accounting workspace; the guard rejects at the limit itself
// because 512 MB of UTF-8 can exceed V8's maximum string length once decoded.
const MAX_BACKUP_BYTES = 512 * 1024 * 1024;

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

/**
 * Single source of truth for what a single-company backup contains and what a
 * replace-restore clears. Export and delete both walk this policy, and
 * assertTablePolicyCoversSchema() checks it against sqlite_master so a newly
 * added table cannot be silently forgotten by either side.
 *
 * - businessTables: company-owned data. Exported for the company and cleared
 *   on replace-restore (they all carry company_id).
 * - childTables: rows owned through a business parent (no company_id of their
 *   own). Exported/cleared through the parent's ids.
 * - sharedMasters: workspace-global masters with no company_id (see
 *   readSharedMasters for the explicit all-masters design).
 * - excludedTables: device/sync/platform/global-reference state that must never
 *   travel in a company backup, with the reason documented.
 */
const TABLE_POLICY = Object.freeze({
  businessTables: Object.freeze([
    'invoices',
    'ledger_groups',
    'ledgers',
    'voucher_types',
    'godowns',
    'tax_units',
    'bank_accounts',
    'batches',
    'tax_rates',
    'cost_centres',
    'vouchers',
    'voucher_entries',
    'stock_ledger',
    'settlements',
    'bank_statement_lines',
    'bank_reconciliations',
    'print_templates',
    'voucher_templates',
    'payment_links',
    'capital_ledgers',
    'statutory_entries',
    'ledger_entries',
    'audit_log',
    'recurring_schedules',
    'employees',
    'payroll_heads',
    'excise_heads',
    'gstr2a_lines',
  ]),
  childTables: Object.freeze({
    invoice_items: Object.freeze({ parent: 'invoices', foreignKey: 'invoice_id' }),
    eway_bills: Object.freeze({ parent: 'invoices', foreignKey: 'invoice_id' }),
    voucher_items: Object.freeze({ parent: 'vouchers', foreignKey: 'voucher_id' }),
    recurring_occurrences: Object.freeze({ parent: 'recurring_schedules', foreignKey: 'schedule_id' }),
  }),
  sharedMasters: Object.freeze(['customers', 'products']),
  excludedTables: Object.freeze({
    db_schema_version: 'schema metadata',
    sync_state: 'per-device sync cursors',
    pending_writes: 'sync outbox',
    conflicts: 'sync conflict queue',
    op_log: 'sync operation journal',
    import_jobs: 'transient import job history',
    import_row_errors: 'transient import error log',
    jobs: 'background job queue',
    statutory_jobs: 'background statutory job queue',
    statutory_portal_calls: 'statutory portal call log',
    users: 'account/platform data',
    role_permissions: 'account/platform data',
    user_companies: 'account/platform data',
    api_keys: 'account/platform credentials',
    webhook_endpoints: 'integration configuration',
    webhook_deliveries: 'integration delivery log',
    message_log: 'outbound message log',
    notifications: 'platform notifications',
    tds_tcs_rates: 'global reference rates without company ownership',
  }),
});

/**
 * Every table name the policy knows about, including the two special cases
 * (the company profile itself and schema metadata).
 */
function policyTableNames() {
  return new Set([
    'company',
    'db_schema_version',
    ...TABLE_POLICY.businessTables,
    ...Object.keys(TABLE_POLICY.childTables),
    ...TABLE_POLICY.sharedMasters,
    ...Object.keys(TABLE_POLICY.excludedTables),
  ]);
}

/**
 * Refuse to export or restore while sqlite_master contains a table the policy
 * has never classified. That turns "someone added a table" into an immediate,
 * named failure instead of silent data loss in a backup.
 */
function assertTablePolicyCoversSchema(db) {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((row) => row.name);
  const known = policyTableNames();
  const unclassified = tables.filter((table) => !known.has(table));
  if (unclassified.length) {
    throw new Error(
      `Backup table policy is incomplete: ${unclassified.join(', ')}. ` +
        'Classify each table in TABLE_POLICY (backup-service.js) as company business data, a child table, a shared master, or excluded device state.'
    );
  }
}

function readLogoDataFallback(company) {
  if (company?.logo_data) return String(company.logo_data);
  const logoPath = String(company?.logo_path || '').trim();
  if (!logoPath || !fs.existsSync(logoPath)) return '';
  try {
    const stat = fs.statSync(logoPath);
    if (stat.size > 2 * 1024 * 1024) return '';
    const ext = path.extname(logoPath).toLowerCase();
    const mime = MIME_BY_EXT[ext] || 'image/png';
    const b64 = fs.readFileSync(logoPath).toString('base64');
    return `data:${mime};base64,${b64}`;
  } catch (_) {
    return '';
  }
}

function getTableColumns(db, tableName) {
  try {
    return db.prepare(`PRAGMA table_info(${tableName})`).all().map((c) => c.name);
  } catch (_) {
    return [];
  }
}

function queryCompanyScoped(db, table, companyId) {
  const cols = getTableColumns(db, table);
  if (!cols.length || !cols.includes('company_id')) return [];
  return db.prepare(`SELECT * FROM ${table} WHERE company_id = ?`).all(companyId);
}

/**
 * Explicit all-masters policy, deliberately not a "no invoices" fallback:
 * customers and products are workspace-global (their tables have no
 * company_id), so they cannot be partitioned per company. A company backup
 * therefore always carries the complete master set, which guarantees that a
 * restore on a fresh machine never loses an unreferenced customer or product.
 * Restore never deletes masters and never mutates one that another company
 * still references (see restoreCompany).
 */
function readSharedMasters(db, table) {
  return db.prepare(`SELECT * FROM ${table}`).all();
}

function markDatabaseDirtySafe() {
  try {
    const ds = require('./drive/drive-service');
    if (typeof ds.markLocalDirty === 'function') ds.markLocalDirty();
  } catch (_) {}
}

/**
 * Export a true single-company portable backup (.zip) containing the company profile
 * (including embedded `logo_data`), the workspace master set, and every
 * company-owned business table from TABLE_POLICY.
 * Unrelated companies on the same workspace are excluded.
 */
function exportCompany(companyId, filePath) {
  const db = getDatabase();
  assertTablePolicyCoversSchema(db);

  const company = db.prepare('SELECT * FROM company WHERE id = ?').get(companyId);
  if (!company) throw new Error('Company not found');

  const logoData = readLogoDataFallback(company);
  const exportedCompany = {
    ...company,
    logo_data: logoData,
    // Device-only paths are separated explicitly so they don't overwrite another PC's paths on restore
    pdf_path: '',
  };

  const companyTables = {};
  for (const table of TABLE_POLICY.businessTables) {
    companyTables[table] = queryCompanyScoped(db, table, companyId);
  }
  for (const [table, config] of Object.entries(TABLE_POLICY.childTables)) {
    const parentRows = companyTables[config.parent] || [];
    const parentIds = parentRows.map((row) => row.id);
    companyTables[table] = parentIds.length
      ? db
          .prepare(`SELECT * FROM ${table} WHERE ${config.foreignKey} IN (${parentIds.map(() => '?').join(',')})`)
          .all(...parentIds)
      : [];
  }

  const backup = {
    version: 3,
    scope: 'single-company',
    exported_at: new Date().toISOString(),
    company_id: company.id,
    company_name: company.name,
    stable_uid: company.stable_uid || '',
    device_only_settings: { pdf_path: company.pdf_path || '' },
    company: exportedCompany,
    customers: readSharedMasters(db, 'customers'),
    products: readSharedMasters(db, 'products'),
    ...companyTables,
  };

  const jsonContent = JSON.stringify(backup, null, 2);
  const zipPath = filePath.replace(/\.zip$/i, '').replace(/\.json$/i, '') + '.zip';
  const zip = new AdmZip();
  zip.addFile('backup.json', Buffer.from(jsonContent, 'utf8'));
  if (logoData && logoData.startsWith('data:')) {
    const match = logoData.match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i);
    if (match) {
      const ext = match[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg');
      zip.addFile(`assets/logo.${ext}`, Buffer.from(match[2], 'base64'));
    }
  }
  zip.writeZip(zipPath);

  return {
    success: true,
    scope: 'single-company',
    scopeLabel: `Single company — ${company.name}`,
    filePath: zipPath,
    companyId: company.id,
    companyName: company.name,
  };
}

function assertBackupSize(label, size) {
  const bytes = Number(size) || 0;
  // Reject at the limit itself: 512 MB of UTF-8 can exceed V8's maximum string
  // length once decoded, which would otherwise surface as a cryptic RangeError.
  if (bytes >= MAX_BACKUP_BYTES) {
    const mb = (bytes / (1024 * 1024)).toFixed(1);
    throw new Error(
      `Backup ${label} is ${mb} MB, which reaches the ${MAX_BACKUP_BYTES / (1024 * 1024)} MB safety limit. Refusing to load it.`
    );
  }
}

function readBackupFile(filePath) {
  let backup;
  let zipLogoData = '';
  if (filePath.toLowerCase().endsWith('.zip')) {
    assertBackupSize('file', fs.statSync(filePath).size);
    const zip = new AdmZip(filePath);
    const entries = zip.getEntries();
    const jsonEntry = entries.find((e) => e.entryName === 'backup.json');
    if (!jsonEntry) throw new Error('backup.json not found inside the zip file');
    // Check the declared uncompressed size BEFORE inflating: this is the guard
    // against a small zip that expands into an enormous JSON payload.
    assertBackupSize('entry "backup.json"', jsonEntry.header.size);
    backup = JSON.parse(jsonEntry.getData().toString('utf8'));
    const assetEntry = entries.find((e) => e.entryName.startsWith('assets/logo.'));
    if (assetEntry && (!backup.company || !backup.company.logo_data)) {
      assertBackupSize(`entry "${assetEntry.entryName}"`, assetEntry.header.size);
      const ext = path.extname(assetEntry.entryName).toLowerCase();
      const mime = MIME_BY_EXT[ext] || 'image/png';
      zipLogoData = `data:${mime};base64,${assetEntry.getData().toString('base64')}`;
    }
  } else {
    assertBackupSize('file', fs.statSync(filePath).size);
    backup = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  }
  if (!backup || !backup.version || !backup.company) {
    throw new Error('Invalid backup file');
  }
  if (zipLogoData && !backup.company.logo_data) {
    backup.company.logo_data = zipLogoData;
  }
  return backup;
}

function insertDynamicRow(db, tableName, rowObj, overrides = {}) {
  const cols = getTableColumns(db, tableName);
  if (!cols.length) return null;
  const merged = { ...rowObj, ...overrides };
  const validCols = cols.filter((c) => c !== 'id' && Object.prototype.hasOwnProperty.call(merged, c));
  if (!validCols.length) return null;
  const placeholders = validCols.map(() => '?').join(', ');
  const values = validCols.map((c) => (merged[c] === undefined ? null : merged[c]));
  const res = db.prepare(`INSERT INTO ${tableName} (${validCols.join(', ')}) VALUES (${placeholders})`).run(...values);
  return res.lastInsertRowid;
}

function deleteCompanyScopedRows(db, companyId) {
  assertTablePolicyCoversSchema(db);

  const idsForCompany = (table) => {
    const cols = getTableColumns(db, table);
    if (!cols.includes('company_id') || !cols.includes('id')) return [];
    return db.prepare(`SELECT id FROM ${table} WHERE company_id = ?`).all(companyId).map((row) => row.id);
  };

  // Children first, through their parent ids (they carry no company_id).
  const childrenByParent = new Map();
  for (const [childTable, config] of Object.entries(TABLE_POLICY.childTables)) {
    if (!childrenByParent.has(config.parent)) childrenByParent.set(config.parent, []);
    childrenByParent.get(config.parent).push([childTable, config.foreignKey]);
  }
  for (const [parentTable, children] of childrenByParent) {
    const parentIds = idsForCompany(parentTable);
    if (!parentIds.length) continue;
    const placeholders = parentIds.map(() => '?').join(',');
    for (const [childTable, foreignKey] of children) {
      db.prepare(`DELETE FROM ${childTable} WHERE ${foreignKey} IN (${placeholders})`).run(...parentIds);
    }
  }

  // Then every company-owned business table.
  for (const table of TABLE_POLICY.businessTables) {
    if (getTableColumns(db, table).includes('company_id')) {
      db.prepare(`DELETE FROM ${table} WHERE company_id = ?`).run(companyId);
    }
  }
}

// Customer/product masters are workspace-global. These are all the columns
// that can point at them, used to decide whether an existing master is still
// referenced by another company and therefore must not be mutated.
const CUSTOMER_REFERENCE_SPECS = [
  ['invoices', 'customer_id'],
  ['vouchers', 'party_id'],
  ['ledgers', 'party_id'],
  ['ledger_entries', 'customer_id'],
  ['settlements', 'party_id'],
  ['recurring_schedules', 'customer_id'],
];
const PRODUCT_REFERENCE_SPECS = [
  ['invoice_items', 'product_id'],
  ['voucher_items', 'item_id'],
  ['stock_ledger', 'item_id'],
  ['batches', 'item_id'],
];

function collectReferencedIds(db, specs) {
  const referenced = new Set();
  for (const [table, column] of specs) {
    if (!getTableColumns(db, table).includes(column)) continue;
    const rows = db.prepare(`SELECT DISTINCT ${column} AS ref_id FROM ${table} WHERE ${column} IS NOT NULL AND ${column} != 0`).all();
    for (const row of rows) referenced.add(Number(row.ref_id));
  }
  return referenced;
}

function findCustomerMatch(db, incoming) {
  const gstin = String(incoming.gstin || '').trim();
  const name = String(incoming.name || '').trim();
  if (gstin) {
    const byGstin = db.prepare('SELECT * FROM customers WHERE gstin = ? ORDER BY id LIMIT 1').get(gstin);
    if (byGstin) return { match: byGstin };
  }
  const sameName = db.prepare('SELECT * FROM customers WHERE name = ? ORDER BY id').all(name);
  if (!sameName.length) return { match: null };
  const exact = sameName.find((row) => !gstin || !String(row.gstin || '').trim() || String(row.gstin).trim() === gstin);
  if (exact) return { match: exact };
  return {
    match: null,
    conflict: {
      entity: 'customer',
      name,
      reason: 'same name but different GSTIN',
      existingGstin: sameName[0].gstin,
      incomingGstin: gstin,
    },
  };
}

function findProductMatch(db, incoming) {
  const barcode = String(incoming.barcode || '').trim();
  const name = String(incoming.name || '').trim();
  if (barcode) {
    const byBarcode = db.prepare('SELECT * FROM products WHERE barcode = ? ORDER BY id LIMIT 1').get(barcode);
    if (byBarcode) return { match: byBarcode };
  }
  const sameName = db.prepare('SELECT * FROM products WHERE name = ? ORDER BY id').all(name);
  if (!sameName.length) return { match: null };
  const exact = sameName.find((row) => !barcode || !String(row.barcode || '').trim() || String(row.barcode).trim() === barcode);
  if (exact) return { match: exact };
  return {
    match: null,
    conflict: {
      entity: 'product',
      name,
      reason: 'same name but different barcode',
      existingBarcode: sameName[0].barcode,
      incomingBarcode: barcode,
    },
  };
}

/**
 * Restore a single-company backup inside an atomic transaction.
 * When `mode === 'replace'` (or matching `targetCompanyId` / `stable_uid` is provided),
 * ONLY the target company's rows are replaced — any other companies (Company B) remain
 * completely untouched (their invoices, vouchers, ledgers, stock, and logos are preserved).
 */
function restoreCompany(filePath, options = {}) {
  const {
    targetCompanyId = null,
    mode = 'replace', // 'replace' | 'new-only'
    overwriteConflicts = false,
  } = options;
  const backup = readBackupFile(filePath);
  const db = getDatabase();
  assertTablePolicyCoversSchema(db);
  const conflicts = [];

  let resultCompanyId = null;
  let replacedExisting = false;

  db.exec('BEGIN TRANSACTION');
  try {
    let existing = null;
    if (targetCompanyId) {
      existing = db.prepare('SELECT * FROM company WHERE id = ?').get(targetCompanyId);
    }
    if (!existing && backup.company.stable_uid) {
      const compCols = getTableColumns(db, 'company');
      if (compCols.includes('stable_uid')) {
        existing = db.prepare('SELECT * FROM company WHERE stable_uid = ?').get(backup.company.stable_uid);
      }
    }
    if (!existing) {
      existing = db
        .prepare(`SELECT * FROM company WHERE name = ? OR (gstin != '' AND gstin = ?)`)
        .get(backup.company.name, backup.company.gstin || '');
    }

    if (existing && mode === 'new-only') {
      throw new Error(`Company "${backup.company.name}" already exists. Delete it first or choose replace mode.`);
    }

    if (existing) {
      replacedExisting = true;
      resultCompanyId = existing.id;
      deleteCompanyScopedRows(db, resultCompanyId);

      // Update company profile cleanly while preserving local device-only pdf_path
      const incomingCompany = { ...backup.company };
      delete incomingCompany.id;
      incomingCompany.pdf_path = existing.pdf_path || '';
      incomingCompany.logo_data = backup.company.logo_data || existing.logo_data || '';
      const cols = getTableColumns(db, 'company').filter((c) => c !== 'id' && Object.prototype.hasOwnProperty.call(incomingCompany, c));
      if (cols.length) {
        const setClause = cols.map((c) => `${c} = ?`).join(', ');
        db.prepare(`UPDATE company SET ${setClause} WHERE id = ?`).run(...cols.map((c) => incomingCompany[c]), resultCompanyId);
      }
    } else {
      const incomingCompany = { ...backup.company };
      incomingCompany.pdf_path = '';
      resultCompanyId = insertDynamicRow(db, 'company', incomingCompany);
    }

    // The target company's rows are already gone (replace) or never existed
    // (new-only), so any remaining reference to a master belongs to another
    // company. Those masters are mapped but never mutated.
    const protectedCustomerIds = collectReferencedIds(db, CUSTOMER_REFERENCE_SPECS);
    const protectedProductIds = collectReferencedIds(db, PRODUCT_REFERENCE_SPECS);

    // Map customers by stable identity; never clobber a master another company uses.
    const customerIdMap = {};
    for (const c of backup.customers || []) {
      const { match, conflict } = findCustomerMatch(db, c);
      if (conflict) conflicts.push({ ...conflict, skipped: true });
      if (!match) {
        customerIdMap[c.id] = insertDynamicRow(db, 'customers', c);
        continue;
      }
      customerIdMap[c.id] = match.id;
      const fields = ['name', 'gstin', 'address', 'city', 'state', 'state_code', 'pincode', 'phone', 'email'];
      const updates = [];
      for (const f of fields) {
        const existVal = String(match[f] ?? '').trim();
        const incomingVal = String(c[f] ?? '').trim();
        if (!incomingVal || incomingVal === existVal) continue;
        if (protectedCustomerIds.has(Number(match.id))) {
          conflicts.push({
            entity: 'customer',
            id: match.id,
            name: match.name,
            field: f,
            existingValue: match[f],
            incomingValue: c[f],
            skipped: true,
            reason: 'master is referenced by another company',
          });
        } else if (!existVal) {
          updates.push({ field: f, value: c[f] ?? '' });
        } else {
          conflicts.push({ entity: 'customer', id: match.id, name: match.name, field: f, existingValue: match[f], incomingValue: c[f] });
          if (overwriteConflicts) updates.push({ field: f, value: c[f] ?? '' });
        }
      }
      if (updates.length) {
        db.prepare(`UPDATE customers SET ${updates.map((u) => `${u.field} = ?`).join(', ')} WHERE id = ?`).run(...updates.map((u) => u.value), match.id);
      }
    }

    // Map products by stable identity with the same cross-company protection.
    const productIdMap = {};
    for (const p of backup.products || []) {
      const { match, conflict } = findProductMatch(db, p);
      if (conflict) conflicts.push({ ...conflict, skipped: true });
      if (!match) {
        productIdMap[p.id] = insertDynamicRow(db, 'products', p);
        continue;
      }
      productIdMap[p.id] = match.id;
      const fields = ['description', 'hsn_code', 'unit', 'price', 'gst_rate', 'cess', 'is_service'];
      const updates = [];
      for (const f of fields) {
        const existVal = String(match[f] ?? '').trim();
        const incomingVal = String(p[f] ?? '').trim();
        if (!incomingVal || incomingVal === existVal) continue;
        if (protectedProductIds.has(Number(match.id))) {
          conflicts.push({
            entity: 'product',
            id: match.id,
            name: match.name,
            field: f,
            existingValue: match[f],
            incomingValue: p[f],
            skipped: true,
            reason: 'master is referenced by another company',
          });
        } else if (!existVal || existVal === '0') {
          updates.push({ field: f, value: p[f] ?? '' });
        } else {
          conflicts.push({ entity: 'product', id: match.id, name: match.name, field: f, existingValue: match[f], incomingValue: p[f] });
          if (overwriteConflicts) updates.push({ field: f, value: p[f] ?? '' });
        }
      }
      if (updates.length) {
        db.prepare(`UPDATE products SET ${updates.map((u) => `${u.field} = ?`).join(', ')} WHERE id = ?`).run(...updates.map((u) => u.value), match.id);
      }
    }

    // Accounting masters first, so invoices/vouchers can remap every foreign key.
    const groupIdMap = {};
    const groupParentPairs = [];
    for (const g of backup.ledger_groups || []) {
      groupIdMap[g.id] = insertDynamicRow(db, 'ledger_groups', g, { company_id: resultCompanyId, parent_id: 0 });
      groupParentPairs.push([g.parent_id, groupIdMap[g.id]]);
    }
    for (const [oldParentId, newGroupId] of groupParentPairs) {
      const mappedParent = groupIdMap[oldParentId];
      if (mappedParent) db.prepare('UPDATE ledger_groups SET parent_id = ? WHERE id = ?').run(mappedParent, newGroupId);
    }

    const ledgerIdMap = {};
    for (const l of backup.ledgers || []) {
      ledgerIdMap[l.id] = insertDynamicRow(db, 'ledgers', l, {
        company_id: resultCompanyId,
        group_id: groupIdMap[l.group_id] || l.group_id || 1,
        party_id: l.party_id ? (customerIdMap[l.party_id] || 0) : 0,
      });
    }

    const vtIdMap = {};
    for (const vt of backup.voucher_types || []) {
      vtIdMap[vt.id] = insertDynamicRow(db, 'voucher_types', vt, { company_id: resultCompanyId });
    }

    const godownIdMap = {};
    for (const gd of backup.godowns || []) {
      godownIdMap[gd.id] = insertDynamicRow(db, 'godowns', gd, { company_id: resultCompanyId });
    }

    const taxUnitIdMap = {};
    for (const tu of backup.tax_units || []) {
      taxUnitIdMap[tu.id] = insertDynamicRow(db, 'tax_units', tu, { company_id: resultCompanyId });
    }

    const costCentreIdMap = {};
    const costCentreParentPairs = [];
    for (const cc of backup.cost_centres || []) {
      costCentreIdMap[cc.id] = insertDynamicRow(db, 'cost_centres', cc, { company_id: resultCompanyId, parent_id: 0 });
      costCentreParentPairs.push([cc.parent_id, costCentreIdMap[cc.id]]);
    }
    for (const [oldParentId, newCostCentreId] of costCentreParentPairs) {
      const mappedParent = costCentreIdMap[oldParentId];
      if (mappedParent) db.prepare('UPDATE cost_centres SET parent_id = ? WHERE id = ?').run(mappedParent, newCostCentreId);
    }

    const bankAccountIdMap = {};
    for (const ba of backup.bank_accounts || []) {
      bankAccountIdMap[ba.id] = insertDynamicRow(db, 'bank_accounts', ba, {
        company_id: resultCompanyId,
        ledger_id: ledgerIdMap[ba.ledger_id] || ba.ledger_id || 1,
      });
    }

    const batchIdMap = {};
    for (const b of backup.batches || []) {
      batchIdMap[b.id] = insertDynamicRow(db, 'batches', b, {
        company_id: resultCompanyId,
        item_id: b.item_id ? (productIdMap[b.item_id] || 0) : 0,
      });
    }

    const taxRateIdMap = {};
    for (const tr of backup.tax_rates || []) {
      taxRateIdMap[tr.id] = insertDynamicRow(db, 'tax_rates', tr, { company_id: resultCompanyId });
    }

    // Invoices, items, e-way bills with remapped customer/product/company IDs.
    const invoiceIdMap = {};
    for (const inv of backup.invoices || []) {
      let actualCustomerId = customerIdMap[inv.customer_id];
      if (!actualCustomerId) {
        actualCustomerId = db.prepare(`INSERT INTO customers (name) VALUES (?)`).run('Unknown (Restored)').lastInsertRowid;
        customerIdMap[inv.customer_id] = actualCustomerId;
      }
      invoiceIdMap[inv.id] = insertDynamicRow(db, 'invoices', inv, {
        customer_id: actualCustomerId,
        company_id: resultCompanyId,
        tax_unit_id: taxUnitIdMap[inv.tax_unit_id] || 0,
        submission_id: 0,
      });
    }

    for (const item of backup.invoice_items || []) {
      const newInvoiceId = invoiceIdMap[item.invoice_id];
      if (!newInvoiceId) continue;
      insertDynamicRow(db, 'invoice_items', item, {
        invoice_id: newInvoiceId,
        product_id: item.product_id ? (productIdMap[item.product_id] || null) : null,
        tax_rate_id: item.tax_rate_id ? (taxRateIdMap[item.tax_rate_id] || null) : null,
      });
    }

    for (const ewb of backup.eway_bills || []) {
      const newInvoiceId = invoiceIdMap[ewb.invoice_id];
      if (!newInvoiceId) continue;
      insertDynamicRow(db, 'eway_bills', ewb, { invoice_id: newInvoiceId });
    }

    const voucherIdMap = {};
    const voucherCancelPairs = [];
    for (const v of backup.vouchers || []) {
      voucherIdMap[v.id] = insertDynamicRow(db, 'vouchers', v, {
        company_id: resultCompanyId,
        voucher_type_id: vtIdMap[v.voucher_type_id] || v.voucher_type_id || 1,
        party_id: v.party_id ? (customerIdMap[v.party_id] || 0) : 0,
        tax_unit_id: taxUnitIdMap[v.tax_unit_id] || 0,
        cancels_voucher_id: 0,
      });
      voucherCancelPairs.push([v.cancels_voucher_id, voucherIdMap[v.id]]);
    }
    for (const [oldCancelId, newVoucherId] of voucherCancelPairs) {
      const mappedCancel = voucherIdMap[oldCancelId];
      if (mappedCancel) db.prepare('UPDATE vouchers SET cancels_voucher_id = ? WHERE id = ?').run(mappedCancel, newVoucherId);
    }

    const voucherItemIdMap = {};
    for (const vi of backup.voucher_items || []) {
      const newVoucherId = voucherIdMap[vi.voucher_id];
      if (!newVoucherId) continue;
      voucherItemIdMap[vi.id] = insertDynamicRow(db, 'voucher_items', vi, {
        voucher_id: newVoucherId,
        item_id: vi.item_id ? (productIdMap[vi.item_id] || 0) : 0,
        ledger_id: vi.ledger_id ? (ledgerIdMap[vi.ledger_id] || 0) : 0,
        godown_id: vi.godown_id ? (godownIdMap[vi.godown_id] || 0) : 0,
        batch_id: vi.batch_id ? (batchIdMap[vi.batch_id] || 0) : 0,
        cost_centre_id: vi.cost_centre_id ? (costCentreIdMap[vi.cost_centre_id] || 0) : 0,
      });
    }

    for (const ve of backup.voucher_entries || []) {
      const newVoucherId = voucherIdMap[ve.voucher_id];
      if (!newVoucherId) continue;
      insertDynamicRow(db, 'voucher_entries', ve, {
        company_id: resultCompanyId,
        voucher_id: newVoucherId,
        voucher_item_id: ve.voucher_item_id ? (voucherItemIdMap[ve.voucher_item_id] || 0) : 0,
        ledger_id: ledgerIdMap[ve.ledger_id] || 0,
        party_id: ve.party_id ? (customerIdMap[ve.party_id] || 0) : 0,
        cost_centre_id: ve.cost_centre_id ? (costCentreIdMap[ve.cost_centre_id] || 0) : 0,
      });
    }

    for (const sl of backup.stock_ledger || []) {
      const newVoucherId = sl.voucher_id ? (voucherIdMap[sl.voucher_id] || 0) : 0;
      insertDynamicRow(db, 'stock_ledger', sl, {
        company_id: resultCompanyId,
        voucher_id: newVoucherId,
        item_id: sl.item_id ? (productIdMap[sl.item_id] || 0) : 0,
        godown_id: godownIdMap[sl.godown_id] || 0,
        batch_id: sl.batch_id ? (batchIdMap[sl.batch_id] || 0) : 0,
      });
    }

    const settlementIdMap = {};
    for (const st of backup.settlements || []) {
      settlementIdMap[st.id] = insertDynamicRow(db, 'settlements', st, {
        company_id: resultCompanyId,
        voucher_id: st.voucher_id ? (voucherIdMap[st.voucher_id] || 0) : 0,
        party_id: st.party_id ? (customerIdMap[st.party_id] || 0) : 0,
        invoice_id: st.invoice_id ? (invoiceIdMap[st.invoice_id] || 0) : 0,
      });
    }

    for (const bsl of backup.bank_statement_lines || []) {
      insertDynamicRow(db, 'bank_statement_lines', bsl, {
        company_id: resultCompanyId,
        bank_account_id: bankAccountIdMap[bsl.bank_account_id] || 0,
        matched_settlement_id: bsl.matched_settlement_id ? (settlementIdMap[bsl.matched_settlement_id] || 0) : 0,
      });
    }

    for (const br of backup.bank_reconciliations || []) {
      insertDynamicRow(db, 'bank_reconciliations', br, {
        company_id: resultCompanyId,
        bank_account_id: bankAccountIdMap[br.bank_account_id] || 0,
      });
    }

    for (const pt of backup.print_templates || []) {
      insertDynamicRow(db, 'print_templates', pt, {
        company_id: resultCompanyId,
        voucher_type_id: vtIdMap[pt.voucher_type_id] || 0,
      });
    }

    for (const vtmp of backup.voucher_templates || []) {
      insertDynamicRow(db, 'voucher_templates', vtmp, {
        company_id: resultCompanyId,
        voucher_type_id: vtIdMap[vtmp.voucher_type_id] || 0,
      });
    }

    for (const pl of backup.payment_links || []) {
      insertDynamicRow(db, 'payment_links', pl, {
        company_id: resultCompanyId,
        invoice_id: invoiceIdMap[pl.invoice_id] || 0,
      });
    }

    for (const cl of backup.capital_ledgers || []) {
      insertDynamicRow(db, 'capital_ledgers', cl, {
        company_id: resultCompanyId,
        ledger_id: ledgerIdMap[cl.ledger_id] || 0,
      });
    }

    for (const se of backup.statutory_entries || []) {
      insertDynamicRow(db, 'statutory_entries', se, {
        company_id: resultCompanyId,
        voucher_id: se.voucher_id ? (voucherIdMap[se.voucher_id] || 0) : 0,
      });
    }

    for (const le of backup.ledger_entries || []) {
      insertDynamicRow(db, 'ledger_entries', le, {
        company_id: resultCompanyId,
        customer_id: customerIdMap[le.customer_id] || 0,
      });
    }

    for (const al of backup.audit_log || []) {
      insertDynamicRow(db, 'audit_log', al, { company_id: resultCompanyId });
    }

    const recurringScheduleIdMap = {};
    for (const rs of backup.recurring_schedules || []) {
      recurringScheduleIdMap[rs.id] = insertDynamicRow(db, 'recurring_schedules', rs, {
        company_id: resultCompanyId,
        customer_id: rs.customer_id ? (customerIdMap[rs.customer_id] || 0) : 0,
      });
    }
    for (const ro of backup.recurring_occurrences || []) {
      const newScheduleId = recurringScheduleIdMap[ro.schedule_id];
      if (!newScheduleId) continue;
      // occurrence_key embeds the schedule id and is globally UNIQUE, so it
      // must be rebuilt from the restored schedule id (never left pointing at
      // the source machine's id, which could collide with another company).
      insertDynamicRow(db, 'recurring_occurrences', ro, {
        schedule_id: newScheduleId,
        occurrence_key: ro.occurrence_date ? `rec_${newScheduleId}_${ro.occurrence_date}` : ro.occurrence_key,
      });
    }

    for (const emp of backup.employees || []) {
      insertDynamicRow(db, 'employees', emp, { company_id: resultCompanyId });
    }
    for (const ph of backup.payroll_heads || []) {
      insertDynamicRow(db, 'payroll_heads', ph, {
        company_id: resultCompanyId,
        ledger_id: ledgerIdMap[ph.ledger_id] || 0,
      });
    }
    for (const eh of backup.excise_heads || []) {
      insertDynamicRow(db, 'excise_heads', eh, { company_id: resultCompanyId });
    }
    for (const g2a of backup.gstr2a_lines || []) {
      insertDynamicRow(db, 'gstr2a_lines', g2a, {
        company_id: resultCompanyId,
        matched_invoice_id: g2a.matched_invoice_id ? (invoiceIdMap[g2a.matched_invoice_id] || 0) : 0,
      });
    }

    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    throw err;
  }

  markDatabaseDirtySafe();
  saveDatabase();
  return {
    success: true,
    scope: 'single-company',
    replacedExisting,
    companyId: resultCompanyId,
    companyName: backup.company.name,
    invoicesRestored: (backup.invoices || []).length,
    vouchersRestored: (backup.vouchers || []).length,
    customersRestored: (backup.customers || []).length,
    productsRestored: (backup.products || []).length,
    conflicts,
  };
}

function importCompany(filePath, options = {}) {
  return restoreCompany(filePath, { mode: options.mode || 'new-only', ...options });
}

module.exports = {
  exportCompany,
  importCompany,
  restoreCompany,
  readLogoDataFallback,
  TABLE_POLICY,
  assertTablePolicyCoversSchema,
  readBackupFile,
  MAX_BACKUP_BYTES,
};
