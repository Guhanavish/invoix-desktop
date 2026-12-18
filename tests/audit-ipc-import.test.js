'use strict';

/**
 * Regression coverage for the IPC/import audit:
 * - atomic import batches (all-or-nothing)
 * - tax-unit default switching in one transaction
 * - empty place of supply defaults to the seller state
 * - import engine normalization (blank price, GST default, header matching, dedupe, counts)
 * - draft revision reservation, corrupt-draft recovery and per-user clearing
 * - bank statement parsing for the tolerant import handler
 *
 * Uses an in-memory sql.js database and a temp user-data dir only. The live
 * database is never opened.
 */

const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const initSqlJs = require('sql.js');

// Isolate draft-service from the real user profile BEFORE requiring it.
const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'invoix-audit-'));
process.env.INVOIX_USER_DATA = tempUserData;

const {
  executeImportBatch,
  withTransaction,
  setTaxUnitDefault,
  resolveStateCode,
  createTaxUnit,
  updateTaxUnit,
  parseStatementText,
  requireCompanyId,
  normalizeDefaultFlag,
} = require('../src/main/ipc-handlers');
const { checkInterState } = require('../src/main/services/invoice-service');
const draftService = require('../src/main/services/draft-service');

after(() => {
  try {
    fs.rmSync(tempUserData, { recursive: true, force: true });
  } catch (_) {}
});

let sqlPromise = null;
function getSql() {
  if (!sqlPromise) sqlPromise = initSqlJs();
  return sqlPromise;
}

/** Minimal adapter matching the Database wrapper used by the Electron main process. */
function createDb(SQL) {
  const raw = new SQL.Database();
  return {
    _raw: raw,
    exec(sql) {
      raw.run(sql);
    },
    prepare(sql) {
      return {
        run(...params) {
          const stmt = raw.prepare(sql);
          try {
            stmt.bind(params);
            stmt.step();
            const idRes = raw.exec('SELECT last_insert_rowid() AS id');
            return { lastInsertRowid: idRes[0]?.values[0]?.[0] || 0, changes: raw.getRowsModified() };
          } finally {
            stmt.free();
          }
        },
        get(...params) {
          const stmt = raw.prepare(sql);
          try {
            stmt.bind(params);
            return stmt.step() ? stmt.getAsObject() : null;
          } finally {
            stmt.free();
          }
        },
        all(...params) {
          const stmt = raw.prepare(sql);
          try {
            stmt.bind(params);
            const rows = [];
            while (stmt.step()) rows.push(stmt.getAsObject());
            return rows;
          } finally {
            stmt.free();
          }
        },
      };
    },
  };
}

/** Loads the ESM renderer helper by stripping `export` keywords (package is CJS). */
function loadImportEngine() {
  const file = path.join(__dirname, '..', 'src', 'renderer', 'src', 'lib', 'importEngine.js');
  const source = fs.readFileSync(file, 'utf8').replace(/export\s+/g, '');
  const factory = new Function(`${source}
    return {
      GSTIN_REGEX, DEFAULT_GST_RATE, CUSTOMER_FIELDS, PRODUCT_FIELDS, getFieldDefinitions,
      suggestColumnMapping, suggestColumnMappingDetailed, validateImportRow, planImportBatch,
      normalizePhoneForMatch, normalizeNameForMatch, escapeCsvValue, exportErrorSummaryCsv
    };`);
  return factory();
}

test('import engine: blank required price is missing, not ₹0', () => {
  const engine = loadImportEngine();
  for (const price of ['', '   ', null, undefined]) {
    const res = engine.validateImportRow({ name: 'Widget', price }, 'products', 1);
    assert.equal(res.isValid, false, `price ${JSON.stringify(price)} must be invalid`);
    assert.ok(res.errors.some((e) => e.field === 'price'));
  }
  const ok = engine.validateImportRow({ name: 'Widget', price: '249.5' }, 'products', 1);
  assert.equal(ok.isValid, true);
  assert.equal(ok.data.price, 249.5);
});

