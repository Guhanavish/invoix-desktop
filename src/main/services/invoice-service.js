const { getDatabase, saveDatabase } = require('../database');
const core = require('../../../packages/invoix-core/src');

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
      return existing;
    }
  }

  const { processedItems, subTotal, discountTotal, cgstTotal, sgstTotal, igstTotal, cessTotal,
    grandTotal, isRcm, rcmCgstTotal, rcmSgstTotal, rcmIgstTotal, rcmTaxTotal } =
    calculateInvoice(db, company, companyId, invoiceData, items);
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
    const result = db.prepare(`
      INSERT INTO invoices (
        invoice_no, invoice_date, customer_id, company_id, type, place_of_supply, supply_type,
        sub_total, discount_total, cgst_total, sgst_total, igst_total, cess_total, grand_total,
        amount_in_words, is_reverse_charge, rcm_cgst_total, rcm_sgst_total, rcm_igst_total, rcm_tax_total,
        eway_bill_no, eway_bill_date,
        vehicle_no, delivery_note_ref, buyers_order_no, dispatch_doc_no, dispatched_through,
        bill_of_lading_no, terms_of_delivery, mode_terms_of_payment,
        other_references, destination,
        due_date,
        notes, terms,
        submission_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      invoiceNo, invoiceData.invoice_date, invoiceData.customer_id,
      companyId, invoiceData.type || 'Sales', invoiceData.place_of_supply || '', invoiceData.supply_type || 'B2B',
      subTotal, discountTotal, cgstTotal, sgstTotal, igstTotal, cessTotal, grandTotal,
      invoiceData.amount_in_words || numberToWords(grandTotal),
      isRcm ? 1 : 0, rcmCgstTotal, rcmSgstTotal, rcmIgstTotal, rcmTaxTotal,
      invoiceData.eway_bill_no || '', invoiceData.eway_bill_date || '',
      invoiceData.vehicle_no || '',
      invoiceData.delivery_note_ref || '', invoiceData.buyers_order_no || '',
      invoiceData.dispatch_doc_no || '', invoiceData.dispatched_through || '',
      invoiceData.bill_of_lading_no || '', invoiceData.terms_of_delivery || '',
      invoiceData.mode_terms_of_payment || '', invoiceData.other_references || '',
      invoiceData.destination || '',
      invoiceData.due_date || '',
      invoiceData.notes || '', invoiceData.terms || '',
      submissionId
    );

    invoiceId = result.lastInsertRowid;

    for (const item of processedItems) {
      db.prepare(`
        INSERT INTO invoice_items (
          invoice_id, product_id, description, hsn_code, quantity, unit, rate,
          discount_percent, taxable_value, gst_rate, cgst, sgst, igst,
          rcm_cgst, rcm_sgst, rcm_igst, cess, total, tax_rate_id, cgst_rate, sgst_rate, igst_rate, cess_rate
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        invoiceId, item.product_id, item.description, item.hsn_code,
        item.quantity, item.unit, item.rate, item.discount_percent,
        item.taxable_value, item.gst_rate, item.cgst, item.sgst,
        item.igst, item.rcm_cgst, item.rcm_sgst, item.rcm_igst,
        item.cess, item.total, item.tax_rate_id, item.cgst_rate, item.sgst_rate, item.igst_rate, item.cess_rate
      );
    }

    if (invoiceData.eway_bill_no) {
      db.prepare(`
        INSERT INTO eway_bills (
          invoice_id, eway_bill_no, eway_bill_date, valid_from, valid_to,
          part_a_json, part_b_json, transporter_name, transporter_id, vehicle_no, distance
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        invoiceId,
        invoiceData.eway_bill_no,
        invoiceData.eway_bill_date || invoiceData.invoice_date || '',
        invoiceData.valid_from || '',
        invoiceData.valid_to || '',
        invoiceData.part_a_json || '',
        invoiceData.part_b_json || '',
        invoiceData.transporter_name || '',
        invoiceData.transporter_id || '',
        invoiceData.vehicle_no || '',
        invoiceData.distance || 0
      );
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
  return db.prepare(`
    SELECT i.*, c.name as customer_name, c.gstin as customer_gstin
    FROM invoices i JOIN customers c ON i.customer_id = c.id WHERE i.id = ?
  `).get(invoiceId);
}

function calculateInvoice(db, company, companyId, invoiceData, items) {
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

  const processedItems = items.map(item => {
    const qty = parseFloat(item.quantity) || 1;
    const rate = parseFloat(item.rate) || 0;
    const discPct = parseFloat(item.discount_percent) || 0;
    const isInterState = checkInterState(invoiceData.place_of_supply, company.state_code);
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
      hsn_code: item.hsn_code || '',
      quantity: qty,
      unit: item.unit || 'Nos',
      rate: rate,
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
  grandTotal = Math.round(grandTotal * 100) / 100;
  if (invoiceData.counter_sale) {
    const discount = Number(invoiceData.counter_sale.discount || 0);
    if (!Number.isFinite(discount) || discount < 0 || discount > grandTotal) {
      throw new Error('Discount must be between zero and the cart total.');
    }
    discountTotal = Math.round((discountTotal + discount) * 100) / 100;
    grandTotal = Math.round((grandTotal - discount) * 100) / 100;
  }

  return { processedItems, subTotal, discountTotal, cgstTotal, sgstTotal, igstTotal, cessTotal,
    grandTotal, isRcm, rcmCgstTotal, rcmSgstTotal, rcmIgstTotal, rcmTaxTotal };
}

function quoteCounterSale(data) {
  const db = getDatabase();
  const companyId = Number(data.company_id);
  const company = db.prepare('SELECT * FROM company WHERE id = ?').get(companyId);
  if (!company) throw new Error('Company not found');
  return calculateInvoice(db, company, companyId, data, data.items);
}

function checkInterState(placeOfSupply, companyStateCode) {
  if (!placeOfSupply || !companyStateCode) return true;
  const supplyCode = parseInt(placeOfSupply) || 0;
  return supplyCode !== Number(companyStateCode);
}

function numberToWords(num) {
  const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function convert(n) {
    if (n < 20) return ones[n];
    if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? ' ' + ones[n % 10] : '');
    if (n < 1000) return ones[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + convert(n % 100) : '');
    if (n < 100000) return convert(Math.floor(n / 1000)) + ' Thousand' + (n % 1000 ? ' ' + convert(n % 1000) : '');
    if (n < 10000000) return convert(Math.floor(n / 100000)) + ' Lakh' + (n % 100000 ? ' ' + convert(n % 100000) : '');
    return convert(Math.floor(n / 10000000)) + ' Crore' + (n % 10000000 ? ' ' + convert(n % 10000000) : '');
  }

  const whole = Math.floor(num);
  const decimal = Math.round((num - whole) * 100);
  let words = convert(whole) + ' Rupees';
  if (decimal > 0) {
    words += ' ' + convert(decimal) + ' Paise';
  }
  return words + ' Only';
}

module.exports = { createInvoice, quoteCounterSale };
