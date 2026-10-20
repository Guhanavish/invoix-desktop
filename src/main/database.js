const initSqlJs = require('sql.js');
const path = require('path');
const fs = require('fs');
const { app } = require('electron');

let db = null;
let SQL = null;

class Statement {
  constructor(database, sql) {
    this._db = database;
    this._sql = sql;
  }

  run(...params) {
    try {
      const stmt = this._db.prepare(this._sql);
      stmt.bind(params);
      stmt.step();
      stmt.free();
      const result = this._db.exec("SELECT last_insert_rowid() as id");
      return { lastInsertRowid: result[0]?.values[0]?.[0] || 0, changes: this._db.getRowsModified() };
    } catch (e) {
      throw new Error(`SQL run error: ${e.message}\nSQL: ${this._sql}\nParams: ${JSON.stringify(params)}`);
    }
  }

  get(...params) {
    try {
      const stmt = this._db.prepare(this._sql);
      stmt.bind(params);
      if (stmt.step()) {
        const result = stmt.getAsObject();
        stmt.free();
        return result;
      }
      stmt.free();
      return null;
    } catch (e) {
      throw new Error(`SQL get error: ${e.message}\nSQL: ${this._sql}\nParams: ${JSON.stringify(params)}`);
    }
  }

  all(...params) {
    try {
      const stmt = this._db.prepare(this._sql);
      stmt.bind(params);
      const results = [];
      while (stmt.step()) {
        results.push(stmt.getAsObject());
      }
      stmt.free();
      return results;
    } catch (e) {
      throw new Error(`SQL all error: ${e.message}\nSQL: ${this._sql}\nParams: ${JSON.stringify(params)}`);
    }
  }
}

class Database {
  constructor(sqlDb) {
    this._db = sqlDb;
  }

  prepare(sql) {
    return new Statement(this._db, sql);
  }

  exec(sql) {
    this._db.run(sql);
  }

  getRowsModified() {
    return this._db.getRowsModified();
  }
}

function getDbPath() {
  const userDataPath = app.getPath('userData');
  return path.join(userDataPath, 'einvoice.db');
}

async function initDatabase() {
  SQL = await initSqlJs();
  const dbPath = getDbPath();
  let dbExists = fs.existsSync(dbPath);
  let sqlDb;

  if (dbExists) {
    const buffer = fs.readFileSync(dbPath);
    sqlDb = new SQL.Database(buffer);
  } else {
    sqlDb = new SQL.Database();
  }

  db = new Database(sqlDb);
  sqlDb.run('PRAGMA foreign_keys = ON');

  const { runMigrations, checkSchemaVersion, CURRENT_SCHEMA_VERSION } = require('../../packages/invoix-core/src/accounting/migration');

  if (!dbExists) {
    createTables();
    seedDefaultCompany();
    runMigrations(db);
    saveDatabase();
  } else {
    // Guard against opening a database created by a newer version (D12)
    checkSchemaVersion(db);
    ensureTables();
    runMigrations(db);
    saveDatabase();
  }

  return db;
}

function saveDatabase() {
  const dbPath = getDbPath();
  const data = db._db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(dbPath, buffer);
  try {
    require('./services/sync-service').queueAutoSync('save');
  } catch (e) {
    console.error('Auto-sync hook error:', e.message);
  }
}

function getDatabase() {
  if (!db) {
    throw new Error('Database not initialized');
  }
  return db;
}

function ensureTables() {
  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
  ).all();
  const existingTables = tables.map(t => t.name);

  const neededTables = ['company', 'customers', 'products', 'invoices', 'invoice_items', 'eway_bills', 'ledger_entries'];
  const missing = neededTables.filter(t => !existingTables.includes(t));
  if (missing.length > 0) {
    createTables();
    saveDatabase();
  }
  migrateSchema();
}

function migrateSchema() {
  migrateCompany();
  migrateProducts();
  migrateInvoices();
  migrateLedger();
  migrateAccountingSuite();
}

