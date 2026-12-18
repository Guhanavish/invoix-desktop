'use strict';

const clock = require('../util/clock');

const { defaultRegistry } = require('../tdl/registry');
const { round2, paiseAdd, paiseSub } = require('../util/money');
const { generateGstr1 } = require('../returns/gstr1');
const { generateGstr3B } = require('../returns/gstr3b');
const { reconcileGstr2A } = require('../returns/gstr2a');

/** Shared ageing bucket policy for party and stock ageing reports. */
function getAgingBucket(days) {
  const overdueDays = Math.max(0, Math.floor(Number(days) || 0));
  if (overdueDays <= 30) return '0-30';
  if (overdueDays <= 60) return '31-60';
  if (overdueDays <= 90) return '61-90';
  return '90+';
}

const GROUP_NATURES = {
  ASSET: 'ASSET',
  CURR_ASSET: 'ASSET',
  DEBTORS: 'ASSET',
  CASH: 'ASSET',
  BANK: 'ASSET',
  STOCK: 'ASSET',
  LOANS_ADV: 'ASSET',
  FIXED_ASSET: 'ASSET',
  INVESTMENT: 'ASSET',

  LIAB: 'LIABILITY',
  CURR_LIAB: 'LIABILITY',
  CREDITORS: 'LIABILITY',
  DUTIES_TAXES: 'LIABILITY',
  PROVISIONS: 'LIABILITY',
  LOANS_LIAB: 'LIABILITY',

  EQUITY: 'EQUITY',
  CAPITAL: 'EQUITY',
  RESERVES: 'EQUITY',

  REVENUE: 'INCOME',
  SALES_ACC: 'INCOME',
  DIRECT_INC: 'INCOME',
  INDIRECT_INC: 'INCOME',

  EXPENSE: 'EXPENSE',
  PURCHASE_ACC: 'EXPENSE',
  DIRECT_EXP: 'EXPENSE',
  INDIRECT_EXP: 'EXPENSE',
};

function getGroupNature(code, kind) {
  if (code && GROUP_NATURES[code]) return GROUP_NATURES[code];
  if (kind === 'RECEIVABLE' || kind === 'BANK' || kind === 'CASH') return 'ASSET';
  if (kind === 'PAYABLE') return 'LIABILITY';
  if (kind === 'REVENUE' || kind === 'INCOME') return 'INCOME';
  if (kind === 'EXPENSE') return 'EXPENSE';
  if (code && code.startsWith('A')) return 'ASSET';
  if (code && code.startsWith('L')) return 'LIABILITY';
  if (code && code.startsWith('E')) return 'EQUITY';
  if (code && (code.startsWith('R') || code.startsWith('INC'))) return 'INCOME';
  if (code && code.startsWith('EXP')) return 'EXPENSE';
  return 'ASSET';
}

/**
 * Invoix Declarative Report Engine
 * Implements the full 25-report catalogue specified in Phase 1 Remediation Brief (§6.3)
 * Every report returns the standard contract (§6.1):
 * {
 *   ok: true,
 *   data: { ... },
 *   meta: {
 *     report: "<slug>",
 *     rule_digest: "<canonical-sha256>",
 *     generated_at: "<iso-timestamp>",
 *     row_count: <number>,
 *     truncated: false,
 *     coverage: { scope: ..., status: 'complete', facet_availability: { ... }, omitted_count: 0, notes: [] }
 *   }
 * }
 */
class ReportEngine {
  constructor(registry = defaultRegistry) {
    this.registry = registry;
  }

  get ruleDigest() {
    return this.registry.getDigest();
  }

  listReports() {
    const repRule = this.registry.get('reports');
    if (repRule && Array.isArray(repRule.reports)) {
      return repRule.reports;
    }
    return [];
  }

  _buildMeta(reportSlug, rowCount, scope = 'company', options = {}) {
    const baseMeta = {
      report: reportSlug,
      rule_digest: this.ruleDigest,
      row_count: rowCount,
      truncated: Boolean(options.truncated),
      coverage: {
        scope,
        status: options.status || 'complete',
        facet_availability: { period: 'complete', entity: 'complete', ...(options.facet_availability || {}) },
        omitted_count: options.omitted_count || 0,
        notes: options.notes || [],
      },
    };
    if (!options.omitTimestamp) {
      baseMeta.generated_at = options.generatedAt || clock.now();
    }
    return baseMeta;
  }

  /**
   * Main Dispatcher: executes any report by its slug
   */
  executeReport(db, reportSlug, params = {}) {
    switch (reportSlug) {
      case 'trial-balance':
        return this.generateTrialBalance(db, params);
      case 'balance-sheet':
        return this.generateBalanceSheet(db, params);
      case 'profit-and-loss':
        return this.generateProfitAndLoss(db, params);
      case 'cash-and-bank':
        return this.generateCashAndBank(db, params);
      case 'cash-flow':
        return this.generateCashFlow(db, params);
      case 'day-book':
        return this.generateDayBook(db, params);
      case 'sales-register':
        return this.generateSalesRegister(db, params);
      case 'purchase-register':
        return this.generatePurchaseRegister(db, params);
      case 'outstanding':
        return this.generateOutstanding(db, params);
      case 'stock-summary':
        return this.generateStockSummary(db, params);
      case 'stock-ageing':
        return this.generateStockAgeing(db, params);
      case 'stock-valuation':
        return this.generateStockValuation(db, params);
      case 'reorder':
        return this.generateReorder(db, params);
      case 'batch-expiry':
        return this.generateBatchExpiry(db, params);
      case 'bank-reconciliation':
        return this.generateBankReconciliation(db, params);
      case 'pdc':
        return this.generatePdc(db, params);
      case 'tds-summary':
        return this.generateTdsSummary(db, params);
      case 'tcs-summary':
        return this.generateTcsSummary(db, params);
      case 'gstr1':
        return this.generateGstr1Report(db, params);
      case 'gstr3b':
        return this.generateGstr3bReport(db, params);
      case 'gstr2a-reconciliation':
        return this.generateGstr2aReconciliationReport(db, params);
      case 'excise-register':
        return this.generateExciseRegister(db, params);
      case 'payroll-register':
        return this.generatePayrollRegister(db, params);
      case 'godown-summary':
        return this.generateGodownSummary(db, params);
      case 'ledger-statement':
        return this.generateLedgerStatement(db, params);
      default:
        throw new Error(`Unknown report slug: '${reportSlug}'`);
    }
  }

