const { getDatabase, saveDatabase } = require('../database');

function createInvoice(data) {
  const db = getDatabase();
  const { items, ...invoiceData } = data;

  const companyId = invoiceData.company_id || 1;
  const company = db.prepare('SELECT * FROM company WHERE id = ?').get(companyId);
  if (!company) throw new Error('Company not found');
  const nextNum = (company.invoice_last_number || 0) + 1;
  const invoiceNo = invoiceData.invoice_no ||
    `${company.invoice_prefix}${String(nextNum).padStart(4, '0')}`;

  let subTotal = 0;
  let discountTotal = 0;
  let cgstTotal = 0;
  let sgstTotal = 0;
  let igstTotal = 0;
  let cessTotal = 0;
  let grandTotal = 0;

  const processedItems = items.map(item => {
    const qty = parseFloat(item.quantity) || 1;
    const rate = parseFloat(item.rate) || 0;
    const discPct = parseFloat(item.discount_percent) || 0;
    const gstRate = parseFloat(item.gst_rate) || 0;

    const lineTotal = qty * rate;
    const discAmt = lineTotal * (discPct / 100);
    const taxableValue = lineTotal - discAmt;

    const isInterState = checkInterState(data.place_of_supply, company.state_code);
    let cgst = 0, sgst = 0, igst = 0;

    if (isInterState) {
      igst = taxableValue * (gstRate / 100);
    } else {
      cgst = taxableValue * (gstRate / 200);
      sgst = taxableValue * (gstRate / 200);
    }

    const cess = taxableValue * ((parseFloat(item.cess) || 0) / 100);
    const total = taxableValue + cgst + sgst + igst + cess;

    subTotal += lineTotal;
    discountTotal += discAmt;
    cgstTotal += cgst;
    sgstTotal += sgst;
    igstTotal += igst;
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
      cgst: Math.round(cgst * 100) / 100,
      sgst: Math.round(sgst * 100) / 100,
      igst: Math.round(igst * 100) / 100,
      cess: Math.round(cess * 100) / 100,
      total: Math.round(total * 100) / 100,
    };
  });

  subTotal = Math.round(subTotal * 100) / 100;
  discountTotal = Math.round(discountTotal * 100) / 100;
  cgstTotal = Math.round(cgstTotal * 100) / 100;
  sgstTotal = Math.round(sgstTotal * 100) / 100;
  igstTotal = Math.round(igstTotal * 100) / 100;
  cessTotal = Math.round(cessTotal * 100) / 100;
  grandTotal = Math.round(grandTotal * 100) / 100;

  try {
    db.exec('BEGIN TRANSACTION');

    const result = db.prepare(`
      INSERT INTO invoices (
        invoice_no, invoice_date, customer_id, company_id, type, place_of_supply, supply_type,
        sub_total, discount_total, cgst_total, sgst_total, igst_total, cess_total, grand_total,
        amount_in_words, is_reverse_charge, vehicle_no,
        delivery_note_ref, buyers_order_no, dispatch_doc_no, dispatched_through,
        bill_of_lading_no, terms_of_delivery, mode_terms_of_payment,
        other_references, destination,
        due_date,
        notes, terms
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `    ).run(
      invoiceNo, invoiceData.invoice_date, invoiceData.customer_id,
      companyId, invoiceData.type || 'Sales', invoiceData.place_of_supply || '', invoiceData.supply_type || 'B2B',
      subTotal, discountTotal, cgstTotal, sgstTotal, igstTotal, cessTotal, grandTotal,
      invoiceData.amount_in_words || numberToWords(grandTotal),
      invoiceData.is_reverse_charge ? 1 : 0,
      invoiceData.vehicle_no || '',
      invoiceData.delivery_note_ref || '', invoiceData.buyers_order_no || '',
      invoiceData.dispatch_doc_no || '', invoiceData.dispatched_through || '',
      invoiceData.bill_of_lading_no || '', invoiceData.terms_of_delivery || '',
      invoiceData.mode_terms_of_payment || '', invoiceData.other_references || '',
      invoiceData.destination || '',
      invoiceData.due_date || '',
      invoiceData.notes || '', invoiceData.terms || ''
    );

    const invoiceId = result.lastInsertRowid;

    for (const item of processedItems) {
      db.prepare(`
        INSERT INTO invoice_items (
          invoice_id, product_id, description, hsn_code, quantity, unit, rate,
          discount_percent, taxable_value, gst_rate, cgst, sgst, igst, cess, total
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        invoiceId, item.product_id, item.description, item.hsn_code,
        item.quantity, item.unit, item.rate, item.discount_percent,
        item.taxable_value, item.gst_rate, item.cgst, item.sgst,
        item.igst, item.cess, item.total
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

    for (const item of processedItems) {
      if (item.product_id) {
        const change = invoiceData.type === 'Purchase' ? item.quantity : -item.quantity;
        const product = db.prepare('SELECT stock_quantity FROM products WHERE id = ?').get(item.product_id);
        if (product) {
          const newQty = (product.stock_quantity || 0) + change;
          if (newQty < 0) throw new Error(`Insufficient stock for product ID ${item.product_id}`);
          db.prepare('UPDATE products SET stock_quantity = ? WHERE id = ?').run(newQty, item.product_id);
        }
      }
    }

    db.exec('COMMIT');
    saveDatabase();

    return db.prepare(`
      SELECT i.*, c.name as customer_name, c.gstin as customer_gstin
      FROM invoices i JOIN customers c ON i.customer_id = c.id WHERE i.id = ?
    `).get(invoiceId);
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function checkInterState(placeOfSupply, companyStateCode) {
  if (!placeOfSupply || !companyStateCode) return true;
  const supplyCode = parseInt(placeOfSupply) || 0;
  return supplyCode !== companyStateCode;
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

module.exports = { createInvoice };
