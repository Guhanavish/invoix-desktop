'use strict';

const { round2, paiseAdd, paiseSub } = require('../util/money');
const clock = require('../util/clock');

const ValuationMethod = {
  WEIGHTED_AVERAGE: 'WEIGHTED_AVERAGE',
  FIFO: 'FIFO',
  LIFO: 'LIFO',
};

/**
 * Computes Moving Weighted Average valuation after a new stock movement.
 *
 * @param {Object} currentStock - { balance_qty, balance_value, avg_rate }
 * @param {Object} movement - { in_qty, out_qty, in_value, out_value, rate }
 */
function computeMovingWeightedAverage(currentStock, movement) {
  const currentQty = currentStock?.balance_qty || 0;
  const currentValue = currentStock?.balance_value || 0;

  const inQty = movement.in_qty || 0;
  const outQty = movement.out_qty || 0;
  const inRate = movement.rate || (inQty > 0 ? (movement.in_value || 0) / inQty : 0);
  const inValue = movement.in_value || round2(inQty * inRate);

  if (inQty > 0) {
    // Inward stock increases total quantity and total cost
    const newQty = currentQty + inQty;
    const newValue = paiseAdd(currentValue, inValue);
    const newRate = newQty > 0 ? round2(newValue / newQty) : inRate;
    return {
      balance_qty: newQty,
      balance_value: newValue,
      avg_rate: newRate,
      movement_value: inValue,
    };
  }

  if (outQty > 0) {
    // Outward stock is valued at the current weighted average rate. A full
    // issue must consume the exact remaining value: double-rounding the rate
    // used to leave -0.01 in the books with zero quantity on hand.
    const currentRate = currentQty > 0 ? round2(currentValue / currentQty) : (currentStock?.avg_rate || 0);
    let outValue = outQty >= currentQty && currentQty > 0
      ? currentValue
      : round2(outQty * currentRate);
    if (outQty <= currentQty && outValue > currentValue) outValue = currentValue;
    const newQty = currentQty - outQty;
    const newValue = paiseSub(currentValue, outValue);
    return {
      balance_qty: newQty,
      balance_value: newValue,
      avg_rate: currentRate,
      movement_value: outValue,
      is_negative: newQty < 0,
    };
  }

  return {
    balance_qty: currentQty,
    balance_value: currentValue,
    avg_rate: currentStock?.avg_rate || 0,
    movement_value: 0,
  };
}

/**
 * Computes FIFO Valuation for outward issues against available lots.
 *
 * @param {Array} openLots - array of available inward lots [{ id, qty_available, rate }]
 * @param {Number} issueQty - quantity to issue out
 */
function computeFifoIssue(openLots = [], issueQty = 0) {
  let remainingToIssue = issueQty;
  let totalCost = 0;
  const updatedLots = [];
  const consumedLots = [];

  for (const lot of openLots) {
    if (remainingToIssue <= 0) {
      updatedLots.push({ ...lot });
      continue;
    }

    const available = lot.qty_available || 0;
    if (available <= 0) continue;

    const take = Math.min(available, remainingToIssue);
    const cost = round2(take * lot.rate);
    totalCost = paiseAdd(totalCost, cost);
    remainingToIssue = round2(remainingToIssue - take);

    consumedLots.push({
      lot_id: lot.id,
      consumed_qty: take,
      rate: lot.rate,
      cost,
    });

    const newAvailable = round2(available - take);
    if (newAvailable > 0) {
      updatedLots.push({
        ...lot,
        qty_available: newAvailable,
      });
    }
  }

  return {
    issue_qty: issueQty,
    total_cost: totalCost,
    effective_rate: issueQty > 0 ? round2(totalCost / issueQty) : 0,
    remaining_unfulfilled: remainingToIssue, // positive if negative stock
    updated_lots: updatedLots,
    consumed_lots: consumedLots,
  };
}

class StockValuationEngine {
  constructor(method = ValuationMethod.WEIGHTED_AVERAGE) {
    this.method = method;
    this.balances = new Map();
  }

