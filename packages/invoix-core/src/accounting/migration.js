'use strict';

const CURRENT_SCHEMA_VERSION = 3;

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
 * Single source of truth for the entire database schema.
 *
 * Every table, column and index in an Invoix database is defined here and only here.
 * The desktop application must not carry a second copy of any DDL — a fresh install and
 * an upgraded install must end up with byte-identical schemas, and that can only be
 * guaranteed when there is exactly one owner of the schema.
 *
 * @param {object} db
 */
function createLegacyTables(db) {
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
      logo_data TEXT DEFAULT '',
      stable_uid TEXT DEFAULT '',
      invoice_prefix TEXT DEFAULT 'INV-',
      invoice_last_number INTEGER DEFAULT 0,
      pdf_path TEXT DEFAULT '',
      jurisdiction_text TEXT DEFAULT '',
      bill_theme TEXT DEFAULT '',
      valuation_method TEXT DEFAULT 'MWA',
      allow_negative_stock INTEGER DEFAULT 0,
      locality TEXT DEFAULT '',
      district TEXT DEFAULT '',
      alt_phone TEXT DEFAULT '',
      bank_account_holder TEXT DEFAULT '',
      declaration_text TEXT DEFAULT '',
      authorised_signatory TEXT DEFAULT '',
      signatory_designation TEXT DEFAULT '',
      computer_generated_note TEXT DEFAULT '',
      default_e_and_oe INTEGER DEFAULT 1
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      gstin TEXT DEFAULT '',
      address TEXT DEFAULT '',
      city TEXT DEFAULT '',
      district TEXT DEFAULT '',
      state TEXT DEFAULT '',
      state_code INTEGER DEFAULT 0,
      pincode TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      alt_phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      bank_name TEXT DEFAULT '',
      bank_account TEXT DEFAULT '',
      bank_branch TEXT DEFAULT '',
      bank_ifsc TEXT DEFAULT '',
      shipping_name TEXT DEFAULT '',
      shipping_gstin TEXT DEFAULT '',
      shipping_address TEXT DEFAULT '',
      shipping_city TEXT DEFAULT '',
      shipping_district TEXT DEFAULT '',
      shipping_state TEXT DEFAULT '',
      shipping_state_code INTEGER DEFAULT 0,
      shipping_pincode TEXT DEFAULT '',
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
      allow_negative_stock INTEGER DEFAULT 0,
      mrp_marginal TEXT DEFAULT '',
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
      rcm_cgst REAL DEFAULT 0,
      rcm_sgst REAL DEFAULT 0,
      rcm_igst REAL DEFAULT 0,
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
      submission_id TEXT DEFAULT '',
      tax_unit_id INTEGER DEFAULT 0,
      bill_from_name TEXT DEFAULT '',
      bill_from_gstin TEXT DEFAULT '',
      bill_from_phone TEXT DEFAULT '',
      bill_from_alt_phone TEXT DEFAULT '',
      bill_from_email TEXT DEFAULT '',
      bill_from_state TEXT DEFAULT '',
      bill_from_state_code INTEGER DEFAULT 0,
      bill_from_pincode TEXT DEFAULT '',
      bill_from_address TEXT DEFAULT '',
      dispatch_from_address TEXT DEFAULT '',
      dispatch_same_as_bill_from INTEGER DEFAULT 1,
      dispatch_from_name TEXT DEFAULT '',
      dispatch_from_gstin TEXT DEFAULT '',
      dispatch_from_city TEXT DEFAULT '',
      dispatch_from_district TEXT DEFAULT '',
      dispatch_from_state TEXT DEFAULT '',
      dispatch_from_state_code INTEGER DEFAULT 0,
      dispatch_from_pincode TEXT DEFAULT '',
      bill_to_address TEXT DEFAULT '',
      bill_to_name TEXT DEFAULT '',
      bill_to_gstin TEXT DEFAULT '',
      bill_to_phone TEXT DEFAULT '',
      bill_to_email TEXT DEFAULT '',
      bill_to_city TEXT DEFAULT '',
      bill_to_district TEXT DEFAULT '',
      bill_to_state TEXT DEFAULT '',
      bill_to_state_code INTEGER DEFAULT 0,
      bill_to_pincode TEXT DEFAULT '',
      ship_to_address TEXT DEFAULT '',
      ship_same_as_bill_to INTEGER DEFAULT 1,
      ship_to_name TEXT DEFAULT '',
      ship_to_gstin TEXT DEFAULT '',
      ship_to_city TEXT DEFAULT '',
      ship_to_district TEXT DEFAULT '',
      ship_to_state TEXT DEFAULT '',
      ship_to_state_code INTEGER DEFAULT 0,
      ship_to_pincode TEXT DEFAULT '',
      delivery_note_date TEXT DEFAULT '',
      supplier_ref TEXT DEFAULT '',
      supplier_ref_date TEXT DEFAULT '',
      buyers_order_date TEXT DEFAULT '',
      bill_of_lading_date TEXT DEFAULT '',
      other_charges_label TEXT DEFAULT '',
      other_charges REAL DEFAULT 0,
      round_off REAL DEFAULT 0,
      tax_amount_in_words TEXT DEFAULT '',
      e_and_oe INTEGER DEFAULT 1,
      include_eway_annexure INTEGER DEFAULT 0,
      seller_bank_holder TEXT DEFAULT '',
      seller_bank_name TEXT DEFAULT '',
      seller_bank_account TEXT DEFAULT '',
      seller_bank_branch TEXT DEFAULT '',
      seller_bank_ifsc TEXT DEFAULT '',
      declaration_text TEXT DEFAULT '',
      authorised_signatory TEXT DEFAULT '',
      signatory_designation TEXT DEFAULT '',
      jurisdiction_text TEXT DEFAULT '',
      computer_generated_note TEXT DEFAULT '',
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
      item_notes TEXT DEFAULT '',
      pack_count TEXT DEFAULT '',
      pack_type TEXT DEFAULT '',
      net_weight REAL DEFAULT 0,
      net_weight_unit TEXT DEFAULT '',
      hsn_code TEXT DEFAULT '',
      mrp_marginal TEXT DEFAULT '',
      quantity REAL DEFAULT 1,
      unit TEXT DEFAULT 'Nos',
      rate REAL DEFAULT 0,
      rate_per_unit TEXT DEFAULT '',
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
      generated_by TEXT DEFAULT '',
      transport_mode TEXT DEFAULT '',
      distance INTEGER DEFAULT 0,
      distance_unit TEXT DEFAULT 'KM',
      supply_type TEXT DEFAULT '',
      sub_supply_type TEXT DEFAULT '',
      transaction_type TEXT DEFAULT '',
      part_a_json TEXT DEFAULT '',
      part_b_json TEXT DEFAULT '',
      transporter_name TEXT DEFAULT '',
      transporter_id TEXT DEFAULT '',
      transport_doc_no TEXT DEFAULT '',
      transport_doc_date TEXT DEFAULT '',
      vehicle_no TEXT DEFAULT '',
      from_place TEXT DEFAULT '',
      cewb_no TEXT DEFAULT '',
      eway_qr TEXT DEFAULT '',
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

/**
 * Executes all additive schema migrations up to CURRENT_SCHEMA_VERSION.
 * Guarantees idempotency and preserves exact figures.
 *
 * Schema steps always run — every one of them is idempotent (CREATE TABLE IF NOT EXISTS,
 * guarded ALTER TABLE ADD COLUMN, CREATE INDEX IF NOT EXISTS) — so an application that
 * crashed mid-migration, or a database written by an older build, converges on the same
 * schema. Data steps (seeding and backfill) run only when the recorded version is behind.
 *
 * @param {object} db
 * @returns {{ version: number, migrated: boolean }}
 */
function runMigrations(db, { onSnapshot } = {}) {
  const version = checkSchemaVersion(db);
  const needsDataWork = version < CURRENT_SCHEMA_VERSION;

  if (typeof onSnapshot === 'function') {
    onSnapshot();
  }

  try {
    // --- Schema: always runs, always idempotent. ---
    // 1. Legacy tables (company, customers, products, invoices, invoice_items,
    //    eway_bills, ledger_entries)
    createLegacyTables(db);

    // 2. Legacy table columns
    migrateLegacyColumns(db);

    // 3. Accounting suite core tables
    createAccountingTables(db);
    migrateEffectiveTaxRates(db);

    // 4. Statutory columns & tables
    migrateStatutoryAndJobs(db);

    // 5. Web platform tables (§Wave 4)
    createWebPlatformTables(db);

    // 6. Differentiation tables (§Wave 5)
    migrateSyncColumns(db);
    createDifferentiationTables(db);

    // 6. Performance Indexes
    createPerformanceIndexes(db);

    // --- Data: only when the recorded version is behind. ---
    if (needsDataWork) {
      // 6. Guarantee a company exists — the masters below are seeded per company.
      ensureDefaultCompany(db);

      // 7. Seed accounting masters (groups, ledgers, 20 voucher types, godown, tax unit)
      seedAccountingMasters(db);

      // 8. Backfill legacy invoices into vouchers and voucher_entries
      backfillLegacyInvoices(db);
    }

    // 8. Record current schema version
    db.prepare(`
      INSERT INTO db_schema_version (id, version, applied_at)
      VALUES (1, ?, datetime('now','localtime'))
      ON CONFLICT(id) DO UPDATE SET version = excluded.version, applied_at = excluded.applied_at
    `).run(CURRENT_SCHEMA_VERSION);

    return { version: CURRENT_SCHEMA_VERSION, migrated: needsDataWork };
  } catch (err) {
    throw new Error(`E_MIGRATION_FAILED: ${err.message} (from v${version})`);
  }
}

function migrateEffectiveTaxRates(db) {
  const rateCols = getTableColumns(db, 'tax_rates');
  for (const [name, def] of [['company_id', 'INTEGER DEFAULT 1'], ['hsn_sac', "TEXT DEFAULT ''"]]) {
    if (!rateCols.includes(name)) db.exec(`ALTER TABLE tax_rates ADD COLUMN ${name} ${def}`);
  }
  db.exec(`UPDATE tax_rates SET company_id = 1 WHERE company_id IS NULL OR company_id = 0`);
  db.exec(`UPDATE tax_rates SET hsn_sac = code WHERE hsn_sac IS NULL OR hsn_sac = ''`);
  db.exec(`UPDATE tax_rates SET effective_to = '' WHERE effective_to IS NULL`);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_tax_rates_lookup ON tax_rates(company_id, regime, hsn_sac, effective_from)`);
  const itemCols = getTableColumns(db, 'invoice_items');
  for (const [name, def] of [
    ['tax_rate_id', 'INTEGER'],
    ['cgst_rate', 'REAL DEFAULT 0'],
    ['sgst_rate', 'REAL DEFAULT 0'],
    ['igst_rate', 'REAL DEFAULT 0'],
    ['cess_rate', 'REAL DEFAULT 0']
  ]) {
    if (!itemCols.includes(name)) db.exec(`ALTER TABLE invoice_items ADD COLUMN ${name} ${def}`);
  }
}

function migrateLegacyColumns(db) {
  // company columns
  const compCols = getTableColumns(db, 'company');
  const newCompCols = [
    ['bank_branch', 'TEXT DEFAULT ""'],
    ['logo_data', "TEXT DEFAULT ''"],
    ['stable_uid', "TEXT DEFAULT ''"],
    ['pdf_path', 'TEXT DEFAULT ""'],
    ['jurisdiction_text', "TEXT DEFAULT ''"],
    ['bill_theme', 'TEXT DEFAULT ""'],
    ['valuation_method', "TEXT DEFAULT 'MWA'"],
    ['allow_negative_stock', 'INTEGER DEFAULT 0'],
    ['locality', "TEXT DEFAULT ''"],
    ['district', "TEXT DEFAULT ''"],
    ['alt_phone', "TEXT DEFAULT ''"],
    ['bank_account_holder', "TEXT DEFAULT ''"],
    ['declaration_text', "TEXT DEFAULT ''"],
    ['authorised_signatory', "TEXT DEFAULT ''"],
    ['signatory_designation', "TEXT DEFAULT ''"],
    ['computer_generated_note', "TEXT DEFAULT ''"],
    ['default_e_and_oe', 'INTEGER DEFAULT 1'],
  ];
  for (const [name, def] of newCompCols) {
    if (!compCols.includes(name)) {
      db.exec(`ALTER TABLE company ADD COLUMN ${name} ${def}`);
    }
  }
  db.exec(`
    UPDATE company
    SET stable_uid = 'cmp-' || id || '-' || printf('%012x', id)
    WHERE stable_uid IS NULL OR stable_uid = ''
  `);

  // customers columns
  const custCols = getTableColumns(db, 'customers');
  const newCustCols = [
    ['district', "TEXT DEFAULT ''"],
    ['alt_phone', "TEXT DEFAULT ''"],
    ['bank_name', "TEXT DEFAULT ''"],
    ['bank_account', "TEXT DEFAULT ''"],
    ['bank_branch', "TEXT DEFAULT ''"],
    ['bank_ifsc', "TEXT DEFAULT ''"],
    ['shipping_name', "TEXT DEFAULT ''"],
    ['shipping_gstin', "TEXT DEFAULT ''"],
    ['shipping_address', "TEXT DEFAULT ''"],
    ['shipping_city', "TEXT DEFAULT ''"],
    ['shipping_district', "TEXT DEFAULT ''"],
    ['shipping_state', "TEXT DEFAULT ''"],
    ['shipping_state_code', 'INTEGER DEFAULT 0'],
    ['shipping_pincode', "TEXT DEFAULT ''"],
  ];
  for (const [name, def] of newCustCols) {
    if (!custCols.includes(name)) {
      db.exec(`ALTER TABLE customers ADD COLUMN ${name} ${def}`);
    }
  }

  // products columns
  const prodCols = getTableColumns(db, 'products');
  if (!prodCols.includes('barcode')) {
    db.exec('ALTER TABLE products ADD COLUMN barcode TEXT DEFAULT ""');
    db.exec('CREATE INDEX IF NOT EXISTS idx_products_barcode ON products(barcode)');
  }
  if (!prodCols.includes('stock_quantity')) {
    db.exec('ALTER TABLE products ADD COLUMN stock_quantity REAL DEFAULT 0');
  }
  if (!prodCols.includes('reorder_level')) {
    db.exec('ALTER TABLE products ADD COLUMN reorder_level REAL DEFAULT 0');
  }
  if (!prodCols.includes('allow_negative_stock')) {
    db.exec('ALTER TABLE products ADD COLUMN allow_negative_stock INTEGER DEFAULT 0');
  }
  if (!prodCols.includes('mrp_marginal')) {
    db.exec("ALTER TABLE products ADD COLUMN mrp_marginal TEXT DEFAULT ''");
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
    ['bill_from_address', "TEXT DEFAULT ''"],
    ['dispatch_from_address', "TEXT DEFAULT ''"],
    ['bill_to_address', "TEXT DEFAULT ''"],
    ['ship_to_address', "TEXT DEFAULT ''"],
    ['ack_date', 'TEXT DEFAULT ""'],
    ['signed_invoice', 'TEXT DEFAULT ""'],
    ['signed_qr', 'TEXT DEFAULT ""'],
    ['rcm_cgst_total', 'REAL DEFAULT 0'],
    ['rcm_sgst_total', 'REAL DEFAULT 0'],
    ['rcm_igst_total', 'REAL DEFAULT 0'],
    ['rcm_tax_total', 'REAL DEFAULT 0'],
    ['rcm_cgst', 'REAL DEFAULT 0'],
    ['rcm_sgst', 'REAL DEFAULT 0'],
    ['rcm_igst', 'REAL DEFAULT 0'],
    ['submission_id', "TEXT DEFAULT ''"],
    ['tax_unit_id', 'INTEGER DEFAULT 0'],
    ['bill_from_name', "TEXT DEFAULT ''"],
    ['bill_from_gstin', "TEXT DEFAULT ''"],
    ['bill_from_phone', "TEXT DEFAULT ''"],
    ['bill_from_alt_phone', "TEXT DEFAULT ''"],
    ['bill_from_email', "TEXT DEFAULT ''"],
    ['bill_from_state', "TEXT DEFAULT ''"],
    ['bill_from_state_code', 'INTEGER DEFAULT 0'],
    ['bill_from_pincode', "TEXT DEFAULT ''"],
    ['dispatch_same_as_bill_from', 'INTEGER DEFAULT 1'],
    ['dispatch_from_name', "TEXT DEFAULT ''"],
    ['dispatch_from_gstin', "TEXT DEFAULT ''"],
    ['dispatch_from_city', "TEXT DEFAULT ''"],
    ['dispatch_from_district', "TEXT DEFAULT ''"],
    ['dispatch_from_state', "TEXT DEFAULT ''"],
    ['dispatch_from_state_code', 'INTEGER DEFAULT 0'],
    ['dispatch_from_pincode', "TEXT DEFAULT ''"],
    ['bill_to_name', "TEXT DEFAULT ''"],
    ['bill_to_gstin', "TEXT DEFAULT ''"],
    ['bill_to_phone', "TEXT DEFAULT ''"],
    ['bill_to_email', "TEXT DEFAULT ''"],
    ['bill_to_city', "TEXT DEFAULT ''"],
    ['bill_to_district', "TEXT DEFAULT ''"],
    ['bill_to_state', "TEXT DEFAULT ''"],
    ['bill_to_state_code', 'INTEGER DEFAULT 0'],
    ['bill_to_pincode', "TEXT DEFAULT ''"],
    ['ship_same_as_bill_to', 'INTEGER DEFAULT 1'],
    ['ship_to_name', "TEXT DEFAULT ''"],
    ['ship_to_gstin', "TEXT DEFAULT ''"],
    ['ship_to_city', "TEXT DEFAULT ''"],
    ['ship_to_district', "TEXT DEFAULT ''"],
    ['ship_to_state', "TEXT DEFAULT ''"],
    ['ship_to_state_code', 'INTEGER DEFAULT 0'],
    ['ship_to_pincode', "TEXT DEFAULT ''"],
    ['delivery_note_date', "TEXT DEFAULT ''"],
    ['supplier_ref', "TEXT DEFAULT ''"],
    ['supplier_ref_date', "TEXT DEFAULT ''"],
    ['buyers_order_date', "TEXT DEFAULT ''"],
    ['bill_of_lading_date', "TEXT DEFAULT ''"],
    ['other_charges_label', "TEXT DEFAULT ''"],
    ['other_charges', 'REAL DEFAULT 0'],
    ['round_off', 'REAL DEFAULT 0'],
    ['tax_amount_in_words', "TEXT DEFAULT ''"],
    ['e_and_oe', 'INTEGER DEFAULT 1'],
    ['include_eway_annexure', 'INTEGER DEFAULT 0'],
    ['seller_bank_holder', "TEXT DEFAULT ''"],
    ['seller_bank_name', "TEXT DEFAULT ''"],
    ['seller_bank_account', "TEXT DEFAULT ''"],
    ['seller_bank_branch', "TEXT DEFAULT ''"],
    ['seller_bank_ifsc', "TEXT DEFAULT ''"],
    ['declaration_text', "TEXT DEFAULT ''"],
    ['authorised_signatory', "TEXT DEFAULT ''"],
    ['signatory_designation', "TEXT DEFAULT ''"],
    ['jurisdiction_text', "TEXT DEFAULT ''"],
    ['computer_generated_note', "TEXT DEFAULT ''"],
  ];
  for (const [name, def] of newInvCols) {
    if (!invCols.includes(name)) {
      db.exec(`ALTER TABLE invoices ADD COLUMN ${name} ${def}`);
    }
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_invoices_submission_id ON invoices(submission_id)');

  // invoice_items columns
  const itemCols = getTableColumns(db, 'invoice_items');
  const newItemCols = [
    ['rcm_cgst', 'REAL DEFAULT 0'],
    ['rcm_sgst', 'REAL DEFAULT 0'],
    ['rcm_igst', 'REAL DEFAULT 0'],
    ['item_notes', "TEXT DEFAULT ''"],
    ['pack_count', "TEXT DEFAULT ''"],
    ['pack_type', "TEXT DEFAULT ''"],
    ['net_weight', 'REAL DEFAULT 0'],
    ['net_weight_unit', "TEXT DEFAULT ''"],
    ['rate_per_unit', "TEXT DEFAULT ''"],
    ['mrp_marginal', "TEXT DEFAULT ''"],
  ];
  for (const [name, def] of newItemCols) {
    if (!itemCols.includes(name)) {
      db.exec(`ALTER TABLE invoice_items ADD COLUMN ${name} ${def}`);
    }
  }

  // eway_bills columns
  const ewayCols = getTableColumns(db, 'eway_bills');
  const newEwayCols = [
    ['generated_by', "TEXT DEFAULT ''"],
    ['transport_mode', "TEXT DEFAULT ''"],
    ['distance_unit', "TEXT DEFAULT 'KM'"],
    ['supply_type', "TEXT DEFAULT ''"],
    ['sub_supply_type', "TEXT DEFAULT ''"],
    ['transaction_type', "TEXT DEFAULT ''"],
    ['transport_doc_no', "TEXT DEFAULT ''"],
    ['transport_doc_date', "TEXT DEFAULT ''"],
    ['from_place', "TEXT DEFAULT ''"],
    ['cewb_no', "TEXT DEFAULT ''"],
    ['eway_qr', "TEXT DEFAULT ''"],
  ];
  for (const [name, def] of newEwayCols) {
    if (!ewayCols.includes(name)) {
      db.exec(`ALTER TABLE eway_bills ADD COLUMN ${name} ${def}`);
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
      city TEXT DEFAULT '',
      district TEXT DEFAULT '',
      state TEXT DEFAULT '',
      pincode TEXT DEFAULT '',
      is_default INTEGER DEFAULT 0,
      is_active INTEGER DEFAULT 1,
      portal_base_url TEXT DEFAULT '',
      portal_auth_mode TEXT DEFAULT '',
      portal_app_key TEXT DEFAULT '',
      portal_sandbox INTEGER DEFAULT 1,
      valid_from TEXT DEFAULT '',
      valid_to TEXT DEFAULT '',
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
      unit_rate REAL DEFAULT 0,
      valuation_method TEXT DEFAULT 'FIFO',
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
      ts TEXT DEFAULT (datetime('now','localtime')),
      base_seq INTEGER,
      device_id TEXT DEFAULT ''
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

    CREATE TABLE IF NOT EXISTS pending_writes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      attempts INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS voucher_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      voucher_type_id INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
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

    CREATE TABLE IF NOT EXISTS gstr2a_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      period TEXT NOT NULL,
      supplier_gstin TEXT NOT NULL,
      invoice_no TEXT,
      invoice_date TEXT,
      taxable_amount REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      itc_available REAL NOT NULL DEFAULT 0,
      match_status TEXT NOT NULL,
      matched_invoice_id INTEGER,
      variance REAL NOT NULL DEFAULT 0,
      raw_json TEXT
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
    ['valid_from', 'TEXT DEFAULT ""'],
    ['valid_to', 'TEXT DEFAULT ""'],
    ['city', "TEXT DEFAULT ''"],
    ['district', "TEXT DEFAULT ''"],
    ['state', "TEXT DEFAULT ''"],
    ['pincode', "TEXT DEFAULT ''"],
  ];
  for (const [name, def] of newTuCols) {
    if (!tuCols.includes(name)) {
      db.exec(`ALTER TABLE tax_units ADD COLUMN ${name} ${def}`);
    }
  }

  // Column additions on stock_ledger
  const slCols = getTableColumns(db, 'stock_ledger');
  const newSlCols = [
    ['unit_rate', 'REAL DEFAULT 0'],
    ['valuation_method', "TEXT DEFAULT 'FIFO'"],
  ];
  for (const [name, def] of newSlCols) {
    if (!slCols.includes(name)) {
      db.exec(`ALTER TABLE stock_ledger ADD COLUMN ${name} ${def}`);
    }
  }
}


/**
 * Wave 5 Differentiation Tables (§Wave 5, Item 50)
 */
function createDifferentiationTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS conflicts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL DEFAULT 1,
      entity TEXT NOT NULL,
      entity_id INTEGER NOT NULL,
      local_op_id INTEGER,
      remote_op_id INTEGER,
      local_json TEXT,
      remote_json TEXT,
      status TEXT DEFAULT 'PENDING',
      created_at TEXT DEFAULT (datetime('now','localtime')),
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS recurring_schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      customer_id INTEGER,
      name TEXT NOT NULL,
      template_json TEXT NOT NULL,
      frequency TEXT NOT NULL,
      interval_value INTEGER DEFAULT 1,
      start_date TEXT NOT NULL,
      end_date TEXT DEFAULT '',
      next_occurrence TEXT NOT NULL,
      is_paused INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (company_id) REFERENCES company(id)
    );

    CREATE TABLE IF NOT EXISTS recurring_occurrences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      schedule_id INTEGER NOT NULL,
      occurrence_key TEXT NOT NULL UNIQUE,
      occurrence_date TEXT NOT NULL,
      status TEXT DEFAULT 'drafted',
      draft_payload TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (schedule_id) REFERENCES recurring_schedules(id)
    );
  `);
}

