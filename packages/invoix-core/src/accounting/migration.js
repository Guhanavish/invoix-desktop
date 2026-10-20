'use strict';

const CURRENT_SCHEMA_VERSION = 2;

/**
 * Checks database schema version.
 * If the database was created by a newer version of Invoix, throws a clear Error.
 *
 * @param {object} db - Database wrapper with prepare(), exec(), run()
 * @returns {number} current version
 */
function checkSchemaVersion(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS db_schema_version (
      id INTEGER PRIMARY KEY CHECK(id = 1),
      version INTEGER NOT NULL,
      applied_at TEXT DEFAULT (datetime('now','localtime'))
    );
  `);

  const row = db.prepare('SELECT version FROM db_schema_version WHERE id = 1').get();
  if (row && row.version > CURRENT_SCHEMA_VERSION) {
    throw new Error('This database was created by a newer version of Invoix. Upgrade the app.');
  }
  return row ? row.version : 0;
}

/**
 * Executes all additive schema migrations up to CURRENT_SCHEMA_VERSION.
 * Guarantees idempotency and preserves exact figures.
 *
 * @param {object} db
 * @returns {{ version: number, migrated: boolean }}
 */
function runMigrations(db) {
  const version = checkSchemaVersion(db);

  if (version >= CURRENT_SCHEMA_VERSION) {
    return { version, migrated: false };
  }

  // 1. Legacy table columns
  migrateLegacyColumns(db);

  // 2. Accounting suite core tables
  createAccountingTables(db);

  // 3. Statutory columns & tables
  migrateStatutoryAndJobs(db);

  // 4. Performance Indexes
  createPerformanceIndexes(db);

  // 5. Seed accounting masters (groups, ledgers, 20 voucher types, godown, tax unit)
  seedAccountingMasters(db);

  // 6. Backfill legacy invoices into vouchers and voucher_entries
  backfillLegacyInvoices(db);

  // 7. Record current schema version
  db.prepare(`
    INSERT INTO db_schema_version (id, version, applied_at)
    VALUES (1, ?, datetime('now','localtime'))
    ON CONFLICT(id) DO UPDATE SET version = excluded.version, applied_at = excluded.applied_at
  `).run(CURRENT_SCHEMA_VERSION);

  return { version: CURRENT_SCHEMA_VERSION, migrated: true };
}

function migrateLegacyColumns(db) {
  // company columns
  const compCols = getTableColumns(db, 'company');
  const newCompCols = [
    ['bank_branch', 'TEXT DEFAULT ""'],
    ['pdf_path', 'TEXT DEFAULT ""'],
    ['jurisdiction_text', 'TEXT DEFAULT ""'],
    ['bill_theme', 'TEXT DEFAULT ""'],
  ];
  for (const [name, def] of newCompCols) {
    if (!compCols.includes(name)) {
      db.exec(`ALTER TABLE company ADD COLUMN ${name} ${def}`);
    }
  }

  // products columns
  const prodCols = getTableColumns(db, 'products');
  if (!prodCols.includes('stock_quantity')) {
    db.exec('ALTER TABLE products ADD COLUMN stock_quantity REAL DEFAULT 0');
  }
  if (!prodCols.includes('reorder_level')) {
    db.exec('ALTER TABLE products ADD COLUMN reorder_level REAL DEFAULT 0');
  }

  // invoices columns
  const invCols = getTableColumns(db, 'invoices');
  const newInvCols = [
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
  for (const [name, def] of newInvCols) {
    if (!invCols.includes(name)) {
      db.exec(`ALTER TABLE invoices ADD COLUMN ${name} ${def}`);
    }
  }

  // invoice_items columns
  const itemCols = getTableColumns(db, 'invoice_items');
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

  // Clean any fabricated statutory identifiers in legacy invoices
  // A real IRN is strictly issued by portal; empty if not registered
  db.exec(`
    UPDATE invoices
    SET irn = '', eway_bill_no = '', ack_no = ''
    WHERE irn LIKE 'LOCAL-%' OR eway_bill_no LIKE 'LOCAL-%';
  `);
}

function createAccountingTables(db) {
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
      code TEXT DEFAULT '',
      group_id INTEGER NOT NULL,
      is_group INTEGER DEFAULT 0,
      kind TEXT DEFAULT 'GENERAL',
      party_id INTEGER DEFAULT 0,
      opening_balance REAL DEFAULT 0,
      opening_type TEXT DEFAULT 'Dr',
      is_system INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      tax_rate REAL DEFAULT 0,
      hsn_sac TEXT DEFAULT '',
      state_code INTEGER DEFAULT 0,
      gstin TEXT DEFAULT '',
      pan TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS tax_units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      gstin TEXT DEFAULT '',
      pan TEXT DEFAULT '',
      state_code INTEGER DEFAULT 0,
      address TEXT DEFAULT '',
      is_default INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      portal_base_url TEXT DEFAULT '',
      portal_auth_mode TEXT DEFAULT '',
      portal_app_key TEXT DEFAULT '',
      portal_sandbox INTEGER DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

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
      einvoice_status TEXT DEFAULT 'NOT_APPLICABLE',
      einvoice_irn TEXT DEFAULT '',
      einvoice_ack_no TEXT DEFAULT '',
      einvoice_ack_date TEXT DEFAULT '',
      einvoice_qr_text TEXT DEFAULT '',
      einvoice_error TEXT DEFAULT '',
      eway_bill_status TEXT DEFAULT 'NOT_APPLICABLE',
      eway_bill_no TEXT DEFAULT '',
      eway_bill_valid_from TEXT DEFAULT '',
      eway_bill_valid_to TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime'))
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
      matched INTEGER DEFAULT 0,
      matched_settlement_id INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS bank_reconciliations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      bank_account_id INTEGER NOT NULL,
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      statement_balance REAL DEFAULT 0,
      book_balance REAL DEFAULT 0,
      reconciled_balance REAL DEFAULT 0,
      status TEXT DEFAULT 'OPEN',
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS cost_centres (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      code TEXT DEFAULT '',
      parent_id INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS capital_ledgers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      ledger_id INTEGER NOT NULL,
      partner_name TEXT NOT NULL,
      profit_sharing_ratio REAL DEFAULT 0,
      opening_capital REAL DEFAULT 0,
      current_capital REAL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      code TEXT DEFAULT '',
      pan TEXT DEFAULT '',
      pf_no TEXT DEFAULT '',
      esi_no TEXT DEFAULT '',
      bank_account TEXT DEFAULT '',
      bank_ifsc TEXT DEFAULT '',
      basic_salary REAL DEFAULT 0,
      is_active INTEGER DEFAULT 1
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

    CREATE TABLE IF NOT EXISTS excise_heads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      commodity_code TEXT NOT NULL,
      description TEXT DEFAULT '',
      tariff_rate REAL DEFAULT 0,
      cess_rate REAL DEFAULT 0,
      is_active INTEGER DEFAULT 1
    );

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

    CREATE TABLE IF NOT EXISTS statutory_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      voucher_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      section TEXT DEFAULT '',
      taxable_amount REAL DEFAULT 0,
      tax_rate REAL DEFAULT 0,
      tax_amount REAL DEFAULT 0,
      challan_no TEXT DEFAULT '',
      challan_date TEXT DEFAULT '',
      bsr_code TEXT DEFAULT '',
      period TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS tax_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      regime TEXT NOT NULL,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      rate REAL NOT NULL,
      cgst REAL DEFAULT 0,
      sgst REAL DEFAULT 0,
      igst REAL DEFAULT 0,
      cess REAL DEFAULT 0,
      effective_from TEXT NOT NULL,
      effective_to TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS tds_tcs_rates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      section TEXT NOT NULL,
      nature TEXT NOT NULL,
      rate REAL NOT NULL,
      threshold REAL DEFAULT 0,
      effective_from TEXT NOT NULL
    );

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
}

function migrateStatutoryAndJobs(db) {
  // Statutory and Job execution tables (§5.3 and §8)
  db.exec(`
    CREATE TABLE IF NOT EXISTS statutory_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      voucher_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      local_ref TEXT NOT NULL,
      status TEXT DEFAULT 'QUEUED',
      attempts INTEGER DEFAULT 0,
      last_error TEXT DEFAULT '',
      portal_response_json TEXT DEFAULT '',
      irn TEXT DEFAULT '',
      ack_no TEXT DEFAULT '',
      ack_date TEXT DEFAULT '',
      ewb_no TEXT DEFAULT '',
      valid_from TEXT DEFAULT '',
      valid_to TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime')),
      finished_at TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS statutory_portal_calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id INTEGER NOT NULL,
      ts TEXT DEFAULT (datetime('now','localtime')),
      direction TEXT DEFAULT 'OUT',
      method TEXT DEFAULT '',
      url TEXT DEFAULT '',
      request_body TEXT DEFAULT '',
      response_body TEXT DEFAULT '',
      http_status INTEGER DEFAULT 0,
      duration_ms INTEGER DEFAULT 0,
      error TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      dedupe_key TEXT DEFAULT '',
      status TEXT DEFAULT 'QUEUED',
      attempts INTEGER DEFAULT 0,
      max_attempts INTEGER DEFAULT 3,
      last_error TEXT DEFAULT '',
      created_at TEXT DEFAULT (datetime('now','localtime')),
      updated_at TEXT DEFAULT (datetime('now','localtime')),
      finished_at TEXT DEFAULT ''
    );
  `);

  // Column additions on vouchers
  const vCols = getTableColumns(db, 'vouchers');
  const newVCols = [
    ['einvoice_status', "TEXT DEFAULT 'NOT_APPLICABLE'"],
    ['einvoice_irn', 'TEXT DEFAULT ""'],
    ['einvoice_ack_no', 'TEXT DEFAULT ""'],
    ['einvoice_ack_date', 'TEXT DEFAULT ""'],
    ['einvoice_qr_text', 'TEXT DEFAULT ""'],
    ['einvoice_error', 'TEXT DEFAULT ""'],
    ['eway_bill_status', "TEXT DEFAULT 'NOT_APPLICABLE'"],
    ['eway_bill_no', 'TEXT DEFAULT ""'],
    ['eway_bill_valid_from', 'TEXT DEFAULT ""'],
    ['eway_bill_valid_to', 'TEXT DEFAULT ""'],
  ];
  for (const [name, def] of newVCols) {
    if (!vCols.includes(name)) {
      db.exec(`ALTER TABLE vouchers ADD COLUMN ${name} ${def}`);
    }
  }

  // Column additions on tax_units
  const tuCols = getTableColumns(db, 'tax_units');
  const newTuCols = [
    ['portal_base_url', 'TEXT DEFAULT ""'],
    ['portal_auth_mode', 'TEXT DEFAULT ""'],
    ['portal_app_key', 'TEXT DEFAULT ""'],
    ['portal_sandbox', 'INTEGER DEFAULT 1'],
  ];
  for (const [name, def] of newTuCols) {
    if (!tuCols.includes(name)) {
      db.exec(`ALTER TABLE tax_units ADD COLUMN ${name} ${def}`);
    }
  }
}

function createPerformanceIndexes(db) {
  // All 10 mandatory performance indexes per §6.6
  db.exec(`
    CREATE INDEX IF NOT EXISTS ix_voucher_entries_company_date_ledger
      ON voucher_entries (company_id, entry_date, ledger_id);
    CREATE INDEX IF NOT EXISTS ix_voucher_entries_ledger
      ON voucher_entries (ledger_id, entry_date);
    CREATE INDEX IF NOT EXISTS ix_voucher_items_invoice
      ON voucher_items (voucher_id);
    CREATE INDEX IF NOT EXISTS ix_voucher_items_item
      ON voucher_items (item_id);
    CREATE INDEX IF NOT EXISTS ix_stock_ledger_item_godown
      ON stock_ledger (company_id, item_id, godown_id, entry_date);
    CREATE INDEX IF NOT EXISTS ix_statutory_entries_period
      ON statutory_entries (company_id, kind, period);
    CREATE INDEX IF NOT EXISTS ix_settlements_party
      ON settlements (company_id, party_id);
    CREATE INDEX IF NOT EXISTS ix_bank_statement_lines_account
      ON bank_statement_lines (company_id, bank_account_id, statement_date);
    CREATE INDEX IF NOT EXISTS ix_op_log_company_seq
      ON op_log (company_id, seq);
    CREATE INDEX IF NOT EXISTS ix_vouchers_company_date
      ON vouchers (company_id, voucher_date);
  `);
}

function seedAccountingMasters(db) {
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

    // 2. Seed Voucher Types (all 20 system voucher types)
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

    // 5. Seed Initial Stock in stock_ledger for products with positive stock_quantity
    const slCount = db.prepare('SELECT COUNT(*) as cnt FROM stock_ledger WHERE company_id = ?').get(companyId);
    if (!slCount || slCount.cnt === 0) {
      const prods = db.prepare('SELECT id, stock_quantity, price FROM products').all();
      for (const p of prods) {
        if (p.stock_quantity > 0) {
          const val = Math.round(p.stock_quantity * p.price * 100) / 100;
          db.prepare(`
            INSERT INTO stock_ledger (
              company_id, voucher_id, voucher_item_id, item_id, godown_id, batch_id,
              entry_date, in_qty, out_qty, in_value, out_value, balance_qty, balance_value
            ) VALUES (?, 0, 0, ?, 1, 0, '2026-04-01', ?, 0, ?, 0, ?, ?)
          `).run(companyId, p.id, p.stock_quantity, val, p.stock_quantity, val);
        }
      }
    }
  }
}

function backfillLegacyInvoices(db) {
  const invoices = db.prepare('SELECT * FROM invoices').all();
  if (!invoices || invoices.length === 0) return;

  const voucherTypes = db.prepare('SELECT id, internal_key, company_id FROM voucher_types').all();
  const vtMap = new Map();
  for (const vt of voucherTypes) {
    vtMap.set(`${vt.company_id}_${vt.internal_key}`, vt.id);
  }

  // Pre-load ledger map per company
  const ledgers = db.prepare('SELECT id, name, company_id FROM ledgers').all();
  const ledgerMap = new Map();
  for (const l of ledgers) {
    ledgerMap.set(`${l.company_id}_${l.name}`, l.id);
  }

  // Debtors and Creditors group ids
  const groups = db.prepare('SELECT id, code, company_id FROM ledger_groups').all();
  const groupMap = new Map();
  for (const g of groups) {
    groupMap.set(`${g.company_id}_${g.code}`, g.id);
  }

  for (const inv of invoices) {
    const companyId = inv.company_id || 1;

    // Check if voucher already exists for this invoice
    const existing = db.prepare(
      'SELECT id FROM vouchers WHERE company_id = ? AND reference_no = ?'
    ).get(companyId, inv.invoice_no);

    if (existing) continue;

    // Determine voucher type
    let internalKey = 'SALES';
    if (inv.type === 'Purchase') internalKey = 'PURCHASE';
    else if (inv.type === 'Credit Note') internalKey = 'CREDIT_NOTE';
    else if (inv.type === 'Debit Note') internalKey = 'DEBIT_NOTE';

    const voucherTypeId = vtMap.get(`${companyId}_${internalKey}`) || 1;

    // Ensure party has a ledger
    let partyLedgerId = 0;
    if (inv.customer_id) {
      const cust = db.prepare('SELECT name, gstin, state_code FROM customers WHERE id = ?').get(inv.customer_id);
      if (cust) {
        const partyLedgerKey = `${companyId}_${cust.name}`;
        if (!ledgerMap.has(partyLedgerKey)) {
          const grpCode = internalKey === 'PURCHASE' ? 'CREDITORS' : 'DEBTORS';
          const grpId = groupMap.get(`${companyId}_${grpCode}`) || 1;
          const res = db.prepare(`
            INSERT INTO ledgers (company_id, name, group_id, is_group, kind, is_system, gstin, state_code, party_id)
            VALUES (?, ?, ?, 0, ?, 0, ?, ?, ?)
          `).run(companyId, cust.name, grpId, internalKey === 'PURCHASE' ? 'PAYABLE' : 'RECEIVABLE', cust.gstin || '', cust.state_code || 0, inv.customer_id);
          partyLedgerId = res.lastInsertRowid;
          ledgerMap.set(partyLedgerKey, partyLedgerId);
        } else {
          partyLedgerId = ledgerMap.get(partyLedgerKey);
        }
      }
    }

    // Insert voucher
    const vRes = db.prepare(`
      INSERT INTO vouchers (
        company_id, voucher_type_id, voucher_no, voucher_date, party_id,
        place_of_supply_code, narration, reference_no, reference_date,
        sub_total, discount_total, cgst_total, sgst_total, igst_total, cess_total,
        rcm_tax_total, grand_total, amount_in_words, is_posted, is_cancelled,
        notes, terms, source, einvoice_status, eway_bill_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, 'LEGACY_INVOICE', 'NOT_APPLICABLE', 'NOT_APPLICABLE')
    `).run(
      companyId, voucherTypeId, inv.invoice_no, inv.invoice_date, partyLedgerId,
      inv.place_of_supply || '', `Migrated ${inv.type} ${inv.invoice_no}`, inv.invoice_no, inv.invoice_date,
      inv.sub_total || 0, inv.discount_total || 0, inv.cgst_total || 0, inv.sgst_total || 0, inv.igst_total || 0, inv.cess_total || 0,
      inv.rcm_tax_total || 0, inv.grand_total || 0, inv.amount_in_words || '',
      inv.notes || '', inv.terms || ''
    );

    const voucherId = vRes.lastInsertRowid;

    // Migrate invoice_items to voucher_items
    const items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(inv.id);
    let lineNo = 1;
    for (const it of items) {
      db.prepare(`
        INSERT INTO voucher_items (
          voucher_id, line_no, item_id, description, hsn_code, quantity, unit,
          rate, discount_percent, taxable_value, gst_rate, cgst, sgst, igst,
          rcm_cgst, rcm_sgst, rcm_igst, cess, total
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        voucherId, lineNo++, it.product_id || 0, it.description || '', it.hsn_code || '',
        it.quantity || 1, it.unit || 'Nos', it.rate || 0, it.discount_percent || 0,
        it.taxable_value || 0, it.gst_rate || 0, it.cgst || 0, it.sgst || 0, it.igst || 0,
        it.rcm_cgst || 0, it.rcm_sgst || 0, it.rcm_igst || 0, it.cess || 0, it.total || 0
      );

      if (it.product_id) {
        const isInward = internalKey === 'PURCHASE' || internalKey === 'CREDIT_NOTE';
        const inQty = isInward ? (it.quantity || 1) : 0;
        const outQty = !isInward ? (it.quantity || 1) : 0;
        const inVal = isInward ? (it.taxable_value || 0) : 0;
        const outVal = !isInward ? (it.taxable_value || 0) : 0;
        db.prepare(`
          INSERT INTO stock_ledger (
            company_id, voucher_id, voucher_item_id, item_id, godown_id,
            entry_date, in_qty, out_qty, in_value, out_value, balance_qty, balance_value
          ) VALUES (?, ?, 0, ?, 1, ?, ?, ?, ?, ?, ?, ?)
        `).run(companyId, voucherId, it.product_id, inv.invoice_date, inQty, outQty, inVal, outVal, inQty - outQty, inVal - outVal);
      }
    }

    // Generate balanced double-entry voucher_entries
    const salesLedgerId = ledgerMap.get(`${companyId}_Sales Account`) || 1;
    const purchaseLedgerId = ledgerMap.get(`${companyId}_Purchase Account`) || 1;
    const outCgstId = ledgerMap.get(`${companyId}_Output CGST`) || 1;
    const outSgstId = ledgerMap.get(`${companyId}_Output SGST`) || 1;
    const outIgstId = ledgerMap.get(`${companyId}_Output IGST`) || 1;
    const outCessId = ledgerMap.get(`${companyId}_Output Cess`) || 1;
    const inCgstId = ledgerMap.get(`${companyId}_Input CGST`) || 1;
    const inSgstId = ledgerMap.get(`${companyId}_Input SGST`) || 1;
    const inIgstId = ledgerMap.get(`${companyId}_Input IGST`) || 1;
    const inCessId = ledgerMap.get(`${companyId}_Input Cess`) || 1;

    const grand = inv.grand_total || 0;
    const taxable = (inv.sub_total || 0) - (inv.discount_total || 0);

    if (internalKey === 'SALES') {
      // Debit: Party (grand total)
      if (partyLedgerId && grand > 0) {
        db.prepare(`
          INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, party_id, entry_date, debit, credit, narration)
          VALUES (?, ?, ?, ?, ?, ?, 0, ?)
        `).run(companyId, voucherId, partyLedgerId, partyLedgerId, inv.invoice_date, grand, `Sales ${inv.invoice_no}`);
      }
      // Credit: Sales Account (taxable)
      if (taxable > 0) {
        db.prepare(`
          INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit, narration)
          VALUES (?, ?, ?, ?, 0, ?, ?)
        `).run(companyId, voucherId, salesLedgerId, inv.invoice_date, taxable, `Taxable sales`);
      }
      // Credit: Output GST
      if (inv.cgst_total > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, 0, ?)`).run(companyId, voucherId, outCgstId, inv.invoice_date, inv.cgst_total);
      }
      if (inv.sgst_total > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, 0, ?)`).run(companyId, voucherId, outSgstId, inv.invoice_date, inv.sgst_total);
      }
      if (inv.igst_total > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, 0, ?)`).run(companyId, voucherId, outIgstId, inv.invoice_date, inv.igst_total);
      }
      if (inv.cess_total > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, 0, ?)`).run(companyId, voucherId, outCessId, inv.invoice_date, inv.cess_total);
      }
    } else if (internalKey === 'PURCHASE') {
      // Debit: Purchase Account (taxable)
      if (taxable > 0) {
        db.prepare(`
          INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit, narration)
          VALUES (?, ?, ?, ?, ?, 0, ?)
        `).run(companyId, voucherId, purchaseLedgerId, inv.invoice_date, taxable, `Taxable purchase`);
      }
      // Debit: Input GST
      if (inv.cgst_total > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, ?, 0)`).run(companyId, voucherId, inCgstId, inv.invoice_date, inv.cgst_total);
      }
      if (inv.sgst_total > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, ?, 0)`).run(companyId, voucherId, inSgstId, inv.invoice_date, inv.sgst_total);
      }
      if (inv.igst_total > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, ?, 0)`).run(companyId, voucherId, inIgstId, inv.invoice_date, inv.igst_total);
      }
      if (inv.cess_total > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, ?, 0)`).run(companyId, voucherId, inCessId, inv.invoice_date, inv.cess_total);
      }
      // Credit: Party (grand total)
      if (partyLedgerId && grand > 0) {
        db.prepare(`
          INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, party_id, entry_date, debit, credit, narration)
          VALUES (?, ?, ?, ?, ?, 0, ?, ?)
        `).run(companyId, voucherId, partyLedgerId, partyLedgerId, inv.invoice_date, grand, `Purchase ${inv.invoice_no}`);
      }
    } else if (internalKey === 'CREDIT_NOTE') {
      // Credit Note on sales: Reverses sales
      // Debit: Sales Account (taxable)
      if (taxable > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, ?, 0)`).run(companyId, voucherId, salesLedgerId, inv.invoice_date, taxable);
      }
      if (inv.cgst_total > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, ?, 0)`).run(companyId, voucherId, outCgstId, inv.invoice_date, inv.cgst_total);
      }
      if (inv.sgst_total > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, ?, 0)`).run(companyId, voucherId, outSgstId, inv.invoice_date, inv.sgst_total);
      }
      if (inv.igst_total > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, ?, 0)`).run(companyId, voucherId, outIgstId, inv.invoice_date, inv.igst_total);
      }
      if (inv.cess_total > 0) {
        db.prepare(`INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, entry_date, debit, credit) VALUES (?, ?, ?, ?, ?, 0)`).run(companyId, voucherId, outCessId, inv.invoice_date, inv.cess_total);
      }
      // Credit: Party
      if (partyLedgerId && grand > 0) {
        db.prepare(`
          INSERT INTO voucher_entries (company_id, voucher_id, ledger_id, party_id, entry_date, debit, credit, narration)
          VALUES (?, ?, ?, ?, ?, 0, ?, ?)
        `).run(companyId, voucherId, partyLedgerId, partyLedgerId, inv.invoice_date, grand, `Credit Note ${inv.invoice_no}`);
      }
    }
  }
}

function getTableColumns(db, tableName) {
  try {
    const info = db.prepare(`PRAGMA table_info(${tableName})`).all();
    return info.map(c => c.name);
  } catch {
    return [];
  }
}

module.exports = {
  CURRENT_SCHEMA_VERSION,
  checkSchemaVersion,
  runMigrations,
  backfillLegacyInvoices,
};
