const { getDatabase, saveDatabase } = require('../database');
const fs = require('fs');
const AdmZip = require('adm-zip');

function exportCompany(companyId, filePath) {
  const db = getDatabase();

  const company = db.prepare('SELECT * FROM company WHERE id = ?').get(companyId);
  if (!company) throw new Error('Company not found');

  const customers = db.prepare('SELECT * FROM customers').all();
  const products = db.prepare('SELECT * FROM products').all();

  const invoices = db.prepare('SELECT * FROM invoices WHERE company_id = ?').all(companyId);
  const invoiceIds = invoices.map(i => i.id);

  const invoiceItems = invoiceIds.length > 0
    ? db.prepare(`SELECT * FROM invoice_items WHERE invoice_id IN (${invoiceIds.map(() => '?').join(',')})`).all(...invoiceIds)
    : [];

  const ewayBills = invoiceIds.length > 0
    ? db.prepare(`SELECT * FROM eway_bills WHERE invoice_id IN (${invoiceIds.map(() => '?').join(',')})`).all(...invoiceIds)
    : [];

  const backup = {
    version: 2,
    exported_at: new Date().toISOString(),
    company_name: company.name,
    company,
    customers,
    products,
    invoices,
    invoice_items: invoiceItems,
    eway_bills: ewayBills,
  };

  const jsonContent = JSON.stringify(backup, null, 2);

  // Save as zip
  const zipPath = filePath.replace(/\.json$/i, '') + '.zip';
  const zip = new AdmZip();
  zip.addFile('backup.json', Buffer.from(jsonContent, 'utf8'));
  zip.writeZip(zipPath);

  return { success: true, filePath: zipPath, companyName: company.name };
}

