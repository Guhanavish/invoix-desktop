'use strict';

/**
 * Regression tests for the single-company backup/restore audit findings:
 *  1. Export and replace-restore must cover every company-owned business table
 *     (and the table policy must be asserted against sqlite_master).
 *  2. Master export is one explicit policy, never an invoice-count fallback.
 *  3. Restore must never mutate a customer/product another company still uses.
 *  4. Oversized backup files are rejected before parsing.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const testUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-company-backup-'));
process.env.INVOIX_USER_DATA = testUserData;
process.env.INVOIX_DB_KEY = 'test-company-backup-key';

const AdmZip = require('adm-zip');
const { initDatabase, getDatabase, closeDatabase } = require('../src/main/database');
const backupService = require('../src/main/services/backup-service');

const { TABLE_POLICY, assertTablePolicyCoversSchema, readBackupFile, MAX_BACKUP_BYTES } = backupService;

const CHILD_PARENTS = {
  invoice_items: ['invoices', 'invoice_id'],
  eway_bills: ['invoices', 'invoice_id'],
  voucher_items: ['vouchers', 'voucher_id'],
  recurring_occurrences: ['recurring_schedules', 'schedule_id'],
};

function insert(db, table, values) {
  const cols = Object.keys(values);
  const res = db
    .prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`)
    .run(...cols.map((c) => values[c]));
  return res.lastInsertRowid;
}

function countFor(db, table, companyId) {
  return db.prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE company_id = ?`).get(companyId).cnt;
}

function childCountFor(db, childTable, companyId) {
  const [parent, fk] = CHILD_PARENTS[childTable];
  return db
    .prepare(`SELECT COUNT(*) AS cnt FROM ${childTable} WHERE ${fk} IN (SELECT id FROM ${parent} WHERE company_id = ?)`)
    .get(companyId).cnt;
}

/**
 * Populate one company with at least one row in every business table the
 * backup policy knows about, plus rows in each child table.
 */
