'use strict';

const clock = require('../../util/clock');

/**
 * Stage 1: Translates natural language inquiries into a validated QueryPlan (§Wave 5, Item 46).
 * Safe, hermetic, and completely local — produces structured plan, never unbounded SQL.
 *
 * @param {string} queryText - User's plain English query
 * @param {string} [todayOverride] - Optional ISO date string for determinism
 * @returns {Object} Validated QueryPlan
 */
function createReportPlan(queryText = '', todayOverride) {
  const q = String(queryText).toLowerCase().trim();
  const today = todayOverride || clock.today();

  const plan = {
    originalQuery: queryText,
    intent: 'UNKNOWN',
    targetEntity: '',
    metrics: [],
    dateRange: { from: null, to: null },
    limit: 20,
    filters: {}
  };

  // Date Range Extraction
  if (q.includes('this month') || q.includes('current month')) {
    const yearMonth = today.slice(0, 7);
    plan.dateRange.from = `${yearMonth}-01`;
    plan.dateRange.to = today;
  } else if (q.includes('last month')) {
    const d = new Date(today);
    d.setMonth(d.getMonth() - 1);
    const prevYm = d.toISOString().slice(0, 7);
    plan.dateRange.from = `${prevYm}-01`;
    plan.dateRange.to = `${prevYm}-31`;
  } else if (q.includes('today')) {
    plan.dateRange.from = today;
    plan.dateRange.to = today;
  } else if (q.includes('this year') || q.includes('fy 2026') || q.includes('current year')) {
    plan.dateRange.from = '2026-04-01';
    plan.dateRange.to = today;
  }

  // Limit extraction
  const topMatch = q.match(/top\s+(\d+)/);
  if (topMatch) {
    plan.limit = Math.min(100, Math.max(1, parseInt(topMatch[1], 10)));
  }

  // Intent Classification
  if (q.includes('sale') || q.includes('revenue') || q.includes('turnover')) {
    if (q.includes('customer') || q.includes('client') || q.includes('party')) {
      plan.intent = 'TOP_CUSTOMERS';
      plan.targetEntity = 'customers';
      plan.metrics = ['total_sales', 'invoice_count'];
    } else {
      plan.intent = 'SALES_SUMMARY';
      plan.targetEntity = 'invoices';
      plan.metrics = ['taxable_value', 'tax_total', 'grand_total'];
    }
  } else if (q.includes('unpaid') || q.includes('overdue') || q.includes('outstanding') || q.includes('receivable')) {
    plan.intent = 'OVERDUE_INVOICES';
    plan.targetEntity = 'invoices';
    plan.metrics = ['balance', 'days_overdue'];
  } else if (q.includes('gst') || q.includes('tax') || q.includes('cgst') || q.includes('igst')) {
    plan.intent = 'GST_COLLECTION';
    plan.targetEntity = 'statutory';
    plan.metrics = ['cgst', 'sgst', 'igst', 'total_tax'];
  } else if (q.includes('cash') || q.includes('bank') || q.includes('liquidity') || q.includes('balance')) {
    plan.intent = 'CASH_BANK_BALANCE';
    plan.targetEntity = 'ledgers';
    plan.metrics = ['closing_balance'];
  } else if (q.includes('product') || q.includes('stock') || q.includes('item') || q.includes('inventory')) {
    plan.intent = 'STOCK_STATUS';
    plan.targetEntity = 'products';
    plan.metrics = ['stock_quantity', 'price'];
  } else {
    plan.intent = 'GENERAL_REPORT';
    plan.targetEntity = 'vouchers';
    plan.metrics = ['amount'];
  }

  return plan;
}

/**
 * Stage 2: Executes a validated QueryPlan deterministically against SQLite (§Wave 5, Item 46).
 * Executes only bounded, parameterised queries corresponding to the plan intent.
 *
 * @param {Object} db - SQLite database
 * @param {Object} plan - Validated QueryPlan from createReportPlan
 * @param {number} [companyId=1]
 * @returns {Object} Query execution result with human-readable answer
 */