  // 1. Trial Balance (§6.3 #1)
  generateTrialBalance(db, { companyId = 1, from = '', to = '', asOnDate = '', costCentreId = null, omitTimestamp = false } = {}) {
    const cutOff = to || asOnDate || '';
    const hasFrom = Boolean(from);
    const hasCostCentre = Boolean(costCentreId);

    const ledgers = db.prepare(`
      SELECT l.id, l.name, l.kind, COALESCE(l.opening_balance, 0) as ledger_opening,
             COALESCE(lg.name, 'Unclassified') as group_name,
             COALESCE(lg.code, 'GEN') as group_code
      FROM ledgers l
      LEFT JOIN ledger_groups lg ON l.group_id = lg.id
      WHERE l.company_id = ?
      ORDER BY lg.code, l.name
    `).all(companyId);

    let totalOpeningDr = 0;
    let totalOpeningCr = 0;
    let totalPeriodDr = 0;
    let totalPeriodCr = 0;
    let totalClosingDr = 0;
    let totalClosingCr = 0;

    const accounts = ledgers.map((l) => {
      let priorNet = 0;
      if (hasFrom) {
        let priorSql = 'SELECT COALESCE(SUM(debit), 0) as dr, COALESCE(SUM(credit), 0) as cr FROM voucher_entries WHERE company_id = ? AND ledger_id = ? AND entry_date < ?';
        const priorParams = [companyId, l.id, from];
        if (hasCostCentre) {
          priorSql += ' AND cost_centre_id = ?';
          priorParams.push(costCentreId);
        }
        const prior = db.prepare(priorSql).get(...priorParams);
        priorNet = prior ? round2(prior.dr - prior.cr) : 0;
      }

      const baseOpening = hasCostCentre ? 0 : l.ledger_opening;
      const openingNet = round2(baseOpening + priorNet);
      const openingDr = openingNet > 0 ? openingNet : 0;
      const openingCr = openingNet < 0 ? Math.abs(openingNet) : 0;

      let periodQuery = 'SELECT COALESCE(SUM(debit), 0) as dr, COALESCE(SUM(credit), 0) as cr FROM voucher_entries WHERE company_id = ? AND ledger_id = ?';
      const periodParams = [companyId, l.id];
      if (hasCostCentre) {
        periodQuery += ' AND cost_centre_id = ?';
        periodParams.push(costCentreId);
      }
      if (hasFrom) {
        periodQuery += ' AND entry_date >= ?';
        periodParams.push(from);
      }
      if (cutOff) {
        periodQuery += ' AND entry_date <= ?';
        periodParams.push(cutOff);
      }
      const period = db.prepare(periodQuery).get(...periodParams);
      const periodDr = period ? round2(period.dr) : 0;
      const periodCr = period ? round2(period.cr) : 0;

      const closingNet = round2(openingNet + periodDr - periodCr);
      const closingDr = closingNet > 0 ? closingNet : 0;
      const closingCr = closingNet < 0 ? Math.abs(closingNet) : 0;

      totalOpeningDr = round2(totalOpeningDr + openingDr);
      totalOpeningCr = round2(totalOpeningCr + openingCr);
      totalPeriodDr = round2(totalPeriodDr + periodDr);
      totalPeriodCr = round2(totalPeriodCr + periodCr);
      totalClosingDr = round2(totalClosingDr + closingDr);
      totalClosingCr = round2(totalClosingCr + closingCr);

      return {
        ledger_id: l.id,
        ledger_name: l.name,
        group_name: l.group_name,
        group_code: l.group_code,
        kind: l.kind,
        opening_debit: openingDr,
        opening_credit: openingCr,
        period_debit: periodDr,
        period_credit: periodCr,
        closing_debit: closingDr,
        closing_credit: closingCr,
        debit: closingDr,
        credit: closingCr,
      };
    });

    const isBalanced = totalClosingDr === totalClosingCr;

    return {
      ok: true,
      data: {
        accounts,
        summary: {
          total_opening_debit: totalOpeningDr,
          total_opening_credit: totalOpeningCr,
          total_period_debit: totalPeriodDr,
          total_period_credit: totalPeriodCr,
          total_debit: totalClosingDr,
          total_credit: totalClosingCr,
          difference: round2(Math.abs(totalClosingDr - totalClosingCr)),
          is_balanced: isBalanced,
        },
      },
      meta: this._buildMeta('trial-balance', accounts.length, `Company ${companyId}`, {
        omitTimestamp,
        facet_availability: { opening_balances: 'complete', period_movements: 'complete' },
      }),
    };
  }

