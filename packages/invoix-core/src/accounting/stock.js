'use strict';

const { round2, paiseAdd, paiseSub } = require('../util/money');
const clock = require('../util/clock');

/**
 * Creates or registers a new batch for an item.
 */
function createBatch(db, {
  companyId = 1,
  itemId,
  batchNo,
  manufacturingDate = '',
  expiryDate = '',
  openedDate = '',
  openingQty = 0,
  valuationRate = 0,
  isActive = 1,
} = {}) {
  if (!itemId) throw new Error('itemId is required to create a batch');
  if (!batchNo) throw new Error('batchNo is required to create a batch');

  const stmt = db.prepare(`
    INSERT INTO batches (
      company_id, item_id, batch_no, manufacturing_date, expiry_date,
      opened_date, opening_qty, qty_in_hand, valuation_rate, is_active
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const res = stmt.run(
    companyId,
    itemId,
    batchNo,
    manufacturingDate,
    expiryDate,
    openedDate,
    openingQty,
    openingQty,
    valuationRate,
    isActive ? 1 : 0
  );

  const batchId = res.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get()?.id;

  // If openingQty > 0, record opening in stock_ledger
  if (openingQty > 0) {
    const defaultGodown = db.prepare('SELECT id FROM godowns WHERE company_id = ? AND is_default = 1 LIMIT 1').get(companyId);
    const godownId = defaultGodown ? defaultGodown.id : 1;
    const entryDate = openedDate || manufacturingDate || clock.today();
    const inValue = round2(openingQty * valuationRate);

    db.prepare(`
      INSERT INTO stock_ledger (
        company_id, voucher_id, voucher_item_id, item_id, godown_id, batch_id,
        entry_date, in_qty, out_qty, in_value, out_value, balance_qty, balance_value,
        unit_rate, valuation_method
      ) VALUES (?, 0, 0, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, 'FIFO')
    `).run(
      companyId,
      itemId,
      godownId,
      batchId,
      entryDate,
      openingQty,
      inValue,
      openingQty,
      inValue,
      valuationRate
    );

    db.prepare('UPDATE products SET stock_quantity = COALESCE(stock_quantity, 0) + ? WHERE id = ?').run(openingQty, itemId);
  }

  return {
    id: batchId,
    company_id: companyId,
    item_id: itemId,
    batch_no: batchNo,
    qty_in_hand: openingQty,
    valuation_rate: valuationRate,
  };
}

/**
 * List batches for a company/item.
 */
function getBatches(db, { companyId = 1, itemId = null, activeOnly = true } = {}) {
  let query = 'SELECT * FROM batches WHERE company_id = ?';
  const params = [companyId];
  if (itemId) {
    query += ' AND item_id = ?';
    params.push(itemId);
  }
  if (activeOnly) {
    query += ' AND is_active = 1';
  }
  query += ' ORDER BY expiry_date ASC, id ASC';
  return db.prepare(query).all(...params);
}

/**
 * Get a single batch by ID.
 */
function getBatchById(db, batchId) {
  return db.prepare('SELECT * FROM batches WHERE id = ?').get(batchId);
}

/**
 * Records a stock movement in stock_ledger and updates batches & products.
 * Enforces the allow_negative_stock policy.
 */
function recordStockMovement(db, {
  companyId = 1,
  voucherId = 0,
  voucherItemId = 0,
  itemId,
  godownId = 1,
  batchId = 0,
  entryDate = '',
  inQty = 0,
  outQty = 0,
  inValue = 0,
  outValue = 0,
  unitRate = 0,
  valuationMethod = 'FIFO',
  allowNegativeStock = null,
} = {}) {
  if (!itemId) throw new Error('itemId is required for stock movement');
  const date = entryDate || clock.today();

  // Determine negative stock policy
  let negativeAllowed = false;
  if (allowNegativeStock !== null && allowNegativeStock !== undefined) {
    negativeAllowed = Boolean(allowNegativeStock);
  } else {
    // Check product first, then company
    const prod = db.prepare('SELECT allow_negative_stock FROM products WHERE id = ?').get(itemId);
    if (prod && prod.allow_negative_stock) {
      negativeAllowed = true;
    } else {
      const comp = db.prepare('SELECT allow_negative_stock, valuation_method FROM company WHERE id = ?').get(companyId);
      negativeAllowed = Boolean(comp && comp.allow_negative_stock);
      if (!valuationMethod && comp && comp.valuation_method) {
        valuationMethod = comp.valuation_method;
      }
    }
  }

  // Aggregate all movements: the last inserted row is only one batch's
  // balance and is wrong for backdated entries.
  const ledger = db.prepare(`
    SELECT
      COALESCE(SUM(in_qty - out_qty), 0) AS qty,
      COALESCE(SUM(in_value - out_value), 0) AS val
    FROM stock_ledger
    WHERE company_id = ? AND item_id = ? AND godown_id = ?
  `).get(companyId, itemId, godownId);

  const curQty = Number(ledger?.qty) || 0;
  const curVal = Number(ledger?.val) || 0;

  const newQty = round2(curQty + inQty - outQty);
  let isNegative = false;
  let warning = null;

  if (outQty > 0 && newQty < 0) {
    if (!negativeAllowed) {
      throw new Error(`Negative stock not permitted for item ${itemId} (requested out: ${outQty}, available: ${curQty})`);
    } else {
      isNegative = true;
      warning = 'NEGATIVE_STOCK';
    }
  }

  const computedInVal = inValue || round2(inQty * unitRate);
  let computedOutVal = outValue;
  if (!computedOutVal && outQty > 0) {
    const effectiveRate = curQty > 0 ? round2(curVal / curQty) : unitRate;
    computedOutVal = round2(outQty * effectiveRate);
  }
  const newVal = round2(curVal + computedInVal - (computedOutVal || 0));

  // Insert into stock_ledger
  const stmt = db.prepare(`
    INSERT INTO stock_ledger (
      company_id, voucher_id, voucher_item_id, item_id, godown_id, batch_id,
      entry_date, in_qty, out_qty, in_value, out_value, balance_qty, balance_value,
      unit_rate, valuation_method
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    companyId,
    voucherId,
    voucherItemId,
    itemId,
    godownId,
    batchId,
    date,
    inQty,
    outQty,
    computedInVal,
    computedOutVal || 0,
    newQty,
    newVal,
    unitRate,
    valuationMethod || 'FIFO'
  );

  // Update batch if batchId provided
  if (batchId > 0) {
    const batch = db.prepare('SELECT qty_in_hand, valuation_rate FROM batches WHERE id = ?').get(batchId);
    if (batch) {
      const updatedBatchQty = round2((Number(batch.qty_in_hand) || 0) + inQty - outQty);
      const newRate = inQty > 0 && unitRate > 0 ? unitRate : batch.valuation_rate;
      db.prepare('UPDATE batches SET qty_in_hand = ?, valuation_rate = ? WHERE id = ?').run(
        updatedBatchQty,
        newRate,
        batchId
      );
    }
  }

  // Update products stock_quantity
  const totalItemStock = db.prepare(`
    SELECT COALESCE(SUM(in_qty - out_qty), 0) as total_qty
    FROM stock_ledger WHERE company_id = ? AND item_id = ?
  `).get(companyId, itemId);
  db.prepare('UPDATE products SET stock_quantity = ? WHERE id = ?').run(
    totalItemStock ? totalItemStock.total_qty : newQty,
    itemId
  );

  return {
    item_id: itemId,
    godown_id: godownId,
    batch_id: batchId,
    balance_qty: newQty,
    balance_value: newVal,
    unit_rate: unitRate,
    is_negative: isNegative,
    warning,
  };
}

/**
 * Posts a Stock Journal voucher adjusting physical vs book quantities.
 */
function postStockJournal(db, {
  companyId = 1,
  voucherNo = '',
  voucherDate = '',
  narration = 'Physical stock adjustment',
  adjustments = [],
} = {}) {
  if (!adjustments || adjustments.length === 0) {
    throw new Error('adjustments array cannot be empty for Stock Journal');
  }

  const date = voucherDate || clock.today();
  const seq = (db.prepare('SELECT COUNT(*) AS n FROM vouchers WHERE voucher_no LIKE ?').get('SJ-%')?.n || 0) + 1;
  const num = voucherNo || `SJ-${String(seq).padStart(6, '0')}`;

  const vt = db.prepare("SELECT id FROM voucher_types WHERE internal_key = 'STOCK_JOURNAL' AND company_id = ?").get(companyId);
  const voucherTypeId = vt ? vt.id : 13;

  const vRes = db.prepare(`
    INSERT INTO vouchers (
      company_id, voucher_type_id, voucher_no, voucher_date, narration,
      sub_total, grand_total, is_posted, is_cancelled, source
    ) VALUES (?, ?, ?, ?, ?, 0, 0, 1, 0, 'DESKTOP')
  `).run(companyId, voucherTypeId, num, date, narration);

  const voucherId = vRes.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get()?.id;

  const results = [];
  let lineNo = 1;

  for (const adj of adjustments) {
    const itemId = adj.itemId || adj.item_id;
    const godownId = adj.godownId || adj.godown_id || 1;
    const batchId = adj.batchId || adj.batch_id || 0;
    const physicalQty = Number(adj.physicalQty ?? adj.physical_quantity ?? 0);
    const bookQty = Number(adj.bookQty ?? adj.book_quantity ?? 0);
    const rate = Number(adj.unitRate ?? adj.rate ?? 0);

    const diff = round2(physicalQty - bookQty);
    const inQty = diff > 0 ? diff : 0;
    const outQty = diff < 0 ? Math.abs(diff) : 0;
    const inValue = round2(inQty * rate);
    const outValue = round2(outQty * rate);

    const viRes = db.prepare(`
      INSERT INTO voucher_items (
        voucher_id, line_no, item_id, godown_id, batch_id,
        quantity, rate, taxable_value, total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      voucherId,
      lineNo++,
      itemId,
      godownId,
      batchId,
      Math.abs(diff),
      rate,
      inValue || outValue,
      inValue || outValue
    );
    const voucherItemId = viRes.lastInsertRowid || db.prepare('SELECT last_insert_rowid() AS id').get()?.id;

    const mv = recordStockMovement(db, {
      companyId,
      voucherId,
      voucherItemId,
      itemId,
      godownId,
      batchId,
      entryDate: date,
      inQty,
      outQty,
      inValue,
      outValue,
      unitRate: rate,
      allowNegativeStock: true,
    });

    results.push({
      item_id: itemId,
      godown_id: godownId,
      batch_id: batchId,
      diff,
      movement: mv,
    });
  }

  return {
    voucher_id: voucherId,
    voucher_no: num,
    voucher_date: date,
    adjustments: results,
  };
}

module.exports = {
  createBatch,
  getBatches,
  getBatchById,
  recordStockMovement,
  postStockJournal,
};