  recordInward(itemId, godownId = 0, batchId = 0, qty = 0, rate = 0, date = '', refId = 0) {
    const key = `${itemId}_${godownId}_${batchId}`;
    let stock = this.balances.get(key) || { balance_qty: 0, balance_value: 0, avg_rate: 0, lots: [] };
    const movement = { in_qty: qty, out_qty: 0, rate, in_value: round2(qty * rate) };
    const result = computeMovingWeightedAverage(stock, movement);
    stock.balance_qty = result.balance_qty;
    stock.balance_value = result.balance_value;
    stock.avg_rate = result.avg_rate;
    this._lotSeq = (this._lotSeq || 0) + 1;
    stock.lots.push({ id: refId || this._lotSeq, qty_available: qty, rate, date });
    this.balances.set(key, stock);
    return {
      balance_qty: stock.balance_qty,
      balance_value: stock.balance_value,
      valuation_rate: stock.avg_rate
    };
  }

  recordOutward(itemId, godownId = 0, batchId = 0, qty = 0, date = '', refId = 0) {
    const key = `${itemId}_${godownId}_${batchId}`;
    let stock = this.balances.get(key) || { balance_qty: 0, balance_value: 0, avg_rate: 0, lots: [] };
    if (this.method === ValuationMethod.FIFO) {
      const fifoRes = computeFifoIssue(stock.lots, qty);
      stock.lots = fifoRes.updated_lots;
      stock.balance_qty = round2(stock.balance_qty - qty);
      stock.balance_value = round2(stock.balance_value - fifoRes.total_cost);
      stock.avg_rate = stock.balance_qty > 0 ? round2(stock.balance_value / stock.balance_qty) : 0;
      this.balances.set(key, stock);
      return {
        cost_of_goods: fifoRes.total_cost,
        balance_qty: stock.balance_qty,
        balance_value: stock.balance_value,
        effective_rate: fifoRes.effective_rate
      };
    } else {
      const movement = { in_qty: 0, out_qty: qty };
      const result = computeMovingWeightedAverage(stock, movement);
      stock.balance_qty = result.balance_qty;
      stock.balance_value = result.balance_value;
      this.balances.set(key, stock);
      return {
        cost_of_goods: result.movement_value,
        balance_qty: stock.balance_qty,
        balance_value: stock.balance_value,
        valuation_rate: result.avg_rate
      };
    }
  }

  getStock(itemId, godownId = 0, batchId = 0) {
    const key = `${itemId}_${godownId}_${batchId}`;
    return this.balances.get(key) || { balance_qty: 0, balance_value: 0, avg_rate: 0 };
  }
}

/**
 * Gets the configured stock valuation method for a company ('FIFO' | 'WEIGHTED_AVERAGE' | 'MWA').
 */
function getValuationMethod(db, companyId = 1) {
  const row = db.prepare('SELECT valuation_method FROM company WHERE id = ?').get(companyId);
  return (row && row.valuation_method) ? row.valuation_method : ValuationMethod.WEIGHTED_AVERAGE;
}

/**
 * Sets the stock valuation method for a company.
 */
function setValuationMethod(db, companyId = 1, method = 'FIFO') {
  db.prepare('UPDATE company SET valuation_method = ? WHERE id = ?').run(method, companyId);
  return { company_id: companyId, valuation_method: method };
}

/**
 * Current stock balance is the SUM of all ledger movements, not the last
 * inserted row. The latter is wrong for multi-batch/multi-godown items and
 * for backdated entries (id order is not chronological order).
 */
