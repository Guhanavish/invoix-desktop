'use strict';

const { getDatabase, saveDatabase } = require('../database');
const core = require('../../../packages/invoix-core/src');

/**
 * Ensures a party (customer/supplier) has a corresponding record in `ledgers`.
 */
function ensurePartyLedger(db, companyId, partyId, partyType = 'CUSTOMER') {
  if (!partyId) return 0;

  const existing = db.prepare(`
    SELECT id FROM ledgers
    WHERE company_id = ? AND party_id = ? AND kind IN ('RECEIVABLE', 'PAYABLE')
  `).get(companyId, partyId);

  if (existing) return existing.id;

  // Fetch party name from customers table
  const party = db.prepare('SELECT name, gstin FROM customers WHERE id = ?').get(partyId);
  const name = party ? party.name : `Party #${partyId}`;
  const kind = partyType.toUpperCase() === 'SUPPLIER' ? 'PAYABLE' : 'RECEIVABLE';

  // Group: Sundry Debtors (code 'ASSET') or Sundry Creditors (code 'LIAB')
  const group = db.prepare(`
    SELECT id FROM ledger_groups
    WHERE company_id = ? AND name LIKE ?
  `).get(companyId, kind === 'RECEIVABLE' ? '%Debtor%' : '%Creditor%');

  const groupId = group ? group.id : 1;

  db.prepare(`
    INSERT INTO ledgers (company_id, name, group_id, is_group, kind, party_id, opening_balance, is_system)
    VALUES (?, ?, ?, 0, ?, ?, 0, 0)
  `).run(companyId, name, groupId, kind, partyId);

  const newLedger = db.prepare('SELECT last_insert_rowid() AS id').get();
  return newLedger ? newLedger.id : 0;
}

/**
 * Retrieves standard system tax & sales/purchase ledgers for a company.
 */
function getSystemLedgers(db, companyId) {
  const rows = db.prepare(`
    SELECT id, name, kind FROM ledgers WHERE company_id = ?
  `).all(companyId);

  const map = {
    sales: 0,
    purchase: 0,
    output_cgst: 0,
    output_sgst: 0,
    output_igst: 0,
    input_cgst: 0,
    input_sgst: 0,
    input_igst: 0,
    cess: 0,
    discount: 0,
    cash: 0,
    bank: 0,
    round_off: 0
  };

  for (const r of rows) {
    const n = r.name.toLowerCase();
    if (n.includes('sales account') || n === 'sales') map.sales = r.id;
    else if (n.includes('purchase account') || n === 'purchase') map.purchase = r.id;
    else if (n.includes('output cgst')) map.output_cgst = r.id;
    else if (n.includes('output sgst')) map.output_sgst = r.id;
    else if (n.includes('output igst')) map.output_igst = r.id;
    else if (n.includes('input cgst')) map.input_cgst = r.id;
    else if (n.includes('input sgst')) map.input_sgst = r.id;
    else if (n.includes('input igst')) map.input_igst = r.id;
    else if (n.includes('cess')) map.cess = r.id;
    else if (n.includes('discount')) map.discount = r.id;
    else if (n.includes('round off')) map.round_off = r.id;
    else if (r.kind === 'CASH') map.cash = r.id;
    else if (r.kind === 'BANK' && !map.bank) map.bank = r.id;
  }

  // Fallbacks if not present
  if (!map.sales) map.sales = 1;
  if (!map.purchase) map.purchase = 2;
  if (!map.output_cgst) map.output_cgst = 3;
  if (!map.output_sgst) map.output_sgst = 4;
  if (!map.output_igst) map.output_igst = 5;
  if (!map.cash) map.cash = 6;
  if (!map.bank) map.bank = 7;

  return map;
}

/**
 * Creates and posts a voucher atomically.
 *
 * The whole posting - including consuming the voucher number - runs in one
 * BEGIN IMMEDIATE transaction. A late failure (negative stock, op log) rolls
 * everything back, so no half-posted voucher survives and the number is not
 * consumed. Invoice allocations run after the commit because they manage
 * their own transaction, and their failure is reported, not fatal.
 */