function executeReportPlan(db, plan, companyId = 1) {
  if (!plan || !plan.intent) {
    throw new Error('Invalid or missing query plan');
  }

  let rows = [];
  let answer = '';
  let summary = {};

  switch (plan.intent) {
    case 'SALES_SUMMARY': {
      let sql = `
        SELECT
          COUNT(*) as invoice_count,
          COALESCE(SUM(sub_total), 0) as taxable_value,
          COALESCE(SUM(COALESCE(cgst_total, 0) + COALESCE(sgst_total, 0) + COALESCE(igst_total, 0)), 0) as tax_total,
          COALESCE(SUM(grand_total), 0) as grand_total
        FROM invoices
        WHERE company_id = ?
      `;
      const params = [companyId];
      if (plan.dateRange.from) {
        sql += ` AND invoice_date >= ?`;
        params.push(plan.dateRange.from);
      }
      if (plan.dateRange.to) {
        sql += ` AND invoice_date <= ?`;
        params.push(plan.dateRange.to);
      }

      const res = db.prepare(sql).get(...params) || {};
      summary = res;
      answer = `Total sales: ₹${Number(res.grand_total || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })} across ${res.invoice_count || 0} invoice(s). Taxable value: ₹${Number(res.taxable_value || 0).toFixed(2)}.`;
      break;
    }

    case 'TOP_CUSTOMERS': {
      let sql = `
        SELECT
          c.name as customer_name,
          c.gstin,
          COUNT(i.id) as invoice_count,
          COALESCE(SUM(i.grand_total), 0) as total_revenue
        FROM customers c
        JOIN invoices i ON i.customer_id = c.id
        WHERE i.company_id = ?
      `;
      const params = [companyId];
      if (plan.dateRange.from) {
        sql += ` AND i.invoice_date >= ?`;
        params.push(plan.dateRange.from);
      }
      if (plan.dateRange.to) {
        sql += ` AND i.invoice_date <= ?`;
        params.push(plan.dateRange.to);
      }
      sql += ` GROUP BY c.id ORDER BY total_revenue DESC LIMIT ?`;
      params.push(plan.limit || 5);

      rows = db.prepare(sql).all(...params);
      answer = `Found top ${rows.length} customer(s). Leader: ${rows[0]?.customer_name || 'None'} with ₹${Number(rows[0]?.total_revenue || 0).toFixed(2)} in total billing.`;
      break;
    }

    case 'OVERDUE_INVOICES': {
      const today = clock.today();
      let sql = `
        SELECT
          i.id,
          i.invoice_no,
          c.name as customer_name,
          i.invoice_date,
          i.due_date,
          i.grand_total,
          (i.grand_total - COALESCE(i.paid_amount, 0)) as balance
        FROM invoices i
        LEFT JOIN customers c ON c.id = i.customer_id
        WHERE i.company_id = ?
          AND (i.grand_total - COALESCE(i.paid_amount, 0)) > 0.005
          AND i.due_date IS NOT NULL AND i.due_date < ?
        ORDER BY i.due_date ASC
        LIMIT ?
      `;
      rows = db.prepare(sql).all(companyId, today, plan.limit || 20);
      const totalOverdue = rows.reduce((acc, r) => acc + (r.balance || 0), 0);
      answer = `There are ${rows.length} overdue invoice(s) totalling ₹${totalOverdue.toFixed(2)}.`;
      break;
    }

    case 'CASH_BANK_BALANCE': {
      let sql = `
        SELECT l.id, l.name, g.name as group_name, l.opening_balance
        FROM ledgers l
        LEFT JOIN ledger_groups g ON l.group_id = g.id
        WHERE l.company_id = ?
          AND (g.name LIKE '%Bank%' OR g.name LIKE '%Cash%' OR l.name LIKE '%Bank%' OR l.name LIKE '%Cash%')
      `;
      rows = db.prepare(sql).all(companyId);
      answer = `Located ${rows.length} cash and bank ledger account(s).`;
      break;
    }

    default: {
      const sql = `SELECT * FROM vouchers WHERE company_id = ? ORDER BY id DESC LIMIT ?`;
      rows = db.prepare(sql).all(companyId, plan.limit || 10);
      answer = `Retrieved ${rows.length} recent voucher record(s).`;
      break;
    }
  }

  return {
    plan,
    answer,
    summary,
    rows,
    generatedAt: clock.today()
  };
}

module.exports = {
  createReportPlan,
  executeReportPlan
};