function getStockBalance(db, companyId, itemId, godownId = null) {
  const hasGodown = godownId !== null && godownId !== undefined;
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(in_qty - out_qty), 0) AS qty,
      COALESCE(SUM(in_value - out_value), 0) AS val
    FROM stock_ledger
    WHERE company_id = ? AND item_id = ?${hasGodown ? ' AND godown_id = ?' : ''}
  `).get(...(hasGodown ? [companyId, itemId, godownId] : [companyId, itemId]));
  return { qty: Number(row?.qty) || 0, val: Number(row?.val) || 0 };
}

function allowsNegativeStock(db, companyId, itemId) {
  const prod = db.prepare('SELECT allow_negative_stock FROM products WHERE id = ?').get(itemId);
  if (prod && prod.allow_negative_stock) return true;
  const comp = db.prepare('SELECT allow_negative_stock FROM company WHERE id = ?').get(companyId);
  return Boolean(comp && comp.allow_negative_stock);
}

/** products.stock_quantity is the total across every godown for the item. */
function updateProductStock(db, itemId) {
  const balances = db.prepare(`
    SELECT COALESCE(SUM(in_qty - out_qty), 0) AS qty
    FROM stock_ledger WHERE item_id = ?
  `).get(itemId);
  db.prepare('UPDATE products SET stock_quantity = ? WHERE id = ?').run(
    Number(balances?.qty) || 0,
    itemId
  );
}

/**
 * Applies a stock receipt to the database under the company's valuation layer.
 * Recomputes the weighted average or updates batch rates.
 */
function applyReceiptValuation(db, {
  companyId = 1,
  itemId,
  godownId = 1,
  batchId = 0,
  qty = 0,
  rate = 0,
  entryDate = '',
  voucherId = 0,
  method = '',
} = {}) {
  const valMethod = method || getValuationMethod(db, companyId);
  const inVal = round2(qty * rate);

  // Aggregate every movement for a correct, order-independent balance.
  const { qty: curQty, val: curVal } = getStockBalance(db, companyId, itemId, godownId);

  const newQty = round2(curQty + qty);
  const newVal = paiseAdd(curVal, inVal);
  const newAvgRate = newQty > 0 ? round2(newVal / newQty) : rate;

  // Update batch valuation rate and quantity in hand
  if (batchId > 0) {
    const batch = db.prepare('SELECT qty_in_hand FROM batches WHERE id = ?').get(batchId);
    const curBatchQty = batch ? Number(batch.qty_in_hand) || 0 : 0;
    const newBatchQty = round2(curBatchQty + qty);
    const assignedRate = (valMethod === 'WEIGHTED_AVERAGE' || valMethod === 'MWA') ? newAvgRate : rate;
    db.prepare('UPDATE batches SET qty_in_hand = ?, valuation_rate = ? WHERE id = ?').run(
      newBatchQty,
      assignedRate,
      batchId
    );
  }

  // Insert into stock_ledger
  db.prepare(`
    INSERT INTO stock_ledger (
      company_id, voucher_id, voucher_item_id, item_id, godown_id, batch_id,
      entry_date, in_qty, out_qty, in_value, out_value, balance_qty, balance_value,
      unit_rate, valuation_method
    ) VALUES (?, ?, 0, ?, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?)
  `).run(
    companyId,
    voucherId,
    itemId,
    godownId,
    batchId,
    entryDate || clock.today(),
    qty,
    inVal,
    newQty,
    newVal,
    rate,
    valMethod
  );

  // Products hold the total across godowns, not a single godown's balance.
  updateProductStock(db, itemId);

  return {
    item_id: itemId,
    balance_qty: newQty,
    balance_value: newVal,
    avg_rate: newAvgRate,
    valuation_rate: (valMethod === 'WEIGHTED_AVERAGE' || valMethod === 'MWA') ? newAvgRate : rate,
    method: valMethod,
  };
}

/**
 * Applies a stock issue from available batches/lots according to the valuation layer.
 * Under FIFO: consumes from the earliest-expiring batch first.
 * Under Weighted Average: uses current average rate.
 */
function applyIssueValuation(db, {
  companyId = 1,
  itemId,
  godownId = 1,
  qty = 0,
  entryDate = '',
  voucherId = 0,
  method = '',
} = {}) {
  const valMethod = method || getValuationMethod(db, companyId);

  // Aggregate every movement for a correct, order-independent balance.
  const { qty: curQty, val: curVal } = getStockBalance(db, companyId, itemId, godownId);
  const date = entryDate || clock.today();
  const negativeAllowed = allowsNegativeStock(db, companyId, itemId);
  if (qty > curQty && !negativeAllowed) {
    throw new Error(`Negative stock not permitted for item ${itemId} (requested out: ${qty}, available: ${curQty})`);
  }

  if (valMethod === ValuationMethod.FIFO || valMethod === 'FIFO') {
    // Query batches ordered by expiry_date ASC, id ASC
    const batches = db.prepare(`
      SELECT id, batch_no, expiry_date, qty_in_hand, valuation_rate
      FROM batches
      WHERE company_id = ? AND item_id = ? AND qty_in_hand > 0
      ORDER BY CASE WHEN expiry_date != '' THEN expiry_date ELSE '9999-12-31' END ASC, id ASC
    `).all(companyId, itemId);

    let remainingToIssue = qty;
    let totalCost = 0;
    let runningQty = curQty;
    let runningVal = curVal;
    const consumedBatches = [];

    for (const b of batches) {
      if (remainingToIssue <= 0) break;
      const available = Number(b.qty_in_hand) || 0;
      if (available <= 0) continue;

      const take = Math.min(available, remainingToIssue);
      const cost = round2(take * b.valuation_rate);
      totalCost = paiseAdd(totalCost, cost);
      remainingToIssue = round2(remainingToIssue - take);

      const newBatchQty = round2(available - take);
      db.prepare('UPDATE batches SET qty_in_hand = ? WHERE id = ?').run(newBatchQty, b.id);

      // Each ledger row must show the running balance after this batch is
      // consumed, not the balance as if only this batch had been issued.
      runningQty = round2(runningQty - take);
      runningVal = paiseSub(runningVal, cost);

      consumedBatches.push({
        batch_id: b.id,
        batch_no: b.batch_no,
        consumed_qty: take,
        rate: b.valuation_rate,
        cost,
      });

      // Record movement for this consumed batch
      db.prepare(`
        INSERT INTO stock_ledger (
          company_id, voucher_id, voucher_item_id, item_id, godown_id, batch_id,
          entry_date, in_qty, out_qty, in_value, out_value, balance_qty, balance_value,
          unit_rate, valuation_method
        ) VALUES (?, ?, 0, ?, ?, ?, ?, 0, ?, 0, ?, ?, ?, ?, 'FIFO')
      `).run(
        companyId,
        voucherId,
        itemId,
        godownId,
        b.id,
        date,
        take,
        cost,
        runningQty,
        runningVal,
        b.valuation_rate
      );
    }

    // Any part of the issue not covered by a batch is still a real outflow;
    // value it at the last known rate so value and quantity stay consistent.
    if (remainingToIssue > 0) {
      const knownQty = round2(qty - remainingToIssue);
      const fallbackRate = knownQty > 0
        ? round2(totalCost / knownQty)
        : (curQty > 0 ? round2(curVal / curQty) : 0);
      const uncoveredCost = round2(remainingToIssue * fallbackRate);
      totalCost = paiseAdd(totalCost, uncoveredCost);
      runningQty = round2(runningQty - remainingToIssue);
      runningVal = paiseSub(runningVal, uncoveredCost);
      remainingToIssue = 0;
    }

    const effectiveRate = qty > 0 ? round2(totalCost / qty) : 0;
    const finalBalanceQty = runningQty;
    const finalBalanceVal = runningVal;

    updateProductStock(db, itemId);

    return {
      issue_qty: qty,
      total_cost: totalCost,
      effective_rate: effectiveRate,
      consumed_batches: consumedBatches,
      remaining_unfulfilled: remainingToIssue,
      balance_qty: finalBalanceQty,
      balance_value: finalBalanceVal,
      method: 'FIFO',
    };
  } else {
    // Moving Weighted Average
    const curRate = curQty > 0 ? round2(curVal / curQty) : 0;
    // A full issue consumes the exact carrying value; a partial issue is
    // capped at it so no residual value is left behind at zero quantity.
    let outVal = qty >= curQty && curQty > 0
      ? curVal
      : round2(qty * curRate);
    if (qty <= curQty && outVal > curVal) outVal = curVal;
    const newQty = round2(curQty - qty);
    const newVal = paiseSub(curVal, outVal);

    db.prepare(`
      INSERT INTO stock_ledger (
        company_id, voucher_id, voucher_item_id, item_id, godown_id, batch_id,
        entry_date, in_qty, out_qty, in_value, out_value, balance_qty, balance_value,
        unit_rate, valuation_method
      ) VALUES (?, ?, 0, ?, ?, 0, ?, 0, ?, 0, ?, ?, ?, ?, 'MWA')
    `).run(
      companyId,
      voucherId,
      itemId,
      godownId,
      date,
      qty,
      outVal,
      newQty,
      newVal,
      curRate
    );

    updateProductStock(db, itemId);

    return {
      issue_qty: qty,
      total_cost: outVal,
      effective_rate: curRate,
      balance_qty: newQty,
      balance_value: newVal,
      method: 'MWA',
    };
  }
}

module.exports = {
  ValuationMethod,
  computeMovingWeightedAverage,
  computeFifoIssue,
  StockValuationEngine,
  getValuationMethod,
  setValuationMethod,
  getStockBalance,
  allowsNegativeStock,
  updateProductStock,
  applyReceiptValuation,
  applyIssueValuation,
};
