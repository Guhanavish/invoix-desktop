'use strict';

const { round2, paiseAdd, paiseSub } = require('../util/money');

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

module.exports = {
  ValuationMethod,
  computeMovingWeightedAverage,
  computeFifoIssue,
  StockValuationEngine,
};