test('import engine: blank GST cell and missing GST column share one documented default', () => {
  const engine = loadImportEngine();
  const missing = engine.validateImportRow({ name: 'Widget', price: '10' }, 'products', 1);
  const blank = engine.validateImportRow({ name: 'Widget', price: '10', gst_rate: '  ' }, 'products', 1);
  const explicitZero = engine.validateImportRow({ name: 'Widget', price: '10', gst_rate: '0' }, 'products', 1);
  assert.equal(missing.data.gst_rate, engine.DEFAULT_GST_RATE);
  assert.equal(blank.data.gst_rate, engine.DEFAULT_GST_RATE);
  assert.equal(explicitZero.data.gst_rate, 0);
});

test('import engine: header matching prefers exact/specific fields over substring collisions', () => {
  const engine = loadImportEngine();
  const { mapping, warnings } = engine.suggestColumnMappingDetailed(
    ['Customer Phone', 'Customer Name', 'GST No', 'Pin'],
    'customers'
  );
  assert.equal(mapping.phone, 'Customer Phone');
  assert.equal(mapping.name, 'Customer Name');
  assert.equal(mapping.gstin, 'GST No');
  assert.equal(mapping.pincode, 'Pin');
  assert.ok(Array.isArray(warnings));
});

test('import engine: customers dedupe by GSTIN, then name+phone - never name alone', () => {
  const engine = loadImportEngine();
  const existing = [
    { id: 1, name: 'Acme Enterprises', gstin: '', phone: '+91 98765 43210' },
    { id: 2, name: 'No Phone Co', gstin: '', phone: '' },
  ];

  const byPhone = engine.planImportBatch({
    rows: [{ Name: 'Acme Enterprises', Phone: '9876543210' }],
    mapping: { name: 'Name', phone: 'Phone' },
    entityType: 'customers',
    policy: 'skip_existing',
    existingItems: existing,
  });
  assert.equal(byPhone.planned[0].action, 'skip');
  assert.equal(byPhone.planned[0].existing.id, 1);

  const nameOnly = engine.planImportBatch({
    rows: [{ Name: 'No Phone Co' }],
    mapping: { name: 'Name' },
    entityType: 'customers',
    policy: 'skip_existing',
    existingItems: existing,
  });
  assert.equal(nameOnly.planned[0].action, 'create');
});

test('import engine: counts separate create/update/skip and exclude blank rows', () => {
  const engine = loadImportEngine();
  const plan = engine.planImportBatch({
    rows: [
      { Name: 'Brand New', Price: '10' },
      { Name: 'Bad Row', Price: '' },
      { Name: '', Price: '' },
    ],
    mapping: { name: 'Name', price: 'Price' },
    entityType: 'products',
    policy: 'create_new',
  });
  assert.equal(plan.rawRows, 3);
  assert.equal(plan.blankRows, 1);
  assert.equal(plan.totalRows, 2);
  assert.equal(plan.createCount, 1);
  assert.equal(plan.updateCount, 0);
  assert.equal(plan.skipCount, 0);
  assert.equal(plan.errorCount, 1);

  const skipPlan = engine.planImportBatch({
    rows: [{ Name: 'Existing', 'Tax ID': '27AAAAA0000A1Z5' }],
    mapping: { name: 'Name', gstin: 'Tax ID' },
    entityType: 'customers',
    policy: 'skip_existing',
    existingItems: [{ id: 9, name: 'Existing', gstin: '27AAAAA0000A1Z5' }],
  });
  assert.equal(skipPlan.skipCount, 1);
  assert.equal(skipPlan.importableCount, 0);
});

