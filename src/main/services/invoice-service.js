const { getDatabase, saveDatabase } = require('../database');
const core = require('../../../packages/invoix-core/src');

function getTableColumns(db, tableName) {
  try {
    return db.prepare(`PRAGMA table_info(${tableName})`).all().map((c) => c.name);
  } catch (e) {
    return [];
  }
}

function insertDynamicRow(db, tableName, payload, tableCols) {
  const cols = Object.keys(payload).filter((k) => tableCols.includes(k));
  const placeholders = cols.map(() => '?').join(', ');
  const vals = cols.map((k) => payload[k]);
  return db.prepare(`INSERT INTO ${tableName} (${cols.join(', ')}) VALUES (${placeholders})`).run(...vals);
}

function createInvoice(data) {
  const db = getDatabase();
  const { items, ...invoiceData } = data;

  const companyId = invoiceData.company_id || 1;
  const company = db.prepare('SELECT * FROM company WHERE id = ?').get(companyId);
  if (!company) throw new Error('Company not found');
  const nextNum = (company.invoice_last_number || 0) + 1;
  const invoiceNo = invoiceData.invoice_no ||
    `${company.invoice_prefix}${String(nextNum).padStart(4, '0')}`;

  const submissionId = String(invoiceData.submission_id || '').trim();
  if (submissionId) {
    const existing = db.prepare(`
      SELECT i.*, c.name as customer_name, c.gstin as customer_gstin
      FROM invoices i JOIN customers c ON i.customer_id = c.id WHERE i.submission_id = ?
    `).get(submissionId);
    if (existing) {
      if (Number(existing.company_id) !== Number(companyId)) throw new Error('This submission belongs to another company.');
      if (invoiceData.counter_sale) saveDatabase();
      existing.items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(existing.id);
      try {
        existing.eway_bill = db.prepare('SELECT * FROM eway_bills WHERE invoice_id = ? ORDER BY id DESC LIMIT 1').get(existing.id) || null;
      } catch (e) {
        existing.eway_bill = null;
      }
      return existing;
    }
  }

  let taxUnit = null;
  if (invoiceData.tax_unit_id) {
    try {
      taxUnit = db.prepare('SELECT * FROM tax_units WHERE id = ?').get(invoiceData.tax_unit_id);
    } catch (e) {
      taxUnit = null;
    }
  }

  const { processedItems, subTotal, discountTotal, cgstTotal, sgstTotal, igstTotal, cessTotal,
    otherCharges, roundOff, grandTotal, isRcm, rcmCgstTotal, rcmSgstTotal, rcmIgstTotal, rcmTaxTotal, taxTotal } =
    calculateInvoice(db, company, companyId, invoiceData, items, taxUnit);
  const counterSale = invoiceData.counter_sale;
  if (counterSale) {
    if (invoiceData.type !== 'Sales' || !processedItems.length) throw new Error('A counter sale needs at least one item.');
    if (Number(counterSale.expectedTotal) !== grandTotal) throw new Error('Prices have changed. Review the updated total.');
    if (counterSale.mode === 'Cash' && (!Number.isFinite(Number(counterSale.tendered)) || Number(counterSale.tendered) < grandTotal)) {
      throw new Error('Cash tendered must cover the total.');
    }
  }

  let invoiceId;
  db.exec('BEGIN TRANSACTION');
  try {
    if (counterSale && !invoiceData.customer_id) {
      const name = String(invoiceData.customer_name || '').trim() || 'Counter Customer';
      const phone = String(invoiceData.customer_phone || '').trim();
      const match = phone || name === 'Counter Customer'
        ? db.prepare("SELECT id FROM customers WHERE name = ? AND COALESCE(phone, '') = ? AND COALESCE(gstin, '') = '' ORDER BY id LIMIT 1").get(name, phone)
        : null;
      invoiceData.customer_id = match?.id || db.prepare('INSERT INTO customers (name, phone) VALUES (?, ?)').run(name, phone).lastInsertRowid;
    }

    const cust = invoiceData.customer_id
      ? db.prepare('SELECT * FROM customers WHERE id = ?').get(invoiceData.customer_id)
      : null;

    // Resolve address roles if not explicitly supplied
    let billFromAddress = invoiceData.bill_from_address || '';
    if (!billFromAddress && company) {
      billFromAddress = [
        company.name,
        taxUnit?.address || company.address,
        [taxUnit?.locality || company.locality, taxUnit?.district || company.district].filter(Boolean).join(', '),
        [taxUnit?.city || company.city, taxUnit?.pincode || company.pincode].filter(Boolean).join(' - '),
        (taxUnit?.state || company.state)
          ? `State: ${taxUnit?.state || company.state}${(taxUnit?.state_code || company.state_code) ? ` (${taxUnit?.state_code || company.state_code})` : ''}`
          : '',
        (taxUnit?.gstin || company.gstin) ? `GSTIN: ${taxUnit?.gstin || company.gstin}` : '',
        [company.phone, company.alt_phone].filter(Boolean).length ? `Tel: ${[company.phone, company.alt_phone].filter(Boolean).join(', ')}` : '',
      ].filter(Boolean).join('\n');
    }

    const dispatchFromAddress = invoiceData.dispatch_from_address || '';

    let billToAddress = invoiceData.bill_to_address || '';
    if (!billToAddress && cust) {
      billToAddress = [
        cust.name,
        cust.address,
        [cust.district, cust.city, cust.pincode].filter(Boolean).join(', '),
        cust.state ? `State: ${cust.state}${cust.state_code ? ` (${cust.state_code})` : ''}` : '',
        `GSTIN: ${cust.gstin || 'URP'}`,
      ].filter(Boolean).join('\n');
    }

    const shipToAddress = invoiceData.ship_to_address || '';
    const invType = invoiceData.type || 'Sales';
    const isPurchase = invType === 'Purchase';
    const dispatchSame = invoiceData.dispatch_same_as_bill_from !== undefined
      ? (invoiceData.dispatch_same_as_bill_from ? 1 : 0)
      : ((dispatchFromAddress || invoiceData.dispatch_from_name || invoiceData.dispatch_from_gstin) ? 0 : 1);
    const shipSame = invoiceData.ship_same_as_bill_to !== undefined
      ? (invoiceData.ship_same_as_bill_to ? 1 : 0)
      : ((shipToAddress || invoiceData.ship_to_name || invoiceData.ship_to_gstin) ? 0 : 1);

    const invCols = getTableColumns(db, 'invoices');
    const invoiceRecord = {
      invoice_no: String(invoiceNo),
      invoice_date: invoiceData.invoice_date,
      customer_id: invoiceData.customer_id,
      company_id: companyId,
      type: invType,
      place_of_supply: invoiceData.place_of_supply || '',
      supply_type: invoiceData.supply_type || 'B2B',
      sub_total: subTotal,
      discount_total: discountTotal,
      cgst_total: cgstTotal,
      sgst_total: sgstTotal,
      igst_total: igstTotal,
      cess_total: cessTotal,
      other_charges_label: String(invoiceData.other_charges_label || ''),
      other_charges: otherCharges,
      round_off: roundOff,
      grand_total: grandTotal,
      amount_in_words: invoiceData.amount_in_words || numberToWords(grandTotal),
      tax_amount_in_words: invoiceData.tax_amount_in_words || numberToWords(taxTotal),
      e_and_oe: invoiceData.e_and_oe !== undefined ? (invoiceData.e_and_oe ? 1 : 0) : (company.default_e_and_oe !== undefined ? (company.default_e_and_oe ? 1 : 0) : 1),
      include_eway_annexure: invoiceData.include_eway_annexure !== undefined ? (invoiceData.include_eway_annexure ? 1 : 0) : (invoiceData.eway_bill_no ? 1 : 0),
      is_reverse_charge: isRcm ? 1 : 0,
      rcm_cgst_total: rcmCgstTotal,
      rcm_sgst_total: rcmSgstTotal,
      rcm_igst_total: rcmIgstTotal,
      rcm_tax_total: rcmTaxTotal,
      eway_bill_no: String(invoiceData.eway_bill_no || ''),
      eway_bill_date: String(invoiceData.eway_bill_date || ''),
      irn: String(invoiceData.irn || ''),
      ack_no: String(invoiceData.ack_no || ''),
      ack_date: String(invoiceData.ack_date || ''),
      signed_invoice: String(invoiceData.signed_invoice || ''),
      signed_qr: String(invoiceData.signed_qr || ''),
      vehicle_no: String(invoiceData.vehicle_no || ''),
      delivery_note_ref: String(invoiceData.delivery_note_ref || ''),
      delivery_note_date: String(invoiceData.delivery_note_date || ''),
      supplier_ref: String(invoiceData.supplier_ref || ''),
      supplier_ref_date: String(invoiceData.supplier_ref_date || ''),
      buyers_order_no: String(invoiceData.buyers_order_no || ''),
      buyers_order_date: String(invoiceData.buyers_order_date || ''),
      dispatch_doc_no: String(invoiceData.dispatch_doc_no || ''),
      dispatched_through: String(invoiceData.dispatched_through || ''),
      bill_of_lading_no: String(invoiceData.bill_of_lading_no || ''),
      bill_of_lading_date: String(invoiceData.bill_of_lading_date || ''),
      terms_of_delivery: String(invoiceData.terms_of_delivery || ''),
      mode_terms_of_payment: String(invoiceData.mode_terms_of_payment || ''),
      other_references: String(invoiceData.other_references || ''),
      destination: String(invoiceData.destination || ''),
      due_date: String(invoiceData.due_date || ''),
      tax_unit_id: Number(invoiceData.tax_unit_id) || 0,
      bill_from_address: billFromAddress,
      bill_from_name: String(invoiceData.bill_from_name ?? company.name ?? ''),
      bill_from_gstin: String(invoiceData.bill_from_gstin ?? company.gstin ?? ''),
      bill_from_phone: String(invoiceData.bill_from_phone ?? company.phone ?? ''),
      bill_from_alt_phone: String(invoiceData.bill_from_alt_phone ?? company.alt_phone ?? ''),
      bill_from_email: String(invoiceData.bill_from_email ?? company.email ?? ''),
      bill_from_state: String(invoiceData.bill_from_state ?? company.state ?? ''),
      bill_from_state_code: Number(invoiceData.bill_from_state_code ?? company.state_code ?? 0) || 0,
      bill_from_pincode: String(invoiceData.bill_from_pincode ?? company.pincode ?? ''),
      dispatch_from_address: dispatchFromAddress,
      dispatch_same_as_bill_from: dispatchSame,
      dispatch_from_name: String(invoiceData.dispatch_from_name ?? (dispatchSame ? '' : (taxUnit?.name || ''))),
      dispatch_from_gstin: String(invoiceData.dispatch_from_gstin ?? (dispatchSame ? '' : (taxUnit?.gstin || ''))),
      dispatch_from_city: String(invoiceData.dispatch_from_city ?? (dispatchSame ? '' : (taxUnit?.city || ''))),
      dispatch_from_district: String(invoiceData.dispatch_from_district ?? (dispatchSame ? '' : (taxUnit?.district || ''))),
      dispatch_from_state: String(invoiceData.dispatch_from_state ?? (dispatchSame ? '' : (taxUnit?.state || ''))),
      dispatch_from_state_code: Number(invoiceData.dispatch_from_state_code ?? (dispatchSame ? 0 : (taxUnit?.state_code || 0))) || 0,
      dispatch_from_pincode: String(invoiceData.dispatch_from_pincode ?? (dispatchSame ? '' : (taxUnit?.pincode || ''))),
      bill_to_address: billToAddress,
      bill_to_name: String(invoiceData.bill_to_name ?? cust?.name ?? ''),
      bill_to_gstin: String(invoiceData.bill_to_gstin ?? cust?.gstin ?? ''),
      bill_to_phone: String(invoiceData.bill_to_phone ?? cust?.phone ?? ''),
      bill_to_email: String(invoiceData.bill_to_email ?? cust?.email ?? ''),
      bill_to_city: String(invoiceData.bill_to_city ?? cust?.city ?? ''),
      bill_to_district: String(invoiceData.bill_to_district ?? cust?.district ?? ''),
      bill_to_state: String(invoiceData.bill_to_state ?? cust?.state ?? ''),
      bill_to_state_code: Number(invoiceData.bill_to_state_code ?? cust?.state_code ?? 0) || 0,
      bill_to_pincode: String(invoiceData.bill_to_pincode ?? cust?.pincode ?? ''),
      ship_to_address: shipToAddress,
      ship_same_as_bill_to: shipSame,
      ship_to_name: String(invoiceData.ship_to_name ?? ''),
      ship_to_gstin: String(invoiceData.ship_to_gstin ?? ''),
      ship_to_city: String(invoiceData.ship_to_city ?? ''),
      ship_to_district: String(invoiceData.ship_to_district ?? ''),
      ship_to_state: String(invoiceData.ship_to_state ?? ''),
      ship_to_state_code: Number(invoiceData.ship_to_state_code ?? 0) || 0,
      ship_to_pincode: String(invoiceData.ship_to_pincode ?? ''),
      seller_bank_holder: String(invoiceData.seller_bank_holder ?? (isPurchase ? '' : (company.bank_account_holder || company.name || ''))),
      seller_bank_name: String(invoiceData.seller_bank_name ?? (isPurchase ? '' : (company.bank_name || ''))),
      seller_bank_account: String(invoiceData.seller_bank_account ?? (isPurchase ? '' : (company.bank_account || ''))),
      seller_bank_branch: String(invoiceData.seller_bank_branch ?? (isPurchase ? '' : (company.bank_branch || ''))),
      seller_bank_ifsc: String(invoiceData.seller_bank_ifsc ?? (isPurchase ? '' : (company.bank_ifsc || ''))),
      declaration_text: String(invoiceData.declaration_text ?? company.declaration_text ?? ''),
      authorised_signatory: String(invoiceData.authorised_signatory ?? company.authorised_signatory ?? ''),
      signatory_designation: String(invoiceData.signatory_designation ?? company.signatory_designation ?? ''),
      jurisdiction_text: String(invoiceData.jurisdiction_text ?? company.jurisdiction_text ?? ''),
      computer_generated_note: String(invoiceData.computer_generated_note ?? company.computer_generated_note ?? ''),
      notes: String(invoiceData.notes || ''),
      terms: String(invoiceData.terms || ''),
      submission_id: submissionId,
    };

    const result = insertDynamicRow(db, 'invoices', invoiceRecord, invCols);
    invoiceId = result.lastInsertRowid;

    const itemCols = getTableColumns(db, 'invoice_items');
    for (const item of processedItems) {
      insertDynamicRow(db, 'invoice_items', { invoice_id: invoiceId, ...item }, itemCols);
    }

    const ewayInput = invoiceData.eway_bill || invoiceData;
    const hasEwayData = Boolean(
      ewayInput.eway_bill_no ||
      invoiceData.include_eway_annexure ||
      ewayInput.generated_by ||
      ewayInput.transport_mode ||
      ewayInput.transporter_name ||
      ewayInput.transporter_id ||
      ewayInput.transport_doc_no ||
      ewayInput.cewb_no ||
      ewayInput.eway_qr ||
      ewayInput.part_a_json ||
      ewayInput.part_b_json
    );
    if (hasEwayData) {
      const ewayCols = getTableColumns(db, 'eway_bills');
      insertDynamicRow(db, 'eway_bills', {
        invoice_id: invoiceId,
        eway_bill_no: String(ewayInput.eway_bill_no || ''),
        eway_bill_date: String(ewayInput.eway_bill_date || ''),
        valid_from: String(ewayInput.valid_from || ''),
        valid_to: String(ewayInput.valid_to || ''),
        generated_by: String(ewayInput.generated_by || ''),
        transport_mode: String(ewayInput.transport_mode || ''),
        distance: Number(ewayInput.distance) || 0,
        distance_unit: String(ewayInput.distance_unit || (ewayInput.distance ? 'KM' : '')),
        supply_type: String(ewayInput.eway_supply_type || ewayInput.supply_type || ''),
        sub_supply_type: String(ewayInput.sub_supply_type || ''),
        transaction_type: String(ewayInput.transaction_type || ''),
        part_a_json: String(ewayInput.part_a_json || ''),
        part_b_json: String(ewayInput.part_b_json || ''),
        transporter_name: String(ewayInput.transporter_name || ''),
        transporter_id: String(ewayInput.transporter_id || ''),
        transport_doc_no: String(ewayInput.transport_doc_no || ''),
        transport_doc_date: String(ewayInput.transport_doc_date || ''),
        vehicle_no: String(ewayInput.eway_vehicle_no || ewayInput.vehicle_no || invoiceData.vehicle_no || ''),
        from_place: String(ewayInput.from_place || ''),
        cewb_no: String(ewayInput.cewb_no || ''),
        eway_qr: String(ewayInput.eway_qr || ''),
      }, ewayCols);
    }

    db.prepare('UPDATE company SET invoice_last_number = ? WHERE id = ?').run(nextNum, companyId);

    // Add ledger entry
    const isSales = (invoiceData.type || 'Sales') === 'Sales';
    const existingBalance = db.prepare(
      `SELECT balance FROM ledger_entries WHERE company_id = ? AND customer_id = ? ORDER BY id DESC LIMIT 1`
    ).get(companyId, invoiceData.customer_id);
    const prevBalance = existingBalance ? existingBalance.balance : 0;
    const newBalance = isSales ? prevBalance + grandTotal : prevBalance - grandTotal;

    db.prepare(`
      INSERT INTO ledger_entries (company_id, customer_id, entry_date, particulars, debit, credit, balance, reference_type, reference_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      companyId, invoiceData.customer_id, invoiceData.invoice_date,
      `${isSales ? 'Sales' : 'Purchase'} Invoice ${invoiceNo}`,
      isSales ? grandTotal : 0, isSales ? 0 : grandTotal, newBalance,
      'invoice', invoiceId
    );

    if (counterSale) {
      db.prepare('UPDATE invoices SET paid_amount = ? WHERE id = ?').run(grandTotal, invoiceId);
      db.prepare(`
        INSERT INTO ledger_entries (company_id, customer_id, entry_date, particulars, debit, credit, balance, reference_type, reference_id)
        VALUES (?, ?, ?, ?, 0, ?, ?, 'payment', ?)
      `).run(companyId, invoiceData.customer_id, invoiceData.invoice_date,
        `Counter payment · ${counterSale.mode} · ${invoiceNo}`, grandTotal, prevBalance, invoiceId);
    }

    for (const item of processedItems) {
      if (item.product_id) {
        const change = invoiceData.type === 'Purchase' ? item.quantity : -item.quantity;
        const product = db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(item.product_id);
        if (product) {
          const newQty = (product.stock_quantity || 0) + change;
          if (newQty < 0) {
            console.warn(`[stock] Negative stock recorded for product ID ${item.product_id} (${product.name || ''}): new balance ${newQty}`);
          }
          db.prepare('UPDATE products SET stock_quantity = ? WHERE id = ?').run(newQty, item.product_id);
        }
      }
    }

    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  saveDatabase();
  const created = db.prepare(`
    SELECT i.*, c.name as customer_name, c.gstin as customer_gstin
    FROM invoices i JOIN customers c ON i.customer_id = c.id WHERE i.id = ?
  `).get(invoiceId);
  if (created) {
    created.items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id = ?').all(invoiceId);
    try {
      created.eway_bill = db.prepare('SELECT * FROM eway_bills WHERE invoice_id = ? ORDER BY id DESC LIMIT 1').get(invoiceId) || null;
    } catch (e) {
      created.eway_bill = null;
    }
  }
  return created;
}

function calculateInvoice(db, company, companyId, invoiceData, items, taxUnit = null) {
  let subTotal = 0;
  let discountTotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;
  let cessTotal = 0;
  let grandTotal = 0;
  const isRcm = Boolean(invoiceData.is_reverse_charge);
  let rcmCgstTotal = 0;
  let rcmSgstTotal = 0;
  let rcmIgstTotal = 0;
  let rcmTaxTotal = 0;
  const sellerStateCode = Number(invoiceData.bill_from_state_code || taxUnit?.state_code || company.state_code) || 0;

  const processedItems = items.map(item => {
    const qty = item.quantity === 0 || item.quantity === '0' ? 0 : (parseFloat(item.quantity) || 1);
    const rate = parseFloat(item.rate) || 0;
    const discPct = parseFloat(item.discount_percent) || 0;
    const isInterState = checkInterState(invoiceData.place_of_supply, sellerStateCode);
    const hasManualOverride = Boolean(item.manual_override || item.rate_source === 'manual');
    let resolvedTaxRate = null;
    if (!hasManualOverride && item.hsn_code && invoiceData.invoice_date) {
      try {
        resolvedTaxRate = core.resolveTaxRate(db, { companyId, hsnSac: item.hsn_code, date: invoiceData.invoice_date });
      } catch (e) {
        resolvedTaxRate = null;
      }
    }

    const gstRate = resolvedTaxRate ? Number(resolvedTaxRate.rate) : (parseFloat(item.gst_rate) || 0);
    const cessRate = resolvedTaxRate ? Number(resolvedTaxRate.cess) : (parseFloat(item.cess_rate ?? item.cess) || 0);
    const cgstRate = isInterState ? 0 : (resolvedTaxRate ? Number(resolvedTaxRate.cgst) : gstRate / 2);
    const sgstRate = isInterState ? 0 : (resolvedTaxRate ? Number(resolvedTaxRate.sgst) : gstRate / 2);
    const igstRate = isInterState ? (resolvedTaxRate ? Number(resolvedTaxRate.igst) : gstRate) : 0;

    const lineTotal = qty * rate;
    const discAmt = lineTotal * (discPct / 100);
    const taxableValue = lineTotal - discAmt;

    const taxCalc = core.calculateLineTax({
      taxableValue,
      isInterState,
      isRcm,
      gstRate,
      cgstRate,
      sgstRate,
      igstRate,
      cessRate,
    });

    const cgst = taxCalc.cgst;
    const sgst = taxCalc.sgst;
    const igst = taxCalc.igst;
    const cess = taxCalc.cess;
    const total = taxCalc.total;
    const rcmCgst = taxCalc.rcmCgst;
    const rcmSgst = taxCalc.rcmSgst;
    const rcmIgst = taxCalc.rcmIgst;

    subTotal += lineTotal;
    discountTotal += discAmt;
    cgstTotal += cgst;
    sgstTotal += sgst;
    igstTotal += igst;
    rcmCgstTotal += rcmCgst;
    rcmSgstTotal += rcmSgst;
    rcmIgstTotal += rcmIgst;
    rcmTaxTotal += (rcmCgst + rcmSgst + rcmIgst);
    cessTotal += cess;
    grandTotal += total;

    return {
      product_id: item.product_id || null,
      description: item.description || '',
      item_notes: String(item.item_notes || ''),
      pack_count: String(item.pack_count || ''),
      pack_type: String(item.pack_type || ''),
      net_weight: Number(item.net_weight) || 0,
      net_weight_unit: String(item.net_weight_unit || ''),
      hsn_code: item.hsn_code || '',
      mrp_marginal: String(item.mrp_marginal || ''),
      quantity: qty,
      unit: item.unit || 'Nos',
      rate: rate,
      rate_per_unit: String(item.rate_per_unit || ''),
      discount_percent: discPct,
      taxable_value: Math.round(taxableValue * 100) / 100,
      gst_rate: gstRate,
      tax_rate_id: resolvedTaxRate?.id || null,
      cgst_rate: cgstRate,
      sgst_rate: sgstRate,
      igst_rate: igstRate,
      cess_rate: cessRate,
      cgst: Math.round(cgst * 100) / 100,
      sgst: Math.round(sgst * 100) / 100,
      igst: Math.round(igst * 100) / 100,
      rcm_cgst: Math.round(rcmCgst * 100) / 100,
      rcm_sgst: Math.round(rcmSgst * 100) / 100,
      rcm_igst: Math.round(rcmIgst * 100) / 100,
      cess: Math.round(cess * 100) / 100,
      total: Math.round(total * 100) / 100,
    };
  });

  subTotal = Math.round(subTotal * 100) / 100;
  discountTotal = Math.round(discountTotal * 100) / 100;
  cgstTotal = Math.round(cgstTotal * 100) / 100;
  sgstTotal = Math.round(sgstTotal * 100) / 100;
  igstTotal = Math.round(igstTotal * 100) / 100;
  rcmCgstTotal = Math.round(rcmCgstTotal * 100) / 100;
  rcmSgstTotal = Math.round(rcmSgstTotal * 100) / 100;
  rcmIgstTotal = Math.round(rcmIgstTotal * 100) / 100;
  rcmTaxTotal = Math.round(rcmTaxTotal * 100) / 100;
  cessTotal = Math.round(cessTotal * 100) / 100;
  const otherCharges = Math.round((Number(invoiceData.other_charges) || 0) * 100) / 100;
  const roundOff = Math.round((Number(invoiceData.round_off) || 0) * 100) / 100;
  grandTotal = Math.round((grandTotal + otherCharges + roundOff) * 100) / 100;
  if (invoiceData.counter_sale) {
    const discount = Number(invoiceData.counter_sale.discount || 0);
    if (!Number.isFinite(discount) || discount < 0 || discount > grandTotal) {
      throw new Error('Discount must be between zero and the cart total.');
    }
    discountTotal = Math.round((discountTotal + discount) * 100) / 100;
    grandTotal = Math.round((grandTotal - discount) * 100) / 100;
  }
  const taxTotal = Math.round((isRcm ? rcmTaxTotal : (cgstTotal + sgstTotal + igstTotal + cessTotal)) * 100) / 100;

  return { processedItems, subTotal, discountTotal, cgstTotal, sgstTotal, igstTotal, cessTotal,
    otherCharges, roundOff, grandTotal, isRcm, rcmCgstTotal, rcmSgstTotal, rcmIgstTotal, rcmTaxTotal, taxTotal };
}

function quoteCounterSale(data) {
  const db = getDatabase();
  const companyId = Number(data.company_id);
  const company = db.prepare('SELECT * FROM company WHERE id = ?').get(companyId);
  if (!company) throw new Error('Company not found');
  return calculateInvoice(db, company, companyId, data, data.items);
}

function checkInterState(placeOfSupply, companyStateCode) {
  const sellerCode = parseInt(companyStateCode, 10) || 0;
  // An empty place of supply means "same as the seller", not inter-state.
  const supplyCode = parseInt(placeOfSupply, 10) || sellerCode;
  if (!supplyCode) return true; // neither side known: keep the conservative inter-state fallback
  return supplyCode !== sellerCode;
}

function numberToWords(num) {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function convert(n) {
    if (n === 0) return '';
    if (n < 20) return ones[n];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '');
    if (n < 1000) return ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + convert(n % 100) : '');
    if (n < 100000) return convert(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 ? ' ' + convert(n % 1000) : '');
    if (n < 10000000) return convert(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 ? ' ' + convert(n % 100000) : '');
    return convert(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 ? ' ' + convert(n % 10000000) : '');
  }

  const totalPaise = Math.round(Math.max(0, Number(num) || 0) * 100);
  if (totalPaise === 0) return 'Zero Rupees Only';
  const whole = Math.floor(totalPaise / 100);
  const decimal = totalPaise % 100;
  let words = (convert(whole) || 'Zero') + ' Rupees';
  if (decimal > 0) {
    words += ' ' + convert(decimal) + ' Paise';
  }
  return words + ' Only';
}

module.exports = { createInvoice, quoteCounterSale, numberToWords, checkInterState };