function createVoucher(data, userId = 'local') {
  const db = getDatabase();

  let posted;
  db.exec('BEGIN IMMEDIATE');
  try {
    posted = postVoucherRows(db, data, userId);
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) {}
    const failure = err instanceof Error ? err : new Error(String(err));
    if (!failure.code) failure.code = 'VOUCHER_POSTING_FAILED';
    failure.rolled_back = true;
    throw failure;
  }

  // 11. Optional invoice allocations, in the same service call as the voucher.
  // The voucher is already committed, so an allocation failure is reported
  // instead of being thrown away (or pretending it succeeded). allocatePayment
  // is itself atomic: a rejected batch leaves no settlement rows behind.
  let allocationsResult = null;
  if (Array.isArray(data.allocations) && data.allocations.length > 0) {
    if (!data.party_id) {
      allocationsResult = { ok: false, error: 'A party is required to allocate a payment against invoices.', settlements: [] };
    } else {
      try {
        allocationsResult = core.allocatePayment(db, Number(data.company_id), {
          paymentVoucherId: posted.id,
          partyId: Number(data.party_id),
          allocations: data.allocations,
          mode: data.mode || (posted.voucher_type_key === 'RECEIPT' ? 'RECEIPT' : 'PAYMENT'),
          chequeNo: data.cheque_no || '',
          chequeDate: data.cheque_date || '',
          bankName: data.bank_name || '',
          bankBranch: data.bank_branch || '',
          isPdc: data.is_pdc ? 1 : 0,
          pdcDueDate: data.pdc_due_date || ''
        });
      } catch (e) {
        allocationsResult = { ok: false, error: e.message, settlements: [] };
      }
    }
  }

  saveDatabase();

  return {
    id: posted.id,
    voucher_id: posted.id,
    voucher_no: posted.voucher_no,
    voucher_date: posted.voucher_date,
    grand_total: posted.grand_total,
    entries_count: posted.entries_count,
    allocations: allocationsResult,
    taxSummary: posted.taxSummary
  };
}

/**
 * Writes one voucher (number, header, items, entries, stock, audit, op log)
 * into the caller's open transaction and returns the posted values.
 */
