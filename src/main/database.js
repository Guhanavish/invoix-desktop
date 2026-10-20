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

  if (!dbExists) {
    createTables();
    seedDefaultCompany();
    saveDatabase();
  } else {
    ensureTables();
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