function seedCompany(db, companyId, suffix, masters = {}) {
  const ids = {};
  ids.customer = masters.customerId
    ? masters.customerId
    : insert(db, 'customers', { name: `Customer ${suffix}`, gstin: `29CUST${suffix}1111C1Z2`, address: `EXPORTED ADDRESS ${suffix}` });
  ids.product = masters.productId
    ? masters.productId
    : insert(db, 'products', { name: `Product ${suffix}`, barcode: `BARCODE-${suffix}`, hsn_code: '1001', unit: 'Nos', price: 10, gst_rate: 18, description: `EXPORTED PRODUCT ${suffix}` });

  ids.invoice = insert(db, 'invoices', { invoice_no: `INV-${suffix}`, invoice_date: '2026-11-20', customer_id: ids.customer, company_id: companyId, type: 'Sales', grand_total: 118 });
  insert(db, 'invoice_items', { invoice_id: ids.invoice, product_id: ids.product, description: `Item ${suffix}`, quantity: 1, rate: 100, total: 118 });
  insert(db, 'eway_bills', { invoice_id: ids.invoice, eway_bill_no: `EWB-${suffix}` });

  ids.group = insert(db, 'ledger_groups', { company_id: companyId, code: `SALES-${suffix}`, name: `Sales ${suffix}` });
  ids.ledger = insert(db, 'ledgers', { company_id: companyId, name: `Sales Ledger ${suffix}`, group_id: ids.group });
  ids.voucherType = insert(db, 'voucher_types', { company_id: companyId, name: `Sales ${suffix}`, internal_key: `SALES-${suffix}` });
  ids.godown = insert(db, 'godowns', { company_id: companyId, name: `Godown ${suffix}` });
  ids.taxUnit = insert(db, 'tax_units', { company_id: companyId, name: `Tax Unit ${suffix}` });
  ids.bankAccount = insert(db, 'bank_accounts', { company_id: companyId, ledger_id: ids.ledger, name: `Bank ${suffix}` });
  ids.batch = insert(db, 'batches', { company_id: companyId, item_id: ids.product, batch_no: `BATCH-${suffix}` });
  insert(db, 'tax_rates', { regime: 'GST', code: `GST18-${suffix}`, name: 'GST 18', rate: 18, effective_from: '2020-01-01', company_id: companyId });

  ids.costCentre = insert(db, 'cost_centres', { company_id: companyId, name: `Cost Centre ${suffix}` });
  insert(db, 'cost_centres', { company_id: companyId, name: `Cost Centre Child ${suffix}`, parent_id: ids.costCentre });

  ids.voucher = insert(db, 'vouchers', { company_id: companyId, voucher_type_id: ids.voucherType, voucher_no: `V-${suffix}`, voucher_date: '2026-11-20', party_id: ids.customer, tax_unit_id: ids.taxUnit, grand_total: 118 });
  ids.voucherItem = insert(db, 'voucher_items', { voucher_id: ids.voucher, item_id: ids.product, ledger_id: ids.ledger, godown_id: ids.godown, batch_id: ids.batch, quantity: 1, rate: 100, total: 118 });
  insert(db, 'voucher_entries', { company_id: companyId, voucher_id: ids.voucher, voucher_item_id: ids.voucherItem, ledger_id: ids.ledger, party_id: ids.customer, entry_date: '2026-11-20', debit: 118 });
  insert(db, 'stock_ledger', { company_id: companyId, voucher_id: ids.voucher, voucher_item_id: ids.voucherItem, item_id: ids.product, godown_id: ids.godown, batch_id: ids.batch, entry_date: '2026-11-20' });

  ids.settlement = insert(db, 'settlements', { company_id: companyId, voucher_id: ids.voucher, party_id: ids.customer, invoice_id: ids.invoice, amount: 118, mode: 'Cash' });
  insert(db, 'bank_statement_lines', { company_id: companyId, bank_account_id: ids.bankAccount, statement_date: '2026-11-20', description: `NEFT ${suffix}`, debit: 118, matched_settlement_id: ids.settlement });
  insert(db, 'bank_reconciliations', { company_id: companyId, bank_account_id: ids.bankAccount, period_start: '2026-11-01', period_end: '2026-11-30' });

  insert(db, 'print_templates', { company_id: companyId, voucher_type_id: ids.voucherType, name: `Print ${suffix}`, theme_json: '{}' });
  insert(db, 'voucher_templates', { company_id: companyId, voucher_type_id: ids.voucherType, name: `Template ${suffix}`, payload_json: '{}' });
  insert(db, 'payment_links', { company_id: companyId, invoice_id: ids.invoice, token: `token-${suffix}`, amount: 118 });
  insert(db, 'capital_ledgers', { company_id: companyId, ledger_id: ids.ledger, partner_name: `Partner ${suffix}` });
  insert(db, 'statutory_entries', { company_id: companyId, voucher_id: ids.voucher, kind: 'GST' });
  insert(db, 'ledger_entries', { company_id: companyId, customer_id: ids.customer, entry_date: '2026-11-20', particulars: `Sale ${suffix}`, debit: 118 });
  insert(db, 'audit_log', { company_id: companyId, entity: 'invoice', action: 'create' });

  ids.schedule = insert(db, 'recurring_schedules', { company_id: companyId, customer_id: ids.customer, name: `Recurring ${suffix}`, template_json: '{}', frequency: 'monthly', start_date: '2026-11-01', next_occurrence: '2026-12-01' });
  insert(db, 'recurring_occurrences', { schedule_id: ids.schedule, occurrence_key: `occ-${suffix}`, occurrence_date: '2026-12-01', draft_payload: '{}' });

  insert(db, 'employees', { company_id: companyId, name: `Employee ${suffix}` });
  insert(db, 'payroll_heads', { company_id: companyId, name: `Basic ${suffix}`, ledger_id: ids.ledger });
  insert(db, 'excise_heads', { company_id: companyId, commodity_code: `HSN-${suffix}` });
  insert(db, 'gstr2a_lines', { company_id: companyId, period: '2026-11', supplier_gstin: `29SUPPLIER${suffix}`, match_status: 'unmatched', matched_invoice_id: ids.invoice });
  return ids;
}