function postVoucherRows(db, data, userId = 'local') {
  const companyId = Number(data.company_id);
  if (!Number.isInteger(companyId) || companyId <= 0) {
    throw new Error('company_id is required to post a voucher (no silent fallback to company 1).');
  }

  // 1. Resolve Voucher Type
  let vt = null;
  if (data.voucher_type_id) {
    vt = db.prepare('SELECT * FROM voucher_types WHERE id = ? AND company_id = ?').get(data.voucher_type_id, companyId);
  } else if (data.voucher_type_key) {
    vt = db.prepare('SELECT * FROM voucher_types WHERE internal_key = ? AND company_id = ?').get(data.voucher_type_key.toUpperCase(), companyId);
  }

  if (!vt) {
    // Never silently post as SALES: an unknown or missing voucher type means
    // the caller's masters are stale or the payload is incomplete.
    const requested = data.voucher_type_key || (data.voucher_type_id ? `#${data.voucher_type_id}` : '(none)');
    throw new Error(
      `Voucher type ${requested} was not found for company ${companyId}. Reload the accounting masters and try again.`
    );
  }

  const voucherTypeId = vt.id;
  const voucherTypeKey = vt.internal_key;

  // 2. Numbering Engine
  let voucherNo = data.voucher_no || '';
  if (!voucherNo || vt.numbering_style === 'AUTO') {
    // core.formatVoucherNumber does not exist; the core numbering engine is
    // generateVoucherNumber(config). Use it instead of crashing on undefined.
    const generated = core.generateVoucherNumber({
      numbering_style: 'AUTO',
      numbering_prefix: vt.numbering_prefix || 'VCH-',
      numbering_suffix: vt.numbering_suffix || '',
      next_number: vt.next_number || 0,
      padLength: 4
    });
    voucherNo = generated.voucherNo;
    const nextNum = generated.nextNumber;
    // Increment atomically
    db.prepare('UPDATE voucher_types SET next_number = ? WHERE id = ?').run(nextNum, vt.id);
  }

  // 3. Tax Unit and State Code
  const company = db.prepare('SELECT * FROM company WHERE id = ?').get(companyId) || {};
  const taxUnit = db.prepare('SELECT * FROM tax_units WHERE company_id = ? AND is_default = 1').get(companyId) || {};
  const taxUnitStateCode = String(taxUnit.state_code || company.state_code || '27').padStart(2, '0');
  const posCode = String(data.place_of_supply_code || company.state_code || '27').padStart(2, '0');

  // 4. Resolve Ledgers
  const sysLedgers = getSystemLedgers(db, companyId);
  const partyLedgerId = data.ledger_id || ensurePartyLedger(db, companyId, data.party_id, voucherTypeKey === 'PURCHASE' ? 'SUPPLIER' : 'CUSTOMER');

  const grandTotalInput = Number(data.grand_total || data.amount || 0);

  // The posting engine reads explicit header fields (account_ledger_id for
  // Receipt/Payment, from/to_ledger_id for Contra). Older callers only sent a
  // generic `entries` array, so map those selections onto the fields the
  // engine actually consumes instead of dropping them.
  const rawEntries = Array.isArray(data.entries) ? data.entries : [];
  const firstEntryLedgerId = Number((rawEntries.find(e => Number(e.ledger_id) > 0) || {}).ledger_id || 0);
  const debitEntryLedgerId = Number((rawEntries.find(e => Number(e.debit) > 0) || {}).ledger_id || 0);
  const creditEntryLedgerId = Number((rawEntries.find(e => Number(e.credit) > 0) || {}).ledger_id || 0);

  const context = {
    taxUnitStateCode,
    partyLedgerId,
    salesLedgerId: sysLedgers.sales,
    purchaseLedgerId: sysLedgers.purchase,
    cgstLedgerId: voucherTypeKey === 'PURCHASE' ? sysLedgers.input_cgst : sysLedgers.output_cgst,
    sgstLedgerId: voucherTypeKey === 'PURCHASE' ? sysLedgers.input_sgst : sysLedgers.output_sgst,
    igstLedgerId: voucherTypeKey === 'PURCHASE' ? sysLedgers.input_igst : sysLedgers.output_igst,
    cessLedgerId: sysLedgers.cess,
    discountLedgerId: sysLedgers.discount,
    cashBankLedgerId: data.cash_bank_ledger_id || firstEntryLedgerId || sysLedgers.bank || sysLedgers.cash,
    ledgers: {
      ...sysLedgers,
      receivable: partyLedgerId,
      payable: partyLedgerId,
      ...(data.ledgers || {})
    }
  };

  // 5. Post Voucher through @invoix/core Posting Engine
  const voucherModel = {
    id: 0,
    company_id: companyId,
    type: voucherTypeKey,
    internal_key: voucherTypeKey,
    voucher_no: voucherNo,
    voucher_date: data.voucher_date || new Date().toISOString().slice(0, 10),
    party_id: data.party_id || 0,
    party_ledger_id: partyLedgerId,
    account_ledger_id: data.account_ledger_id || data.cash_bank_ledger_id || firstEntryLedgerId || sysLedgers.bank || sysLedgers.cash,
    to_ledger_id: data.to_ledger_id || debitEntryLedgerId || sysLedgers.bank,
    from_ledger_id: data.from_ledger_id || creditEntryLedgerId || sysLedgers.cash,
    amount: grandTotalInput,
    grand_total: grandTotalInput,
    place_of_supply: posCode,
    place_of_supply_code: posCode,
    narration: data.narration || '',
    reference_no: data.reference_no || '',
    reference_date: data.reference_date || '',
    is_reverse_charge: Boolean(data.is_reverse_charge)
  };

  let items = [];
  if (voucherTypeKey === 'JOURNAL') {
    const rawLines = Array.isArray(data.journal_entries)
      ? data.journal_entries
      : (Array.isArray(data.items) ? data.items : []);

    for (const l of rawLines) {
      const debit = Number(l.debit || 0);
      const credit = Number(l.credit || 0);
      if (debit < 0 || credit < 0 || (debit > 0 && credit > 0)) {
        throw new Error('Journal lines must have exactly one positive amount: a debit or a credit, never both and never negative.');
      }
    }

    items = rawLines.map(l => ({
      ledger_id: Number(l.ledger_id),
      cost_centre_id: Number(l.cost_centre_id || 0),
      party_id: Number(l.party_id || data.party_id || 0),
      narration: l.narration || data.narration || '',
      debit: Number(l.debit || 0),
      credit: Number(l.credit || 0)
    })).filter(l => l.ledger_id > 0 && (l.debit > 0 || l.credit > 0));

    if (items.length === 0) {
      throw new Error('Cannot post a JOURNAL voucher with no resolved ledger lines. Pick a ledger and enter a debit or credit amount on at least one line.');
    }
  } else {
    items = (data.items || []).map(itm => ({
      item_id: itm.product_id || itm.item_id || 0,
      description: itm.description || itm.name || '',
      hsn_code: itm.hsn_code || '',
      quantity: Number(itm.quantity || 1),
      rate: Number(itm.rate || itm.price || 0),
      discount_percent: Number(itm.discount_percent || 0),
      gst_rate: Number(itm.gst_rate || 0),
      cess_rate: Number(itm.cess_rate || itm.cess || 0),
      godown_id: itm.godown_id || 1,
      batch_id: itm.batch_id || 0
    }));
  }

  const postingResult = core.postVoucher(voucherModel, items, context);
  const { entries, stockEntries, taxSummary } = postingResult;

  // A financial voucher that produces no ledger entries must never be saved
  // as if it posted successfully.
  if (['RECEIPT', 'PAYMENT', 'CONTRA'].includes(voucherTypeKey)) {
    if (grandTotalInput <= 0) {
      throw new Error(`${voucherTypeKey} voucher amount must be greater than zero.`);
    }
    if (entries.length === 0) {
      throw new Error(`${voucherTypeKey} voucher produced no ledger entries. Check the selected account(s).`);
    }
  }
  if (voucherTypeKey === 'JOURNAL' && entries.length === 0) {
    throw new Error('Cannot post a JOURNAL voucher with no resolved ledger lines.');
  }

  const isItemBearing = ['SALES', 'PURCHASE', 'POS', 'DEBIT_NOTE', 'CREDIT_NOTE', 'DELIVERY_NOTE', 'RECEIPT_NOTE', 'STOCK_JOURNAL', 'PHYSICAL_STOCK'].includes(voucherTypeKey);

  let finalGrandTotal = taxSummary?.grand_total || 0;
  if (!isItemBearing) {
    if (voucherTypeKey === 'JOURNAL') {
      finalGrandTotal = items.reduce((acc, it) => acc + (Number(it.debit) || 0), 0);
    } else {
      finalGrandTotal = grandTotalInput;
    }
  }
  const finalSubTotal = isItemBearing
    ? (taxSummary.taxable_total ?? taxSummary.taxable_value ?? 0)
    : finalGrandTotal;

  // 6. Insert `vouchers` record
  const voucherStmt = db.prepare(`
    INSERT INTO vouchers (
      company_id, voucher_type_id, voucher_no, voucher_date, party_id,
      tax_unit_id, place_of_supply_code, narration, reference_no, reference_date,
      sub_total, discount_total, cgst_total, sgst_total, igst_total, cess_total,
      tds_total, tcs_total, rcm_tax_total, grand_total, amount_in_words,
      is_posted, is_cancelled, source
    ) VALUES (
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      1, 0, ?
    )
  `);

  voucherStmt.run(
    companyId,
    voucherTypeId,
    voucherNo,
    voucherModel.voucher_date,
    voucherModel.party_id,
    taxUnit.id || 1,
    posCode,
    voucherModel.narration,
    voucherModel.reference_no,
    voucherModel.reference_date,
    taxSummary.taxable_total ?? taxSummary.taxable_value ?? finalSubTotal,
    taxSummary.discount_total || 0,
    taxSummary.cgst_total || 0,
    taxSummary.sgst_total || 0,
    taxSummary.igst_total || 0,
    taxSummary.cess_total || 0,
    taxSummary.tds_total || 0,
    taxSummary.tcs_total || 0,
    taxSummary.rcm_tax_total ?? taxSummary.rcm_total ?? 0,
    finalGrandTotal,
    core.toRupeesInWords(finalGrandTotal),
    data.source || 'DESKTOP'
  );

  const insertedVoucherId = db.prepare('SELECT last_insert_rowid() AS id').get().id;

  // 7. Insert `voucher_items` (Only for item-bearing types)
  if (isItemBearing) {
    const itemStmt = db.prepare(`
      INSERT INTO voucher_items (
        voucher_id, line_no, item_id, godown_id, batch_id, description,
        hsn_code, quantity, unit, rate, discount_percent, taxable_value,
        gst_rate, cess_rate, cgst, sgst, igst, rcm_cgst, rcm_sgst, rcm_igst,
        cess, total
      ) VALUES (
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?, ?, ?,
        ?, ?
      )
    `);

    const summaryLines = taxSummary.items || taxSummary.lines || [];
    let lineNo = 1;
    for (const itm of summaryLines) {
      itemStmt.run(
        insertedVoucherId,
        lineNo++,
        itm.item_id || 0,
        itm.godown_id || 1,
        itm.batch_id || 0,
        itm.description || '',
        itm.hsn_code || '',
        itm.quantity,
        itm.unit || 'NOS',
        itm.rate,
        itm.discount_percent || 0,
        itm.taxable_value,
        itm.gst_rate,
        itm.cess_rate || 0,
        itm.cgst,
        itm.sgst,
        itm.igst,
        itm.rcm_cgst || 0,
        itm.rcm_sgst || 0,
        itm.rcm_igst || 0,
        itm.cess,
        itm.line_total || itm.total
      );
    }
  }

  // 8. Insert `voucher_entries` (Double-entry fact table)
  const entryStmt = db.prepare(`
    INSERT INTO voucher_entries (
      company_id, voucher_id, ledger_id, cost_centre_id, party_id, entry_date, narration, debit, credit
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const entry of entries) {
    entryStmt.run(
      companyId,
      insertedVoucherId,
      entry.ledger_id,
      entry.cost_centre_id || 0,
      entry.party_id || 0,
      entry.entry_date,
      entry.narration || '',
      entry.debit,
      entry.credit
    );
  }

  // Also maintain backward-compatible projection in `ledger_entries`
  if (data.party_id && (finalGrandTotal > 0)) {
    const isReceivable = vt.is_positive === 1;
    const debit = isReceivable ? finalGrandTotal : 0;
    const credit = !isReceivable ? finalGrandTotal : 0;

    const last = db.prepare(
      `SELECT balance FROM ledger_entries WHERE customer_id = ? AND company_id = ? ORDER BY id DESC LIMIT 1`
    ).get(data.party_id, companyId);
    const prevBalance = last ? Number(last.balance) || 0 : 0;
    const newBal = prevBalance + debit - credit;

    db.prepare(`
      INSERT INTO ledger_entries (
        company_id, customer_id, entry_date, particulars, debit, credit, balance, reference_type, reference_id
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      companyId,
      data.party_id,
      voucherModel.voucher_date,
      `${vt.name} #${voucherNo}`,
      debit,
      credit,
      newBal,
      voucherTypeKey,
      insertedVoucherId
    );
  }

  // 9. Stock ledger updates if affects_stock
  if (vt.affects_stock === 1 && stockEntries.length > 0) {
    const compSettings = db.prepare('SELECT allow_negative_stock, valuation_method FROM company WHERE id = ?').get(companyId);
    const companyAllowNegative = Boolean(compSettings && compSettings.allow_negative_stock);
    const companyValMethod = (compSettings && compSettings.valuation_method) || 'FIFO';

    const stockStmt = db.prepare(`
      INSERT INTO stock_ledger (
        company_id, voucher_id, item_id, godown_id, batch_id, entry_date,
        in_qty, out_qty, in_value, out_value, balance_qty, balance_value,
        unit_rate, valuation_method
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const se of stockEntries) {
      // Get current balance for item
      const curStock = db.prepare(`
        SELECT balance_qty, balance_value FROM stock_ledger
        WHERE company_id = ? AND item_id = ? AND godown_id = ?
        ORDER BY id DESC LIMIT 1
      `).get(companyId, se.item_id, se.godown_id || 1);

      const curQty = curStock ? Number(curStock.balance_qty) || 0 : 0;
      const curVal = curStock ? Number(curStock.balance_value) || 0 : 0;

      const newQty = curQty + (se.in_qty || 0) - (se.out_qty || 0);
      const newVal = curVal + (se.in_value || 0) - (se.out_value || 0);

      if ((se.out_qty || 0) > 0 && newQty < 0) {
        const prod = db.prepare('SELECT allow_negative_stock FROM products WHERE id = ?').get(se.item_id);
        const prodAllow = Boolean(prod && prod.allow_negative_stock);
        if (!companyAllowNegative && !prodAllow) {
          throw new Error(`Negative stock not permitted for item ${se.item_id} (available: ${curQty}, requested: ${se.out_qty})`);
        }
      }

      const unitRate = se.in_qty > 0 ? ((se.in_value || 0) / se.in_qty) : (curQty > 0 ? (curVal / curQty) : 0);

      stockStmt.run(
        companyId,
        insertedVoucherId,
        se.item_id,
        se.godown_id || 1,
        se.batch_id || 0,
        voucherModel.voucher_date,
        se.in_qty || 0,
        se.out_qty || 0,
        se.in_value || 0,
        se.out_value || 0,
        newQty,
        newVal,
        unitRate,
        companyValMethod
      );

      // Update batch qty_in_hand if batch_id provided
      if (se.batch_id > 0) {
        db.prepare('UPDATE batches SET qty_in_hand = qty_in_hand + ? - ? WHERE id = ?').run(
          se.in_qty || 0,
          se.out_qty || 0,
          se.batch_id
        );
      }

      // Update product stock_quantity
      db.prepare(`
        UPDATE products SET stock_quantity = ? WHERE id = ?
      `).run(newQty, se.item_id);
    }
  }

  // 10. Audit log & Op log
  db.prepare(`
    INSERT INTO audit_log (company_id, user_id, entity, entity_id, action, new_value)
    VALUES (?, ?, 'voucher', ?, 'CREATE', ?)
  `).run(companyId, userId, insertedVoucherId, JSON.stringify({ voucherNo, grand_total: finalGrandTotal }));

  core.recordOp(db, companyId, 'voucher', insertedVoucherId, 'INSERT', { voucherNo, type: voucherTypeKey, grand_total: finalGrandTotal }, core.ruleDigest);

  // Unsent work queue (§Wave 0, Item 14)
  try {
    db.prepare(`
      INSERT INTO pending_writes (company_id, kind, payload_json, status, attempts)
      VALUES (?, 'voucher', ?, 'PENDING', 0)
    `).run(companyId, JSON.stringify({ voucherId: insertedVoucherId, voucherNo, type: voucherTypeKey, grand_total: finalGrandTotal }));
  } catch (e) {}

  return {
    id: insertedVoucherId,
    voucher_no: voucherNo,
    voucher_date: voucherModel.voucher_date,
    grand_total: finalGrandTotal,
    entries_count: entries.length,
    voucher_type_key: voucherTypeKey,
    taxSummary
  };
}

/**
 * Cancels a voucher, producing reversing ledger entries.
 */
function cancelVoucher(voucherId, reason = 'User cancellation', userId = 'local') {
  const db = getDatabase();
  const voucher = db.prepare('SELECT * FROM vouchers WHERE id = ?').get(voucherId);
  if (!voucher) throw new Error(`Voucher #${voucherId} not found`);
  if (voucher.is_cancelled) throw new Error(`Voucher #${voucherId} is already cancelled`);

  // Fetch entries to reverse
  const entries = db.prepare('SELECT * FROM voucher_entries WHERE voucher_id = ?').all(voucherId);

  // Mark cancelled
  db.prepare('UPDATE vouchers SET is_cancelled = 1 WHERE id = ?').run(voucherId);

  // Insert reversing entries
  const revDate = new Date().toISOString().slice(0, 10);
  for (const e of entries) {
    db.prepare(`
      INSERT INTO voucher_entries (
        company_id, voucher_id, ledger_id, party_id, entry_date, narration, debit, credit
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      e.company_id,
      voucherId,
      e.ledger_id,
      e.party_id,
      revDate,
      `Reversal: ${voucher.voucher_no} (${reason})`,
      e.credit, // swap debit & credit
      e.debit
    );
  }

  // Reverse stock movements
  const stockMovements = db.prepare('SELECT * FROM stock_ledger WHERE voucher_id = ?').all(voucherId);
  for (const sm of stockMovements) {
    const curStock = db.prepare(`
      SELECT balance_qty, balance_value FROM stock_ledger
      WHERE company_id = ? AND item_id = ? AND godown_id = ?
      ORDER BY id DESC LIMIT 1
    `).get(sm.company_id, sm.item_id, sm.godown_id);

    const curQty = curStock ? Number(curStock.balance_qty) || 0 : 0;
    const curVal = curStock ? Number(curStock.balance_value) || 0 : 0;

    // Swap in and out
    const revInQty = sm.out_qty;
    const revOutQty = sm.in_qty;
    const revInVal = sm.out_value;
    const revOutVal = sm.in_value;

    const newQty = curQty + revInQty - revOutQty;
    const newVal = curVal + revInVal - revOutVal;

    db.prepare(`
      INSERT INTO stock_ledger (
        company_id, voucher_id, item_id, godown_id, batch_id, entry_date,
        in_qty, out_qty, in_value, out_value, balance_qty, balance_value
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      sm.company_id,
      voucherId,
      sm.item_id,
      sm.godown_id,
      sm.batch_id,
      revDate,
      revInQty,
      revOutQty,
      revInVal,
      revOutVal,
      newQty,
      newVal
    );

    db.prepare('UPDATE products SET stock_quantity = ? WHERE id = ?').run(newQty, sm.item_id);
  }

  // Audit log & Op log
  db.prepare(`
    INSERT INTO audit_log (company_id, user_id, entity, entity_id, action, reason)
    VALUES (?, ?, 'voucher', ?, 'CANCEL', ?)
  `).run(voucher.company_id, userId, voucherId, reason);

  core.recordOp(db, voucher.company_id, 'voucher', voucherId, 'UPDATE', { is_cancelled: 1, reason }, core.ruleDigest);

  saveDatabase();
  return { success: true, voucher_id: voucherId };
}

/**
 * Retrieves vouchers with filtering and pagination.
 */
function getVouchers(filters = {}) {
  const db = getDatabase();
  const companyId = filters.company_id || 1;
  let sql = `
    SELECT v.*, vt.name as voucher_type_name, vt.internal_key as voucher_type_key,
           c.name as party_name, c.gstin as party_gstin
    FROM vouchers v
    JOIN voucher_types vt ON v.voucher_type_id = vt.id
    LEFT JOIN customers c ON v.party_id = c.id
    WHERE v.company_id = ?
  `;
  const params = [companyId];

  if (filters.voucher_type_id) {
    sql += ' AND v.voucher_type_id = ?';
    params.push(filters.voucher_type_id);
  }
  if (filters.voucher_type_key) {
    sql += ' AND vt.internal_key = ?';
    params.push(filters.voucher_type_key.toUpperCase());
  }
  if (filters.party_id) {
    sql += ' AND v.party_id = ?';
    params.push(filters.party_id);
  }
  if (filters.from) {
    sql += ' AND v.voucher_date >= ?';
    params.push(filters.from);
  }
  if (filters.to) {
    sql += ' AND v.voucher_date <= ?';
    params.push(filters.to);
  }
  if (filters.search) {
    sql += ' AND (v.voucher_no LIKE ? OR v.narration LIKE ? OR c.name LIKE ?)';
    params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
  }

  sql += ' ORDER BY v.voucher_date DESC, v.id DESC';

  if (filters.limit) {
    sql += ' LIMIT ?';
    params.push(Number(filters.limit));
    if (filters.offset) {
      sql += ' OFFSET ?';
      params.push(Number(filters.offset));
    }
  }

  return db.prepare(sql).all(...params);
}

/**
 * Retrieves a single voucher with items and entries.
 */
function getVoucherById(id) {
  const db = getDatabase();
  const voucher = db.prepare(`
    SELECT v.*, vt.name as voucher_type_name, vt.internal_key as voucher_type_key,
           c.name as party_name, c.gstin as party_gstin, c.address as party_address
    FROM vouchers v
    JOIN voucher_types vt ON v.voucher_type_id = vt.id
    LEFT JOIN customers c ON v.party_id = c.id
    WHERE v.id = ?
  `).get(id);

  if (!voucher) return null;

  const items = db.prepare('SELECT * FROM voucher_items WHERE voucher_id = ? ORDER BY line_no ASC').all(id);
  const entries = db.prepare(`
    SELECT ve.*, l.name as ledger_name, l.kind as ledger_kind
    FROM voucher_entries ve
    JOIN ledgers l ON ve.ledger_id = l.id
    WHERE ve.voucher_id = ?
    ORDER BY ve.id ASC
  `).all(id);

  return {
    ...voucher,
    items,
    entries
  };
}

/**
 * Returns trial balance for a company.
 *
 * The report engine takes a single options object. Passing positional
 * arguments silently dropped every filter (the engine fell back to its
 * defaults), so the date the user picked was ignored.
 */
function getTrialBalance(companyId, asOfDate) {
  const db = getDatabase();
  return core.reportEngine.generateTrialBalance(db, {
    companyId: companyId || 1,
    asOnDate: asOfDate || '',
  });
}

/**
 * Returns day book for a company.
 */
function getDayBook(companyId, date, voucherTypeId) {
  const db = getDatabase();
  return core.reportEngine.generateDayBook(db, {
    companyId: companyId || 1,
    from: date || '',
    to: date || '',
    voucherTypeId: voucherTypeId === undefined ? null : voucherTypeId,
  });
}

/**
 * Returns all 25 catalogue reports metadata.
 */
function listReports() {
  return core.reportEngine.listReports();
}

/**
 * Executes any report from the catalogue.
 */
function executeReport(reportId, options = {}) {
  const db = getDatabase();
  return core.reportEngine.executeReport(db, reportId, options);
}

/**
 * Exports report in requested format (csv, json, xlsx, pdf).
 */
function exportReport(reportId, options = {}, format = 'csv') {
  const db = getDatabase();
  const res = core.reportEngine.executeReport(db, reportId, options);
  const company = db.prepare('SELECT * FROM company WHERE id = ?').get(options.companyId || 1) || {};
  return core.exportReport(reportId, res, format, {
    title: reportId.toUpperCase().replace(/-/g, ' '),
    companyName: company.name || 'Invoix'
  });
}

function getPendingWrites(companyId = 1) {
  const db = getDatabase();
  try {
    return db.prepare(`
      SELECT id, company_id, kind, payload_json, status, created_at
      FROM pending_writes
      WHERE company_id = ? AND status = 'PENDING'
      ORDER BY id ASC
    `).all(companyId || 1);
  } catch (e) {
    return [];
  }
}

function discardPendingWrite(id) {
  const db = getDatabase();
  try {
    db.prepare("UPDATE pending_writes SET status = 'DISCARDED' WHERE id = ?").run(id);
    saveDatabase();
    return true;
  } catch (e) {
    return false;
  }
}

// --- Wave 1: Bank Reconciliation Assistant ---
function reconcileBank(companyId, opts = {}) {
  const db = getDatabase();
  const res = core.reconcileBank(db, companyId, opts);
  saveDatabase();
  return res;
}

function listBankAccounts(companyId) {
  const db = getDatabase();
  return core.listBankAccounts(db, companyId);
}

function createBankAccount(companyId, data) {
  const db = getDatabase();
  const res = core.createBankAccount(db, companyId, data);
  saveDatabase();
  return res;
}

function importBankStatement(companyId, bankAccountId, lines) {
  const db = getDatabase();
  const res = core.importBankStatement(db, companyId, bankAccountId, lines);
  saveDatabase();
  return res;
}

// --- Wave 1: Settlement & Allocation ---
function allocatePayment(companyId, params) {
  const db = getDatabase();
  const res = core.allocatePayment(db, companyId, params);
  saveDatabase();
  return res;
}

function unallocate(settlementId, companyId, options) {
  const db = getDatabase();
  const res = core.unallocate(db, settlementId, companyId, options);
  saveDatabase();
  return res;
}

function getOpenInvoices(companyId, partyId) {
  const db = getDatabase();
  return core.getOpenInvoices(db, companyId, partyId);
}

function getPartySettlements(companyId, partyId) {
  const db = getDatabase();
  return core.getPartySettlements(db, companyId, partyId);
}

// --- Wave 1: PDC Cheque Register ---
function listPdcCheques(companyId, filter = {}) {
  const db = getDatabase();
  return core.listPdcCheques(db, companyId, filter);
}

function updateChequeStatus(companyId, settlementId, status, clearedDate = '') {
  const db = getDatabase();
  const res = core.updateChequeStatus(db, companyId, settlementId, status, clearedDate);
  saveDatabase();
  return res;
}

// --- Wave 1: Voucher Templates & Copy/Paste ---
function saveVoucherTemplate(companyId, params) {
  const db = getDatabase();
  const res = core.saveVoucherTemplate(db, companyId, params);
  saveDatabase();
  return res;
}

function listVoucherTemplates(companyId) {
  const db = getDatabase();
  return core.listVoucherTemplates(db, companyId);
}

function getVoucherTemplate(companyId, templateId) {
  const db = getDatabase();
  return core.getVoucherTemplate(db, companyId, templateId);
}

function deleteVoucherTemplate(companyId, templateId) {
  const db = getDatabase();
  const res = core.deleteVoucherTemplate(db, companyId, templateId);
  saveDatabase();
  return res;
}

function parseTsvLines(tsvText) {
  return core.parseTsvLines(tsvText);
}

// --- Wave 1: Universal Global Search ---
function searchGlobal(companyId, query) {
  const db = getDatabase();
  return core.searchGlobal(db, companyId, query);
}

// --- Wave 1: Audit Log ---
function recordAudit(params) {
  const db = getDatabase();
  const res = core.recordAudit(db, params);
  saveDatabase();
  return res;
}

function queryAuditLog(companyId, params = {}) {
  const db = getDatabase();
  return core.queryAuditLog(db, companyId, params);
}

module.exports = {
  createVoucher,
  cancelVoucher,
  getVouchers,
  getVoucherById,
  getTrialBalance,
  getDayBook,
  listReports,
  executeReport,
  exportReport,
  getSystemLedgers,
  ensurePartyLedger,
  getPendingWrites,
  discardPendingWrite,
  reconcileBank,
  listBankAccounts,
  createBankAccount,
  importBankStatement,
  allocatePayment,
  unallocate,
  getOpenInvoices,
  getPartySettlements,
  listPdcCheques,
  updateChequeStatus,
  saveVoucherTemplate,
  listVoucherTemplates,
  getVoucherTemplate,
  deleteVoucherTemplate,
  parseTsvLines,
  searchGlobal,
  recordAudit,
  queryAuditLog
};