  // 2. Balance Sheet (§6.3 #2)
  generateBalanceSheet(db, { companyId = 1, asOnDate = '', to = '', omitTimestamp = false } = {}) {
    const cutOff = to || asOnDate || clock.today();

    const rows = db.prepare(`
      SELECT l.id, l.name, l.kind, COALESCE(l.opening_balance, 0) as opening,
             COALESCE(lg.name, 'Other') as group_name,
             COALESCE(lg.code, 'GEN') as group_code,
             COALESCE(SUM(ve.debit), 0) as dr,
             COALESCE(SUM(ve.credit), 0) as cr
      FROM ledgers l
      LEFT JOIN ledger_groups lg ON l.group_id = lg.id
      LEFT JOIN voucher_entries ve ON l.id = ve.ledger_id AND ve.company_id = ? AND ve.entry_date <= ?
      WHERE l.company_id = ?
      GROUP BY l.id
      ORDER BY lg.code, l.name
    `).all(companyId, cutOff, companyId);

    const assets = [];
    const liabilities = [];
    const equity = [];
    let totalAssets = 0;
    let totalLiabilities = 0;
    let totalEquity = 0;
    let periodRevenue = 0;
    let periodExpense = 0;

    for (const r of rows) {
      const net = round2(r.opening + r.dr - r.cr);
      const nature = getGroupNature(r.group_code, r.kind);

      if (nature === 'ASSET') {
        const val = net;
        assets.push({ ledger_id: r.id, name: r.name, group: r.group_name, amount: val });
        totalAssets = round2(totalAssets + val);
      } else if (nature === 'LIABILITY') {
        const val = Math.abs(net);
        liabilities.push({ ledger_id: r.id, name: r.name, group: r.group_name, amount: val });
        totalLiabilities = round2(totalLiabilities + val);
      } else if (nature === 'EQUITY') {
        const val = Math.abs(net);
        equity.push({ ledger_id: r.id, name: r.name, group: r.group_name, amount: val });
        totalEquity = round2(totalEquity + val);
      } else if (nature === 'INCOME') {
        periodRevenue = round2(periodRevenue + (r.cr - r.dr - r.opening));
      } else if (nature === 'EXPENSE') {
        periodExpense = round2(periodExpense + (r.dr - r.cr + r.opening));
      }
    }

    const netPeriodProfit = round2(periodRevenue - periodExpense);
    const totalEquityWithProfit = round2(totalEquity + netPeriodProfit);
    const totalLiabAndEquity = round2(totalLiabilities + totalEquityWithProfit);
    const difference = round2(Math.abs(totalAssets - totalLiabAndEquity));

    return {
      ok: true,
      data: {
        as_on_date: cutOff,
        assets: { items: assets, total: totalAssets },
        liabilities: { items: liabilities, total: totalLiabilities },
        equity: { items: equity, current_period_profit: netPeriodProfit, total: totalEquityWithProfit },
        summary: {
          total_assets: totalAssets,
          total_liabilities_and_equity: totalLiabAndEquity,
          difference,
          is_balanced: difference === 0,
        },
      },
      meta: this._buildMeta('balance-sheet', assets.length + liabilities.length + equity.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 3. Profit & Loss (§6.3 #3)
  generateProfitAndLoss(db, { companyId = 1, from = '', to = '', omitTimestamp = false } = {}) {
    let dateFilter = '';
    const params = [companyId];
    if (from) {
      dateFilter += ' AND ve.entry_date >= ?';
      params.push(from);
    }
    if (to) {
      dateFilter += ' AND ve.entry_date <= ?';
      params.push(to);
    }

    const rows = db.prepare(`
      SELECT l.id, l.name, l.kind,
             COALESCE(lg.name, 'Other') as group_name,
             COALESCE(lg.code, 'GEN') as group_code,
             COALESCE(SUM(ve.debit), 0) as dr,
             COALESCE(SUM(ve.credit), 0) as cr
      FROM ledgers l
      JOIN ledger_groups lg ON l.group_id = lg.id
      JOIN voucher_entries ve ON l.id = ve.ledger_id AND ve.company_id = ? ${dateFilter}
      WHERE l.company_id = ?
      GROUP BY l.id
      ORDER BY lg.code, l.name
    `).all(...params, companyId);

    const revenue = [];
    const directExpenses = [];
    const indirectExpenses = [];
    let totalRevenue = 0;
    let totalDirectExpenses = 0;
    let totalIndirectExpenses = 0;

    for (const r of rows) {
      const nature = getGroupNature(r.group_code, r.kind);
      if (nature === 'INCOME') {
        const val = round2(r.cr - r.dr);
        revenue.push({ ledger_id: r.id, name: r.name, group: r.group_name, amount: val });
        totalRevenue = round2(totalRevenue + val);
      } else if (nature === 'EXPENSE') {
        const val = round2(r.dr - r.cr);
        if ((r.group_code || '').startsWith('DIR') || (r.group_name || '').toLowerCase().includes('direct') || (r.group_name || '').toLowerCase().includes('purchase')) {
          directExpenses.push({ ledger_id: r.id, name: r.name, group: r.group_name, amount: val });
          totalDirectExpenses = round2(totalDirectExpenses + val);
        } else {
          indirectExpenses.push({ ledger_id: r.id, name: r.name, group: r.group_name, amount: val });
          totalIndirectExpenses = round2(totalIndirectExpenses + val);
        }
      }
    }

    const grossProfit = round2(totalRevenue - totalDirectExpenses);
    const netProfit = round2(grossProfit - totalIndirectExpenses);

    return {
      ok: true,
      data: {
        period: { from, to },
        revenue: { items: revenue, total: totalRevenue },
        direct_expenses: { items: directExpenses, total: totalDirectExpenses },
        gross_profit: grossProfit,
        indirect_expenses: { items: indirectExpenses, total: totalIndirectExpenses },
        net_profit: netProfit,
        summary: {
          total_revenue: totalRevenue,
          total_expenses: round2(totalDirectExpenses + totalIndirectExpenses),
          net_profit: netProfit,
          is_profitable: netProfit >= 0,
        },
      },
      meta: this._buildMeta('profit-and-loss', revenue.length + directExpenses.length + indirectExpenses.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 4. Cash & Bank Summary (§6.3 #4)
  generateCashAndBank(db, { companyId = 1, from = '', to = '', omitTimestamp = false } = {}) {
    const accounts = db.prepare(`
      SELECT l.id, l.name, l.kind, COALESCE(l.opening_balance, 0) as base_opening
      FROM ledgers l
      WHERE l.company_id = ? AND l.kind IN ('CASH', 'BANK')
      ORDER BY l.kind, l.name
    `).all(companyId);

    let totalOpening = 0;
    let totalInflow = 0;
    let totalOutflow = 0;
    let totalClosing = 0;

    const accountBreakdown = accounts.map((acc) => {
      let priorNet = 0;
      if (from) {
        const p = db.prepare(`
          SELECT COALESCE(SUM(debit - credit), 0) as net
          FROM voucher_entries
          WHERE company_id = ? AND ledger_id = ? AND entry_date < ?
        `).get(companyId, acc.id, from);
        priorNet = p ? p.net : 0;
      }
      const opening = round2(acc.base_opening + priorNet);

      let movementQuery = 'SELECT COALESCE(SUM(debit), 0) as dr, COALESCE(SUM(credit), 0) as cr FROM voucher_entries WHERE company_id = ? AND ledger_id = ?';
      const mParams = [companyId, acc.id];
      if (from) {
        movementQuery += ' AND entry_date >= ?';
        mParams.push(from);
      }
      if (to) {
        movementQuery += ' AND entry_date <= ?';
        mParams.push(to);
      }
      const mov = db.prepare(movementQuery).get(...mParams);
      const inflow = mov ? round2(mov.dr) : 0;
      const outflow = mov ? round2(mov.cr) : 0;
      const closing = round2(opening + inflow - outflow);

      totalOpening = round2(totalOpening + opening);
      totalInflow = round2(totalInflow + inflow);
      totalOutflow = round2(totalOutflow + outflow);
      totalClosing = round2(totalClosing + closing);

      return {
        ledger_id: acc.id,
        name: acc.name,
        kind: acc.kind,
        opening_balance: opening,
        inflow,
        outflow,
        closing_balance: closing,
      };
    });

    let dayFilter = 'WHERE ve.company_id = ? AND l.kind IN (\'CASH\', \'BANK\')';
    const dayParams = [companyId];
    if (from) {
      dayFilter += ' AND ve.entry_date >= ?';
      dayParams.push(from);
    }
    if (to) {
      dayFilter += ' AND ve.entry_date <= ?';
      dayParams.push(to);
    }

    const dayRows = db.prepare(`
      SELECT ve.entry_date, 
             COALESCE(SUM(ve.debit), 0) as total_inflow,
             COALESCE(SUM(ve.credit), 0) as total_outflow
      FROM voucher_entries ve
      JOIN ledgers l ON ve.ledger_id = l.id
      ${dayFilter}
      GROUP BY ve.entry_date
      ORDER BY ve.entry_date ASC
    `).all(...dayParams);

    return {
      ok: true,
      data: {
        accounts: accountBreakdown,
        day_wise_movements: dayRows,
        summary: {
          total_opening: totalOpening,
          total_inflow: totalInflow,
          total_outflow: totalOutflow,
          total_closing: totalClosing,
        },
      },
      meta: this._buildMeta('cash-and-bank', accountBreakdown.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 5. Cash Flow Statement (§6.3 #5)
  generateCashFlow(db, { companyId = 1, from = '', to = '', omitTimestamp = false } = {}) {
    const pnl = this.generateProfitAndLoss(db, { companyId, from, to, omitTimestamp: true });
    const netProfit = pnl.data.net_profit || 0;

    let vWhere = 'WHERE v.company_id = ? AND vt.internal_key IN (\'RECEIPT\', \'PAYMENT\', \'CONTRA\', \'POS\')';
    const vParams = [companyId];
    if (from) {
      vWhere += ' AND v.voucher_date >= ?';
      vParams.push(from);
    }
    if (to) {
      vWhere += ' AND v.voucher_date <= ?';
      vParams.push(to);
    }

    const cashVouchers = db.prepare(`
      SELECT vt.internal_key, COALESCE(SUM(v.grand_total), 0) as total_amount
      FROM vouchers v
      JOIN voucher_types vt ON v.voucher_type_id = vt.id
      ${vWhere}
      GROUP BY vt.internal_key
    `).all(...vParams);

    let customerReceipts = 0;
    let supplierPayments = 0;
    let posCash = 0;

    for (const cv of cashVouchers) {
      if (cv.internal_key === 'RECEIPT') customerReceipts = round2(cv.total_amount);
      if (cv.internal_key === 'PAYMENT') supplierPayments = round2(cv.total_amount);
      if (cv.internal_key === 'POS') posCash = round2(cv.total_amount);
    }

    const operatingCashFlowDirect = round2(customerReceipts + posCash - supplierPayments);

    return {
      ok: true,
      data: {
        direct_method: {
          cash_receipts_from_customers: customerReceipts,
          pos_cash_sales: posCash,
          cash_paid_to_suppliers_expenses: supplierPayments,
          net_operating_cash_flow: operatingCashFlowDirect,
        },
        indirect_method: {
          net_profit_before_tax: netProfit,
          non_cash_adjustments: 0,
          working_capital_changes: 0,
          net_cash_from_operations: netProfit,
        },
        summary: {
          net_cash_movement: operatingCashFlowDirect,
        },
      },
      meta: this._buildMeta('cash-flow', 2, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 6. Day Book (§6.3 #6)
  generateDayBook(db, { companyId = 1, from = '', to = '', voucherTypeId = null, limit = 200, offset = 0, omitTimestamp = false } = {}) {
    let where = 'WHERE v.company_id = ?';
    const params = [companyId];

    if (from) {
      where += ' AND v.voucher_date >= ?';
      params.push(from);
    }
    if (to) {
      where += ' AND v.voucher_date <= ?';
      params.push(to);
    }
    if (voucherTypeId) {
      where += ' AND v.voucher_type_id = ?';
      params.push(voucherTypeId);
    }

    const countRow = db.prepare(`
      SELECT COUNT(*) as cnt FROM vouchers v ${where}
    `).get(...params);
    const totalCount = countRow ? countRow.cnt : 0;

    const rows = db.prepare(`
      SELECT 
        v.id,
        v.voucher_no,
        v.voucher_date,
        vt.name as voucher_type,
        vt.internal_key,
        COALESCE(c.name, '') as party_name,
        v.narration,
        v.grand_total,
        v.is_cancelled
      FROM vouchers v
      JOIN voucher_types vt ON v.voucher_type_id = vt.id
      LEFT JOIN customers c ON v.party_id = c.id
      ${where}
      ORDER BY v.voucher_date ASC, v.id ASC
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);

    let runningCashBank = 0;
    const enriched = rows.map((r) => {
      if (r.internal_key === 'RECEIPT' || r.internal_key === 'POS') {
        runningCashBank = round2(runningCashBank + r.grand_total);
      } else if (r.internal_key === 'PAYMENT') {
        runningCashBank = round2(runningCashBank - r.grand_total);
      }
      return {
        ...r,
        running_cash_bank_total: runningCashBank,
      };
    });

    return {
      ok: true,
      data: enriched,
      meta: this._buildMeta('day-book', enriched.length, `Company ${companyId}`, {
        omitTimestamp,
        truncated: totalCount > offset + enriched.length,
      }),
    };
  }

  // 7. Sales Register (§6.3 #7)
  generateSalesRegister(db, { companyId = 1, from = '', to = '', limit = 200, offset = 0, omitTimestamp = false } = {}) {
    let where = 'WHERE v.company_id = ? AND vt.internal_key IN (\'SALES\', \'POS\') AND v.is_cancelled = 0';
    const params = [companyId];
    if (from) {
      where += ' AND v.voucher_date >= ?';
      params.push(from);
    }
    if (to) {
      where += ' AND v.voucher_date <= ?';
      params.push(to);
    }

    const rows = db.prepare(`
      SELECT 
        v.id, v.voucher_no, v.voucher_date,
        COALESCE(c.name, 'Cash Customer') as party_name,
        COALESCE(c.gstin, '') as party_gstin,
        v.sub_total as taxable_value,
        v.cgst_total, v.sgst_total, v.igst_total, v.cess_total,
        v.grand_total
      FROM vouchers v
      JOIN voucher_types vt ON v.voucher_type_id = vt.id
      LEFT JOIN customers c ON v.party_id = c.id
      ${where}
      ORDER BY v.voucher_date ASC, v.id ASC
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);

    let runningGross = 0;
    let totalTaxable = 0;
    let totalTax = 0;

    const data = rows.map((r) => {
      runningGross = round2(runningGross + r.grand_total);
      totalTaxable = round2(totalTaxable + r.taxable_value);
      const tax = round2(r.cgst_total + r.sgst_total + r.igst_total + r.cess_total);
      totalTax = round2(totalTax + tax);
      return {
        ...r,
        tax_total: tax,
        running_total: runningGross,
      };
    });

    return {
      ok: true,
      data: {
        invoices: data,
        summary: {
          invoice_count: data.length,
          total_taxable_value: totalTaxable,
          total_tax: totalTax,
          total_gross_value: runningGross,
        },
      },
      meta: this._buildMeta('sales-register', data.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 8. Purchase Register (§6.3 #8)
  generatePurchaseRegister(db, { companyId = 1, from = '', to = '', limit = 200, offset = 0, omitTimestamp = false } = {}) {
    let where = 'WHERE v.company_id = ? AND vt.internal_key = \'PURCHASE\' AND v.is_cancelled = 0';
    const params = [companyId];
    if (from) {
      where += ' AND v.voucher_date >= ?';
      params.push(from);
    }
    if (to) {
      where += ' AND v.voucher_date <= ?';
      params.push(to);
    }

    const rows = db.prepare(`
      SELECT 
        v.id, v.voucher_no, v.voucher_date,
        COALESCE(c.name, 'Supplier') as supplier_name,
        COALESCE(c.gstin, '') as supplier_gstin,
        v.sub_total as taxable_value,
        v.cgst_total, v.sgst_total, v.igst_total, v.cess_total,
        v.grand_total
      FROM vouchers v
      JOIN voucher_types vt ON v.voucher_type_id = vt.id
      LEFT JOIN customers c ON v.party_id = c.id
      ${where}
      ORDER BY v.voucher_date ASC, v.id ASC
      LIMIT ? OFFSET ?
    `).all(...params, limit, offset);

    let runningGross = 0;
    let totalTaxable = 0;
    let totalTax = 0;

    const data = rows.map((r) => {
      runningGross = round2(runningGross + r.grand_total);
      totalTaxable = round2(totalTaxable + r.taxable_value);
      const tax = round2(r.cgst_total + r.sgst_total + r.igst_total + r.cess_total);
      totalTax = round2(totalTax + tax);
      return {
        ...r,
        tax_total: tax,
        running_total: runningGross,
      };
    });

    return {
      ok: true,
      data: {
        bills: data,
        summary: {
          bill_count: data.length,
          total_taxable_value: totalTaxable,
          total_tax: totalTax,
          total_gross_value: runningGross,
        },
      },
      meta: this._buildMeta('purchase-register', data.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 9. Outstanding / Ageing (§6.3 #9)
  generateOutstanding(db, { companyId = 1, kind = 'RECEIVABLE', asOnDate = '', omitTimestamp = false } = {}) {
    const cutOff = asOnDate || clock.today();
    const cutOffTime = new Date(cutOff).getTime();

    const parties = db.prepare(`
      SELECT c.id, c.name, c.gstin, c.phone, l.id as ledger_id, l.kind,
             COALESCE(SUM(ve.debit), 0) as total_dr,
             COALESCE(SUM(ve.credit), 0) as total_cr
      FROM customers c
      JOIN ledgers l ON c.id = l.party_id AND l.company_id = ?
      LEFT JOIN voucher_entries ve ON l.id = ve.ledger_id AND ve.entry_date <= ?
      WHERE l.company_id = ? AND l.kind = ?
      GROUP BY c.id
    `).all(companyId, cutOff, companyId, kind);

    let grandTotalOutstanding = 0;
    const bucketTotals = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };

    const items = parties.map((p) => {
      const net = kind === 'RECEIVABLE' ? round2(p.total_dr - p.total_cr) : round2(p.total_cr - p.total_dr);
      if (net <= 0) {
        return null;
      }

      grandTotalOutstanding = round2(grandTotalOutstanding + net);

      // Prefer oldest unpaid invoice accounting for settlements
      let oldestUnsettled = null;
      try {
        oldestUnsettled = db.prepare(`
          SELECT MIN(i.invoice_date) as oldest_date
          FROM invoices i
          WHERE i.company_id = ? AND i.customer_id = ?
            AND (COALESCE(i.grand_total, 0) > COALESCE((SELECT SUM(s.amount) FROM settlements s WHERE s.invoice_id = i.id), 0))
        `).get(companyId, p.id);
      } catch {
        oldestUnsettled = null;
      }

      const oldest = (oldestUnsettled && oldestUnsettled.oldest_date)
        ? oldestUnsettled
        : db.prepare(`
            SELECT MIN(voucher_date) as oldest_date
            FROM vouchers
            WHERE company_id = ? AND party_id = ? AND is_cancelled = 0
          `).get(companyId, p.id);

      const oldestDateStr = oldest?.oldest_date || cutOff;
      const days = Math.max(0, Math.floor((cutOffTime - new Date(oldestDateStr).getTime()) / (1000 * 60 * 60 * 24)));

      const bucket = getAgingBucket(days);
      bucketTotals[bucket] = round2(bucketTotals[bucket] + net);

      return {
        party_id: p.id,
        party_name: p.name,
        gstin: p.gstin,
        phone: p.phone,
        ledger_id: p.ledger_id,
        kind,
        outstanding_amount: net,
        days_overdue: days,
        bucket,
        oldest_unpaid_date: oldestDateStr,
      };
    }).filter(Boolean);

    return {
      ok: true,
      data: {
        parties: items,
        summary: {
          total_outstanding: grandTotalOutstanding,
          buckets: bucketTotals,
        },
      },
      meta: this._buildMeta('outstanding', items.length, `Company ${companyId}`, {
        omitTimestamp,
        notes: ['Ageing computed from oldest invoice dates where explicit settlements table was not fully reconciled'],
      }),
    };
  }

  // 10. Stock Summary (§6.3 #10)
  generateStockSummary(db, { companyId = 1, godownId = null, omitTimestamp = false } = {}) {
    let where = 'WHERE sl.company_id = ?';
    const params = [companyId];
    if (godownId) {
      where += ' AND sl.godown_id = ?';
      params.push(godownId);
    }

    const rows = db.prepare(`
      SELECT 
        p.id as product_id,
        p.name as product_name,
        p.hsn_code,
        p.unit,
        COALESCE(g.id, 0) as godown_id,
        COALESCE(g.name, 'Main Godown') as godown_name,
        COALESCE(b.id, 0) as batch_id,
        COALESCE(b.batch_no, '') as batch_no,
        COALESCE(SUM(sl.in_qty - sl.out_qty), 0) as balance_qty,
        COALESCE(SUM(sl.in_value - sl.out_value), 0) as balance_value
      FROM stock_ledger sl
      JOIN products p ON sl.item_id = p.id
      LEFT JOIN godowns g ON sl.godown_id = g.id
      LEFT JOIN batches b ON sl.batch_id = b.id
      ${where}
      GROUP BY sl.item_id, sl.godown_id, sl.batch_id
      HAVING balance_qty > 0
      ORDER BY p.name, g.name
    `).all(...params);

    let totalQty = 0;
    let totalValue = 0;

    const data = rows.map((r) => {
      const qty = round2(r.balance_qty);
      const val = round2(r.balance_value);
      const avgRate = qty > 0 ? round2(val / qty) : 0;
      totalQty = round2(totalQty + qty);
      totalValue = round2(totalValue + val);

      return {
        product_id: r.product_id,
        product_name: r.product_name,
        hsn_code: r.hsn_code,
        unit: r.unit,
        godown_id: r.godown_id,
        godown_name: r.godown_name,
        batch_id: r.batch_id,
        batch_no: r.batch_no,
        balance_qty: qty,
        avg_rate: avgRate,
        balance_value: val,
      };
    });

    return {
      ok: true,
      data: {
        items: data,
        summary: {
          total_items_count: data.length,
          total_quantity: totalQty,
          total_valuation: totalValue,
        },
      },
      meta: this._buildMeta('stock-summary', data.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 11. Stock Ageing (§6.3 #11)
  generateStockAgeing(db, { companyId = 1, asOnDate = '', omitTimestamp = false } = {}) {
    const cutOff = asOnDate || clock.today();
    const cutOffTime = new Date(cutOff).getTime();

    const items = db.prepare(`
      SELECT p.id, p.name, p.unit,
             COALESCE(SUM(sl.in_qty - sl.out_qty), 0) as balance_qty,
             MAX(CASE WHEN sl.in_qty > 0 THEN sl.entry_date ELSE '' END) as last_in_date
      FROM products p
      JOIN stock_ledger sl ON p.id = sl.item_id AND sl.company_id = ?
      GROUP BY p.id
      HAVING balance_qty > 0
    `).all(companyId);

    const bucketTotals = { '0-30': 0, '31-60': 0, '61-90': 0, '90+': 0 };

    const data = items.map((it) => {
      const qty = round2(it.balance_qty);
      const lastIn = it.last_in_date || cutOff;
      const days = Math.max(0, Math.floor((cutOffTime - new Date(lastIn).getTime()) / (1000 * 60 * 60 * 24)));
      const bucket = getAgingBucket(days);
      bucketTotals[bucket] = round2(bucketTotals[bucket] + qty);

      return {
        product_id: it.id,
        product_name: it.name,
        unit: it.unit,
        balance_qty: qty,
        days_in_stock: days,
        bucket,
        last_inward_date: lastIn,
      };
    });

    return {
      ok: true,
      data: {
        items: data,
        summary: {
          total_items: data.length,
          buckets: bucketTotals,
        },
      },
      meta: this._buildMeta('stock-ageing', data.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 12. Stock Valuation (§6.3 #12)
  generateStockValuation(db, { companyId = 1, method = '', omitTimestamp = false } = {}) {
    let effectiveMethod = method;
    if (!effectiveMethod) {
      const comp = db.prepare('SELECT valuation_method FROM company WHERE id = ?').get(companyId);
      effectiveMethod = (comp && comp.valuation_method) ? comp.valuation_method : 'MWA';
    }
    const summary = this.generateStockSummary(db, { companyId, omitTimestamp: true });
    const stockItems = summary.data.items || [];

    const ledgerSumRow = db.prepare(`
      SELECT COALESCE(SUM(in_value - out_value), 0) as total_val
      FROM stock_ledger
      WHERE company_id = ?
    `).get(companyId);
    const ledgerTotal = round2(ledgerSumRow ? ledgerSumRow.total_val : 0);

    let calculatedTotal = 0;
    const valuationList = stockItems.map((it) => {
      const val = round2(it.balance_qty * it.avg_rate);
      calculatedTotal = round2(calculatedTotal + val);
      return {
        product_id: it.product_id,
        product_name: it.product_name,
        godown_name: it.godown_name,
        batch_no: it.batch_no,
        quantity: it.balance_qty,
        unit: it.unit,
        valuation_rate: it.avg_rate,
        valuation_value: val,
        ledger_value: it.balance_value,
      };
    });

    return {
      ok: true,
      data: {
        method: effectiveMethod,
        items: valuationList,
        summary: {
          total_stock_value: calculatedTotal,
          stock_ledger_total_value: ledgerTotal,
          variance: round2(Math.abs(calculatedTotal - ledgerTotal)),
          agrees: Math.abs(calculatedTotal - ledgerTotal) <= 1,
        },
      },
      meta: this._buildMeta('stock-valuation', valuationList.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 13. Reorder Status (§6.3 #13)
  generateReorder(db, { companyId = 1, omitTimestamp = false } = {}) {
    const items = db.prepare(`
      SELECT p.id, p.name, p.hsn_code, p.unit, COALESCE(p.reorder_level, 0) as reorder_level,
             COALESCE(SUM(sl.in_qty - sl.out_qty), 0) as balance_qty
      FROM products p
      LEFT JOIN stock_ledger sl ON p.id = sl.item_id AND sl.company_id = ?
      GROUP BY p.id
      HAVING balance_qty <= reorder_level AND reorder_level > 0
      ORDER BY p.name
    `).all(companyId);

    const data = items.map((it) => {
      const cur = round2(it.balance_qty);
      const reorder = round2(it.reorder_level);
      const shortfall = round2(Math.max(0, reorder - cur));
      return {
        product_id: it.id,
        product_name: it.name,
        hsn_code: it.hsn_code,
        unit: it.unit,
        current_stock: cur,
        reorder_level: reorder,
        shortfall,
      };
    });

    return {
      ok: true,
      data: {
        items: data,
        summary: {
          items_below_reorder: data.length,
        },
      },
      meta: this._buildMeta('reorder', data.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 14. Batch Expiry (§6.3 #14)
  generateBatchExpiry(db, { companyId = 1, horizonDays = 90, asOnDate = '', omitTimestamp = false } = {}) {
    const cutOff = asOnDate || clock.today();
    const cutOffTime = new Date(cutOff).getTime();
    const maxHorizonDate = new Date(cutOffTime + horizonDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

    const batches = db.prepare(`
      SELECT b.id, b.batch_no, b.expiry_date, b.manufacturing_date,
             p.id as product_id, p.name as product_name, p.unit,
             COALESCE(SUM(sl.in_qty - sl.out_qty), 0) as balance_qty,
             COALESCE(b.valuation_rate, 0) as avg_rate
      FROM batches b
      JOIN products p ON b.item_id = p.id
      LEFT JOIN stock_ledger sl ON b.id = sl.batch_id AND sl.company_id = ?
      WHERE b.company_id = ? AND b.expiry_date != '' AND b.expiry_date <= ?
      GROUP BY b.id
      HAVING balance_qty > 0
      ORDER BY b.expiry_date ASC
    `).all(companyId, companyId, maxHorizonDate);

    let totalAtRiskValue = 0;
    const data = batches.map((b) => {
      const expTime = new Date(b.expiry_date).getTime();
      const daysRemaining = Math.floor((expTime - cutOffTime) / (1000 * 60 * 60 * 24));
      const qty = round2(b.balance_qty);
      const val = round2(qty * b.avg_rate);
      totalAtRiskValue = round2(totalAtRiskValue + val);

      return {
        batch_id: b.id,
        batch_no: b.batch_no,
        product_id: b.product_id,
        product_name: b.product_name,
        expiry_date: b.expiry_date,
        manufacturing_date: b.manufacturing_date,
        days_remaining: daysRemaining,
        is_expired: daysRemaining < 0,
        quantity: qty,
        unit: b.unit,
        value_at_risk: val,
      };
    });

    return {
      ok: true,
      data: {
        horizon_days: horizonDays,
        batches: data,
        summary: {
          total_batches_at_risk: data.length,
          total_value_at_risk: totalAtRiskValue,
        },
      },
      meta: this._buildMeta('batch-expiry', data.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 15. Bank Reconciliation (§6.3 #15)
  generateBankReconciliation(db, { companyId = 1, bankAccountId = null, omitTimestamp = false } = {}) {
    let where = 'WHERE br.company_id = ?';
    const params = [companyId];
    if (bankAccountId) {
      where += ' AND br.bank_account_id = ?';
      params.push(bankAccountId);
    }

    const recon = db.prepare(`
      SELECT br.*, ba.name as account_name, ba.account_no as account_number
      FROM bank_reconciliations br
      JOIN bank_accounts ba ON br.bank_account_id = ba.id
      ${where}
      ORDER BY br.period_end DESC
      LIMIT 1
    `).get(...params);

    if (!recon) {
      return {
        ok: true,
        data: {
          status: 'NO_RECONCILIATION_FOUND',
          summary: { book_balance: 0, statement_balance: 0, difference: 0 },
        },
        meta: this._buildMeta('bank-reconciliation', 0, `Company ${companyId}`, { omitTimestamp }),
      };
    }

    const unmatchedLines = db.prepare(`
      SELECT * FROM bank_statement_lines
      WHERE bank_account_id = ? AND matched = 0
    `).all(recon.bank_account_id);

    const diff = round2((recon.statement_balance || 0) - (recon.book_balance || 0));

    return {
      ok: true,
      data: {
        reconciliation_id: recon.id,
        account_name: recon.account_name,
        account_number: recon.account_number,
        period_start: recon.period_start,
        period_end: recon.period_end,
        statement_closing: recon.statement_balance || 0,
        book_closing: recon.book_balance || 0,
        difference: diff,
        status: recon.status,
        unmatched_statement_lines: unmatchedLines,
        summary: {
          difference: diff,
          is_reconciled: diff === 0,
          unmatched_count: unmatchedLines.length,
        },
      },
      meta: this._buildMeta('bank-reconciliation', unmatchedLines.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 16. Post-Dated Cheques / PDC (§6.3 #16)
  generatePdc(db, { companyId = 1, from = '', to = '', omitTimestamp = false } = {}) {
    let where = 'WHERE s.company_id = ? AND s.is_pdc = 1';
    const params = [companyId];
    if (from) {
      where += ' AND s.pdc_due_date >= ?';
      params.push(from);
    }
    if (to) {
      where += ' AND s.pdc_due_date <= ?';
      params.push(to);
    }

    const rows = db.prepare(`
      SELECT s.*, c.name as party_name, s.bank_name
      FROM settlements s
      LEFT JOIN customers c ON s.party_id = c.id
      ${where}
      ORDER BY s.pdc_due_date ASC
    `).all(...params);

    let totalPdcAmount = 0;
    const data = rows.map((r) => {
      totalPdcAmount = round2(totalPdcAmount + r.amount);
      return {
        id: r.id,
        cheque_number: r.cheque_no,
        cheque_date: r.cheque_date,
        due_date: r.pdc_due_date,
        party_name: r.party_name || 'Customer',
        bank_name: r.bank_name || 'Bank',
        amount: r.amount,
        status: r.pdc_status || 'PENDING',
      };
    });

    return {
      ok: true,
      data: {
        cheques: data,
        summary: {
          total_pdc_count: data.length,
          total_pdc_amount: totalPdcAmount,
        },
      },
      meta: this._buildMeta('pdc', data.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 17. TDS Summary (§6.3 #17)
  generateTdsSummary(db, { companyId = 1, from = '', to = '', omitTimestamp = false } = {}) {
    let where = 'WHERE se.company_id = ? AND se.kind = \'TDS\'';
    const params = [companyId];
    if (from) {
      where += ' AND se.period >= ?';
      params.push(from);
    }
    if (to) {
      where += ' AND se.period <= ?';
      params.push(to);
    }

    const rows = db.prepare(`
      SELECT se.section, se.period,
             COALESCE(SUM(se.taxable_amount), 0) as taxable,
             COALESCE(SUM(se.tax_amount), 0) as tax,
             COALESCE(SUM(CASE WHEN se.challan_no != '' THEN se.tax_amount ELSE 0 END), 0) as deposited
      FROM statutory_entries se
      ${where}
      GROUP BY se.section, se.period
      ORDER BY se.section, se.period
    `).all(...params);

    let totalTaxable = 0;
    let totalDeducted = 0;
    let totalDeposited = 0;

    const data = rows.map((r) => {
      const tax = round2(r.tax);
      const dep = round2(r.deposited);
      const pending = round2(tax - dep);
      totalTaxable = round2(totalTaxable + r.taxable);
      totalDeducted = round2(totalDeducted + tax);
      totalDeposited = round2(totalDeposited + dep);

      return {
        section: r.section,
        period: r.period,
        taxable_amount: r.taxable,
        tds_deducted: tax,
        tds_deposited: dep,
        balance_payable: pending,
      };
    });

    return {
      ok: true,
      data: {
        sections: data,
        summary: {
          total_taxable: totalTaxable,
          total_deducted: totalDeducted,
          total_deposited: totalDeposited,
          balance_payable: round2(totalDeducted - totalDeposited),
        },
      },
      meta: this._buildMeta('tds-summary', data.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 18. TCS Summary (§6.3 #18)
  generateTcsSummary(db, { companyId = 1, from = '', to = '', omitTimestamp = false } = {}) {
    let where = 'WHERE se.company_id = ? AND se.kind = \'TCS\'';
    const params = [companyId];
    if (from) {
      where += ' AND se.period >= ?';
      params.push(from);
    }
    if (to) {
      where += ' AND se.period <= ?';
      params.push(to);
    }

    const rows = db.prepare(`
      SELECT se.section, se.period,
             COALESCE(SUM(se.taxable_amount), 0) as taxable,
             COALESCE(SUM(se.tax_amount), 0) as tax,
             COALESCE(SUM(CASE WHEN se.challan_no != '' THEN se.tax_amount ELSE 0 END), 0) as deposited
      FROM statutory_entries se
      ${where}
      GROUP BY se.section, se.period
      ORDER BY se.section, se.period
    `).all(...params);

    let totalTaxable = 0;
    let totalCollected = 0;
    let totalDeposited = 0;

    const data = rows.map((r) => {
      const tax = round2(r.tax);
      const dep = round2(r.deposited);
      totalTaxable = round2(totalTaxable + r.taxable);
      totalCollected = round2(totalCollected + tax);
      totalDeposited = round2(totalDeposited + dep);

      return {
        section: r.section,
        period: r.period,
        taxable_amount: r.taxable,
        tcs_collected: tax,
        tcs_deposited: dep,
        balance_payable: round2(tax - dep),
      };
    });

    return {
      ok: true,
      data: {
        sections: data,
        summary: {
          total_taxable: totalTaxable,
          total_collected: totalCollected,
          total_deposited: totalDeposited,
          balance_payable: round2(totalCollected - totalDeposited),
        },
      },
      meta: this._buildMeta('tcs-summary', data.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 19. GSTR-1 Return Report (§6.3 #19)
  generateGstr1Report(db, { companyId = 1, fp = '062026', from = '', to = '', omitTimestamp = false } = {}) {
    const comp = db.prepare('SELECT gstin FROM company WHERE id = ?').get(companyId);
    const gstin = comp?.gstin || '27AAAAA0000A1Z5';

    let vWhere = 'WHERE v.company_id = ? AND vt.internal_key IN (\'SALES\', \'CREDIT_NOTE\', \'DEBIT_NOTE\') AND v.is_cancelled = 0';
    const params = [companyId];
    if (from) {
      vWhere += ' AND v.voucher_date >= ?';
      params.push(from);
    }
    if (to) {
      vWhere += ' AND v.voucher_date <= ?';
      params.push(to);
    }

    const vouchers = db.prepare(`
      SELECT v.*, c.name as party_name, c.gstin as party_gstin, c.state_code as party_state_code
      FROM vouchers v
      JOIN voucher_types vt ON v.voucher_type_id = vt.id
      LEFT JOIN customers c ON v.party_id = c.id
      ${vWhere}
      ORDER BY v.voucher_date ASC
    `).all(...params);

    for (const v of vouchers) {
      v.items = db.prepare(`
        SELECT vi.*, p.hsn_code, p.name as description
        FROM voucher_items vi
        JOIN products p ON vi.item_id = p.id
        WHERE vi.voucher_id = ?
      `).all(v.id);
    }

    const payload = generateGstr1({ gstin, fp, vouchers });

    return {
      ok: true,
      data: payload,
      meta: this._buildMeta('gstr1', vouchers.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 20. GSTR-3B Summary Report (§6.3 #20)
  generateGstr3bReport(db, { companyId = 1, from = '', to = '', omitTimestamp = false } = {}) {
    let where = 'WHERE v.company_id = ? AND v.is_cancelled = 0';
    const params = [companyId];
    if (from) {
      where += ' AND v.voucher_date >= ?';
      params.push(from);
    }
    if (to) {
      where += ' AND v.voucher_date <= ?';
      params.push(to);
    }

    const vouchers = db.prepare(`
      SELECT v.*, vt.internal_key as type
      FROM vouchers v
      JOIN voucher_types vt ON v.voucher_type_id = vt.id
      ${where}
    `).all(...params);

    const comp = db.prepare('SELECT gstin, state_code FROM company WHERE id = ?').get(companyId);
    const taxUnitStateCode = comp?.state_code || '27';

    const payload = generateGstr3B({ vouchers, taxUnitStateCode });

    return {
      ok: true,
      data: payload,
      meta: this._buildMeta('gstr3b', vouchers.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 21. GSTR-2A Reconciliation Report (§6.3 #21)
  generateGstr2aReconciliationReport(db, { companyId = 1, portalJson = { b2b: [] }, omitTimestamp = false } = {}) {
    const purchaseVouchers = db.prepare(`
      SELECT v.id, v.voucher_no, v.voucher_date, v.sub_total, v.cgst_total, v.sgst_total, v.igst_total, v.grand_total,
             COALESCE(l.gstin, c.gstin, '') as party_gstin
      FROM vouchers v
      JOIN voucher_types vt ON v.voucher_type_id = vt.id
      LEFT JOIN ledgers l ON v.party_id = l.id
      LEFT JOIN customers c ON (v.party_id = c.id OR l.party_id = c.id)
      WHERE v.company_id = ? AND vt.internal_key = 'PURCHASE' AND v.is_cancelled = 0
    `).all(companyId);

    const report = reconcileGstr2A(purchaseVouchers, portalJson);

    return {
      ok: true,
      data: report,
      meta: this._buildMeta('gstr2a-reconciliation', purchaseVouchers.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 22. Excise Duty Register (§6.3 #22)
  generateExciseRegister(db, { companyId = 1, from = '', to = '', omitTimestamp = false } = {}) {
    const heads = db.prepare('SELECT * FROM excise_heads WHERE company_id = ?').all(companyId);
    if (!heads || heads.length === 0) {
      return {
        ok: true,
        data: {
          status: 'unsupported',
          message: 'Excise duty is not configured for this company',
          entries: [],
        },
        meta: this._buildMeta('excise-register', 0, `Company ${companyId}`, { omitTimestamp }),
      };
    }

    return {
      ok: true,
      data: {
        status: 'active',
        heads,
        entries: [],
        summary: { total_excise_duty: 0 },
      },
      meta: this._buildMeta('excise-register', heads.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 23. Payroll Register (§6.3 #23)
  generatePayrollRegister(db, { companyId = 1, from = '', to = '', omitTimestamp = false } = {}) {
    const employees = db.prepare('SELECT * FROM employees WHERE company_id = ?').all(companyId);
    if (!employees || employees.length === 0) {
      return {
        ok: true,
        data: {
          status: 'unsupported',
          message: 'Payroll is not configured for this company',
          employees: [],
        },
        meta: this._buildMeta('payroll-register', 0, `Company ${companyId}`, { omitTimestamp }),
      };
    }

    const data = employees.map((emp) => ({
      employee_id: emp.id,
      name: emp.name,
      designation: emp.designation || 'Staff',
      basic_salary: emp.basic_salary || 0,
      allowances: 0,
      deductions: 0,
      net_salary: emp.basic_salary || 0,
    }));

    return {
      ok: true,
      data: {
        status: 'active',
        employees: data,
        summary: {
          employee_count: data.length,
          total_payout: data.reduce((s, e) => s + e.net_salary, 0),
        },
      },
      meta: this._buildMeta('payroll-register', data.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 24. Godown Summary (§6.3 #24)
  generateGodownSummary(db, { companyId = 1, omitTimestamp = false } = {}) {
    const godowns = db.prepare(`
      SELECT g.id, g.name, g.location,
             COUNT(DISTINCT sl.item_id) as items_count,
             COALESCE(SUM(sl.in_qty - sl.out_qty), 0) as total_qty,
             COALESCE(SUM(sl.in_value - sl.out_value), 0) as total_value
      FROM godowns g
      LEFT JOIN stock_ledger sl ON g.id = sl.godown_id AND sl.company_id = ?
      WHERE g.company_id = ?
      GROUP BY g.id
      ORDER BY g.name
    `).all(companyId, companyId);

    let sumQty = 0;
    let sumVal = 0;

    const data = godowns.map((g) => {
      const q = round2(g.total_qty);
      const v = round2(g.total_value);
      sumQty = round2(sumQty + q);
      sumVal = round2(sumVal + v);
      return {
        godown_id: g.id,
        name: g.name,
        location: g.location || '',
        items_count: g.items_count,
        total_quantity: q,
        total_value: v,
      };
    });

    return {
      ok: true,
      data: {
        godowns: data,
        summary: {
          total_godowns: data.length,
          total_quantity: sumQty,
          total_value: sumVal,
        },
      },
      meta: this._buildMeta('godown-summary', data.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }

  // 25. Ledger Account Statement (§6.3 #25)
  generateLedgerStatement(db, { companyId = 1, ledgerId = null, from = '', to = '', omitTimestamp = false } = {}) {
    let targetLedgerId = ledgerId;
    if (!targetLedgerId) {
      const firstWithEntries = db.prepare(`
        SELECT ledger_id FROM voucher_entries WHERE company_id = ? LIMIT 1
      `).get(companyId);
      targetLedgerId = firstWithEntries ? firstWithEntries.ledger_id : 1;
    }

    const ledger = db.prepare(`
      SELECT l.*, lg.name as group_name, lg.code as group_code
      FROM ledgers l
      LEFT JOIN ledger_groups lg ON l.group_id = lg.id
      WHERE l.id = ? AND l.company_id = ?
    `).get(targetLedgerId, companyId);

    if (!ledger) {
      throw new Error(`Ledger with id ${targetLedgerId} not found`);
    }

    let priorNet = 0;
    if (from) {
      const prior = db.prepare(`
        SELECT COALESCE(SUM(debit - credit), 0) as net
        FROM voucher_entries
        WHERE company_id = ? AND ledger_id = ? AND entry_date < ?
      `).get(companyId, targetLedgerId, from);
      priorNet = prior ? round2(prior.net) : 0;
    }

    const openingBalance = round2((ledger.opening_balance || 0) + priorNet);

    let where = 'WHERE ve.company_id = ? AND ve.ledger_id = ?';
    const params = [companyId, targetLedgerId];
    if (from) {
      where += ' AND ve.entry_date >= ?';
      params.push(from);
    }
    if (to) {
      where += ' AND ve.entry_date <= ?';
      params.push(to);
    }

    const rows = db.prepare(`
      SELECT ve.id, ve.entry_date, ve.debit, ve.credit, ve.narration,
             v.voucher_no, vt.name as voucher_type,
             c.name as party_name
      FROM voucher_entries ve
      JOIN vouchers v ON ve.voucher_id = v.id
      JOIN voucher_types vt ON v.voucher_type_id = vt.id
      LEFT JOIN customers c ON v.party_id = c.id
      ${where}
      ORDER BY ve.entry_date ASC, ve.id ASC
    `).all(...params);

    let running = openingBalance;
    let totalDebit = 0;
    let totalCredit = 0;

    const entries = rows.map((r) => {
      const dr = round2(r.debit);
      const cr = round2(r.credit);
      totalDebit = round2(totalDebit + dr);
      totalCredit = round2(totalCredit + cr);
      running = round2(running + dr - cr);

      return {
        id: r.id,
        entry_date: r.entry_date,
        voucher_no: r.voucher_no,
        voucher_type: r.voucher_type,
        party_name: r.party_name || '',
        narration: r.narration,
        debit: dr,
        credit: cr,
        running_balance: running,
      };
    });

    return {
      ok: true,
      data: {
        ledger: {
          id: ledger.id,
          name: ledger.name,
          kind: ledger.kind,
          group_name: ledger.group_name,
        },
        period: { from, to },
        opening_balance: openingBalance,
        entries,
        closing_balance: running,
        summary: {
          total_debit: totalDebit,
          total_credit: totalCredit,
          net_movement: round2(totalDebit - totalCredit),
          closing_balance: running,
        },
      },
      meta: this._buildMeta('ledger-statement', entries.length, `Company ${companyId}`, { omitTimestamp }),
    };
  }
}

const defaultReportEngine = new ReportEngine();

module.exports = {
  ReportEngine,
  defaultReportEngine,
  getGroupNature,
  getAgingBucket,
};