function migrateLedger() {
  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='ledger_entries'"
  ).all();
  if (tables.length === 0) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS ledger_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL,
        customer_id INTEGER NOT NULL,
        entry_date TEXT NOT NULL,
        particulars TEXT DEFAULT '',
        debit REAL DEFAULT 0,
        credit REAL DEFAULT 0,
        balance REAL DEFAULT 0,
        reference_type TEXT DEFAULT '',
        reference_id INTEGER DEFAULT 0,
        created_at TEXT DEFAULT (datetime('now','localtime'))
      )
    `);
    saveDatabase();
  }
}

function migrateProducts() {
  const cols = db.prepare("PRAGMA table_info(products)").all().map(c => c.name);
  if (!cols.includes('stock_quantity')) {
    try {
      db.exec('ALTER TABLE products ADD COLUMN stock_quantity REAL DEFAULT 0');
    } catch (e) {
      console.error('Migration error adding stock_quantity:', e.message);
    }
  }
}

function migrateCompany() {
  const cols = db.prepare("PRAGMA table_info(company)").all().map(c => c.name);
  const newCols = [
    ['bank_branch', 'TEXT DEFAULT ""'],
    ['pdf_path', 'TEXT DEFAULT ""'],
    ['jurisdiction_text', 'TEXT DEFAULT ""'],
    ['bill_theme', 'TEXT DEFAULT ""'],
  ];
  for (const [name, def] of newCols) {
    if (!cols.includes(name)) {
      try {
        db.exec(`ALTER TABLE company ADD COLUMN ${name} ${def}`);
      } catch (e) {
        console.error(`Migration error adding ${name}:`, e.message);
      }
    }
  }
}

function migrateInvoices() {
  const cols = db.prepare("PRAGMA table_info(invoices)").all().map(c => c.name);
  const newCols = [
    ['company_id', 'INTEGER DEFAULT 1'],
    ['type', "TEXT DEFAULT 'Sales'"],
    ['vehicle_no', 'TEXT DEFAULT ""'],
    ['delivery_note_ref', 'TEXT DEFAULT ""'],
    ['buyers_order_no', 'TEXT DEFAULT ""'],
    ['dispatch_doc_no', 'TEXT DEFAULT ""'],
    ['dispatched_through', 'TEXT DEFAULT ""'],
    ['bill_of_lading_no', 'TEXT DEFAULT ""'],
    ['terms_of_delivery', 'TEXT DEFAULT ""'],
    ['mode_terms_of_payment', 'TEXT DEFAULT ""'],
    ['other_references', 'TEXT DEFAULT ""'],
    ['destination', 'TEXT DEFAULT ""'],
    ['due_date', 'TEXT DEFAULT ""'],
    ['paid_amount', 'REAL DEFAULT 0'],
    ['bill_to_address', 'TEXT DEFAULT ""'],
    ['ship_to_address', 'TEXT DEFAULT ""'],
    ['ack_date', 'TEXT DEFAULT ""'],
    ['signed_invoice', 'TEXT DEFAULT ""'],
    ['signed_qr', 'TEXT DEFAULT ""'],
    ['rcm_cgst_total', 'REAL DEFAULT 0'],
    ['rcm_sgst_total', 'REAL DEFAULT 0'],
    ['rcm_igst_total', 'REAL DEFAULT 0'],
    ['rcm_tax_total', 'REAL DEFAULT 0'],
  ];
  for (const [name, def] of newCols) {
    if (!cols.includes(name)) {
      try {
        db.exec(`ALTER TABLE invoices ADD COLUMN ${name} ${def}`);
      } catch (e) {
        console.error(`Migration error adding ${name}:`, e.message);
      }
    }
  }

  // Migrate invoice_items for RCM tax columns
  try {
    const itemCols = db.prepare("PRAGMA table_info(invoice_items)").all().map(c => c.name);
    const newItemCols = [
      ['rcm_cgst', 'REAL DEFAULT 0'],
      ['rcm_sgst', 'REAL DEFAULT 0'],
      ['rcm_igst', 'REAL DEFAULT 0'],
    ];
    for (const [name, def] of newItemCols) {
      if (!itemCols.includes(name)) {
        db.exec(`ALTER TABLE invoice_items ADD COLUMN ${name} ${def}`);
      }
    }
  } catch (e) {
    console.error('Migration error on invoice_items:', e.message);
  }

  saveDatabase();
}

function createTables() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS company (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL DEFAULT 'My Company',
      gstin TEXT DEFAULT '',
      pan TEXT DEFAULT '',
      address TEXT DEFAULT '',
      city TEXT DEFAULT '',
      state TEXT DEFAULT '',
      state_code INTEGER DEFAULT 0,
      pincode TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      website TEXT DEFAULT '',
      bank_name TEXT DEFAULT '',
      bank_account TEXT DEFAULT '',
      bank_branch TEXT DEFAULT '',
      bank_ifsc TEXT DEFAULT '',
      logo_path TEXT DEFAULT '',
      invoice_prefix TEXT DEFAULT 'INV-',
      invoice_last_number INTEGER DEFAULT 0,
      pdf_path TEXT DEFAULT '',
      bill_theme TEXT DEFAULT ''
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      gstin TEXT DEFAULT '',
      address TEXT DEFAULT '',
      city TEXT DEFAULT '',
      state TEXT DEFAULT '',
      state_code INTEGER DEFAULT 0,
      pincode TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      hsn_code TEXT DEFAULT '',
      unit TEXT DEFAULT 'Nos',
      price REAL DEFAULT 0,
      gst_rate REAL DEFAULT 18,
      cess REAL DEFAULT 0,
      is_service INTEGER DEFAULT 0,
      stock_quantity REAL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT NOT NULL,
      invoice_date TEXT NOT NULL,
      customer_id INTEGER NOT NULL,
      company_id INTEGER DEFAULT 1,
      type TEXT DEFAULT 'Sales',
      place_of_supply TEXT DEFAULT '',
      supply_type TEXT DEFAULT 'B2B',
      sub_total REAL DEFAULT 0,
      discount_total REAL DEFAULT 0,
      cgst_total REAL DEFAULT 0,
      sgst_total REAL DEFAULT 0,
      igst_total REAL DEFAULT 0,
      cess_total REAL DEFAULT 0,
      grand_total REAL DEFAULT 0,
      amount_in_words TEXT DEFAULT '',
      is_reverse_charge INTEGER DEFAULT 0,
      rcm_cgst_total REAL DEFAULT 0,
      rcm_sgst_total REAL DEFAULT 0,
      rcm_igst_total REAL DEFAULT 0,
      rcm_tax_total REAL DEFAULT 0,
      eway_bill_no TEXT DEFAULT '',
      eway_bill_date TEXT DEFAULT '',
      irn TEXT DEFAULT '',
      ack_no TEXT DEFAULT '',
      ack_date TEXT DEFAULT '',
      signed_invoice TEXT DEFAULT '',
      signed_qr TEXT DEFAULT '',
      vehicle_no TEXT DEFAULT '',
      delivery_note_ref TEXT DEFAULT '',
      buyers_order_no TEXT DEFAULT '',
      dispatch_doc_no TEXT DEFAULT '',
      dispatched_through TEXT DEFAULT '',
      bill_of_lading_no TEXT DEFAULT '',
      terms_of_delivery TEXT DEFAULT '',
      mode_terms_of_payment TEXT DEFAULT '',
      other_references TEXT DEFAULT '',
      destination TEXT DEFAULT '',
      due_date TEXT DEFAULT '',
      paid_amount REAL DEFAULT 0,
      notes TEXT DEFAULT '',
      terms TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (customer_id) REFERENCES customers(id)
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS invoice_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL,
      product_id INTEGER,
      description TEXT DEFAULT '',
      hsn_code TEXT DEFAULT '',
      quantity REAL DEFAULT 1,
      unit TEXT DEFAULT 'Nos',
      rate REAL DEFAULT 0,
      discount_percent REAL DEFAULT 0,
      taxable_value REAL DEFAULT 0,
      gst_rate REAL DEFAULT 0,
      cgst REAL DEFAULT 0,
      sgst REAL DEFAULT 0,
      igst REAL DEFAULT 0,
      rcm_cgst REAL DEFAULT 0,
      rcm_sgst REAL DEFAULT 0,
      rcm_igst REAL DEFAULT 0,
      cess REAL DEFAULT 0,
      total REAL DEFAULT 0,
      FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS eway_bills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER,
      eway_bill_no TEXT DEFAULT '',
      eway_bill_date TEXT DEFAULT '',
      valid_from TEXT DEFAULT '',
      valid_to TEXT DEFAULT '',
      part_a_json TEXT DEFAULT '',
      part_b_json TEXT DEFAULT '',
      transporter_name TEXT DEFAULT '',
      transporter_id TEXT DEFAULT '',
      vehicle_no TEXT DEFAULT '',
      distance INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (invoice_id) REFERENCES invoices(id)
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS ledger_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      customer_id INTEGER NOT NULL,
      entry_date TEXT NOT NULL,
      particulars TEXT DEFAULT '',
      debit REAL DEFAULT 0,
      credit REAL DEFAULT 0,
      balance REAL DEFAULT 0,
      reference_type TEXT DEFAULT '',
      reference_id INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (company_id) REFERENCES company(id),
      FOREIGN KEY (customer_id) REFERENCES customers(id)
    );
  `);
}

