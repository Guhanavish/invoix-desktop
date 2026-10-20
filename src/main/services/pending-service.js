const { getDatabase, saveDatabase } = require('../database');
const invoiceService = require('./invoice-service');
const syncService = require('./sync-service');

function getBaseUrl() {
  const c = syncService.loadConfig();
  const base = String(c.serverUrl || '').replace(/\/+$/, '');
  if (!base) throw new Error('Web Sync is not configured. Set the Web Portal URL in Settings.');
  const token = c.token;
  if (!token) throw new Error('Not signed in to Web Sync. Sign in first.');
  return { base, token };
}

async function listPending() {
  const { base, token } = getBaseUrl();
  const res = await fetch(`${base}/api/pending`, { headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Failed to load pending invoices (HTTP ${res.status})`);
  return data.invoices || [];
}

// Matches a customer by GSTIN (preferred) then name; creates one if missing.
// Returns { id } and updates fields on match.
function findOrCreateCustomer(p) {
  const db = getDatabase();
  const gstin = String(p.customer.gstin || '').trim();
  const name = String(p.customer.name || '').trim();
  if (!name) throw new Error('Customer name is required');

  let existing = null;
  if (gstin) {
    existing = db.prepare(`SELECT * FROM customers WHERE gstin != '' AND gstin = ? COLLATE NOCASE`).get(gstin);
  }
  if (!existing) {
    existing = db.prepare(`SELECT * FROM customers WHERE name = ? COLLATE NOCASE`).get(name);
  }

  const fields = {
    name,
    gstin,
    address: p.customer.address || '',
    city: p.customer.city || '',
    state: p.customer.state || '',
    state_code: p.customer.state_code || 0,
    pincode: p.customer.pincode || '',
    phone: p.customer.phone || '',
    email: p.customer.email || '',
  };

  if (existing) {
    const keys = Object.keys(fields);
    const changes = keys.filter((k) => String(existing[k] ?? '') !== String(fields[k]));
    if (changes.length > 0) {
      const setClause = changes.map((k) => `${k} = ?`).join(', ');
      const vals = changes.map((k) => fields[k]);
      db.prepare(`UPDATE customers SET ${setClause} WHERE id = ?`).run(...vals, existing.id);
      saveDatabase();
    }
    return { id: existing.id };
  }

  const r = db.prepare(`
    INSERT INTO customers (name, gstin, address, city, state, state_code, pincode, phone, email)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(fields.name, fields.gstin, fields.address, fields.city, fields.state,
    fields.state_code, fields.pincode, fields.phone, fields.email);
  saveDatabase();
  return { id: r.lastInsertRowid };
}

// Matches a product by name/HSN and returns its id, or null (item is kept as a
// free-text line so approval is never blocked by missing products).
function matchProduct(item) {
  const db = getDatabase();
  const name = String(item.description || '').trim();
  if (!name) return null;
  const row = db.prepare(`SELECT id FROM products WHERE name = ? COLLATE NOCASE LIMIT 1`).get(name);
  return row ? row.id : null;
}

function getDefaultCompanyId() {
  const db = getDatabase();
  const row = db.prepare('SELECT id FROM company ORDER BY id LIMIT 1').get();
  return row ? row.id : 1;
}

// Approve: writes the invoice into the local DB (with local numbering + taxes),
// then removes it from the server's pending queue.
async function approvePending(id) {
  const { base, token } = getBaseUrl();
  const invoices = await listPending();
  const pending = invoices.find((p) => p.id === id);
  if (!pending) throw new Error('Pending invoice not found on the server.');

  const customerId = findOrCreateCustomer(pending).id;
  const items = (pending.items || []).map((it) => ({
    description: it.description,
    hsn_code: it.hsn_code,
    quantity: it.quantity,
    unit: it.unit || 'Nos',
    rate: it.rate,
    discount_percent: it.discount_percent,
    gst_rate: it.gst_rate,
    cess: it.cess,
    product_id: matchProduct(it),
  }));

  const invoice = invoiceService.createInvoice({
    customer_id: customerId,
    company_id: getDefaultCompanyId(),
    type: pending.type || 'Sales',
    supply_type: pending.supply_type || 'B2B',
    place_of_supply: pending.place_of_supply || '',
    invoice_date: pending.invoice_date || new Date().toISOString().slice(0, 10),
    due_date: pending.due_date || '',
    notes: pending.notes || '',
    terms: pending.terms || '',
    items,
  });

  // Remove from the server queue only after the local write succeeded.
  const del = await fetch(`${base}/api/pending/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
  const delData = await del.json().catch(() => ({}));
  if (!del.ok && del.status !== 404) {
    return { success: false, warning: 'Invoice was saved locally, but removing it from the server queue failed: ' + (delData.error || `HTTP ${del.status}`), invoice };
  }

  return { success: true, invoice };
}

// Reject: removes the draft from the server without touching local data.
async function rejectPending(id) {
  const { base, token } = getBaseUrl();
  const res = await fetch(`${base}/api/pending/${id}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404) {
    throw new Error(data.error || `Failed to delete pending invoice (HTTP ${res.status})`);
  }
  return { success: true };
}

module.exports = { listPending, approvePending, rejectPending };