function migrateSyncColumns(db) {
  try {
    const cols = db.prepare('PRAGMA table_info(op_log)').all().map(c => c.name);
    if (!cols.includes('base_seq')) {
      db.exec('ALTER TABLE op_log ADD COLUMN base_seq INTEGER');
    }
    if (!cols.includes('device_id')) {
      db.exec("ALTER TABLE op_log ADD COLUMN device_id TEXT DEFAULT ''");
    }
  } catch (e) {
    // If op_log does not exist yet, createAccountingTables will create it with full columns
  }
}

function createWebPlatformTables(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS payment_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      invoice_id INTEGER NOT NULL,
      kind TEXT NOT NULL DEFAULT 'PAYMENT',
      token TEXT NOT NULL UNIQUE,
      amount REAL NOT NULL,
      expires_at TEXT,
      status TEXT NOT NULL DEFAULT 'OPEN',
      paid_at TEXT,
      payment_ref TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL DEFAULT 'Owner',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      role TEXT NOT NULL,
      permission TEXT NOT NULL,
      PRIMARY KEY (role, permission)
    );

    CREATE TABLE IF NOT EXISTS api_keys (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL,
      scopes_json TEXT NOT NULL DEFAULT '["*"]',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      last_used_at TEXT,
      revoked_at TEXT
    );

    CREATE TABLE IF NOT EXISTS webhook_endpoints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      url TEXT NOT NULL,
      secret TEXT NOT NULL,
      events_json TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      endpoint_id INTEGER NOT NULL,
      event TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      signature TEXT NOT NULL,
      status_code INTEGER,
      response_body TEXT,
      attempt INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'PENDING',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      delivered_at TEXT
    );

    CREATE TABLE IF NOT EXISTS message_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      channel TEXT NOT NULL,
      recipient TEXT NOT NULL,
      template TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'SENT',
      provider_ref TEXT,
      error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS user_companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      company_id INTEGER NOT NULL,
      role TEXT NOT NULL DEFAULT 'Owner',
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
      UNIQUE(user_id, company_id)
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'INFO',
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      ref_type TEXT,
      ref_id TEXT,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
    );
  `);
}

function createPerformanceIndexes(db) {
  // All 10 mandatory performance indexes per §6.6 + Wave 4 indexes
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
    CREATE INDEX IF NOT EXISTS ix_gstr2a_lines_lookup
      ON gstr2a_lines (company_id, period, supplier_gstin);
    CREATE INDEX IF NOT EXISTS ix_payment_links_token
      ON payment_links (token);
    CREATE INDEX IF NOT EXISTS ix_payment_links_invoice
      ON payment_links (company_id, invoice_id);
    CREATE INDEX IF NOT EXISTS ix_api_keys_hash
      ON api_keys (key_hash);
    CREATE INDEX IF NOT EXISTS ix_webhook_deliveries_endpoint
      ON webhook_deliveries (endpoint_id, status);
    CREATE INDEX IF NOT EXISTS ix_conflicts_company_status
      ON conflicts (company_id, status);
    CREATE INDEX IF NOT EXISTS ix_op_log_entity_id
      ON op_log (entity, entity_id);
    CREATE INDEX IF NOT EXISTS ix_notifications_company_read
      ON notifications (company_id, read_at);
  `);
}

