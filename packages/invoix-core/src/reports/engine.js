'use strict';

const { defaultRegistry } = require('../tdl/registry');
const { round2, formatRupees } = require('../util/money');

/**
 * Declarative Report Execution Engine.
 * Runs SQL queries against an in-memory or connection-provided database and
 * returns standardized payloads with deterministic metadata and coverage audits.
 */

class ReportEngine {
  constructor(registry = defaultRegistry) {
    this.registry = registry;
  }

  /**
   * Generates a Trial Balance report.
   * Reconciles all debit and credit movements across ledger accounts.
   */
  generateTrialBalance(db, { companyId = 1, asOnDate = '', from = '', to = '' } = {}) {
    let dateFilter = '';
    const params = [companyId];

    if (to || asOnDate) {
      dateFilter = 'AND ve.entry_date <= ?';
      params.push(to || asOnDate);
    }
    if (from) {
      dateFilter += ' AND ve.entry_date >= ?';
      params.push(from);
    }

    const rows = db.prepare(`
      SELECT 
        l.id as ledger_id,
        l.name as ledger_name,
        l.kind,
        lg.name as group_name,
        lg.code as group_code,
        COALESCE(l.opening_balance, 0) as opening_balance,
        COALESCE(SUM(ve.debit), 0) as total_debit,
        COALESCE(SUM(ve.credit), 0) as total_credit
      FROM ledgers l
      JOIN ledger_groups lg ON l.group_id = lg.id
      LEFT JOIN voucher_entries ve ON l.id = ve.ledger_id AND ve.company_id = ? ${dateFilter}
      WHERE l.company_id = ?
      GROUP BY l.id
      ORDER BY lg.code, l.name
    `).all(...params, companyId);

    let totalDebitSum = 0;
    let totalCreditSum = 0;

    const data = rows.map((r) => {
      const opening = Number(r.opening_balance) || 0;
      const dr = Number(r.total_debit) || 0;
      const cr = Number(r.total_credit) || 0;

      // Net closing balance
      const net = round2(opening + dr - cr);
      const closingDebit = net > 0 ? net : 0;
      const closingCredit = net < 0 ? Math.abs(net) : 0;

      totalDebitSum = round2(totalDebitSum + closingDebit);
      totalCreditSum = round2(totalCreditSum + closingCredit);

      return {
        ledger_id: r.ledger_id,
        ledger_name: r.ledger_name,
        group_name: r.group_name,
        group_code: r.group_code,
        kind: r.kind,
        opening_balance: opening,
        debit: closingDebit,
        credit: closingCredit,
      };
    });

    const isBalanced = totalDebitSum === totalCreditSum;

    return {
      ok: true,
      data: {
        accounts: data,
        summary: {
          total_debit: totalDebitSum,
          total_credit: totalCreditSum,
          difference: round2(Math.abs(totalDebitSum - totalCreditSum)),
          is_balanced: isBalanced,
        },
      },
      meta: {
        report: 'trial-balance',
        rule_digest: this.registry.getDigest(),
        generated_at: new Date().toISOString(),
        row_count: data.length,
        truncated: false,
        coverage: {
          scope: `Company ${companyId}`,
          status: 'complete',
          facet_availability: { opening_balances: true, voucher_movements: true },
          omitted_count: 0,
        },
      },
    };
  }

  /**
   * Generates a Day Book report across voucher types for a given date or period.
   */
  generateDayBook(db, { companyId = 1, from = '', to = '', voucherTypeId = null } = {}) {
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
      ORDER BY v.voucher_date DESC, v.id DESC
    `).all(...params);

    return {
      ok: true,
      data: rows,
      meta: {
        report: 'day-book',
        rule_digest: this.registry.getDigest(),
        generated_at: new Date().toISOString(),
        row_count: rows.length,
        truncated: false,
        coverage: {
          scope: `Company ${companyId}`,
          status: 'complete',
          facet_availability: { vouchers: true },
          omitted_count: 0,
        },
      },
    };
  }
}

const defaultReportEngine = new ReportEngine();

module.exports = {
  ReportEngine,
  defaultReportEngine,
};