function migrateAccountingSuite() {
  // 1. Accounting Masters
  db.exec(`
    CREATE TABLE IF NOT EXISTS ledger_groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      parent_id INTEGER DEFAULT 0,
      is_system INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS ledgers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      group_id INTEGER NOT NULL,
      is_group INTEGER DEFAULT 0,
      kind TEXT DEFAULT 'GENERAL',
      party_id INTEGER DEFAULT 0,
      opening_balance REAL DEFAULT 0,
      opening_date TEXT DEFAULT '',
      is_system INTEGER DEFAULT 0,
      currency_code TEXT DEFAULT 'INR',
      FOREIGN KEY (company_id) REFERENCES company(id)
    );

    CREATE TABLE IF NOT EXISTS cost_centres (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      code TEXT DEFAULT '',
      parent_id INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      ledger_id INTEGER DEFAULT 0,
      date_of_joining TEXT DEFAULT '',
      date_of_exit TEXT DEFAULT '',
      pan TEXT DEFAULT '',
      aadhaar_last4 TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      is_active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS capital_ledgers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      ledger_id INTEGER DEFAULT 0,
      asset_type TEXT DEFAULT '',
      acquisition_date TEXT DEFAULT '',
      acquisition_value REAL DEFAULT 0,
      depreciation_method TEXT DEFAULT 'SL',
      useful_life_months INTEGER DEFAULT 0,
      salvage_value REAL DEFAULT 0,
      is_active INTEGER DEFAULT 1
    );
  `);

  // 2. Voucher Engine
  db.exec(`
    CREATE TABLE IF NOT EXISTS voucher_types (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      internal_key TEXT NOT NULL,
      numbering_style TEXT DEFAULT 'AUTO',
      numbering_prefix TEXT DEFAULT '',
      numbering_suffix TEXT DEFAULT '',
      next_number INTEGER DEFAULT 0,
      affects_stock INTEGER DEFAULT 0,
      affects_gst INTEGER DEFAULT 0,
      affects_cash_bank INTEGER DEFAULT 0,
      requires_party INTEGER DEFAULT 1,
      requires_items INTEGER DEFAULT 1,
      requires_amount_in_words INTEGER DEFAULT 0,
      is_positive INTEGER DEFAULT 1,
      is_active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS vouchers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      voucher_type_id INTEGER NOT NULL,
      voucher_no TEXT NOT NULL,
      voucher_date TEXT NOT NULL,
      party_id INTEGER DEFAULT 0,
      tax_unit_id INTEGER DEFAULT 0,
      place_of_supply_code TEXT DEFAULT '',
      narration TEXT DEFAULT '',
      reference_no TEXT DEFAULT '',
      reference_date TEXT DEFAULT '',
      sub_total REAL DEFAULT 0,
      discount_total REAL DEFAULT 0,
      cgst_total REAL DEFAULT 0,
      sgst_total REAL DEFAULT 0,
      igst_total REAL DEFAULT 0,
      cess_total REAL DEFAULT 0,
      tds_total REAL DEFAULT 0,
      tcs_total REAL DEFAULT 0,
      rcm_tax_total REAL DEFAULT 0,
      grand_total REAL DEFAULT 0,
      amount_in_words TEXT DEFAULT '',
      is_posted INTEGER DEFAULT 1,
      is_cancelled INTEGER DEFAULT 0,
      cancels_voucher_id INTEGER DEFAULT 0,
      narration_index INTEGER DEFAULT 0,
      notes TEXT DEFAULT '',
      terms TEXT DEFAULT '',
      source TEXT DEFAULT 'DESKTOP',
      created_at TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (company_id) REFERENCES company(id)
    );

    CREATE TABLE IF NOT EXISTS voucher_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      voucher_id INTEGER NOT NULL,
      line_no INTEGER DEFAULT 1,
      item_id INTEGER DEFAULT 0,
      ledger_id INTEGER DEFAULT 0,
      cost_centre_id INTEGER DEFAULT 0,
      description TEXT DEFAULT '',
      hsn_code TEXT DEFAULT '',
      uqc TEXT DEFAULT '',
      godown_id INTEGER DEFAULT 0,
      batch_id INTEGER DEFAULT 0,
      quantity REAL DEFAULT 0,
      unit TEXT DEFAULT '',
      rate REAL DEFAULT 0,
      discount_percent REAL DEFAULT 0,
      taxable_value REAL DEFAULT 0,
      gst_rate REAL DEFAULT 0,
      cess_rate REAL DEFAULT 0,
      cgst REAL DEFAULT 0,
      sgst REAL DEFAULT 0,
      igst REAL DEFAULT 0,
      rcm_cgst REAL DEFAULT 0,
      rcm_sgst REAL DEFAULT 0,
      rcm_igst REAL DEFAULT 0,
      cess REAL DEFAULT 0,
      tds_amount REAL DEFAULT 0,
      tcs_amount REAL DEFAULT 0,
      total REAL DEFAULT 0,
      FOREIGN KEY (voucher_id) REFERENCES vouchers(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS voucher_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      voucher_id INTEGER NOT NULL,
      voucher_item_id INTEGER DEFAULT 0,
      ledger_id INTEGER NOT NULL,
      cost_centre_id INTEGER DEFAULT 0,
      party_id INTEGER DEFAULT 0,
      entry_date TEXT NOT NULL,
      narration TEXT DEFAULT '',
      debit REAL DEFAULT 0,
      credit REAL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (voucher_id) REFERENCES vouchers(id) ON DELETE CASCADE
    );
  `);

  // 3. Settlements, Banking, Reconciliation
  db.exec(`
    CREATE TABLE IF NOT EXISTS settlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      voucher_id INTEGER NOT NULL,
      party_id INTEGER DEFAULT 0,
      invoice_id INTEGER DEFAULT 0,
      amount REAL DEFAULT 0,
      mode TEXT DEFAULT 'CASH',
      cheque_no TEXT DEFAULT '',
      cheque_date TEXT DEFAULT '',
      bank_name TEXT DEFAULT '',
      bank_branch TEXT DEFAULT '',
      is_pdc INTEGER DEFAULT 0,
      pdc_due_date TEXT DEFAULT '',
      pdc_cleared_date TEXT DEFAULT '',
      pdc_status TEXT DEFAULT 'PENDING',
      reconciled INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS bank_accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      ledger_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      bank_name TEXT DEFAULT '',
      account_no TEXT DEFAULT '',
      ifsc TEXT DEFAULT '',
      swift_code TEXT DEFAULT '',
      opening_balance REAL DEFAULT 0,
      opening_date TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS bank_statement_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      bank_account_id INTEGER NOT NULL,
      statement_date TEXT NOT NULL,
      value_date TEXT DEFAULT '',
      description TEXT DEFAULT '',
      reference TEXT DEFAULT '',
      debit REAL DEFAULT 0,
      credit REAL DEFAULT 0,
      balance REAL DEFAULT 0,
      source TEXT DEFAULT 'MT940',
      external_id TEXT DEFAULT '',
      matched_voucher_id INTEGER DEFAULT 0,
      match_status TEXT DEFAULT 'UNMATCHED',
      match_score REAL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS bank_reconciliations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      bank_account_id INTEGER NOT NULL,
      period_from TEXT NOT NULL,
      period_to TEXT NOT NULL,
      statement_opening REAL DEFAULT 0,
      statement_closing REAL DEFAULT 0,
      book_opening REAL DEFAULT 0,
      book_closing REAL DEFAULT 0,
      difference REAL DEFAULT 0,
      status TEXT DEFAULT 'IN_PROGRESS',
      reconciled_by TEXT DEFAULT '',
      reconciled_at TEXT DEFAULT ''
    );
  `);

  // 4. GST, Tax Units, Statutory
  db.exec(`
    CREATE TABLE IF NOT EXISTS tax_units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      gstin TEXT DEFAULT '',
      pan TEXT DEFAULT '',
      state_code INTEGER DEFAULT 0,
      registration_type TEXT DEFAULT 'REGULAR',
      is_sez INTEGER DEFAULT 0,
      applicability_from TEXT DEFAULT '',
      applicability_to TEXT DEFAULT '',
      is_default INTEGER DEFAULT 0,
      cmp_device_no TEXT DEFAULT '',
      is_active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS tax_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      tax_type TEXT NOT NULL,
      rate REAL NOT NULL,
      cess_rate REAL DEFAULT 0,
      hsn_code TEXT DEFAULT '',
      uqc TEXT DEFAULT '',
      effective_from TEXT NOT NULL,
      effective_to TEXT DEFAULT '',
      is_active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS tds_tcs_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      section TEXT NOT NULL,
      nature_code TEXT DEFAULT '',
      nature_name TEXT DEFAULT '',
      rate REAL NOT NULL,
      threshold REAL DEFAULT 0,
      is_annual_threshold INTEGER DEFAULT 0,
      payer_is_deductee INTEGER DEFAULT 1,
      effective_from TEXT NOT NULL,
      effective_to TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS statutory_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      voucher_id INTEGER NOT NULL,
      voucher_item_id INTEGER DEFAULT 0,
      kind TEXT NOT NULL,
      rate_id INTEGER DEFAULT 0,
      section TEXT DEFAULT '',
      nature_code TEXT DEFAULT '',
      taxable_amount REAL DEFAULT 0,
      deducted_amount REAL DEFAULT 0,
      round_off REAL DEFAULT 0,
      deposit_date TEXT DEFAULT '',
      challan_no TEXT DEFAULT '',
      period TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS excise_heads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      ledger_id INTEGER DEFAULT 0,
      valuation_method TEXT DEFAULT 'BASED_ON_PURCHASE',
      rate REAL DEFAULT 0,
      cess_rate REAL DEFAULT 0,
      effective_from TEXT DEFAULT '',
      effective_to TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS payroll_heads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      code TEXT DEFAULT '',
      ledger_id INTEGER DEFAULT 0,
      is_deduction INTEGER DEFAULT 0,
      is_tds_applicable INTEGER DEFAULT 0,
      tds_section TEXT DEFAULT '',
      pf_eligible INTEGER DEFAULT 0,
      esi_eligible INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1
    );
  `);

  // 5. Inventory
  db.exec(`
    CREATE TABLE IF NOT EXISTS godowns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      location TEXT DEFAULT '',
      is_default INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS batches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      item_id INTEGER NOT NULL,
      batch_no TEXT NOT NULL,
      manufacturing_date TEXT DEFAULT '',
      expiry_date TEXT DEFAULT '',
      opened_date TEXT DEFAULT '',
      opening_qty REAL DEFAULT 0,
      qty_in_hand REAL DEFAULT 0,
      valuation_rate REAL DEFAULT 0,
      is_active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS stock_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      voucher_id INTEGER NOT NULL,
      voucher_item_id INTEGER DEFAULT 0,
      item_id INTEGER NOT NULL,
      godown_id INTEGER DEFAULT 0,
      batch_id INTEGER DEFAULT 0,
      entry_date TEXT NOT NULL,
      in_qty REAL DEFAULT 0,
      out_qty REAL DEFAULT 0,
      in_value REAL DEFAULT 0,
      out_value REAL DEFAULT 0,
      balance_qty REAL DEFAULT 0,
      balance_value REAL DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
  `);

  // 6. Migration, Sync, Platform & Audit
  db.exec(`
    CREATE TABLE IF NOT EXISTS import_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      source TEXT NOT NULL,
      status TEXT DEFAULT 'PENDING',
      total_rows INTEGER DEFAULT 0,
      processed_rows INTEGER DEFAULT 0,
      created_rows INTEGER DEFAULT 0,
      updated_rows INTEGER DEFAULT 0,
      skipped_rows INTEGER DEFAULT 0,
      error_count INTEGER DEFAULT 0,
      errors_json TEXT DEFAULT '[]',
      started_at TEXT DEFAULT '',
      finished_at TEXT DEFAULT '',
      summary_json TEXT DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS import_row_errors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      row_no INTEGER DEFAULT 0,
      entity TEXT DEFAULT '',
      key TEXT DEFAULT '',
      message TEXT DEFAULT '',
      severity TEXT DEFAULT 'ERROR'
    );

    CREATE TABLE IF NOT EXISTS op_log (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      entity TEXT NOT NULL,
      entity_id INTEGER DEFAULT 0,
      op TEXT NOT NULL,
      payload_json TEXT DEFAULT '',
      rule_digest TEXT DEFAULT '',
      ts TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS sync_state (
      company_id INTEGER PRIMARY KEY,
      last_pushed_seq INTEGER DEFAULT 0,
      last_pulled_seq INTEGER DEFAULT 0,
      last_pushed_at TEXT DEFAULT '',
      last_pulled_at TEXT DEFAULT '',
      rule_digest TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS print_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      voucher_type_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      is_default INTEGER DEFAULT 0,
      theme_json TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      user_id TEXT DEFAULT '',
      entity TEXT NOT NULL,
      entity_id INTEGER DEFAULT 0,
      action TEXT NOT NULL,
      field TEXT DEFAULT '',
      old_value TEXT DEFAULT '',
      new_value TEXT DEFAULT '',
      reason TEXT DEFAULT '',
      ts TEXT DEFAULT (datetime('now','localtime'))
    );
  `);

  seedAccountingMasters();
}