/**
 * Guarantees the database has at least one company to own the seeded accounting
 * masters (ledger groups, voucher types, godowns, tax unit).
 *
 * The masters are seeded per company, so a database with no company row would be
 * seeded with nothing — leaving the user with no chart of accounts and no voucher
 * types, with no error to explain why. This runs before seeding so that can never
 * happen, on a fresh install or after a company was deleted.
 *
 * @param {object} db
 * @returns {number} the id of the company that owns the seeded masters
 */
function ensureDefaultCompany(db) {
  const count = db.prepare('SELECT COUNT(*) as cnt FROM company').get();
  if (count && count.cnt > 0) {
    const first = db.prepare('SELECT id FROM company ORDER BY id LIMIT 1').get();
    return first ? Number(first.id) : 1;
  }
  db.prepare("INSERT INTO company (name) VALUES ('My Company')").run();
  const created = db.prepare('SELECT id FROM company ORDER BY id DESC LIMIT 1').get();
  return created ? Number(created.id) : 1;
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

    // 6. Seed TDS / TCS Master Rates (§Wave 2 Item 28)
    const tdsCount = db.prepare('SELECT COUNT(*) as cnt FROM tds_tcs_rates').get();
    if (!tdsCount || tdsCount.cnt === 0) {
      const defaultRates = [
        { kind: 'TDS', section: '194C', nature: 'Contractor Payments', rate: 1.0, threshold: 100000, effective_from: '2026-04-01' },
        { kind: 'TDS', section: '194J', nature: 'Professional & Technical Fees', rate: 10.0, threshold: 30000, effective_from: '2026-04-01' },
        { kind: 'TDS', section: '194I_PLANT', nature: 'Rent of Plant & Machinery', rate: 2.0, threshold: 240000, effective_from: '2026-04-01' },
        { kind: 'TDS', section: '194I_LAND', nature: 'Rent of Land, Building or Furniture', rate: 10.0, threshold: 240000, effective_from: '2026-04-01' },
        { kind: 'TDS', section: '194H', nature: 'Commission or Brokerage', rate: 5.0, threshold: 15000, effective_from: '2026-04-01' },
        { kind: 'TDS', section: '194Q', nature: 'Purchase of Goods > 50L', rate: 0.1, threshold: 5000000, effective_from: '2026-04-01' },
        { kind: 'TCS', section: '206C(1H)', nature: 'Sale of Goods > 50L', rate: 0.1, threshold: 5000000, effective_from: '2026-04-01' },
      ];
      for (const r of defaultRates) {
        db.prepare(`
          INSERT INTO tds_tcs_rates (kind, section, nature, rate, threshold, effective_from)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(r.kind, r.section, r.nature, r.rate, r.threshold, r.effective_from);
      }
    }

    // 7. Seed Default Role Permissions (§Wave 4 Item 36)
    const permCount = db.prepare('SELECT COUNT(*) as cnt FROM role_permissions').get();
    if (!permCount || permCount.cnt === 0) {
      const defaultRolePerms = [
        // Owner - wildcard
        { role: 'Owner', permission: '*' },
        // Accountant
        { role: 'Accountant', permission: 'vouchers.read' },
        { role: 'Accountant', permission: 'vouchers.write' },
        { role: 'Accountant', permission: 'reports.read' },
        { role: 'Accountant', permission: 'masters.read' },
        { role: 'Accountant', permission: 'masters.write' },
        { role: 'Accountant', permission: 'settlements.write' },
        { role: 'Accountant', permission: 'invoices.read' },
        { role: 'Accountant', permission: 'invoices.write' },
        { role: 'Accountant', permission: 'customers.read' },
        { role: 'Accountant', permission: 'customers.write' },
        { role: 'Accountant', permission: 'products.read' },
        { role: 'Accountant', permission: 'products.write' },
        { role: 'Accountant', permission: 'inventory.read' },
        { role: 'Accountant', permission: 'inventory.write' },
        // Sales
        { role: 'Sales', permission: 'invoices.read' },
        { role: 'Sales', permission: 'invoices.write' },
        { role: 'Sales', permission: 'customers.read' },
        { role: 'Sales', permission: 'customers.write' },
        { role: 'Sales', permission: 'products.read' },
        { role: 'Sales', permission: 'vouchers.read' },
        // Viewer
        { role: 'Viewer', permission: 'vouchers.read' },
        { role: 'Viewer', permission: 'invoices.read' },
        { role: 'Viewer', permission: 'reports.read' },
        { role: 'Viewer', permission: 'masters.read' },
        { role: 'Viewer', permission: 'customers.read' },
        { role: 'Viewer', permission: 'products.read' },
        { role: 'Viewer', permission: 'inventory.read' },
        // Auditor
        { role: 'Auditor', permission: 'reports.read' },
        { role: 'Auditor', permission: 'audit.read' },
        { role: 'Auditor', permission: 'vouchers.read' },
        { role: 'Auditor', permission: 'masters.read' },
        { role: 'Auditor', permission: 'invoices.read' },
      ];
      for (const rp of defaultRolePerms) {
        db.prepare(`
          INSERT OR IGNORE INTO role_permissions (role, permission)
          VALUES (?, ?)
        `).run(rp.role, rp.permission);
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
          // Read the new ledger id back by name instead of trusting
          // last_insert_rowid(). Some database wrappers do not surface it, and a
          // lost id silently drops the party line from the voucher's double
          // entry — which makes every party balance, ageing figure and trial
          // balance wrong, with no error.
          const created = db
            .prepare('SELECT id FROM ledgers WHERE company_id = ? AND name = ? ORDER BY id DESC LIMIT 1')
            .get(companyId, cust.name);
          partyLedgerId = created ? Number(created.id) : Number(res.lastInsertRowid || 0);
          ledgerMap.set(partyLedgerKey, partyLedgerId);
        } else {
          partyLedgerId = ledgerMap.get(partyLedgerKey);
        }
      }
    }

    // Insert voucher
    // NOTE: party_id on a voucher is the CUSTOMER id (the same value the legacy
    // invoice's customer_id carried, and the same value ledgers.party_id uses).
    // It must NOT be the ledger id: every party-keyed query on vouchers joins
    // party_id to customers.id, and a ledger id there silently matches nothing.
    const vRes = db.prepare(`
      INSERT INTO vouchers (
        company_id, voucher_type_id, voucher_no, voucher_date, party_id,
        place_of_supply_code, narration, reference_no, reference_date,
        sub_total, discount_total, cgst_total, sgst_total, igst_total, cess_total,
        rcm_tax_total, grand_total, amount_in_words, is_posted, is_cancelled,
        notes, terms, source, einvoice_status, eway_bill_status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?, 'LEGACY_INVOICE', 'NOT_APPLICABLE', 'NOT_APPLICABLE')
    `).run(
      companyId, voucherTypeId, inv.invoice_no, inv.invoice_date, inv.customer_id || 0,
      inv.place_of_supply || '', `Migrated ${inv.type} ${inv.invoice_no}`, inv.invoice_no, inv.invoice_date,
      inv.sub_total || 0, inv.discount_total || 0, inv.cgst_total || 0, inv.sgst_total || 0, inv.igst_total || 0, inv.cess_total || 0,
      inv.rcm_tax_total || 0, inv.grand_total || 0, inv.amount_in_words || '',
      inv.notes || '', inv.terms || ''
    );

    // Read the new voucher's id back by its natural key instead of trusting
    // last_insert_rowid(). Some database wrappers do not surface it, and a lost
    // id writes voucher_items / stock_ledger / voucher_entries against
    // voucher_id = 0 — which silently empties the GSTR-1 line items, the HSN
    // summary and every party balance, with no error anywhere.
    const createdVoucher = db
      .prepare(
        'SELECT id FROM vouchers WHERE company_id = ? AND voucher_no = ? AND reference_no = ? ORDER BY id DESC LIMIT 1'
      )
      .get(companyId, inv.invoice_no, inv.invoice_no);
    const voucherId = createdVoucher ? Number(createdVoucher.id) : Number(vRes.lastInsertRowid || 0);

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
        `).run(companyId, voucherId, partyLedgerId, inv.customer_id || 0, inv.invoice_date, grand, `Sales ${inv.invoice_no}`);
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
        `).run(companyId, voucherId, partyLedgerId, inv.customer_id || 0, inv.invoice_date, grand, `Purchase ${inv.invoice_no}`);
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
        `).run(companyId, voucherId, partyLedgerId, inv.customer_id || 0, inv.invoice_date, grand, `Credit Note ${inv.invoice_no}`);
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
  createLegacyTables,
  ensureDefaultCompany,
  runMigrations,
  backfillLegacyInvoices,
};
