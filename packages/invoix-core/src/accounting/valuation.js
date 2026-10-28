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
    // Outward stock is valued at the current weighted average rate
    const currentRate = currentQty > 0 ? round2(currentValue / currentQty) : (currentStock?.avg_rate || 0);
    const outValue = round2(outQty * currentRate);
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
    stock.lots.push({ id: refId || Date.now(), qty_available: qty, rate, date });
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

  // Get current stock balance from stock_ledger
  const last = db.prepare(`
    SELECT balance_qty, balance_value FROM stock_ledger
    WHERE company_id = ? AND item_id = ? AND godown_id = ?
    ORDER BY id DESC LIMIT 1
  `).get(companyId, itemId, godownId);

  const curQty = last ? Number(last.balance_qty) || 0 : 0;
  const curVal = last ? Number(last.balance_value) || 0 : 0;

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

  // Update products stock_quantity
  db.prepare('UPDATE products SET stock_quantity = COALESCE(stock_quantity, 0) + ? WHERE id = ?').run(qty, itemId);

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

  // Get current stock balance from stock_ledger
  const last = db.prepare(`
    SELECT balance_qty, balance_value FROM stock_ledger
    WHERE company_id = ? AND item_id = ? AND godown_id = ?
    ORDER BY id DESC LIMIT 1
  `).get(companyId, itemId, godownId);

  const curQty = last ? Number(last.balance_qty) || 0 : 0;
  const curVal = last ? Number(last.balance_value) || 0 : 0;
  const date = entryDate || clock.today();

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
        round2(curQty - take),
        round2(curVal - cost),
        b.valuation_rate
      );
    }

    const effectiveRate = qty > 0 ? round2(totalCost / qty) : 0;
    const finalBalanceQty = round2(curQty - qty);
    const finalBalanceVal = round2(curVal - totalCost);

    // Update products stock_quantity
    db.prepare('UPDATE products SET stock_quantity = ? WHERE id = ?').run(finalBalanceQty, itemId);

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
    const outVal = round2(qty * curRate);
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

    db.prepare('UPDATE products SET stock_quantity = ? WHERE id = ?').run(newQty, itemId);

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
  applyReceiptValuation,
  applyIssueValuation,
};