test('company backup policy, round-trip and bounded parsing', async (t) => {
  await initDatabase();
  const db = getDatabase();

  t.after(() => {
    closeDatabase();
    try {
      fs.rmSync(testUserData, { recursive: true, force: true });
    } catch (_) {}
  });

  await t.test('table policy covers sqlite_master and refuses an unclassified table', () => {
    assert.doesNotThrow(() => assertTablePolicyCoversSchema(db));
    db.exec('CREATE TABLE rogue_unclassified_table (id INTEGER PRIMARY KEY)');
    try {
      assert.throws(() => assertTablePolicyCoversSchema(db), /rogue_unclassified_table/);
    } finally {
      db.exec('DROP TABLE rogue_unclassified_table');
    }
  });

  await t.test('oversized backup files are rejected before parsing', () => {
    const oversized = path.join(testUserData, 'oversized-backup.json');
    const fd = fs.openSync(oversized, 'w');
    try {
      fs.ftruncateSync(fd, MAX_BACKUP_BYTES + 1);
    } finally {
      fs.closeSync(fd);
    }
    try {
      assert.throws(() => readBackupFile(oversized), /512 MB safety limit/);
    } finally {
      fs.rmSync(oversized, { force: true });
    }
  });

  await t.test('populated company round-trips with no cross-company leftovers', () => {
    const companyAId = 1;
    db.prepare('UPDATE company SET name = ?, gstin = ?, stable_uid = ? WHERE id = ?').run('Alpha Co', '33ALPHA1111A1Z5', 'alpha-stable-uid', companyAId);
    const companyBId = insert(db, 'company', { name: 'Beta Co', gstin: '27BETA2222B1Z9', stable_uid: 'beta-stable-uid' });

    // Workspace-global masters (no company_id) shared with Company B.
    const sharedCustomer = insert(db, 'customers', { name: 'Shared Buyer', gstin: '29SHARED1111C1Z2', address: 'EXPORTED SHARED ADDRESS' });
    const sharedProduct = insert(db, 'products', { name: 'Shared Widget', barcode: 'SHARED-BARCODE', description: 'EXPORTED SHARED PRODUCT' });

    seedCompany(db, companyAId, 'A');
    seedCompany(db, companyBId, 'B', { customerId: sharedCustomer, productId: sharedProduct });
    db.prepare('UPDATE customers SET address = ? WHERE id = ?').run('EXPORTED SHARED ADDRESS', sharedCustomer);

    // Export Company A only.
    const zipPath = path.join(testUserData, 'alpha-company.zip');
    const exported = backupService.exportCompany(companyAId, zipPath);
    assert.equal(exported.success, true);

    const payload = JSON.parse(new AdmZip(exported.filePath).getEntry('backup.json').getData().toString('utf8'));
    for (const table of TABLE_POLICY.businessTables) {
      assert.ok(Array.isArray(payload[table]), `${table} must be part of a company backup`);
      assert.ok(payload[table].length >= 1, `${table} must carry the populated company's rows`);
    }
    for (const table of Object.keys(CHILD_PARENTS)) {
      assert.ok((payload[table] || []).length >= 1, `${table} must carry its parent-linked rows`);
    }
    assert.equal(payload.ledger_entries.length, 1);
    assert.equal(payload.bank_statement_lines.length, 1);
    assert.equal(payload.bank_reconciliations.length, 1);
    assert.ok(payload.print_templates.length >= 1); // migration also seeds one per voucher type
    assert.equal(payload.voucher_templates.length, 1);
    assert.equal(payload.payment_links.length, 1);
    assert.equal(payload.capital_ledgers.length, 1);
    assert.equal(payload.statutory_entries.length, 1);
    assert.equal(payload.audit_log.length, 1);
    assert.equal(payload.recurring_schedules.length, 1);

    // Snapshot Company B before the restore.
    const bCounts = {};
    for (const table of TABLE_POLICY.businessTables) bCounts[table] = countFor(db, table, companyBId);
    const bChildCounts = {};
    for (const child of Object.keys(CHILD_PARENTS)) bChildCounts[child] = childCountFor(db, child, companyBId);

    // Corrupt Company A locally, mutate shared + A-only masters, add a leftover.
    db.prepare("UPDATE ledger_entries SET particulars = 'CORRUPTED' WHERE company_id = ?").run(companyAId);
    db.prepare('UPDATE customers SET address = ? WHERE id = ?').run('B LOCAL ADDRESS', sharedCustomer);
    db.prepare('UPDATE products SET description = ? WHERE id = ?').run('B LOCAL PRODUCT', sharedProduct);
    db.prepare("UPDATE customers SET address = 'A LOCAL ADDRESS' WHERE name = 'Customer A'").run();
    insert(db, 'audit_log', { company_id: companyAId, entity: 'leftover-marker', action: 'create' });

    const restored = backupService.restoreCompany(exported.filePath, {
      targetCompanyId: companyAId,
      mode: 'replace',
      overwriteConflicts: true,
    });
    assert.equal(restored.success, true);
    assert.equal(restored.replacedExisting, true);

    // Every business table was restored for Company A...
    for (const table of TABLE_POLICY.businessTables) {
      assert.ok(countFor(db, table, companyAId) >= 1, `${table} must be restored for Company A`);
    }
    for (const child of Object.keys(CHILD_PARENTS)) {
      assert.ok(childCountFor(db, child, companyAId) >= 1, `${child} must be restored for Company A`);
    }
    // ...and the corrupted row and the leftover are gone.
    assert.equal(db.prepare("SELECT COUNT(*) AS cnt FROM ledger_entries WHERE company_id = ? AND particulars = 'Sale A'").get(companyAId).cnt, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS cnt FROM audit_log WHERE entity = 'leftover-marker'").get().cnt, 0);

    // Company B is untouched in every table.
    for (const table of TABLE_POLICY.businessTables) {
      assert.equal(countFor(db, table, companyBId), bCounts[table], `${table} rows for Company B must not change`);
    }
    for (const child of Object.keys(CHILD_PARENTS)) {
      assert.equal(childCountFor(db, child, companyBId), bChildCounts[child], `${child} rows for Company B must not change`);
    }
    // No rows were left behind under any other company id.
    for (const table of TABLE_POLICY.businessTables) {
      const stray = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table} WHERE company_id NOT IN (?, ?)`).get(companyAId, companyBId).cnt;
      assert.equal(stray, 0, `${table} must not contain rows for an unknown company`);
    }

    // A shared master used by Company B is never mutated...
    assert.equal(db.prepare('SELECT address FROM customers WHERE id = ?').get(sharedCustomer).address, 'B LOCAL ADDRESS');
    assert.equal(db.prepare('SELECT description FROM products WHERE id = ?').get(sharedProduct).description, 'B LOCAL PRODUCT');
    // ...while a master only Company A used is refreshed from the backup.
    assert.equal(db.prepare("SELECT address FROM customers WHERE name = 'Customer A'").get().address, 'EXPORTED ADDRESS A');
    assert.ok(
      restored.conflicts.some((c) => c.skipped && c.entity === 'customer' && /another company/.test(String(c.reason))),
      'skipped cross-company conflicts must be reported'
    );
  });

  await t.test('export of a company without invoices still follows one explicit master policy', () => {
    const emptyCompanyId = insert(db, 'company', { name: 'Gamma Empty Co', gstin: '19GAMMA3333C1Z7' });
    const exported = backupService.exportCompany(emptyCompanyId, path.join(testUserData, 'gamma-company.zip'));
    const payload = JSON.parse(new AdmZip(exported.filePath).getEntry('backup.json').getData().toString('utf8'));

    assert.equal(payload.invoices.length, 0);
    // Explicit all-masters design: customers/products are workspace-global and
    // always exported in full, independent of this company's invoice count.
    assert.equal(payload.customers.length, db.prepare('SELECT COUNT(*) AS cnt FROM customers').get().cnt);
    assert.equal(payload.products.length, db.prepare('SELECT COUNT(*) AS cnt FROM products').get().cnt);
    for (const table of TABLE_POLICY.businessTables) {
      assert.ok(Array.isArray(payload[table]), `${table} must be present even when empty`);
    }
  });
});