test('executeImportBatch: applies a whole batch or nothing at all', async () => {
  const SQL = await getSql();
  const db = createDb(SQL);
  db.exec(`CREATE TABLE customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, gstin TEXT DEFAULT '', address TEXT DEFAULT '',
    city TEXT DEFAULT '', state TEXT DEFAULT '', state_code INTEGER DEFAULT 0, pincode TEXT DEFAULT '',
    phone TEXT DEFAULT '', email TEXT DEFAULT '', bank_name TEXT DEFAULT '', bank_account TEXT DEFAULT '', bank_ifsc TEXT DEFAULT ''
  )`);
  db.exec(`CREATE TABLE products (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT DEFAULT '', hsn_code TEXT DEFAULT '',
    barcode TEXT DEFAULT '', unit TEXT DEFAULT 'Nos', price REAL DEFAULT 0, gst_rate REAL DEFAULT 0,
    cess REAL DEFAULT 0, is_service INTEGER DEFAULT 0, stock_quantity REAL DEFAULT 0
  )`);

  const ok = executeImportBatch(db, {
    entityType: 'customers',
    planned: [
      { action: 'create', rowNumber: 1, data: { name: 'Alpha', city: 'Pune' } },
      { action: 'skip', rowNumber: 2, data: { name: 'Beta' } },
      { action: 'create', rowNumber: 3, data: { name: 'Gamma' } },
    ],
  });
  assert.equal(ok.success, true);
  assert.equal(ok.created, 2);
  assert.equal(ok.skipped, 1);
  assert.equal(ok.failed, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customers').get().n, 2);

  // A row that fails validation aborts the entire batch before any write.
  const invalid = executeImportBatch(db, {
    entityType: 'customers',
    planned: [
      { action: 'create', rowNumber: 1, data: { name: 'Delta' } },
      { action: 'create', rowNumber: 2, data: { name: '' } },
    ],
  });
  assert.equal(invalid.success, false);
  assert.equal(invalid.created, 0);
  assert.equal(invalid.failed, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customers').get().n, 2);
});

test('executeImportBatch: SQL failure rolls the batch back', async () => {
  const SQL = await getSql();
  const db = createDb(SQL);
  db.exec('CREATE TABLE customers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, gstin TEXT DEFAULT \'\', address TEXT DEFAULT \'\', city TEXT DEFAULT \'\', state TEXT DEFAULT \'\', state_code INTEGER DEFAULT 0, pincode TEXT DEFAULT \'\', phone TEXT DEFAULT \'\', email TEXT DEFAULT \'\', bank_name TEXT DEFAULT \'\', bank_account TEXT DEFAULT \'\', bank_ifsc TEXT DEFAULT \'\')');

  const res = executeImportBatch(db, {
    entityType: 'customers',
    planned: [
      { action: 'create', rowNumber: 1, data: { name: 'Duplicate' } },
      { action: 'create', rowNumber: 2, data: { name: 'Duplicate' } },
    ],
  });
  assert.equal(res.success, false);
  assert.equal(res.created, 0);
  assert.ok(res.errors.length > 0);
  // First insert must have been rolled back with the failing one.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM customers').get().n, 0);
});

test('setTaxUnitDefault: one default per company, previous default cleared', async () => {
  const SQL = await getSql();
  const db = createDb(SQL);
  db.exec(`CREATE TABLE tax_units (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, name TEXT, is_default INTEGER DEFAULT 0
  )`);
  db.prepare('INSERT INTO tax_units (company_id, name, is_default) VALUES (?, ?, ?)').run(1, 'HQ', 1);
  db.prepare('INSERT INTO tax_units (company_id, name, is_default) VALUES (?, ?, ?)').run(1, 'Branch', 0);
  db.prepare('INSERT INTO tax_units (company_id, name, is_default) VALUES (?, ?, ?)').run(2, 'Other Co', 1);

  const units = withTransaction(db, () => setTaxUnitDefault(db, { id: 2, companyId: 1, isDefault: 1 }));
  assert.equal(units.find((u) => u.id === 1).is_default, 0);
  assert.equal(units.find((u) => u.id === 2).is_default, 1);

  const back = withTransaction(db, () => setTaxUnitDefault(db, { id: 1, companyId: 1, isDefault: 1 }));
  assert.equal(back.find((u) => u.id === 1).is_default, 1);
  assert.equal(back.find((u) => u.id === 2).is_default, 0);
  // Another company's default is untouched.
  assert.equal(db.prepare('SELECT is_default FROM tax_units WHERE id = 3').get().is_default, 1);
});

test('tax unit state code: unset stays unset, valid codes stored, out-of-range rejected', async () => {
  const SQL = await getSql();
  const db = createDb(SQL);
  db.exec('CREATE TABLE company (id INTEGER PRIMARY KEY, state_code INTEGER DEFAULT 0)');
  db.exec(`CREATE TABLE tax_units (
    id INTEGER PRIMARY KEY AUTOINCREMENT, company_id INTEGER NOT NULL, name TEXT,
    gstin TEXT DEFAULT '', pan TEXT DEFAULT '', state_code INTEGER, address TEXT DEFAULT '',
    city TEXT DEFAULT '', district TEXT DEFAULT '', state TEXT DEFAULT '', pincode TEXT DEFAULT '',
    is_default INTEGER DEFAULT 0, is_active INTEGER DEFAULT 1, portal_base_url TEXT DEFAULT '',
    portal_auth_mode TEXT DEFAULT '', portal_app_key TEXT DEFAULT '', portal_sandbox INTEGER DEFAULT 1,
    valid_from TEXT DEFAULT '', valid_to TEXT DEFAULT ''
  )`);
  db.prepare('INSERT INTO company (id, state_code) VALUES (?, ?)').run(1, 27);

  // Explicitly empty state stays unset instead of becoming Maharashtra (27).
  const created = createTaxUnit(db, { companyId: 1, data: { name: 'Unset Unit', state_code: '' } });
  assert.equal(created.unit.state_code, null);

  // Omitting the field entirely is the only path that inherits the company state.
  const inherited = createTaxUnit(db, { companyId: 1, data: { name: 'Inherit Unit' } });
  assert.equal(inherited.unit.state_code, 27);

  const keptUnset = updateTaxUnit(db, { id: created.id, data: { name: 'Unset Unit', state_code: '' } });
  assert.equal(keptUnset.unit.state_code, null);

  const stored = updateTaxUnit(db, { id: created.id, data: { state_code: '29' } });
  assert.equal(stored.unit.state_code, 29);

  assert.throws(() => updateTaxUnit(db, { id: created.id, data: { state_code: 120 } }), /between 1 and 99/);
  assert.throws(() => updateTaxUnit(db, { id: created.id, data: { state_code: 0 } }), /between 1 and 99/);
  assert.throws(() => updateTaxUnit(db, { id: created.id, data: { state_code: 'abc' } }), /between 1 and 99/);

  // Omitted on update keeps the unit's stored code.
  const kept = updateTaxUnit(db, { id: created.id, data: { name: 'Still 29' } });
  assert.equal(kept.unit.state_code, 29);

  assert.equal(resolveStateCode(undefined, ''), null);
  assert.equal(resolveStateCode('', 27), null);
  assert.equal(resolveStateCode(undefined, 27), 27);
});

test('normalizeDefaultFlag accepts both isDefault and is_default', () => {  assert.equal(normalizeDefaultFlag({ isDefault: 1 }), 1);
  assert.equal(normalizeDefaultFlag({ is_default: 0 }), 0);
  assert.equal(normalizeDefaultFlag({ isDefault: true }), 1);
  assert.equal(normalizeDefaultFlag({}), null);
});

test('requireCompanyId refuses to guess company 1', () => {
  assert.equal(requireCompanyId('4', 'test'), 4);
  assert.throws(() => requireCompanyId(undefined, 'test'), /companyId is required/);
  assert.throws(() => requireCompanyId(0, 'test'), /companyId is required/);
});

test('checkInterState: empty place of supply defaults to the seller state', () => {
  assert.equal(checkInterState('', '27'), false);
  assert.equal(checkInterState(undefined, '27'), false);
  assert.equal(checkInterState('27', '27'), false);
  assert.equal(checkInterState('29', '27'), true);
  // Neither side known: conservative inter-state fallback is preserved.
  assert.equal(checkInterState('', ''), true);
});

test('parseStatementText normalizes MT940 and CSV lines for import', () => {
  const mt940 = [
    ':20:REF-1',
    ':25:123456',
    ':28C:1',
    ':60F:C260101INR1000,00',
    ':61:2601010101D100,00NTRFREF1',
    ':86:PAYMENT TO VENDOR',
    ':62F:C260101INR900,00',
  ].join('\n');
  const parsedMt = parseStatementText(mt940, 'MT940');
  assert.equal(parsedMt.lines.length, 1);
  assert.equal(parsedMt.lines[0].statement_date, '2026-01-01');
  assert.equal(parsedMt.lines[0].debit, 100);
  assert.equal(parsedMt.lines[0].description, 'PAYMENT TO VENDOR');

  const csv = [
    'Date,Particulars,Withdrawal,Deposit,Balance',
    '2026-02-03,Receipt,0,250,1250',
  ].join('\n');
  const parsedCsv = parseStatementText(csv, 'CSV');
  assert.equal(parsedCsv.lines.length, 1);
  assert.equal(parsedCsv.lines[0].statement_date, '2026-02-03');
  assert.equal(parsedCsv.lines[0].credit, 250);

  const empty = parseStatementText('', 'MT940');
  assert.equal(empty.lines.length, 0);
  assert.ok(empty.errors.length > 0);
});

test('draft service: statutory block and top-level address fields round-trip', () => {
  const companyId = 883;
  const userId = 'audit_statutory';
  draftService.clearDraft(companyId, { userId });

  const statutory = {
    irn: 'IRN-123',
    ack_no: 'ACK-9',
    ack_date: '2026-12-01 10:00:00',
    eway_bill_no: 'EWB-77',
    valid_to: '2026-12-31',
    include_eway_annexure: true,
  };
  const saved = draftService.saveDraft(companyId, {
    customer: { name: 'Stat Co' },
    statutory,
    same_as_bill_from: false,
    dispatch_from_address: 'Plot 7, Pune',
    same_as_bill_to: true,
    ship_to_address: '',
  }, { userId });
  assert.equal(saved.success, true);

  const restored = draftService.getDraft(companyId, { userId });
  assert.ok(restored);
  assert.deepEqual(restored.statutory, statutory);
  assert.equal(restored.same_as_bill_from, false);
  assert.equal(restored.dispatch_from_address, 'Plot 7, Pune');
  assert.equal(restored.same_as_bill_to, true);
  assert.equal(restored.ship_to_address, '');

  draftService.clearDraft(companyId, { userId });
});

test('draft service: clearing a corrupt draft quarantines it and reports the backup path', () => {
  const companyId = 884;
  const userId = 'audit_corrupt_clear';
  draftService.clearDraft(companyId, { userId });
  const filePath = draftService.getDraftPath(companyId, userId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.from('INVOIXDB1_CORRUPTED_BYTES'));

  const discovered = draftService.listDraftsForUser(userId);
  assert.equal(discovered.length, 1);
  assert.equal(discovered[0].companyId, companyId);

  const res = draftService.clearDraft(companyId, { userId });
  assert.equal(res.success, true);
  assert.ok(res.corrupt_backup, 'clear must report where the corrupt draft was moved');
  assert.ok(fs.existsSync(res.corrupt_backup), 'corrupt draft must be preserved, not deleted');
  assert.equal(fs.existsSync(filePath), false);
  fs.rmSync(res.corrupt_backup, { force: true });
});

test('draft service: corrupt draft can be backed up and overwritten; revisions are reserved', () => {
  const companyId = 880;
  const userId = 'audit_user';
  draftService.clearDraft(companyId, { userId });
  const filePath = draftService.getDraftPath(companyId, userId);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, Buffer.from('INVOIXDB1_CORRUPTED_BYTES'));

  const blocked = draftService.saveDraft(companyId, { customer: { name: 'X' } }, { userId });
  assert.equal(blocked.success, false);
  assert.equal(blocked.error, 'EXISTING_DRAFT_CORRUPTED');

  const recovered = draftService.saveDraft(companyId, { customer: { name: 'Recovered' } }, { userId, backupCorrupt: true });
  assert.equal(recovered.success, true);
  assert.ok(recovered.corrupt_backup && fs.existsSync(recovered.corrupt_backup));
  assert.equal(draftService.getDraft(companyId, { userId }).customer.name, 'Recovered');

  // Equal revision is the newest payload for that slot: accepted, not dropped.
  const revCompany = 881;
  const revUser = 'audit_rev';
  draftService.clearDraft(revCompany, { userId: revUser });
  const first = draftService.saveDraft(revCompany, { revision: 7, invoice: { notes: 'first' } }, { userId: revUser });
  assert.equal(first.revision, 7);
  const sameRev = draftService.saveDraft(revCompany, { revision: 7, invoice: { notes: 'newest' } }, { userId: revUser });
  assert.equal(sameRev.success, true);
  assert.equal(sameRev.revision, 8);
  const stale = draftService.saveDraft(revCompany, { revision: 7, invoice: { notes: 'stale' } }, { userId: revUser });
  assert.equal(stale.success, false);
  assert.equal(stale.error, 'STALE_REVISION');
  assert.equal(draftService.getDraft(revCompany, { userId: revUser }).invoice.notes, 'newest');

  draftService.clearDraft(revCompany, { userId: revUser });
  assert.equal(draftService.getDraft(revCompany, { userId: revUser }), null);
});