function importCompany(filePath, options = {}) {
  const { overwriteConflicts = false } = options;
  const conflicts = [];
  let backup;

  if (filePath.toLowerCase().endsWith('.zip')) {
    const zip = new AdmZip(filePath);
    const entries = zip.getEntries();
    const jsonEntry = entries.find(e => e.entryName === 'backup.json');
    if (!jsonEntry) throw new Error('backup.json not found inside the zip file');
    const raw = jsonEntry.getData().toString('utf8');
    backup = JSON.parse(raw);
  } else {
    const raw = fs.readFileSync(filePath, 'utf8');
    backup = JSON.parse(raw);
  }

  if (!backup.version || !backup.company) {
    throw new Error('Invalid backup file');
  }

  const db = getDatabase();

  // Check if company with same name or GSTIN exists
  const existing = db.prepare(
    `SELECT id FROM company WHERE name = ? OR (gstin != '' AND gstin = ?)`
  ).get(backup.company.name, backup.company.gstin || '');

  if (existing) {
    throw new Error(`Company "${backup.company.name}" already exists. Delete it first or rename to avoid conflict.`);
  }

  // Insert company
  const companyResult = db.prepare(`
    INSERT INTO company (name, gstin, pan, address, city, state, state_code, pincode,
      phone, email, website, bank_name, bank_account, bank_branch, bank_ifsc,
      invoice_prefix, invoice_last_number, pdf_path, bill_theme)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    backup.company.name, backup.company.gstin || '', backup.company.pan || '',
    backup.company.address || '', backup.company.city || '', backup.company.state || '',
    backup.company.state_code || 0, backup.company.pincode || '',
    backup.company.phone || '', backup.company.email || '', backup.company.website || '',
    backup.company.bank_name || '', backup.company.bank_account || '',
    backup.company.bank_branch || '', backup.company.bank_ifsc || '',
    backup.company.invoice_prefix || 'INV-', backup.company.invoice_last_number || 0,
    backup.company.pdf_path || '', backup.company.bill_theme || ''
  );
  const newCompanyId = companyResult.lastInsertRowid;

  // Map old IDs to existing/new IDs for customers (match by name or GSTIN)
  const customerIdMap = {};
  for (const c of (backup.customers || [])) {
    const existing = db.prepare(
      `SELECT id, name, gstin, address, city, state, state_code, pincode, phone, email
       FROM customers WHERE name = ? OR (gstin != '' AND ? != '' AND gstin = ?)`
    ).get(c.name, c.gstin || '', c.gstin || '');
    if (existing) {
      customerIdMap[c.id] = existing.id;
      const fields = ['name', 'gstin', 'address', 'city', 'state', 'state_code', 'pincode', 'phone', 'email'];
      const updates = [];
      for (const f of fields) {
        const existVal = String(existing[f] ?? '').trim();
        const incomingVal = String(c[f] ?? '').trim();
        if (incomingVal && incomingVal !== existVal) {
          if (!existVal) {
            updates.push({ field: f, value: c[f] ?? '' });
          } else {
            conflicts.push({
              entity: 'customer',
              id: existing.id,
              name: existing.name,
              field: f,
              existingValue: existing[f],
              incomingValue: c[f],
            });
            if (overwriteConflicts) {
              updates.push({ field: f, value: c[f] ?? '' });
            }
          }
        }
      }
      if (updates.length > 0) {
        const setClause = updates.map(u => `${u.field} = ?`).join(', ');
        const vals = updates.map(u => u.value);
        db.prepare(`UPDATE customers SET ${setClause} WHERE id = ?`).run(...vals, existing.id);
      }
    } else {
      const r = db.prepare(`
        INSERT INTO customers (name, gstin, address, city, state, state_code, pincode, phone, email)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(c.name || '', c.gstin || '', c.address || '', c.city || '', c.state || '',
        c.state_code || 0, c.pincode || '', c.phone || '', c.email || '');
      customerIdMap[c.id] = r.lastInsertRowid;
    }
  }

  // Map old IDs to existing/new IDs for products (match by name)
  const productIdMap = {};
  for (const p of (backup.products || [])) {
    const existing = db.prepare(
      `SELECT id, name, description, hsn_code, unit, price, gst_rate, cess, is_service
       FROM products WHERE name = ?`
    ).get(p.name);
    if (existing) {
      productIdMap[p.id] = existing.id;
      const fields = ['description', 'hsn_code', 'unit', 'price', 'gst_rate', 'cess', 'is_service'];
      const updates = [];
      for (const f of fields) {
        const existVal = String(existing[f] ?? '').trim();
        const incomingVal = String(p[f] ?? '').trim();
        if (incomingVal && incomingVal !== existVal) {
          if (!existVal || existVal === '0') {
            updates.push({ field: f, value: p[f] ?? '' });
          } else {
            conflicts.push({
              entity: 'product',
              id: existing.id,
              name: existing.name,
              field: f,
              existingValue: existing[f],
              incomingValue: p[f],
            });
            if (overwriteConflicts) {
              updates.push({ field: f, value: p[f] ?? '' });
            }
          }
        }
      }
      if (updates.length > 0) {
        const setClause = updates.map(u => `${u.field} = ?`).join(', ');
        const vals = updates.map(u => u.value);
        db.prepare(`UPDATE products SET ${setClause} WHERE id = ?`).run(...vals, existing.id);
      }
    } else {
      const r = db.prepare(`
        INSERT INTO products (name, description, hsn_code, unit, price, gst_rate, cess, is_service)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(p.name || '', p.description || '', p.hsn_code || '', p.unit || 'Nos',
        p.price || 0, p.gst_rate || 0, p.cess || 0, p.is_service ? 1 : 0);
      productIdMap[p.id] = r.lastInsertRowid;
    }
  }

  // Map old invoice IDs to new IDs
  const invoiceIdMap = {};

  for (const inv of (backup.invoices || [])) {
    const newCustomerId = customerIdMap[inv.customer_id];
    if (!newCustomerId) {
      const r = db.prepare(`INSERT INTO customers (name) VALUES (?)`).run('Unknown (Restored)');
      customerIdMap[inv.customer_id] = r.lastInsertRowid;
    }
    const actualCustomerId = customerIdMap[inv.customer_id] || 1;

    const r = db.prepare(`
      INSERT INTO invoices (
        invoice_no, invoice_date, customer_id, company_id, type, place_of_supply, supply_type,
        sub_total, discount_total, cgst_total, sgst_total, igst_total, cess_total, grand_total,
        amount_in_words, is_reverse_charge, eway_bill_no, eway_bill_date, irn, ack_no, ack_date,
        vehicle_no, delivery_note_ref, buyers_order_no, dispatch_doc_no, dispatched_through,
        bill_of_lading_no, terms_of_delivery, mode_terms_of_payment, other_references, destination,
        notes, terms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      inv.invoice_no, inv.invoice_date, actualCustomerId, newCompanyId,
      inv.type || 'Sales', inv.place_of_supply || '', inv.supply_type || 'B2B',
      inv.sub_total || 0, inv.discount_total || 0, inv.cgst_total || 0, inv.sgst_total || 0,
      inv.igst_total || 0, inv.cess_total || 0, inv.grand_total || 0,
      inv.amount_in_words || '', inv.is_reverse_charge ? 1 : 0,
      inv.eway_bill_no || '', inv.eway_bill_date || '', inv.irn || '',
      inv.ack_no || '', inv.ack_date || '',
      inv.vehicle_no || '', inv.delivery_note_ref || '', inv.buyers_order_no || '',
      inv.dispatch_doc_no || '', inv.dispatched_through || '',
      inv.bill_of_lading_no || '', inv.terms_of_delivery || '',
      inv.mode_terms_of_payment || '', inv.other_references || '', inv.destination || '',
      inv.notes || '', inv.terms || ''
    );
    invoiceIdMap[inv.id] = r.lastInsertRowid;
  }

  // Insert invoice items with new invoice IDs
  for (const item of (backup.invoice_items || [])) {
    const newInvoiceId = invoiceIdMap[item.invoice_id];
    if (!newInvoiceId) continue;

    db.prepare(`
      INSERT INTO invoice_items (
        invoice_id, product_id, description, hsn_code, quantity, unit, rate,
        discount_percent, taxable_value, gst_rate, cgst, sgst, igst, cess, total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      newInvoiceId, item.product_id ? (productIdMap[item.product_id] || null) : null,
      item.description || '', item.hsn_code || '', item.quantity || 0, item.unit || 'Nos',
      item.rate || 0, item.discount_percent || 0, item.taxable_value || 0,
      item.gst_rate || 0, item.cgst || 0, item.sgst || 0, item.igst || 0,
      item.cess || 0, item.total || 0
    );
  }

  // Insert eway bills
  for (const ewb of (backup.eway_bills || [])) {
    const newInvoiceId = invoiceIdMap[ewb.invoice_id];
    if (!newInvoiceId) continue;

    db.prepare(`
      INSERT INTO eway_bills (invoice_id, eway_bill_no, eway_bill_date, valid_from, valid_to,
        part_a_json, part_b_json, transporter_name, transporter_id, vehicle_no, distance)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      newInvoiceId, ewb.eway_bill_no || '', ewb.eway_bill_date || '',
      ewb.valid_from || '', ewb.valid_to || '',
      ewb.part_a_json || '', ewb.part_b_json || '',
      ewb.transporter_name || '', ewb.transporter_id || '',
      ewb.vehicle_no || '', ewb.distance || 0
    );
  }

  saveDatabase();
  return {
    success: true,
    companyId: newCompanyId,
    companyName: backup.company.name,
    invoicesRestored: backup.invoices ? backup.invoices.length : 0,
    customersRestored: backup.customers ? backup.customers.length : 0,
    productsRestored: backup.products ? backup.products.length : 0,
    conflicts,
  };
}

module.exports = { exportCompany, importCompany };