function seedAccountingMasters() {
  const companies = db.prepare('SELECT id, name, gstin, pan, state_code, invoice_prefix, invoice_last_number FROM company').all();

  for (const comp of companies) {
    const companyId = comp.id;

    // 1. Seed Ledger Groups
    const groupCount = db.prepare('SELECT COUNT(*) as cnt FROM ledger_groups WHERE company_id = ?').get(companyId);
    if (!groupCount || groupCount.cnt === 0) {
      const groupsData = [
        { code: 'ASSET', name: 'Assets', parent_code: null },
        { code: 'CURR_ASSET', name: 'Current Assets', parent_code: 'ASSET' },
        { code: 'DEBTORS', name: 'Sundry Debtors', parent_code: 'CURR_ASSET' },
        { code: 'CASH', name: 'Cash-in-Hand', parent_code: 'CURR_ASSET' },
        { code: 'BANK', name: 'Bank Accounts', parent_code: 'CURR_ASSET' },
        { code: 'STOCK', name: 'Stock-in-Hand', parent_code: 'CURR_ASSET' },
        { code: 'LOANS_ADV', name: 'Loans & Advances (Asset)', parent_code: 'CURR_ASSET' },
        { code: 'FIXED_ASSET', name: 'Fixed Assets', parent_code: 'ASSET' },
        { code: 'INVESTMENT', name: 'Investments', parent_code: 'ASSET' },
        { code: 'LIAB', name: 'Liabilities', parent_code: null },
        { code: 'CURR_LIAB', name: 'Current Liabilities', parent_code: 'LIAB' },
        { code: 'CREDITORS', name: 'Sundry Creditors', parent_code: 'CURR_LIAB' },
        { code: 'DUTIES_TAXES', name: 'Duties & Taxes', parent_code: 'CURR_LIAB' },
        { code: 'PROVISIONS', name: 'Provisions', parent_code: 'CURR_LIAB' },
        { code: 'LOANS_LIAB', name: 'Loans (Liability)', parent_code: 'LIAB' },
        { code: 'EQUITY', name: 'Equity / Capital', parent_code: null },
        { code: 'CAPITAL', name: 'Capital Account', parent_code: 'EQUITY' },
        { code: 'RESERVES', name: 'Reserves & Surplus', parent_code: 'EQUITY' },
        { code: 'REVENUE', name: 'Revenue / Income', parent_code: null },
        { code: 'SALES_ACC', name: 'Sales Accounts', parent_code: 'REVENUE' },
        { code: 'DIRECT_INC', name: 'Direct Incomes', parent_code: 'REVENUE' },
        { code: 'INDIRECT_INC', name: 'Indirect Incomes', parent_code: 'REVENUE' },
        { code: 'EXPENSE', name: 'Expenses', parent_code: null },
        { code: 'PURCHASE_ACC', name: 'Purchase Accounts', parent_code: 'EXPENSE' },
        { code: 'DIRECT_EXP', name: 'Direct Expenses', parent_code: 'EXPENSE' },
        { code: 'INDIRECT_EXP', name: 'Indirect Expenses', parent_code: 'EXPENSE' },
      ];

      const codeToId = {};
      for (const g of groupsData) {
        const parentId = g.parent_code ? (codeToId[g.parent_code] || 0) : 0;
        const res = db.prepare(`
          INSERT INTO ledger_groups (company_id, code, name, parent_id, is_system)
          VALUES (?, ?, ?, ?, 1)
        `).run(companyId, g.code, g.name, parentId);
        codeToId[g.code] = res.lastInsertRowid;
      }

      // Seed core system ledgers
      const cashGroup = codeToId['CASH'] || 1;
      const bankGroup = codeToId['BANK'] || 1;
      const salesGroup = codeToId['SALES_ACC'] || 1;
      const purchaseGroup = codeToId['PURCHASE_ACC'] || 1;
      const taxGroup = codeToId['DUTIES_TAXES'] || 1;

      const systemLedgers = [
        { name: 'Cash', group_id: cashGroup, kind: 'CASH' },
        { name: 'Bank Account', group_id: bankGroup, kind: 'BANK' },
        { name: 'Sales Account', group_id: salesGroup, kind: 'GENERAL' },
        { name: 'Purchase Account', group_id: purchaseGroup, kind: 'GENERAL' },
        { name: 'Output CGST', group_id: taxGroup, kind: 'GENERAL' },
        { name: 'Output SGST', group_id: taxGroup, kind: 'GENERAL' },
        { name: 'Output IGST', group_id: taxGroup, kind: 'GENERAL' },
        { name: 'Output Cess', group_id: taxGroup, kind: 'GENERAL' },
        { name: 'Input CGST', group_id: taxGroup, kind: 'GENERAL' },
        { name: 'Input SGST', group_id: taxGroup, kind: 'GENERAL' },
        { name: 'Input IGST', group_id: taxGroup, kind: 'GENERAL' },
        { name: 'Input Cess', group_id: taxGroup, kind: 'GENERAL' },
      ];

      for (const sl of systemLedgers) {
        db.prepare(`
          INSERT INTO ledgers (company_id, name, group_id, is_group, kind, is_system)
          VALUES (?, ?, ?, 0, ?, 1)
        `).run(companyId, sl.name, sl.group_id, sl.kind);
      }
    }

    // 2. Seed Voucher Types
    const vtCount = db.prepare('SELECT COUNT(*) as cnt FROM voucher_types WHERE company_id = ?').get(companyId);
    if (!vtCount || vtCount.cnt === 0) {
      const vTypes = [
        { name: 'Sales', internal_key: 'SALES', prefix: comp.invoice_prefix || 'INV-', nextNum: comp.invoice_last_number || 0, stock: 1, gst: 1, cb: 0, party: 1, items: 1, pos: 1 },
        { name: 'Purchase', internal_key: 'PURCHASE', prefix: 'PUR-', nextNum: 0, stock: 1, gst: 1, cb: 0, party: 1, items: 1, pos: 0 },
        { name: 'Receipt', internal_key: 'RECEIPT', prefix: 'REC-', nextNum: 0, stock: 0, gst: 0, cb: 1, party: 1, items: 0, pos: 0 },
        { name: 'Payment', internal_key: 'PAYMENT', prefix: 'PAY-', nextNum: 0, stock: 0, gst: 0, cb: 1, party: 1, items: 0, pos: 1 },
        { name: 'Contra', internal_key: 'CONTRA', prefix: 'CON-', nextNum: 0, stock: 0, gst: 0, cb: 1, party: 0, items: 0, pos: 1 },
        { name: 'Journal', internal_key: 'JOURNAL', prefix: 'JRN-', nextNum: 0, stock: 0, gst: 0, cb: 0, party: 0, items: 0, pos: 1 },
        { name: 'Debit Note', internal_key: 'DEBIT_NOTE', prefix: 'DN-', nextNum: 0, stock: 1, gst: 1, cb: 0, party: 1, items: 1, pos: 1 },
        { name: 'Credit Note', internal_key: 'CREDIT_NOTE', prefix: 'CN-', nextNum: 0, stock: 1, gst: 1, cb: 0, party: 1, items: 1, pos: 0 },
        { name: 'Sales Order', internal_key: 'SALES_ORDER', prefix: 'SO-', nextNum: 0, stock: 0, gst: 0, cb: 0, party: 1, items: 1, pos: 1 },
        { name: 'Purchase Order', internal_key: 'PURCHASE_ORDER', prefix: 'PO-', nextNum: 0, stock: 0, gst: 0, cb: 0, party: 1, items: 1, pos: 0 },
        { name: 'Delivery Note', internal_key: 'DELIVERY_NOTE', prefix: 'DN-CH-', nextNum: 0, stock: 1, gst: 0, cb: 0, party: 1, items: 1, pos: 1 },
        { name: 'Receipt Note', internal_key: 'RECEIPT_NOTE', prefix: 'RN-CH-', nextNum: 0, stock: 1, gst: 0, cb: 0, party: 1, items: 1, pos: 0 },
        { name: 'Job Material In', internal_key: 'JOB_MATERIAL_IN', prefix: 'JMI-', nextNum: 0, stock: 1, gst: 0, cb: 0, party: 1, items: 1, pos: 0 },
        { name: 'Job Material Out', internal_key: 'JOB_MATERIAL_OUT', prefix: 'JMO-', nextNum: 0, stock: 1, gst: 0, cb: 0, party: 1, items: 1, pos: 1 },
        { name: 'Physical Stock', internal_key: 'PHYSICAL_STOCK', prefix: 'PS-', nextNum: 0, stock: 1, gst: 0, cb: 0, party: 0, items: 1, pos: 1 },
        { name: 'Stock Journal', internal_key: 'STOCK_JOURNAL', prefix: 'SJ-', nextNum: 0, stock: 1, gst: 0, cb: 0, party: 0, items: 1, pos: 1 },
        { name: 'Payroll', internal_key: 'PAYROLL', prefix: 'PAYR-', nextNum: 0, stock: 0, gst: 0, cb: 1, party: 0, items: 1, pos: 1 },
        { name: 'POS', internal_key: 'POS', prefix: 'POS-', nextNum: 0, stock: 1, gst: 1, cb: 1, party: 1, items: 1, pos: 1 },
        { name: 'Reversing Journal', internal_key: 'REVERSING_JOURNAL', prefix: 'REV-', nextNum: 0, stock: 0, gst: 0, cb: 0, party: 0, items: 0, pos: 1 },
        { name: 'Memorandum', internal_key: 'MEMORANDUM', prefix: 'MEMO-', nextNum: 0, stock: 0, gst: 0, cb: 0, party: 0, items: 0, pos: 1 },
      ];

      for (const vt of vTypes) {
        db.prepare(`
          INSERT INTO voucher_types (
            company_id, name, internal_key, numbering_style, numbering_prefix,
            next_number, affects_stock, affects_gst, affects_cash_bank,
            requires_party, requires_items, is_positive, is_active
          ) VALUES (?, ?, ?, 'AUTO', ?, ?, ?, ?, ?, ?, ?, ?, 1)
        `).run(companyId, vt.name, vt.internal_key, vt.prefix, vt.nextNum, vt.stock, vt.gst, vt.cb, vt.party, vt.items, vt.pos);
      }
    }

    // 3. Seed Default Godown
    const godownCount = db.prepare('SELECT COUNT(*) as cnt FROM godowns WHERE company_id = ?').get(companyId);
    if (!godownCount || godownCount.cnt === 0) {
      db.prepare(`
        INSERT INTO godowns (company_id, name, location, is_default, is_active)
        VALUES (?, 'Main Location', 'Primary Godown', 1, 1)
      `).run(companyId);
    }

    // 4. Seed Default Tax Unit
    const taxUnitCount = db.prepare('SELECT COUNT(*) as cnt FROM tax_units WHERE company_id = ?').get(companyId);
    if (!taxUnitCount || taxUnitCount.cnt === 0) {
      db.prepare(`
        INSERT INTO tax_units (company_id, name, gstin, pan, state_code, is_default, is_active)
        VALUES (?, ?, ?, ?, ?, 1, 1)
      `).run(
        companyId,
        comp.name || 'Head Office',
        comp.gstin || '',
        comp.pan || '',
        comp.state_code || 0
      );
    }

    // 4b. Seed Default Print Templates (§5.5)
    const ptCount = db.prepare('SELECT COUNT(*) as cnt FROM print_templates WHERE company_id = ?').get(companyId);
    if (!ptCount || ptCount.cnt === 0) {
      const vts = db.prepare('SELECT id, internal_key, name FROM voucher_types WHERE company_id = ?').all(companyId);
      const defaultTheme = {
        version: 1,
        accent: '#c85a17',
        headerStyle: 'standard',
        paper: 'A4',
        show_qr_code: 1,
        show_signatory: 1,
        copies: [
          { name: 'Original for Recipient', sections: ['header', 'details', 'items', 'tax', 'totals', 'signatory'] },
          { name: 'Duplicate for Transporter', sections: ['header', 'details', 'items', 'totals'] }
        ],
        sections: ['header', 'details', 'items', 'tax', 'totals', 'notes', 'signatory']
      };
      const themeJson = JSON.stringify(defaultTheme);
      for (const vt of vts) {
        db.prepare(`
          INSERT INTO print_templates (company_id, voucher_type_id, name, is_default, theme_json)
          VALUES (?, ?, ?, 1, ?)
        `).run(companyId, vt.id, `${vt.name} Default Template`, themeJson);
      }
    }
  }

  saveDatabase();
}

function seedDefaultCompany() {
  const count = db.prepare('SELECT COUNT(*) as cnt FROM company').get();
  if (count.cnt === 0) {
    db.prepare("INSERT INTO company (name) VALUES ('My Company')").run();
  }
}

function closeDatabase() {
  if (db) {
    saveDatabase();
    db._db.close();
    db = null;
  }
}

module.exports = { initDatabase, getDatabase, closeDatabase, saveDatabase };
